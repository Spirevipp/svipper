import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { join } from "node:path"

import { agentQueueLayer } from "./agent-queue"
import { ChatTurnStore, chatTurnStoreLayer } from "./chat-turn-store"
import { CompletionNotification } from "./completion-notification"
import { Database, databaseLayer } from "./db"
import { improvementStoreLayer } from "./improvements"
import { claimMetadata, finishMetadata, readMetadataInput } from "./metadata-store"
import { AgentQueue, ImprovementStore, TaskStore } from "./services"
import { taskStoreLayer } from "./task-store"

test("only new completion transitions send local notifications", async () => {
  const messages: string[] = []
  const stores = Layer.mergeAll(agentQueueLayer, chatTurnStoreLayer, improvementStoreLayer, taskStoreLayer).pipe(
    Layer.provideMerge(databaseLayer(":memory:", join(import.meta.dir, "..", "drizzle"))),
    Layer.provide(Layer.succeed(CompletionNotification, (message) => Effect.sync(() => { messages.push(message) }))),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(BunServices.layer),
  )
  await Effect.runPromise(Effect.gen(function*() {
    const tasks = yield* TaskStore
    const chats = yield* ChatTurnStore
    const improve = yield* ImprovementStore
    const queue = yield* AgentQueue
    const db = yield* Database
    const task = yield* tasks.create({
      title: "Local notification test", description: "", status: "todo", priority: "normal", tags: [], prerequisiteIds: [],
    })
    const sendChat = () => tasks.sendThreadMessage(task.id, { text: "Test prompt", requestId: crypto.randomUUID() })
    yield* sendChat()
    const answered = (yield* chats.claim)!
    yield* chats.finish(answered, { state: "answered", text: "Test reply" })
    yield* chats.finish(answered, { state: "answered" })

    yield* sendChat()
    const interrupted = (yield* chats.claim)!
    const current = yield* tasks.get(task.id)
    const completed = yield* tasks.update({ ...current, status: "done" }, current)
    yield* chats.finish(interrupted, { state: "answered" })
    yield* tasks.update(completed, completed)

    const improveInput = yield* improve.enqueue({ prompt: "Test Improve", requestId: crypto.randomUUID() })
    const job = (yield* claimMetadata(db, "improve"))!
    yield* finishMetadata(db, job, yield* readMetadataInput(db, job), { title: "Test Improve" })
    expect((yield* improve.claim)?.id).toBe(improveInput.id)
    expect(yield* improve.finish(improveInput.id, "failed", "Test failure")).toBe(true)
    expect(yield* improve.finish(improveInput.id, "failed", "Test failure")).toBe(false)
    const improveTask = (yield* improve.workspace).tasks[0]!
    yield* improve.changeTask(improveTask.id, { action: "complete", value: true })
    yield* improve.changeTask(improveTask.id, { action: "complete", value: true })

    const run = yield* queue.enqueue("DISCUSS")
    yield* queue.claim("DISCUSS")
    yield* queue.complete(run.id)
    yield* queue.complete(run.id)

    expect(messages).toEqual([
      "A task chat reply is ready.",
      "A task was marked complete.",
      "An Improve run needs attention.",
      "An Improve task was marked complete.",
      `Agent run #${run.id} finished.`,
    ])
  }).pipe(Effect.provide(stores)))
})
