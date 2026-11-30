import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { Context, Effect, FileSystem, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { ChatMode } from "./api"
import { ChatTurnStore, chatTurnStoreLayer } from "./chat-turn-store"
import { prepareChatWorktree } from "./chat-worktree"
import { Database, databaseLayer } from "./db"
import { readExecutionSettings, saveExecutionSettings } from "./execution-settings"
import { improvementStoreLayer } from "./improvements"
import { claimMetadata, finishMetadata, readMetadataInput } from "./metadata-store"
import { threadMessages } from "./schema"
import { ImprovementStore, TaskStore } from "./services"
import { taskStoreLayer } from "./task-store"

const stores = (file: string) => Layer.mergeAll(chatTurnStoreLayer, taskStoreLayer, improvementStoreLayer).pipe(
  Layer.provideMerge(databaseLayer(file, join(import.meta.dir, "..", "drizzle"))),
  Layer.provide(SecureRandom.layerWebCrypto),
)
const taskInput = (title: string) => ({ title, description: "", priority: "normal", status: "todo", prerequisiteIds: [], tags: [] }) as const
const queueChat = (tasks: TaskStore["Service"], mode: ChatMode, text: string, override = false) => Effect.gen(function*() {
  const task = yield* tasks.create(taskInput(text))
  const message = yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text, mode, override })
  return { task, message }
})

