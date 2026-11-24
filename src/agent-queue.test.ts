import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Context, Effect, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { claimAgentRun, completeAgentRun, enqueueAgentRun, listAgentRuns } from "./agent-queue"
import { AgentRunNotFound, AgentRunNotRunning } from "./api"
import { Database, databaseLayer } from "./db"

const migrations = join(import.meta.dir, "..", "drizzle")

test("concurrent workers claim only one BUILD and can claim different DISCUSS runs", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-queue-test-"))
  try {
    const filename = join(folder, "queue.sqlite")
    await Effect.runPromise(Effect.gen(function*() {
      const first = Context.get(yield* Layer.build(databaseLayer(filename, migrations)), Database)
      const second = Context.get(yield* Layer.build(databaseLayer(filename, migrations)), Database)
      const build1 = yield* enqueueAgentRun(first, "BUILD")
      const build2 = yield* enqueueAgentRun(first, "BUILD")
      const discuss1 = yield* enqueueAgentRun(first, "DISCUSS")
      const discuss2 = yield* enqueueAgentRun(first, "DISCUSS")

      const builds = yield* Effect.all([claimAgentRun(first, "BUILD"), claimAgentRun(second, "BUILD")], {
        concurrency: 2,
      })
      expect(builds).toContainEqual({ ...build1, status: "running" })
      expect(builds).toContain(null)

      const discussions = yield* Effect.all([claimAgentRun(first, "DISCUSS"), claimAgentRun(second, "DISCUSS")], {
        concurrency: 2,
      })
      expect(discussions.map((run) => run?.id)).toEqual(expect.arrayContaining([discuss1.id, discuss2.id]))
      expect(yield* claimAgentRun(first, "DISCUSS")).toBeNull()
      expect(yield* listAgentRuns(second)).toEqual([
        { ...build1, status: "running" },
        build2,
        { ...discuss1, status: "running" },
        { ...discuss2, status: "running" },
      ])

      expect(yield* completeAgentRun(second, build1.id)).toEqual({ ...build1, status: "done" })
      expect(yield* claimAgentRun(first, "BUILD")).toEqual({ ...build2, status: "running" })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("completion rejects unknown and queued runs and can be retried after the next BUILD starts", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const db = yield* Database
    const first = yield* enqueueAgentRun(db, "BUILD")
    const second = yield* enqueueAgentRun(db, "BUILD")
    expect(yield* Effect.flip(completeAgentRun(db, first.id))).toBeInstanceOf(AgentRunNotRunning)
    expect(yield* Effect.flip(completeAgentRun(db, second.id + 1))).toBeInstanceOf(AgentRunNotFound)

    yield* claimAgentRun(db, "BUILD")
    const done = yield* completeAgentRun(db, first.id)
    yield* claimAgentRun(db, "BUILD")
    expect(yield* completeAgentRun(db, first.id)).toEqual(done)
    expect(yield* listAgentRuns(db)).toEqual([
      { ...first, status: "done" },
      { ...second, status: "running" },
    ])
  }).pipe(Effect.provide(databaseLayer(":memory:", migrations)), Effect.provide(BunServices.layer)))
})
