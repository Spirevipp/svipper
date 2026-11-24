import { join } from "node:path";
import { Readable } from "node:stream";
import { Effect } from "effect";
import { AgentActivity, type DashboardRun } from "../shared/agent-activity.ts";
import { InputReply, ReplyAccepted } from "../shared/agent-input.ts";
import { CandidateDecisionInput } from "../shared/comparison.ts";
import { ExecutionLimit, ExecutionState } from "../shared/execution.ts";
import { AdoptTaskPlan, TaskPlan, proposalError } from "../shared/task-plan.ts";
import { CandidateInput, Handoff, TaskInput } from "../shared/work-nodes.ts";
import { GraphJournal } from "../shared/work-graph.ts";
import { CompletionUpdate, PrerequisiteUpdate, WorkReadiness } from "../shared/work-readiness.ts";
import { parse, PromptInput, requestJson, RequestError, RunResult, RunSnapshot, runRequest, type WorkItem, WorkItemInput } from "../shared/protocol.ts";
import { cursor, makeServer, ready, shutdownSignal } from "./server.ts";
import { gitChanges, workItemStore } from "./work-items.ts";
import { git, repositoryBranches } from "./git-worktrees.ts";
import { previewJobs } from "./preview-jobs.ts";
import { reviewJobs } from "./review-jobs.ts";
import { ReviewInput, RepositoryInput } from "../shared/workspace.ts";
import {
  Attempt, AttemptInput, AttemptState, ConnectInput, Connection, KeyInput, ModelChoice, Models, ProviderCatalog,
} from "../shared/providers.ts";

const {
  SVIPPER_STATE_DIR: stateDir, SVIPPER_AGENT_PORT: port, SVIPPER_AGENT_TOKEN: token, SVIPPER_RELEASE: release,
  SVIPPER_REPOSITORY: ownRepository, SVIPPER_DEPENDENCY_ROOT: dependencyRoot, SVIPPER_BACKEND_TOKEN: backendToken,
} = process.env;
if (!stateDir || !port || !token || !release || !ownRepository || !dependencyRoot || !backendToken) throw new Error("Start Fastify through the supervisor.");

const store = workItemStore(join(stateDir, "svipper.sqlite"), stateDir, ownRepository);
const reviews = reviewJobs(stateDir, ownRepository, dependencyRoot, release);
const previews = previewJobs(stateDir, dependencyRoot);
const server = makeServer();
server.addHook("onRequest", async (request) => {
  if (request.headers["x-svipper-supervisor"] !== backendToken) throw new RequestError(403, "Use the Svipper supervisor.");
});
const closing = new AbortController();
const worktreeOperations = new Set<string>();
const endpoint = `http://127.0.0.1:${port}`;
const agent = <S extends Parameters<typeof requestJson>[0]>(schema: S, path: string, init?: RequestInit) =>
  requestJson(schema, endpoint + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}) },
  });

const json = (data: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(data) });
function withWorktree<A>(id: string, operation: Effect.Effect<A, RequestError>) {
  return Effect.acquireUseRelease(
    Effect.try({
      try: () => {
        if (worktreeOperations.has(id)) throw new RequestError(409, "Another operation is using this Work Item's worktree.");
        worktreeOperations.add(id);
      },
      catch: (error) => error instanceof RequestError ? error : new RequestError(500, "Could not reserve the worktree."),
    }),
    () => operation,
    () => Effect.sync(() => { worktreeOperations.delete(id); }),
  );
}
server.get("/api/health", async () => ({ release }));
server.get("/api/workspace", async () => ({ repository: ownRepository }));
server.post("/api/repository", ({ body }) => runRequest(Effect.gen(function* () {
  const { repository } = yield* parse(RepositoryInput, body);
  return yield* repositoryBranches(repository, ownRepository);
})));
server.get("/api/providers", () => runRequest(agent(ProviderCatalog, "/providers")));
server.get<{ Querystring: { provider?: string } }>("/api/providers/models", ({ query }) =>
  runRequest(agent(Models, "/providers/models?provider=" + encodeURIComponent(query.provider ?? ""))));
server.get("/api/providers/model", async () => store.model());
server.post("/api/providers/model", ({ body }) =>
  runRequest(parse(ModelChoice, body).pipe(Effect.flatMap((choice) => agent(ModelChoice, "/providers/model/check", json(choice))), Effect.map(store.saveModel))));
server.post("/api/providers/key", ({ body }) =>
  runRequest(parse(KeyInput, body).pipe(Effect.flatMap((input) => agent(Connection, "/providers/key", json(input))))));