test("task workers share task limits and shared-build exclusion, independently of Improve", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-task-queue-"))
  const file = join(folder, "tasks.sqlite")
  try {
    await Effect.runPromise(Effect.gen(function*() {
      const first = yield* Layer.build(stores(file))
      const second = yield* Layer.build(stores(file))
      const db = Context.get(first, Database)
      const tasks = Context.get(first, TaskStore)
      const queue = Context.get(first, ChatTurnStore)
      const otherQueue = Context.get(second, ChatTurnStore)
      const improve = Context.get(second, ImprovementStore)
      yield* saveExecutionSettings(db, { parallelLimit: 3, overrideIgnoresLimit: false })
      const one = yield* queueChat(tasks, "build", "Shared build one")
      const two = yield* queueChat(tasks, "build", "Shared build two")
      const discussion = yield* queueChat(tasks, "discussion", "Discussion one")
      const otherDiscussion = yield* queueChat(tasks, "discussion", "Discussion two")
      const worktree = yield* queueChat(tasks, "worktree", "Worktree build")
      const overrideTask = yield* tasks.create(taskInput("Override build"))
      const overrideInput = { requestId: crypto.randomUUID(), text: "Override build", override: false }
      const overridden = yield* tasks.sendThreadMessage(overrideTask.id, overrideInput)
      const later = yield* tasks.sendThreadMessage(one.task.id, { requestId: crypto.randomUUID(), text: "After my first message", override: true })
      expect((yield* tasks.chatActivity).find(({ id }) => id === one.task.id)).toMatchObject({
        mode: "build", queuedInputs: 2, running: false, queuePosition: one.message.id, queueOverride: false,
      })

      const claims = yield* Effect.all([queue.claim, otherQueue.claim, queue.claim, otherQueue.claim], { concurrency: 4 })
      expect(claims.map((turn) => turn?.id).toSorted()).toEqual([
        one.message.id, discussion.message.id, otherDiscussion.message.id, undefined,
      ].toSorted())
      const firstBuild = claims.find((turn) => turn?.id === one.message.id)!
      expect((yield* tasks.chatActivity).find(({ id }) => id === one.task.id)).toMatchObject({
        queuedInputs: 1, running: true, queuePosition: later.id, queueOverride: true,
      })
      expect(yield* queue.claim).toBeUndefined()

      const improvement = yield* improve.enqueue({ requestId: crypto.randomUUID(), prompt: "Independent Improve run" })
      const title = (yield* claimMetadata(db, "improve"))!
      yield* finishMetadata(db, title, yield* readMetadataInput(db, title), { title: "Independent run" })
      expect((yield* improve.claim)?.id).toBe(improvement.id)
      expect((yield* improve.list).map(({ id }) => id)).toEqual([improvement.id])

      expect(yield* Effect.flip(tasks.overrideQueuedBuild(one.task.id, one.task.id, firstBuild.id))).toMatchObject({ reason: "not_queued" })
      expect(yield* Effect.flip(tasks.overrideQueuedBuild(discussion.task.id, discussion.task.id, discussion.message.id)))
        .toMatchObject({ reason: "invalid_override" })
      expect(yield* Effect.flip(tasks.overrideQueuedBuild(one.task.id, one.task.id, overridden.id))).toMatchObject({ reason: "not_queued" })
      yield* tasks.overrideQueuedBuild(overrideTask.id, overrideTask.id, overridden.id)
      expect(yield* tasks.sendThreadMessage(overrideTask.id, overrideInput)).toEqual(overridden)
      expect((yield* tasks.chatActivity).find(({ id }) => id === overrideTask.id)).toMatchObject({ queueOverride: true, queuedInputs: 1 })
      expect(yield* queue.claim).toBeUndefined()
      yield* saveExecutionSettings(db, { parallelLimit: 3, overrideIgnoresLimit: true })
      const aboveLimit = (yield* otherQueue.claim)!
      expect(aboveLimit.id).toBe(overridden.id)
      yield* tasks.overrideQueuedBuild(overrideTask.id, overrideTask.id, overridden.id)
      expect(yield* queue.claim).toBeUndefined()
      yield* queue.finish(aboveLimit, { state: "answered" })
      yield* queue.finish(claims.find((turn) => turn?.id === discussion.message.id)!, { state: "answered" })
      expect((yield* otherQueue.claim)?.id).toBe(worktree.message.id)
      const runningTask = yield* tasks.get(one.task.id)
      // Blocking requests interruption while keeping the first writer's reservation and its queued input.
      const blocked = yield* tasks.update({ ...runningTask, status: "blocked" }, runningTask)
      expect(yield* queue.renew(firstBuild)).toBe(false)
      expect(yield* queue.claim).toBeUndefined()
      yield* queue.finish(firstBuild, { state: "interrupted" })
      expect((yield* queue.claim)?.id).toBe(two.message.id)
      yield* tasks.update({ ...blocked, status: "pending" }, blocked)
      expect((yield* otherQueue.claim)?.id).toBe(later.id)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("queued inputs and execution settings survive restart without replaying an interrupted turn", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-task-restart-"))
  const services = stores(join(folder, "tasks.sqlite"))
  const run = <A, E>(effect: Effect.Effect<A, E, TaskStore | ChatTurnStore | Database>) =>
    Effect.runPromise(effect.pipe(Effect.provide(services), Effect.provide(BunServices.layer)))
  try {
    const { task, first, second, third, steered } = await run(Effect.gen(function*() {
      const tasks = yield* TaskStore
      const queue = yield* ChatTurnStore
      const db = yield* Database
      yield* saveExecutionSettings(db, { parallelLimit: 1, overrideIgnoresLimit: false })
      const { task, message: first } = yield* queueChat(tasks, "discussion", "First message")
      const second = yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text: "Second message" })
      const third = yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text: "Third message" })
      const changedMode = yield* Effect.flip(tasks.sendThreadMessage(task.id, {
        requestId: crypto.randomUUID(), text: "Change execution mode", mode: "build",
      }))
      expect(changedMode).toMatchObject({ reason: "chat_mode_locked" })
      const owner = (yield* queue.claim)!
      expect(owner.id).toBe(first.id)
      const steered = yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text: "Interrupted steer", delivery: "steer" })
      expect((yield* queue.takeSteer(owner))?.id).toBe(steered.id)
      yield* db.update(threadMessages).set({ agentLeaseUntil: 1 }).where(eq(threadMessages.id, first.id))
      return { task, first, second, third, steered }
    }))
    await run(Effect.gen(function*() {
      const tasks = yield* TaskStore
      const queue = yield* ChatTurnStore
      expect((yield* readExecutionSettings(yield* Database)).parallelLimit).toBe(1)
      yield* queue.recover
      expect((yield* queue.abandonedInputs(task.id)).toSorted()).toEqual([first.id, steered.id].toSorted())
      const next = (yield* queue.claim)!
      expect(next.id).toBe(second.id)
      expect(yield* queue.claim).toBeUndefined()
      yield* queue.finish(next, { state: "answered", text: "Reply to the second message" })
      expect((yield* queue.claim)?.id).toBe(third.id)
      expect((yield* tasks.taskChat(task.id)).messages.map(({ id, text, turnState }) => [id, text, turnState])).toMatchObject([
        [first.id, first.text, "interrupted"], [steered.id, steered.text, "interrupted"], [second.id, second.text, "answered"],
        [expect.any(Number), "Reply to the second message", null], [third.id, third.text, "running"],
      ])
    }))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("chat queue changes preserve dispatch order and detach edited drafts safely", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const tasks = yield* TaskStore
    const queue = yield* ChatTurnStore
    const task = yield* tasks.create(taskInput("Queue changes"))
    const send = (text: string, override = false) => tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text, override })
    const first = yield* send("First")
    const second = yield* send("Second")
    const toEdit = yield* send("Return as a draft", true)
    const toDelete = yield* send("Remove altogether")
    const expected = [first.id, second.id, toEdit.id, toDelete.id]
    const order = [second.id, first.id, toEdit.id, toDelete.id]
    const change = (change: Parameters<typeof tasks.changeChatQueue>[2]) => tasks.changeChatQueue(task.id, task.id, change)
    yield* change({ action: "reorder", expected, order })
    expect((yield* change({ action: "reorder", expected, order })).conversation.messages.map(({ id }) => id)).toEqual(order)
    expect((yield* tasks.chatActivity)[0]).toMatchObject({ queuePosition: first.id, queueMessageId: second.id })
    expect(yield* Effect.flip(change({ action: "reorder", expected, order: expected }))).toMatchObject({ reason: "queue_changed" })

    const edit = { action: "edit", messageId: toEdit.id } as const
    expect((yield* change(edit)).draft).toEqual({ text: toEdit.text, override: true })
    expect((yield* change(edit)).draft).toEqual({ text: toEdit.text, override: true })
    expect((yield* change({ action: "delete", messageId: toDelete.id })).conversation.messages.map(({ id }) => id)).toEqual([second.id, first.id])
    const running = (yield* queue.claim)!
    expect(running.id).toBe(second.id)
    expect(yield* Effect.flip(change({ action: "delete", messageId: running.id }))).toMatchObject({ reason: "not_queued" })
    yield* queue.finish(running, { state: "answered", text: "Reply to second" })
    const next = (yield* queue.claim)!
    expect(next.id).toBe(first.id)
    yield* queue.finish(next, { state: "answered", text: "Reply to first" })
    expect((yield* tasks.taskChat(task.id)).messages.map(({ text }) => text)).toEqual(["Second", "Reply to second", "First", "Reply to first"])
  }).pipe(Effect.provide(stores(":memory:")), Effect.provide(BunServices.layer)))
})

