import { join } from "node:path";
import { AbsolutePath, Agent, Location, Model, OpenCode, Provider, Session } from "@opencode/sdk/effect";
import { Deferred, Effect, Fiber, Stream } from "effect";
import { parse, RequestError, runRequest, TurnInput } from "../shared/protocol.ts";
import { registerProviderConnections } from "./provider-connections.ts";
import { agentStore } from "./agent-store.ts";
import { cursor, makeServer, ready, shutdownSignal } from "./server.ts";

const { SVIPPER_STATE_DIR: stateDir, SVIPPER_AGENT_TOKEN: token, SVIPPER_MODEL: model, SVIPPER_REPOSITORY: repository } = process.env;
if (!stateDir || !token) throw new Error("Start the agent host through the supervisor.");

function configuredModel() {
  if (!model) return undefined;
  const separator = model.indexOf("/");
  if (separator < 1 || separator === model.length - 1) throw new Error("SVIPPER_MODEL must be provider/model.");
  return { providerID: Provider.ID.make(model.slice(0, separator)), id: Model.ID.make(model.slice(separator + 1)) };
}

const program = Effect.scoped(Effect.gen(function* () {
  const database = yield* Effect.acquireRelease(
    Effect.sync(() => agentStore(join(stateDir, "agent.sqlite"))),
    (store) => Effect.sync(() => store.close()),
  );
  const sdk = yield* OpenCode.create({ database: { path: join(stateDir, "opencode.sqlite") } });
  const selectedModel = configuredModel();
  const connected = yield* Deferred.make<void>();
  // Match the committed text at the end of a part to the deltas already recorded.
  const textParts = new Map<string, string>();
  const events = sdk.events.subscribe().pipe(Stream.runForEach((event) => Effect.gen(function* () {
    yield* Deferred.succeed(connected, undefined);
    if (!("sessionID" in event.data) || typeof event.data.sessionID !== "string") return;
    const run = database.bySession(event.data.sessionID);
    if (!run) return;
    if (event.type === "session.text.delta" || event.type === "session.text.ended") {
      const key = `${event.data.assistantMessageID}/${event.data.ordinal}`;
      const seen = textParts.get(key) ?? "";
      if (event.type === "session.text.delta") {
        database.append(run, "text", event.data.delta);
        textParts.set(key, seen + event.data.delta);
      } else {
        const remaining = event.data.text.startsWith(seen) ? event.data.text.slice(seen.length) : event.data.text;
        if (remaining) database.append(run, "text", remaining);
        textParts.delete(key);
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
      textParts.clear();
    } else if (event.type === "session.execution.interrupted") {
      database.status(run, run.status === "stopping" ? "stopped" : "interrupted");
      textParts.clear();
    } else if (event.type === "session.execution.failed") {
      database.status(run, "failed", `OpenCode reported ${event.data.error.type}.`);
      textParts.clear();
    }
  })));
  const collector = yield* Effect.forkScoped(events);
  yield* Deferred.await(connected).pipe(Effect.timeout("10 seconds"));
  // Reconcile state when the host itself restarts. Fastify replacements keep this host and collector alive.
  const active = database.active();
  if (active) {
    const openCodeActive = yield* sdk.sessions.active();
    const sessionId = database.session(active.workItemId);
    if (!sessionId || !Object.hasOwn(openCodeActive, sessionId)) {
      database.status(active, "interrupted", "The agent host restarted before this turn finished.");
    }
  }

  const server = makeServer();
  server.addHook("onRequest", async (request) => {
    if (request.headers.authorization !== `Bearer ${token}`) throw new RequestError(403, "Agent host access denied.");
  });
  registerProviderConnections(server, sdk, repository ?? process.cwd());
  server.get("/health", async () => ({ ready: true }));
  server.get("/active", async () => ({ run: database.active() }));
  server.get("/activity", () => runRequest(Effect.gen(function* () {
    const run = database.active();
    const session = run?.status === "running" ? database.session(run.workItemId) : undefined;
    let pendingInput: string[] = [];
    if (session) {
      const sessionID = Session.ID.make(session);
      const [forms, permissions] = yield* Effect.all([
        sdk.sessions.form.list({ sessionID }), sdk.permission.list({ sessionID }),
      ], { concurrency: "unbounded" }).pipe(
        Effect.mapError(() => new RequestError(502, "OpenCode could not check for pending input.")),
      );
      pendingInput = [
        ...forms.map((form) => `Form: ${form.title}`),
        ...permissions.map((request) => `Approval: ${request.action}`),
      ];
    }
    const activity = database.activity();
    return {
      ...activity,
      pendingInput: activity.active?.id === run?.id && activity.active?.status === "running" ? pendingInput : [],
    };
  })));
  server.get<{ Params: { item: string }; Querystring: { after?: string } }>("/items/:item", async (request) =>
    database.snapshot(request.params.item, cursor(request.query.after)));
  server.post("/start", async (request) => runRequest(Effect.gen(function* () {
    const { item, prompt, mode, model } = yield* parse(TurnInput, request.body);
    const run = yield* Effect.try({
      try: () => database.reserve(item.id, prompt, mode),
      catch: (error) => error instanceof RequestError ? error : new RequestError(500, "Could not reserve an agent slot."),
    });
    yield* Effect.gen(function* () {
      const existing = database.session(item.id);
      const sessionID = existing ? Session.ID.make(existing) : (yield* sdk.sessions.create({
        title: item.title,
        location: Location.Ref.make({ directory: AbsolutePath.make(item.worktree) }),
      })).id;
      if (!existing) database.rememberSession(item.id, sessionID);
      const choice = model ? { providerID: Provider.ID.make(model.provider), id: Model.ID.make(model.model) } : selectedModel;
      if (choice) yield* sdk.sessions.switchModel({ sessionID, model: choice });
      if (mode) yield* sdk.sessions.switchAgent({ sessionID, agent: Agent.ID.make(mode) });
      yield* sdk.sessions.prompt({ sessionID, text: prompt });
    }).pipe(Effect.mapError(() => {
      database.status(run, "failed", "OpenCode could not accept the prompt. Check the configured provider and model.");
      return new RequestError(502, "OpenCode could not accept the prompt.");
    }));
    return { run: database.snapshot(item.id, 0).run };
  })));
  server.post<{ Params: { item: string } }>("/items/:item/stop", async (request) =>
    runRequest(Effect.gen(function* () {
      const run = database.active();
      if (!run || run.workItemId !== request.params.item || run.status !== "running") {
        return yield* Effect.fail(new RequestError(409, "This Work Item has no turn ready to stop."));
      }
      const sessionId = database.session(run.workItemId)!;
      database.status(run, "stopping");
      yield* sdk.sessions.interrupt({ sessionID: Session.ID.make(sessionId), resume: false }).pipe(
        Effect.mapError(() => {
          if (database.active()?.id === run.id) database.status(run, "running");
          return new RequestError(502, "OpenCode could not stop the turn.");
        }),
        Effect.tap(({ interrupted }) => Effect.sync(() => {
          if (!interrupted && database.active()?.id === run.id) {
            database.status(run, "interrupted", "OpenCode no longer reports an active turn.");
          }
        })),
      );
      return { run: database.snapshot(run.workItemId, 0).run };
    })));
  yield* Effect.acquireRelease(
    Effect.promise(() => server.listen({ host: "127.0.0.1", port: 0 })).pipe(Effect.tap((address) => Effect.sync(() => ready(address)))),
    () => Effect.promise(() => server.close()),
  );
  yield* Effect.promise(shutdownSignal).pipe(Effect.raceFirst(Fiber.await(collector).pipe(Effect.flatMap(() => Effect.fail(new Error("OpenCode event collection stopped."))))));
}));

await Effect.runPromise(program);
