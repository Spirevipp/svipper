import { BunServices } from "@effect/platform-bun"
import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { cp, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { ChatNotFound, InvalidPrerequisites, TaskConflict, TaskNotFound, type TaskInput } from "./api"
import { databaseLayer } from "./db"
import { TaskStore } from "./services"
import { taskStoreFor, taskStoreLayer } from "./task-store"

const migrations = join(import.meta.dir, "..", "drizzle")

const withDatabase = <A, E>(program: Effect.Effect<A, E, TaskStore>, filename = ":memory:", migrationsFolder = migrations) =>
  Effect.runPromise(program.pipe(Effect.provide(taskStoreLayer.pipe(
    Layer.provide(databaseLayer(filename, migrationsFolder)),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(BunServices.layer),
  ))))

const task = (title: string, prerequisiteIds: readonly string[] = []): TaskInput => ({
  title,
  description: "",
  status: "todo",
  priority: "normal",
  tags: [],
  prerequisiteIds,
})

test("startup migrations preserve existing tasks and allow new statuses", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-db-test-"))
  try {
    const filename = join(folder, "tasks.sqlite")
    const oldMigrations = join(folder, "migrations")
    const original = "20261124234123_tasks"
    await cp(join(migrations, original), join(oldMigrations, original), { recursive: true })
    await withDatabase(Effect.void, filename, oldMigrations)
    const first = crypto.randomUUID()
    const second = crypto.randomUUID()
    using db = new Database(filename)
    db.query("INSERT INTO tasks (id, title, status, created_at, updated_at) VALUES (?, ?, 'done', 1, 1)")
      .run(first, "Collect evidence")
    db.query("INSERT INTO tasks (id, title, description, priority, created_at, updated_at) VALUES (?, ?, ?, 'high', 2, 2)")
      .run(second, "Write report", "Summarize the findings.")
    db.query("INSERT INTO task_tags (task_id, tag) VALUES (?, 'Research'), (?, 'Report')").run(second, second)
    db.query("INSERT INTO task_dependencies (task_id, prerequisite_id) VALUES (?, ?)").run(second, first)

    const reloaded = await withDatabase(TaskStore.use((store) => store.list), filename)
    expect(reloaded).toMatchObject([
      { id: first, title: "Collect evidence", status: "done", sourceTaskId: null },
      { id: second, title: "Write report", description: "Summarize the findings.", status: "todo", priority: "high",
        tags: ["Report", "Research"], prerequisiteIds: [first], sourceTaskId: null },
    ])

    await withDatabase(Effect.gen(function*() {
      const store = yield* TaskStore
      const pending = yield* store.create({ ...task("Review report"), status: "pending" })
      expect((yield* store.get(pending.id)).status).toBe("pending")

      const blocked = yield* store.update({ ...pending, status: "blocked" }, pending)
      expect((yield* store.get(blocked.id)).status).toBe("blocked")

      const waiting = yield* store.update({ ...blocked, status: "waiting_on_input" }, blocked)
      expect((yield* store.get(waiting.id)).status).toBe("waiting_on_input")
    }), filename)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("invalid links roll back the whole edit", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* TaskStore
    const first = yield* store.create(task("Collect evidence"))
    const second = yield* store.create(task("Review evidence", [first.id]))
    const third = yield* store.create(task("Write report", [second.id]))

    const edit = { id: first.id, revision: first.revision }
    const cycle = yield* Effect.flip(store.update(task("Changed", [third.id]), edit))
    expect(cycle).toBeInstanceOf(TaskConflict)
    expect(cycle).toMatchObject({ reason: "cycle" })

    const self = yield* Effect.flip(store.update(task("Changed", [first.id]), edit))
    expect(self).toMatchObject({ reason: "cycle" })

    const missing = yield* Effect.flip(store.update(task("Changed", [crypto.randomUUID()]), edit))
    expect(missing).toBeInstanceOf(InvalidPrerequisites)
    expect(yield* store.get(first.id)).toEqual(first)
  }))
})