test("worktree chats keep a separate branch and resume the same checkout", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "svipper-task-worktree-")))
  try {
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(["git", "-C", folder, ...args], { stdout: "pipe", stderr: "pipe" })
      expect(result.stderr.toString()).not.toContain("fatal:")
      expect(result.exitCode).toBe(0)
      return result.stdout.toString().trim()
    }
    git("init", "--quiet")
    await Bun.write(join(folder, "app", "README.md"), "Baseline")
    git("add", "app/README.md")
    git("-c", "user.name=Svipper Test", "-c", "user.email=test@example.test", "commit", "--quiet", "-m", "Baseline")
    await Effect.runPromise(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const state = join(folder, ".svipper")
      const project = join(folder, "app")
      const id = crypto.randomUUID()
      const first = (yield* prepareChatWorktree(project, state, id, null))!
      const second = (yield* prepareChatWorktree(project, state, crypto.randomUUID(), null))!
      expect(first).toStartWith(join(state, "worktrees") + "/")
      expect(second).not.toBe(first)
      yield* fs.writeFileString(join(first, "README.md"), "Isolated change")
      expect(yield* fs.readFileString(join(project, "README.md"))).toBe("Baseline")
      expect(yield* fs.readFileString(join(second, "README.md"))).toBe("Baseline")
      expect(yield* prepareChatWorktree(project, state, id, first)).toBe(first)
      expect(yield* prepareChatWorktree(project, state, id, null)).toBe(first)
      expect(git("branch", "--list", "svipper/chat-*").split("\n")).toHaveLength(2)
    }).pipe(Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