server.post("/api/providers/oauth", ({ body }) =>
  runRequest(parse(ConnectInput, body).pipe(Effect.flatMap((input) => agent(Attempt, "/providers/oauth", json(input))))));
for (const action of ["status", "complete", "cancel"] as const) {
  server.post("/api/providers/oauth/" + action, ({ body }) =>
    runRequest(parse(AttemptInput, body).pipe(Effect.flatMap((input) =>
      agent(AttemptState, "/providers/oauth/" + action, json(input))))));
}
server.get<{ Querystring: { q?: string | string[] } }>("/api/work-items", async ({ query }) =>
  store.list(Array.isArray(query.q) ? query.q[0] : query.q));
server.post("/api/work-items", async (request, reply) => {
  const item = await runRequest(parse(WorkItemInput, request.body).pipe(Effect.flatMap(store.create)));
  return reply.code(201).send(item);
});
server.get("/api/active", async () => runRequest(agent(RunResult, "/active")));
server.get("/api/execution", () => runRequest(agent(ExecutionState, "/execution")));
server.post("/api/execution", ({ body }) => runRequest(parse(ExecutionLimit, body).pipe(
  Effect.flatMap((input) => agent(ExecutionState, "/execution", json(input))),
)));
server.get("/api/work-graph", () => runRequest(agent(GraphJournal, "/graph").pipe(
  Effect.map(({ runs, completed, edges }) => {
    const status = new Map(runs.map((run) => [run.workItemId, run.status]));
    const complete = new Set(completed);
    return {
      nodes: store.list().map(({ id, title, node }) => ({
        id, title, node: node ?? null, run: status.get(id) ?? null, complete: complete.has(id),
      })),
      edges,
      decisions: store.decisions(),
    };
  }),
)));
server.get("/api/agent-activity", () => runRequest(agent(AgentActivity, "/activity").pipe(
  Effect.map(({ active, executing, recent, queued, needsInput }) => {
    const withTitle = (run: NonNullable<typeof active>): DashboardRun => ({
      ...run, title: store.title(run.workItemId) ?? "Work Item unavailable",
    });
    return {
      active: active && withTitle(active), executing: executing.map(withTitle),
      recent: recent.map(withTitle), queued: queued.map(withTitle),
      needsInput: needsInput.map((run) => ({ ...withTitle(run), requests: run.requests })),
    };
  }),
)));
server.get<{ Params: { id: string }; Querystring: { compare?: string } }>("/api/work-items/:id/changes", async ({ params, query }) =>
  runRequest(Effect.gen(function* () {
    const item = yield* store.get(params.id);
    const snapshot = yield* gitChanges(item.worktree);
    const managed = !!store.source(item.id);
    const baseline = query.compare === "baseline" ? store.source(store.root(item).id)?.base : undefined;
    const diff = baseline
      ? yield* git(item.worktree, ["diff", "--no-ext-diff", "--no-textconv", baseline, snapshot.tree, "--"])
      : snapshot.diff;
    return { ...snapshot, managed, diff };
  })));
server.post<{ Params: { id: string } }>("/api/work-items/:id/tasks", async ({ params, body }, reply) => {
  const created = await runRequest(Effect.gen(function* () {
    const parent = yield* store.get(params.id);
    const input = yield* parse(TaskInput, body);
    return yield* store.createNode(parent, input);
  }));
  return reply.code(201).send(created);
});
server.post<{ Params: { id: string } }>("/api/work-items/:id/candidates", async ({ params, body }, reply) => {
  const created = await runRequest(withWorktree(params.id, Effect.gen(function* () {
    const parent = yield* store.get(params.id);
    if (reviews.busy(parent.id)) return yield* Effect.fail(new RequestError(409, "Wait for this Work Item's checks or update to finish."));
    const input = yield* parse(CandidateInput, body);
    const { run } = yield* agent(RunResult, `/items/${parent.id}/run`);
    if (run) return yield* Effect.fail(new RequestError(409, "Finish or stop the source turn before branching."));
    const { transcript } = yield* agent(Handoff, `/items/${parent.id}/handoff`);
    const prompt = [
      input.prompt,
      "Source Work Item: " + parent.title + "\n\n" + parent.prompt.slice(0, 12000),
      transcript ? "Recent source chat:\n\n" + transcript : "",
    ].filter(Boolean).join("\n\n");
    return yield* store.createNode(parent, { ...input, prompt });
  })));
  return reply.code(201).send(created);
});
server.get<{ Params: { id: string } }>("/api/work-items/:id/selection", ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.map((root) => ({ decision: store.decision(store.root(root).id) })))));
server.post<{ Params: { id: string } }>("/api/work-items/:id/selection", ({ params, body }) =>
  runRequest(Effect.gen(function* () {
    const root = yield* store.get(params.id);
    const selection = yield* parse(CandidateDecisionInput, body);
    const chosen = yield* store.get(selection.chosen);
    const passed = yield* store.get(selection.passedOver);
    if (!selection.reason.trim() || root.node || chosen.id === passed.id ||
        chosen.node?.kind !== "candidate" || passed.node?.kind !== "candidate" ||
        store.root(chosen).id !== root.id || store.root(passed).id !== root.id) {
      return yield* Effect.fail(new RequestError(409, "Choose two distinct candidates in this graph and record your reason."));
    }
    return { decision: store.choose(root.id, { ...selection, reason: selection.reason.trim() }) };
  })));
