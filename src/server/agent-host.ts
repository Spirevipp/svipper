import { join } from "node:path";
import { realpath } from "node:fs/promises";
import { AbsolutePath, Agent, Location, Model, OpenCode, Provider, Session } from "@opencode/sdk/effect";
import { Deferred, Effect, Fiber, Queue, Stream } from "effect";
import { InputReply } from "../shared/agent-input.ts";
import { ExecutionLimit } from "../shared/execution.ts";
import { DispatchControl } from "../shared/restart.ts";
import { parse, RequestError, type Run, runRequest, TurnInput } from "../shared/protocol.ts";
import { CompletionUpdate, PrerequisiteUpdate } from "../shared/work-readiness.ts";
import { agentInputs } from "./agent-input.ts";
import { registerProviderConnections } from "./provider-connections.ts";
import { agentStore } from "./agent-store.ts";
import { taskPlanTool } from "./task-plan-tool.ts";
import { cursor, makeServer, ready, shutdownSignal } from "./server.ts";

const { SVIPPER_STATE_DIR: stateDir, SVIPPER_AGENT_TOKEN: token, SVIPPER_MODEL: model, SVIPPER_REPOSITORY: repository } = process.env;
if (!stateDir || !token) throw new Error("Start the agent host through the supervisor.");

function configuredModel() {
  if (!model) return undefined;
  const separator = model.indexOf("/");
  if (separator < 1 || separator === model.length - 1) throw new Error("SVIPPER_MODEL must be provider/model.");
  return { providerID: Provider.ID.make(model.slice(0, separator)), id: Model.ID.make(model.slice(separator + 1)) };
}

function resolveWorkspace(input: TurnInput) {
  return Effect.tryPromise({
    try: () => realpath(input.item.worktree),
    catch: () => new RequestError(409, "The Work Item's worktree is unavailable."),
  }).pipe(Effect.map((worktree) => ({ ...input, item: { ...input.item, worktree } })));
}

