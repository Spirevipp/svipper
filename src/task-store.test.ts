import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { InvalidPrerequisites, TaskConflict, type TaskInput } from "./api"
import { Database, databaseLayer } from "./db"
import { getTask, listTasks, saveTask } from "./task-store"

const migrations = join(import.meta.dir, "..", "drizzle")

const withDatabase = <A, E>(program: Effect.Effect<A, E, Database>, filename = ":memory:") =>
  Effect.runPromise(program.pipe(Effect.provide(databaseLayer(filename, migrations)), Effect.provide(BunServices.layer)))

const task = (title: string, prerequisiteIds: readonly string[] = []): TaskInput => ({
  title,
  description: "",
  status: "todo",
  priority: "normal",
  tags: [],
  prerequisiteIds,
})

test("startup migrations can reopen a task database without changing saved data", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-db-test-"))
  try {
    const filename = join(folder, "tasks.sqlite")
    const saved = await withDatabase(Effect.gen(function*() {
      const db = yield* Database
      const first = yield* saveTask(db, task("Collect evidence"))
      const second = yield* saveTask(db, {
        ...task("Write report", [first.id, first.id]),
        description: "Summarize the findings.",
        priority: "high",
        tags: ["Research", "research", "Report"],
      })
      expect(second.prerequisiteIds).toEqual([first.id])
      expect(second.tags).toHaveLength(2)
      return [first, second]
    }), filename)

    const reloaded = await withDatabase(Effect.flatMap(Database, listTasks), filename)
    expect(reloaded).toHaveLength(2)
    expect(reloaded).toEqual(expect.arrayContaining(saved))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("invalid links roll back the whole edit", async () => {
  await withDatabase(Effect.gen(function*() {
    const db = yield* Database
    const first = yield* saveTask(db, task("Collect evidence"))
    const second = yield* saveTask(db, task("Review evidence", [first.id]))
    const third = yield* saveTask(db, task("Write report", [second.id]))

    const edit = { id: first.id, revision: first.revision }
    const cycle = yield* Effect.flip(saveTask(db, task("Changed", [third.id]), edit))
    expect(cycle).toBeInstanceOf(TaskConflict)
    expect(cycle).toMatchObject({ reason: "cycle" })

    const self = yield* Effect.flip(saveTask(db, task("Changed", [first.id]), edit))
    expect(self).toMatchObject({ reason: "cycle" })

    const missing = yield* Effect.flip(saveTask(db, task("Changed", [crypto.randomUUID()]), edit))
    expect(missing).toBeInstanceOf(InvalidPrerequisites)
    expect(yield* getTask(db, first.id)).toEqual(first)
  }))
})

test("concurrent edits cannot introduce a cycle or overwrite a newer revision", async () => {
  await withDatabase(Effect.gen(function*() {
    const db = yield* Database
    const a = yield* saveTask(db, task("A"))
    const b = yield* saveTask(db, task("B"))
    const save = (source: typeof a, prerequisiteId: string) => saveTask(db, task(source.title, [prerequisiteId]), source)
    const results = yield* Effect.all([save(a, b.id).pipe(Effect.result), save(b, a.id).pipe(Effect.result)], {
      concurrency: 2,
    })
    expect(results.filter((result) => result._tag === "Success")).toHaveLength(1)
    expect(results.find((result) => result._tag === "Failure")).toMatchObject({
      failure: { reason: "cycle" },
    })

    const tasks = yield* listTasks(db)
    const updated = tasks.find((entry) => entry.revision === 2)!
    const stale = yield* Effect.flip(saveTask(db, task("Stale update"), { id: updated.id, revision: 1 }))
    expect(stale).toMatchObject({ reason: "stale" })
    expect(yield* getTask(db, updated.id)).toEqual(updated)
  }))
})