server.get<{ Params: { id: string } }>("/api/work-items/:id/preview", ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.map((item) => previews.state(item.id)))));
server.post<{ Params: { id: string } }>("/api/work-items/:id/preview", ({ params, body }) =>
  runRequest(withWorktree(params.id, Effect.gen(function* () {
    const item = yield* store.get(params.id);
    if (item.node?.kind !== "candidate") return yield* Effect.fail(new RequestError(409, "Choose a candidate to preview."));
    const { tree } = yield* parse(ReviewInput, body);
    const { run } = yield* agent(RunResult, `/items/${item.id}/run`);
    if (run) return yield* Effect.fail(new RequestError(409, "Wait for this agent turn to finish."));
    const artifact = yield* reviews.artifact(item, store.source(item.id), tree);
    return yield* previews.start(item.id, artifact);
  }))));
server.post<{ Params: { id: string } }>("/api/work-items/:id/preview/stop", async ({ params }) => {
  const item = await runRequest(store.get(params.id));
  return previews.stop(item.id);
});
server.post<{ Params: { id: string } }>("/api/work-items/:id/adopt-task-plan", ({ params, body }) =>
  runRequest(withWorktree(params.id, Effect.gen(function* () {
    const parent = yield* store.get(params.id);
    const { id } = yield* parse(AdoptTaskPlan, body);
    const { run } = yield* agent(RunResult, `/items/${parent.id}/run`);
    if (run) return yield* Effect.fail(new RequestError(409, "Finish the planning turn before adopting its draft."));
    const plan = yield* agent(TaskPlan, `/items/${parent.id}/task-plans/${encodeURIComponent(id)}`);
    const error = proposalError(plan);
    if (error) return yield* Effect.fail(new RequestError(409, error));
    const adopted = yield* Effect.try({
      try: () => store.beginPlan(plan.id, parent.id),
      catch: (issue) => issue instanceof RequestError ? issue : new RequestError(500, "Could not prepare adoption."),
    });
    const created = new Map<string, WorkItem>();
    for (const task of plan.tasks) {
      const item = yield* store.createNode(parent, task, { plan: plan.id, key: task.key });
      created.set(task.key, item);
    }
    if (!adopted) {
      for (const task of plan.tasks) {
        yield* agent(WorkReadiness, `/items/${created.get(task.key)!.id}/prerequisites`, json({
          prerequisites: task.prerequisites.map((key) => created.get(key)!.id),
        }));
      }
      store.finishPlan(plan.id);
    }
    return [...created.values()];
  }))));
for (const action of ["start", "queue"] as const) {
  server.post<{ Params: { id: string } }>(`/api/work-items/:id/${action}`, async ({ params, body }, reply) => {
    const result = await runRequest(withWorktree(params.id, Effect.gen(function* () {
      const item = yield* store.get(params.id);
      if (reviews.busy(item.id)) return yield* Effect.fail(new RequestError(409, "Wait for this Work Item's checks or update to finish."));
      if (store.planPending(item.id) || store.adoptingPlan(item.id)) {
        return yield* Effect.fail(new RequestError(409, "Finish adopting the task plan before starting work."));
      }
      const input = yield* parse(PromptInput, body);
      if (input.taskPlan && input.mode !== "plan") {
        return yield* Effect.fail(new RequestError(400, "Draft task plans use planning mode."));
      }
      const { selected } = store.model();
      return yield* agent(RunResult, "/" + action, json({ ...input, item, model: selected ?? undefined }));
    })));
    return reply.code(action === "queue" ? 202 : 200).send(result);
  });
}
server.post<{ Params: { id: string } }>("/api/work-items/:id/stop", async ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.flatMap((item) =>
    agent(RunResult, `/items/${item.id}/stop`, { method: "POST" })))));
