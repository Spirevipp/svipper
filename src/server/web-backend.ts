import { join } from "node:path";
import { Readable } from "node:stream";
import { Effect } from "effect";
import { parse, PromptInput, requestJson, RequestError, RunResult, RunSnapshot, runRequest, WorkItemInput } from "../shared/protocol.ts";
import { cursor, makeServer, ready, shutdownSignal } from "./server.ts";
import { gitChanges, workItemStore } from "./work-items.ts";

const { SVIPPER_STATE_DIR: stateDir, SVIPPER_AGENT_PORT: port, SVIPPER_AGENT_TOKEN: token, SVIPPER_RELEASE: release } = process.env;
if (!stateDir || !port || !token || !release) throw new Error("Start Fastify through the supervisor.");

const store = workItemStore(join(stateDir, "svipper.sqlite"));
const server = makeServer();
const closing = new AbortController();
const endpoint = `http://127.0.0.1:${port}`;
const agent = <S extends Parameters<typeof requestJson>[0]>(schema: S, path: string, init?: RequestInit) =>
  requestJson(schema, endpoint + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}) },
  });

server.get("/api/health", async () => ({ release }));
server.get("/api/work-items", async () => store.list());
server.post("/api/work-items", async (request, reply) => {
  const item = await runRequest(parse(WorkItemInput, request.body).pipe(Effect.flatMap(store.create)));
  return reply.code(201).send(item);
});
server.get("/api/active", async () => runRequest(agent(RunResult, "/active")));
server.get<{ Params: { id: string } }>("/api/work-items/:id/changes", async ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.flatMap((item) => gitChanges(item.worktree)))));
server.post<{ Params: { id: string } }>("/api/work-items/:id/start", async ({ params, body }) =>
  runRequest(Effect.gen(function* () {
    const item = yield* store.get(params.id);
    const { prompt } = yield* parse(PromptInput, body);
    return yield* agent(RunResult, "/start", { method: "POST", body: JSON.stringify({ item, prompt }) });
  })));
server.post<{ Params: { id: string } }>("/api/work-items/:id/stop", async ({ params }) =>
  runRequest(store.get(params.id).pipe(Effect.flatMap((item) =>
    agent(RunResult, `/items/${item.id}/stop`, { method: "POST" })))));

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
        const status = JSON.stringify(snapshot.run);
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
  store.close();
}
