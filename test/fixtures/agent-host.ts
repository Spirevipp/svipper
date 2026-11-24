import { join } from "node:path";
import { agentStore } from "../../src/server/agent-store.ts";
import { cursor, makeServer, ready, shutdownSignal } from "../../src/server/server.ts";
import type { TurnMode, WorkItem } from "../../src/shared/protocol.ts";

const store = agentStore(join(process.env.SVIPPER_STATE_DIR!, "agent.sqlite"));
const server = makeServer();
let timer: NodeJS.Timeout | undefined;
let waitingRun: string | undefined;
server.get("/active", async () => ({ run: store.active() }));
server.get("/execution", async () => store.execution());
server.get("/graph", async () => store.graph());
server.get("/activity", async () => {
  const { active, executing, recent, unfinished, queued } = store.activity();
  return {
    active, executing, recent, queued,
    needsInput: unfinished.filter((run) => run.id === waitingRun).map((run) => ({
      ...run, requests: ["Form: Choose an option"],
    })),
  };
});
server.get<{ Params: { item: string } }>("/items/:item/run", async ({ params }) =>
  ({ run: store.current(params.item) }));
server.get<{ Params: { item: string } }>("/items/:item/handoff", async ({ params }) =>
  ({ transcript: store.transcript(params.item) }));
server.get<{ Params: { item: string }; Querystring: { after?: string } }>("/items/:item", async ({ params, query }) =>
  ({ ...store.snapshot(params.item, cursor(query.after)), inputs: [] }));
server.post<{ Body: { item: WorkItem; prompt: string; mode?: TurnMode } }>("/start", async ({ body }) => {
  const run = store.status(store.reserve(body.item.id, body.prompt, body.mode), "running");
  if (body.prompt === "Wait for input") {
    waitingRun = run.id;
    return { run };
  }
  let i = 0;
  timer = setInterval(() => {
    store.append(run, "text", `fixture-${++i}\n`);
    if (i === 40) {
      clearInterval(timer);
      store.status(run, "completed");
    }
  }, 100);
  return { run };
});
server.post<{ Params: { item: string } }>("/items/:item/stop", async ({ params }) => {
  const active = store.active();
  if (active?.workItemId !== params.item) return { run: null };
  clearInterval(timer);
  return { run: store.status(active, "stopped") };
});
try {
  ready(await server.listen({ host: "127.0.0.1", port: 0 }));
  await shutdownSignal();
} finally {
  clearInterval(timer);
  await server.close();
  store.close();
}