test("removing a task unlinks its dependents and preserves other tasks", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* TaskStore
    const first = yield* store.create(task("Collect evidence"))
    const target = yield* store.create({ ...task("Review evidence", [first.id]), tags: ["Research"] })
    const dependent = yield* store.create({ ...task("Write report", [first.id, target.id]), status: "blocked" })
    const revised = yield* store.update({ ...target, title: "Review new evidence" }, target)

    const stale = yield* Effect.flip(store.remove(target.id, target.revision))
    expect(stale).toMatchObject({ reason: "stale" })
    expect(yield* store.get(dependent.id)).toEqual(dependent)

    yield* store.remove(revised.id, revised.revision)
    expect(yield* Effect.flip(store.get(revised.id))).toBeInstanceOf(TaskNotFound)
    expect(yield* Effect.flip(store.remove(revised.id, revised.revision))).toBeInstanceOf(TaskNotFound)
    expect(yield* store.get(first.id)).toEqual(first)
    expect(yield* store.get(dependent.id)).toMatchObject({
      status: "blocked", revision: dependent.revision + 1, prerequisiteIds: [first.id],
    })
    expect(yield* Effect.flip(store.update(dependent, dependent))).toMatchObject({ reason: "stale" })
  }))
})

test("concurrent edits cannot introduce a cycle or overwrite a newer revision", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* TaskStore
    const a = yield* store.create(task("A"))
    const b = yield* store.create(task("B"))
    const save = (source: typeof a, prerequisiteId: string) => store.update(task(source.title, [prerequisiteId]), source)
    const results = yield* Effect.all([save(a, b.id).pipe(Effect.result), save(b, a.id).pipe(Effect.result)], {
      concurrency: 2,
    })
    expect(results.filter((result) => result._tag === "Success")).toHaveLength(1)
    expect(results.find((result) => result._tag === "Failure")).toMatchObject({
      failure: { reason: "cycle" },
    })

    const tasks = yield* store.list
    const updated = tasks.find((entry) => entry.revision === 2)!
    const stale = yield* Effect.flip(store.update(task("Stale update"), { id: updated.id, revision: 1 }))
    expect(stale).toMatchObject({ reason: "stale" })
    expect(yield* store.get(updated.id)).toEqual(updated)
  }))
})

test("thread creation and follow-up dependencies are atomic and safe to retry", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* TaskStore
    const model = { providerID: "fixture", id: "coder", variant: null }
    const rootInput = { requestId: crypto.randomUUID(), text: "Build a calendar\nKeep it accessible.", source: null, model }
    const { task: root } = yield* store.createThread(rootInput)
    expect(root.title).toBe("Build a calendar Keep it accessible.")
    expect((yield* store.taskChat(root.id)).model).toEqual(model)
    expect(yield* store.threadMessages(root.id)).toMatchObject([{ role: "user", text: rootInput.text }])

    const invalid = { requestId: crypto.randomUUID(), text: "Orphan", source: { id: crypto.randomUUID(), relation: "dependent" as const } }
    expect(yield* Effect.flip(store.createThread(invalid))).toBeInstanceOf(TaskNotFound)
    expect(yield* store.list).toHaveLength(1)

    const input = {
      requestId: crypto.randomUUID(), text: "Decide how to store events",
      source: { id: root.id, relation: "prerequisite" as const },
    }
    const created = yield* store.createThread(input)
    const { task: child, sourceTask: revised } = created
    expect(child.sourceTaskId).toBe(root.id)
    expect(revised).toMatchObject({ prerequisiteIds: [child.id], revision: root.revision + 1 })
    expect(yield* store.createThread(input)).toEqual(created)
    expect(yield* store.list).toHaveLength(2)
    expect(yield* store.threadMessages(child.id)).toHaveLength(1)

    const reply = { requestId: crypto.randomUUID(), text: "Use a date picker." }
    expect(yield* Effect.flip(store.sendThreadMessage(root.id, reply))).toMatchObject({ reason: "blocked" })
    yield* store.update({ ...child, status: "done" }, child)
    const sent = yield* store.sendThreadMessage(root.id, reply)
    expect(yield* store.sendThreadMessage(root.id, reply)).toEqual(sent)
    expect(yield* store.threadMessages(root.id)).toMatchObject([{ text: rootInput.text }, { text: reply.text }])

    const currentRoot = yield* store.get(root.id)
    const completeRoot = yield* store.update({ ...currentRoot, status: "done" }, currentRoot)
    expect(yield* store.sendThreadMessage(root.id, reply)).toEqual(sent)
    expect(yield* Effect.flip(store.sendThreadMessage(root.id, { ...reply, requestId: crypto.randomUUID() })))
      .toMatchObject({ reason: "complete" })
    yield* store.remove(root.id, completeRoot.revision)
    expect(yield* Effect.flip(store.threadMessages(root.id))).toBeInstanceOf(TaskNotFound)
    expect((yield* store.get(child.id)).sourceTaskId).toBeNull()
  }))
})

