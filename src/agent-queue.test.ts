import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Context, Effect, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { agentQueueLayer } from "./agent-queue"
import { AgentRunNotFound, AgentRunNotRunning } from "./api"
import { databaseLayer } from "./db"
import { AgentQueue } from "./services"

const migrations = join(import.meta.dir, "..", "drizzle")
const queueLayer = (filename: string) => agentQueueLayer.pipe(Layer.provide(databaseLayer(filename, migrations)))

test("concurrent workers claim only one BUILD and can claim different DISCUSS runs", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-queue-test-"))
  try {
    const filename = join(folder, "queue.sqlite")
    await Effect.runPromise(Effect.gen(function*() {
      const first = Context.get(yield* Layer.build(queueLayer(filename)), AgentQueue)
      const second = Context.get(yield* Layer.build(queueLayer(filename)), AgentQueue)
      const build1 = yield* first.enqueue("BUILD")
      const build2 = yield* first.enqueue("BUILD")
      const discuss1 = yield* first.enqueue("DISCUSS")
      const discuss2 = yield* first.enqueue("DISCUSS")

      const builds = yield* Effect.all([first.claim("BUILD"), second.claim("BUILD")], {
        concurrency: 2,
      })
      expect(builds).toContainEqual({ ...build1, status: "running" })
      expect(builds).toContain(null)

      const discussions = yield* Effect.all([first.claim("DISCUSS"), second.claim("DISCUSS")], {
        concurrency: 2,
      })
      expect(discussions.map((run) => run?.id)).toEqual(expect.arrayContaining([discuss1.id, discuss2.id]))
      expect(yield* first.claim("DISCUSS")).toBeNull()
      expect(yield* second.list).toEqual([
        { ...build1, status: "running" },
        build2,
        { ...discuss1, status: "running" },
        { ...discuss2, status: "running" },
      ])

      expect(yield* second.complete(build1.id)).toEqual({ ...build1, status: "done" })
      expect(yield* first.claim("BUILD")).toEqual({ ...build2, status: "running" })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("completion rejects unknown and queued runs and can be retried after the next BUILD starts", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const queue = yield* AgentQueue
    const first = yield* queue.enqueue("BUILD")
    const second = yield* queue.enqueue("BUILD")
    expect(yield* Effect.flip(queue.complete(first.id))).toBeInstanceOf(AgentRunNotRunning)
    expect(yield* Effect.flip(queue.complete(second.id + 1))).toBeInstanceOf(AgentRunNotFound)

    yield* queue.claim("BUILD")
    const done = yield* queue.complete(first.id)
    yield* queue.claim("BUILD")
    expect(yield* queue.complete(first.id)).toEqual(done)
    expect(yield* queue.list).toEqual([
      { ...first, status: "done" },
      { ...second, status: "running" },
    ])
  }).pipe(Effect.provide(queueLayer(":memory:")), Effect.provide(BunServices.layer)))
})