server.post<{ Params: { id: string } }>("/api/work-items/:id/prerequisites", async ({ params, body }) =>
  runRequest(Effect.gen(function* () {
    const item = yield* store.get(params.id);
    const update = yield* parse(PrerequisiteUpdate, body);
    for (const prerequisite of new Set(update.prerequisites)) yield* store.get(prerequisite);
    return yield* agent(WorkReadiness, `/items/${item.id}/prerequisites`, json(update));
  })));
server.post<{ Params: { id: string } }>("/api/work-items/:id/completion", async ({ params, body }) =>
  runRequest(Effect.gen(function* () {
    const item = yield* store.get(params.id);
    const update = yield* parse(CompletionUpdate, body);
    return yield* agent(WorkReadiness, `/items/${item.id}/completion`, json(update));
  })));
server.post<{ Params: { id: string } }>("/api/work-items/:id/reply", async ({ params, body }, reply) => {
  const result = await runRequest(Effect.gen(function* () {
    const item = yield* store.get(params.id);
    const input = yield* parse(InputReply, body);
    return yield* agent(ReplyAccepted, `/items/${item.id}/reply`, json(input));
  }));
  return reply.code(202).send(result);
});

server.get<{ Params: { id: string } }>("/api/work-items/:id/build", ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.map(() => reviews.state(params.id, store.source(params.id))))));

function reviewRequest(id: string, body: unknown, action: "start" | "apply") {
  return runRequest(withWorktree(id, Effect.gen(function* () {
    const item = yield* store.get(id);
    const { tree, integrate, restartAt } = yield* parse(ReviewInput, body);
    const { run } = yield* agent(RunResult, `/items/${item.id}/run`);
    if (run) return yield* Effect.fail(new RequestError(409, "Wait for this agent turn to finish."));
    if ((integrate || action === "apply" && item.node?.kind === "candidate") &&
        store.decision(store.root(item).id)?.chosen !== item.id) {
      return yield* Effect.fail(new RequestError(409, "Record this candidate as the selection before integrating it."));
    }
    const source = store.source(id);
    return yield* (action === "start"
      ? reviews.start(item, source, tree, integrate)
      : reviews.apply(item, source, tree, restartAt).pipe(Effect.map((release) => ({ release }))));
  })));
}

server.post<{ Params: { id: string } }>("/api/work-items/:id/build", ({ params, body }) => reviewRequest(params.id, body, "start"));
server.post<{ Params: { id: string } }>("/api/work-items/:id/apply", ({ params, body }) => reviewRequest(params.id, body, "apply"));

server.get<{ Params: { id: string }; Querystring: { after?: string } }>("/api/work-items/:id/events", async (request, reply) => {
  const item = await runRequest(store.get(request.params.id));
  const connection = new AbortController();
  const signal = AbortSignal.any([connection.signal, closing.signal]);
  reply.raw.once("close", () => connection.abort());
  let after = Math.max(cursor(request.query.after), cursor(String(request.headers["last-event-id"] ?? "")));
  async function* updates() {
    let priorStatus = "";
    let heartbeat = Date.now();
    try {
      while (!signal.aborted) {
        const snapshot = await runRequest(agent(RunSnapshot, `/items/${item.id}?after=${after}`));
        const last = snapshot.outputs.at(-1);
        const status = JSON.stringify([snapshot.run, snapshot.inputs, snapshot.readiness, snapshot.taskPlan?.id]);
        if (last || status !== priorStatus) {
          after = last?.sequence ?? after;
          priorStatus = status;
          yield `id: ${after}\nevent: update\ndata: ${JSON.stringify(snapshot)}\n\n`;
          heartbeat = Date.now();
        } else if (Date.now() - heartbeat > 8000) {
          yield ": keepalive\n\n";
          heartbeat = Date.now();
        }
        if (snapshot.outputs.length < 250) await Effect.runPromise(Effect.sleep("250 millis"), { signal });
      }
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof RequestError ? error.message : "Live output connection closed.";
        yield `event: unavailable\ndata: ${JSON.stringify({ message })}\n\n`;
      }
    }
  }
  return reply.headers({
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
  }).send(Readable.from(updates()));
});

try {
  ready(await server.listen({ host: "127.0.0.1", port: 0 }));
  await shutdownSignal();
} finally {
  closing.abort();
  await server.close();
  await previews.close();
  await reviews.close();
  store.close();
}