test("migrates original chats and snapshots only saved summaries from the same task", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-chats-test-"))
  try {
    const filename = join(folder, "tasks.sqlite")
    const oldMigrations = join(folder, "migrations")
    for (const migration of (await readdir(migrations)).filter((name) => name < "20261128195553_task_chat_collections")) {
      await cp(join(migrations, migration), join(oldMigrations, migration), { recursive: true })
    }
    await withDatabase(Effect.void, filename, oldMigrations)
    const id = crypto.randomUUID()
    const otherId = crypto.randomUUID()
    {
      using db = new Database(filename)
      const insertTask = db.query("INSERT INTO tasks (id, title, description, created_at, updated_at) VALUES (?, ?, ?, 1, 1)")
      insertTask.run(id, "Calendar", "Keep keyboard navigation accessible.")
      insertTask.run(otherId, "Other task", "")
      db.query("INSERT INTO thread_messages (id, task_id, request_id, role, text, created_at) VALUES (7, ?, ?, 'assistant', 'Original transcript', 2)")
        .run(id, crypto.randomUUID())
    }

    const original = await withDatabase(TaskStore.use((store) => store.taskChat(id)), filename)
    expect(original).toMatchObject({
      task: { id, status: "todo" }, turnState: null, model: null,
      chats: [{ id, createdAt: 1, title: null }], chatId: id,
      context: { description: "Keep keyboard navigation accessible.", summaries: [] },
      messages: [{ id: 7, role: "assistant", text: "Original transcript", createdAt: 2 }],
    })
    {
      using db = new Database(filename)
      const saveSummary = db.query("UPDATE task_chats SET summary = ? WHERE id = ?")
      saveSummary.run("Discussed accessible navigation.", id)
      saveSummary.run("Belongs to another task.", otherId)
      db.query("UPDATE task_chats SET title = ? WHERE id = ?").run("Navigation brief", id)
    }

    await withDatabase(Effect.gen(function*() {
      const store = yield* TaskStore
      const secondId = crypto.randomUUID()
      const second = yield* store.createTaskChat(id, secondId)
      expect(second.chats.map(({ title }) => title)).toEqual(["Navigation brief", null])
      expect(second.context).toEqual({
        description: "Keep keyboard navigation accessible.",
        summaries: [{ chatId: id, summary: "Discussed accessible navigation." }],
      })
      expect(second.messages).toEqual([])
      expect(yield* store.createTaskChat(id, secondId)).toEqual(second)
      expect(yield* Effect.flip(store.taskChat(otherId, secondId))).toBeInstanceOf(ChatNotFound)
      const initial = { requestId: crypto.randomUUID(), text: "Continue with focus management." }
      expect(yield* Effect.flip(store.sendTaskChatMessage(otherId, secondId, initial))).toBeInstanceOf(ChatNotFound)
      yield* store.sendTaskChatMessage(id, secondId, initial)
      expect((yield* store.taskChat(id)).messages).toMatchObject([{ text: initial.text }])
      expect(yield* store.threadMessages(id)).toEqual(original.messages)

      const current = yield* store.get(id)
      const updated = yield* store.update({ ...current, description: "Use calendar shortcuts." }, current)
      const third = yield* store.createTaskChat(id, crypto.randomUUID())
      expect(third.context).toEqual({ ...second.context, description: updated.description })
      expect((yield* store.taskChat(id, secondId)).context).toEqual(second.context)
      expect(third.chats.map((chat) => chat.id)).toEqual([id, secondId, third.chatId])
      const resumed = yield* store.sendThreadMessage(id, { requestId: crypto.randomUUID(), text: "Resume the original chat." })
      const activity = (yield* store.chatActivity).filter((chat) => chat.taskId === id)
      expect(activity.map((chat) => chat.id)).toEqual([id, secondId, third.chatId])
      expect(activity.map(({ title }) => title)).toEqual(["Navigation brief", null, null])
      expect(activity[0]!.lastActivityAt).toBe(resumed.createdAt)
      expect(activity[2]!.lastActivityAt).toBe(activity[2]!.createdAt)
      yield* store.remove(id, updated.revision)
    }), filename)

    using db = new Database(filename)
    expect(db.query("SELECT id FROM task_chats").all()).toEqual([{ id: otherId }])
    expect(db.query("SELECT id FROM thread_messages").all()).toEqual([])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("manual edits and completion without agents do not enqueue metadata", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const store = yield* TaskStore
    const record = yield* store.create(task("Manual"))
    const done = yield* store.update({ ...task("Edited"), status: "done" }, record)
    expect(done.title).toBe("Edited")
    expect(done.metadataPending).not.toBeTrue()
  }).pipe(
    Effect.provide(taskStoreFor(false).pipe(Layer.provide(databaseLayer(":memory:", migrations)))),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.provide(BunServices.layer),
  ))
})
