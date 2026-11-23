import { join } from "node:path";
import { agentStore } from "../../src/server/agent-store.ts";
import { cursor, makeServer, ready, shutdownSignal } from "../../src/server/server.ts";
import { WorkItem } from "../../src/shared/protocol.ts";

const store = agentStore(join(process.env.SVIPPER_STATE_DIR!, "agent.sqlite"));
const server = makeServer();
let timer: NodeJS.Timeout | undefined;
server.get("/active", async () => ({ run: store.active() }));
server.get<{ Params: { item: string }; Querystring: { after?: string } }>("/items/:item", async ({ params, query }) =>
  store.snapshot(params.item, cursor(query.after)));
server.post<{ Body: { item: WorkItem; prompt: string } }>("/start", async ({ body }) => {
  const run = store.status(store.reserve(body.item.id, body.prompt), "running");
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