const program = Effect.scoped(Effect.gen(function* () {
  const database = yield* Effect.acquireRelease(
    Effect.sync(() => agentStore(join(stateDir, "agent.sqlite"))),
    (store) => Effect.sync(() => store.close()),
  );
  const sdk = yield* OpenCode.create({
    database: { path: join(stateDir, "opencode.sqlite") }, plugins: [taskPlanTool(database)],
  });
  const queueSignal = yield* Queue.sliding<void>(1);
  const checkQueue = () => { Queue.offerUnsafe(queueSignal, undefined); };
  const inputs = yield* agentInputs(database, sdk, checkQueue);
  const selectedModel = configuredModel();
  const connected = yield* Deferred.make<void>();
  // Match the committed text at the end of a part to the deltas already recorded.
  const textParts = new Map<string, Map<string, string>>();
  const events = sdk.events.subscribe().pipe(Stream.runForEach((event) => Effect.gen(function* () {
    yield* Deferred.succeed(connected, undefined);
    const sessionID = event.type === "form.created" ? event.data.form.sessionID :
      "sessionID" in event.data ? event.data.sessionID : undefined;
    if (typeof sessionID !== "string") return;
    const run = database.bySession(sessionID);
    if (!run) return;
    inputs.observe(run, event);
    if (event.type === "session.text.delta" || event.type === "session.text.ended") {
      const parts = textParts.get(run.id) ?? new Map<string, string>();
      textParts.set(run.id, parts);
      const key = `${event.data.assistantMessageID}/${event.data.ordinal}`;
      const seen = parts.get(key) ?? "";
      if (event.type === "session.text.delta") {
        database.append(run, "text", event.data.delta);
        parts.set(key, seen + event.data.delta);
      } else {
        const remaining = event.data.text.startsWith(seen) ? event.data.text.slice(seen.length) : event.data.text;
        if (remaining) database.append(run, "text", remaining);
        parts.delete(key);
      }
    } else if (event.type === "session.tool.success") {
      const result = event.data.content.flatMap((part) => part.type === "text" ? [part.text] : []);
      database.append(run, "tool", result.join("\n") || "Tool completed.");
    } else if (event.type === "session.tool.failed") {
      database.append(run, "tool", "Tool failed.");
    } else if (event.type === "session.execution.started" && run.status === "starting") {
      database.status(run, "running");
    } else if (event.type === "session.execution.succeeded") {
      database.status(run, "completed");
      finish(run);
    } else if (event.type === "session.execution.interrupted") {
      database.status(run, run.status === "stopping" || inputs.stopping(run) ? "stopped" : "interrupted");
      finish(run);
    } else if (event.type === "session.execution.failed") {
      database.status(run, "failed", `OpenCode reported ${event.data.error.type}.`);
      finish(run);
    }
  })));
  function finish(run: Run) {
    textParts.delete(run.id);
    inputs.finish(run);
    checkQueue();
  }
  const collector = yield* Effect.forkScoped(events);
  yield* Deferred.await(connected).pipe(Effect.timeout("10 seconds"));
  for (const { runId, worktree } of database.pendingWorkspaces()) {
    const path = yield* Effect.promise(() => realpath(worktree).catch(() => worktree));
    database.rememberWorkspace(runId, path);
  }
  // Reconcile state when the host itself restarts. Fastify replacements keep this host and collector alive.
  const { unfinished } = database.activity();
  if (unfinished.length) {
    const openCodeActive = yield* sdk.sessions.active();
    for (const run of unfinished) {
      const session = database.session(run.workItemId);
      if (run.status === "waiting" && session) {
        yield* sdk.sessions.interrupt({ sessionID: Session.ID.make(session), resume: false });
      }
      const current = database.current(run.workItemId);
      if (current?.id === run.id && (run.status === "waiting" || !session || !Object.hasOwn(openCodeActive, session))) {
        database.status(current, "interrupted", "The agent host restarted before this turn finished.");
        finish(current);
      } else if (current?.id === run.id && session) {
        const existing = yield* sdk.sessions.get({ sessionID: Session.ID.make(session) });
        if (existing) {
          const path = yield* Effect.promise(() => realpath(existing.location.directory).catch(() => existing.location.directory));
          database.rememberWorkspace(run.id, path);
        }
      }
    }
  }

  const server = makeServer();
  let closing = false;
  let dispatchPaused = process.env.SVIPPER_PAUSE_DISPATCH === "1";
  let forced = false;
  function startRun(run: Run, { item, prompt, mode, model, taskPlan }: TurnInput) {
    return Effect.gen(function* () {
      const existing = database.session(item.id);
      const sessionID = existing ? Session.ID.make(existing) : (yield* sdk.sessions.create({
        title: item.title,
        location: Location.Ref.make({ directory: AbsolutePath.make(item.worktree) }),
      })).id;
      if (!existing) database.rememberSession(item.id, sessionID);
      const choice = model ? { providerID: Provider.ID.make(model.provider), id: Model.ID.make(model.model) } : selectedModel;
      if (choice) yield* sdk.sessions.switchModel({ sessionID, model: choice });
      if (mode) yield* sdk.sessions.switchAgent({ sessionID, agent: Agent.ID.make(mode) });
      if (taskPlan && mode === "plan") database.allowTaskPlan(run);
      if (forced) return yield* Effect.fail(new RequestError(409, "A restart interrupted this turn before dispatch."));
      const priorWork = database.prerequisiteContext(item.id);
      yield* sdk.sessions.prompt({
        sessionID,
        text: priorWork ? prompt + "\n\nReference context from completed prerequisite chats:\n\n" + priorWork : prompt,
      });
    }).pipe(Effect.mapError(() => {
      if (database.current(item.id)?.id === run.id) {
        database.status(run, forced ? "interrupted" : "failed", forced
          ? "A scheduled restart interrupted this turn."
          : "OpenCode could not accept the prompt. Check the configured provider and model.");
        finish(run);
      }
      return new RequestError(502, "OpenCode could not accept the prompt.");
    }));
  }

  const queueWorker = yield* Effect.forkScoped(Effect.forever(Queue.take(queueSignal).pipe(
    Effect.andThen(Effect.gen(function* () {
      if (closing || dispatchPaused || !database.hasCapacity() || inputs.hasReadyReply()) return;
      const next = database.claim();
      if (next) {
        yield* startRun(next.run, next.input).pipe(Effect.ignore);
        if (database.hasCapacity()) checkQueue();
      }
    })),
  )));
  server.addHook("onRequest", async (request) => {
    if (request.headers.authorization !== `Bearer ${token}`) throw new RequestError(403, "Agent host access denied.");
    if (closing) throw new RequestError(503, "The agent host is shutting down.");
  });
  registerProviderConnections(server, sdk, repository ?? process.cwd());
  server.get("/health", async () => ({ ready: true }));
  server.get("/drain", async () => ({ unfinished: database.activity().unfinished.length }));
  server.post("/dispatch", async ({ body }) => {
    const { paused } = await runRequest(parse(DispatchControl, body));
    dispatchPaused = paused;
    if (!paused) {
      forced = false;
      checkQueue();
    }
    return { unfinished: database.activity().unfinished.length };
  });
  server.post("/drain/interrupt", async () => {
    dispatchPaused = forced = true;
    await Effect.runPromise(Effect.forEach(database.activity().unfinished, (run) => Effect.gen(function* () {
      const session = database.session(run.workItemId);
      inputs.stop(run, true);
      if (session) yield* sdk.sessions.interrupt({ sessionID: Session.ID.make(session), resume: false }).pipe(Effect.ignore);
    }), { concurrency: "unbounded", discard: true }));
    return { unfinished: database.activity().unfinished.length };
  });
  server.get("/active", async () => ({ run: database.active() }));
  server.get("/execution", async () => database.execution());
  server.post("/execution", async ({ body }) => {
    const input = await runRequest(parse(ExecutionLimit, body));
    const state = database.setLimit(input.limit);
    inputs.capacityChanged();
    checkQueue();
    return state;
  });
  server.get("/graph", async () => database.graph());
  server.get("/activity", async () => {
    const { active, executing, recent, unfinished, queued } = database.activity();
    const needsInput = unfinished.flatMap((run) => {
      const requests = inputs.snapshot(run).map((request) =>
        request.kind === "form" ? `Form: ${request.title}` : `Approval: ${request.action}`);
      return requests.length ? [{ ...run, requests }] : [];
    });
    return { active, executing, recent, queued, needsInput };
  });
  server.get<{ Params: { item: string } }>("/items/:item/run", async ({ params }) =>
    ({ run: database.current(params.item) }));
  server.get<{ Params: { item: string } }>("/items/:item/handoff", async ({ params }) =>
    ({ transcript: database.transcript(params.item) }));
  server.get<{ Params: { item: string; id: string } }>("/items/:item/task-plans/:id", async ({ params }) => {
    const draft = database.taskPlan(params.item, params.id);
    if (!draft) throw new RequestError(404, "Task plan not found.");
    return draft;
  });
  server.post<{ Params: { item: string } }>("/items/:item/prerequisites", async ({ params, body }) => {
    const { prerequisites } = await runRequest(parse(PrerequisiteUpdate, body));
    const result = database.setPrerequisites(params.item, prerequisites);
    checkQueue();
    return result;
  });
  server.post<{ Params: { item: string } }>("/items/:item/completion", async ({ params, body }) => {
    const { complete } = await runRequest(parse(CompletionUpdate, body));
    const result = database.setCompletion(params.item, complete);
    checkQueue();
    return result;
  });
  server.get<{ Params: { item: string }; Querystring: { after?: string } }>("/items/:item", async (request) => {
    const snapshot = database.snapshot(request.params.item, cursor(request.query.after));
    return { ...snapshot, inputs: inputs.snapshot(snapshot.run) };
  });
  server.post<{ Params: { item: string } }>("/items/:item/reply", async ({ params, body }, reply) => {
    const value = await runRequest(parse(InputReply, body));
    inputs.enqueue(params.item, value);
    return reply.code(202).send({ accepted: true });
  });
  server.post("/start", async (request) => runRequest(Effect.gen(function* () {
    const input = yield* parse(TurnInput, request.body).pipe(Effect.flatMap(resolveWorkspace));
    const { item, prompt, mode } = input;
    const run = yield* Effect.try({
      try: () => {
        if (dispatchPaused) throw new RequestError(409, "Restart pending. Queue this Work Item to run afterward.");
        if (database.hasCapacity() && inputs.hasReadyReply()) {
          throw new RequestError(409, "An agent is resuming from a queued reply.");
        }
        return database.reserve(item.id, prompt, mode, item.worktree);
      },
      catch: (error) => error instanceof RequestError ? error : new RequestError(500, "Could not reserve an agent slot."),
    });
    yield* startRun(run, input);
    return { run: database.snapshot(item.id, 0).run };
  })));
  server.post("/queue", async ({ body }, reply) => {
    const input = await runRequest(parse(TurnInput, body).pipe(Effect.flatMap(resolveWorkspace)));
    if (closing) throw new RequestError(503, "The agent host is shutting down.");
    const run = database.enqueue(input);
    checkQueue();
    return reply.code(202).send({ run });
  });
  server.post<{ Params: { item: string } }>("/items/:item/stop", async (request) =>
    runRequest(Effect.gen(function* () {
      const run = database.current(request.params.item);
      if (run?.status === "queued") return { run: database.cancelQueued(run) };
      if (!run || (run.status !== "running" && run.status !== "waiting") || inputs.stopping(run)) {
        return yield* Effect.fail(new RequestError(409, "This Work Item has no turn ready to stop."));
      }
      const sessionId = database.session(run.workItemId)!;
      inputs.stop(run, true);
      if (run.status === "running") database.status(run, "stopping");
      yield* sdk.sessions.interrupt({ sessionID: Session.ID.make(sessionId), resume: false }).pipe(
        Effect.mapError(() => {
          const current = database.current(run.workItemId);
          if (current?.id === run.id) inputs.stop(database.status(current, run.status), false);
          return new RequestError(502, "OpenCode could not stop the turn.");
        }),
        Effect.tap(({ interrupted }) => Effect.sync(() => {
          if (!interrupted && database.current(run.workItemId)?.id === run.id) {
            database.status(run, "interrupted", "OpenCode no longer reports an active turn.");
            finish(run);
          }
        })),
      );
      return { run: database.snapshot(run.workItemId, 0).run };
    })));
  yield* Effect.acquireRelease(
    Effect.promise(() => server.listen({ host: "127.0.0.1", port: 0 })).pipe(Effect.tap((address) => Effect.sync(() => ready(address)))),
    () => Effect.promise(() => server.close()),
  );
  checkQueue();
  yield* Effect.promise(shutdownSignal).pipe(
    Effect.raceFirst(Fiber.await(collector).pipe(Effect.flatMap(() => Effect.fail(new Error("OpenCode event collection stopped."))))),
    Effect.raceFirst(Fiber.await(inputs.worker).pipe(Effect.flatMap(() => Effect.fail(new Error("Agent reply delivery stopped."))))),
    Effect.raceFirst(Fiber.await(queueWorker).pipe(Effect.flatMap(() => Effect.fail(new Error("Queued turn dispatch stopped."))))),
  );
  closing = true;
  inputs.close();
  for (const run of database.activity().unfinished) {
    const session = database.session(run.workItemId);
    if (session && run.status === "waiting") {
      inputs.stop(run, true);
      yield* sdk.sessions.interrupt({ sessionID: Session.ID.make(session), resume: false });
    }
  }
}));

await Effect.runPromise(program);
