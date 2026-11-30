import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { agentQueueLayer } from "./agent-queue"
import {
  AgentRunManagedByImprove, ImprovementAlreadySubmitted, ImprovementControlConflict,
  ImprovementNotFailed, ImprovementNotFound, ImprovementOrderConflict,
} from "./api"
import { Database, databaseLayer } from "./db"
import { improvementStoreLayer } from "./improvements"
import { claimMetadata, finishMetadata, readMetadataInput } from "./metadata-store"
import { processNextImprovement } from "./run-improvement"
import { AgentQueue, ImprovementRunner, ImprovementStore } from "./services"

const migrations = join(import.meta.dir, "..", "drizzle")

const storesLayer = (filename: string) => Layer.merge(agentQueueLayer, improvementStoreLayer).pipe(
  Layer.provideMerge(databaseLayer(filename, migrations)),
  Layer.provide(SecureRandom.layerWebCrypto),
)

const prepareQueuedTitles = Effect.gen(function*() {
  const db = yield* Database
  for (;;) {
    const job = yield* claimMetadata(db, "improve")
    if (job === undefined) return
    const input = yield* readMetadataInput(db, job)
    yield* finishMetadata(db, job, input, { title: "Prepared Improve title" })
  }
})

const processWith = (run: ImprovementRunner["Service"]["run"]) =>
  processNextImprovement.pipe(Effect.provide(Layer.mock(ImprovementRunner, { run })))

const withDatabase = <A, E>(program: Effect.Effect<A, E, AgentQueue | ImprovementStore | Database>) =>
  Effect.runPromise(program.pipe(
    Effect.provide(storesLayer(":memory:")),
    Effect.provide(BunServices.layer),
  ))

test("Improve submissions are idempotent and share the FIFO BUILD slot", async () => {
  await withDatabase(Effect.gen(function*() {
    const queue = yield* AgentQueue
    const store = yield* ImprovementStore
    const earlier = yield* queue.enqueue("BUILD")
    const input = { requestId: crypto.randomUUID(), prompt: "Show dependency labels." }
    const request = yield* store.enqueue(input)
    expect(yield* store.enqueue(input)).toEqual(request)
    expect(yield* Effect.flip(store.enqueue({ ...input, prompt: "Another change" })))
      .toBeInstanceOf(ImprovementAlreadySubmitted)
    const later = yield* queue.enqueue("BUILD")

    expect(yield* store.claim).toBeNull()
    expect((yield* queue.claim("BUILD"))?.id).toBe(earlier.id)
    expect(yield* store.claim).toBeNull()
    yield* queue.complete(earlier.id)

    expect(yield* queue.claim("BUILD")).toBeNull()
    expect(yield* store.claim).toBeNull()
    yield* prepareQueuedTitles
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const worker = yield* Effect.forkScoped(processWith((run, recordSession) => Effect.gen(function*() {
      expect(run.prompt).toBe(input.prompt)
      yield* recordSession("ses_test")
      yield* Deferred.succeed(started, undefined)
      yield* Deferred.await(release)
      return { outcome: "succeeded", detail: "Added labels." }
    })))
    yield* Deferred.await(started)
    expect((yield* store.list)[0]).toMatchObject({ status: "running", sessionId: "ses_test" })
    expect(yield* Effect.flip(queue.complete(request.id))).toBeInstanceOf(AgentRunManagedByImprove)
    expect(yield* queue.claim("BUILD")).toBeNull()
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(worker)).toBe(true)

    expect((yield* store.list)[0]).toMatchObject({
      status: "done", outcome: "succeeded", detail: "Added labels.",
    })
    expect((yield* queue.claim("BUILD"))?.id).toBe(later.id)
  }).pipe(Effect.scoped))
})

test("a stopped Improve worker records interruption without rerunning the prompt", async () => {
  await withDatabase(Effect.gen(function*() {
    const queue = yield* AgentQueue
    const store = yield* ImprovementStore
    yield* store.enqueue({ requestId: crypto.randomUUID(), prompt: "Improve graph layout." })
    yield* prepareQueuedTitles
    const started = yield* Deferred.make<void>()
    const worker = yield* Effect.forkScoped(processWith(
      () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
    ))
    yield* Deferred.await(started)
    yield* Fiber.interrupt(worker)

    expect((yield* store.list)[0]).toMatchObject({ status: "done", outcome: "interrupted" })
    expect((yield* queue.list)[0]?.status).toBe("done")
    expect(yield* store.claim).toBeNull()
  }).pipe(Effect.scoped))
})

test("identical prompts can queue independently and a retry joins the end of the queue", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* ImprovementStore
    const prompt = "Polish the graph actions."
    const enqueue = () => store.enqueue({ requestId: crypto.randomUUID(), prompt })
    const first = yield* enqueue()
    const second = yield* enqueue()
    expect(second.queuePosition).toBeGreaterThan(first.queuePosition)
    yield* prepareQueuedTitles
    expect((yield* store.claim)?.id).toBe(first.id)
    const third = yield* enqueue()
    expect(yield* store.claim).toBeNull()
    yield* store.finish(first.id, "failed", "Retry after updating settings.")
    const retry = yield* store.retry(first.id)
    expect(retry).toMatchObject({ prompt, retryOf: first.id, status: "queued" })
    yield* prepareQueuedTitles
    for (const run of [second, third, retry]) {
      expect((yield* store.claim)?.id).toBe(run.id)
      yield* store.finish(run.id, "succeeded", "Done")
    }
    expect(yield* store.list).toHaveLength(4)
  }))
})

test("retrying a failed run creates one new queue entry across connections", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-retry-test-"))
  try {
    const filename = join(folder, "queue.sqlite")
    await Effect.runPromise(Effect.gen(function*() {
      const firstContext = yield* Layer.build(storesLayer(filename))
      const first = Context.get(firstContext, ImprovementStore)
      const queue = Context.get(firstContext, AgentQueue)
      const second = Context.get(yield* Layer.build(storesLayer(filename)), ImprovementStore)
      const original = yield* first.enqueue({
        requestId: crypto.randomUUID(), prompt: "Improve dependency labels.",
        model: { providerID: "fixture", id: "coder", variant: "high" },
      })
      expect(yield* Effect.flip(first.retry(original.id))).toBeInstanceOf(ImprovementNotFailed)
      expect(yield* Effect.flip(first.retry(original.id + 1))).toBeInstanceOf(ImprovementNotFound)
      yield* prepareQueuedTitles.pipe(Effect.provideService(Database, Context.get(firstContext, Database)))
      yield* processWith((_request, recordSession) => recordSession("ses_failed").pipe(
        Effect.as({ outcome: "failed", detail: "Model unavailable." }),
      )).pipe(Effect.provideService(ImprovementStore, first))
      const history = yield* first.list
      const [retry, replay] = yield* Effect.all([
        first.retry(original.id),
        second.retry(original.id),
      ], { concurrency: 2 })

      expect(replay).toEqual(retry)
      expect(retry).toMatchObject({
        retryOf: original.id, prompt: original.prompt, status: "queued",
        model: original.model,
        outcome: null, detail: null, sessionId: null, finishedAt: null,
      })
      expect(retry.id).not.toBe(original.id)
      expect(retry.requestId).not.toBe(original.requestId)
      expect(yield* first.list).toEqual([retry, ...history])
      expect(yield* queue.list).toHaveLength(2)

      yield* processWith(() => Effect.succeed({ outcome: "failed", detail: "Still unavailable." })).pipe(
        Effect.provideService(ImprovementStore, second),
      )
      const next = yield* first.retry(retry.id)
      expect(next.retryOf).toBe(retry.id)
      expect(next.prompt).toBe(original.prompt)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a persisted reorder changes Improve claim order while keeping external BUILD slots", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-order-test-"))
  try {
    const filename = join(folder, "queue.sqlite")
    await Effect.runPromise(Effect.gen(function*() {
      const first = yield* Layer.build(storesLayer(filename))
      const store = Context.get(first, ImprovementStore)
      const queue = Context.get(first, AgentQueue)
      const a = yield* store.enqueue({ requestId: crypto.randomUUID(), prompt: "First change" })
      const external = yield* queue.enqueue("BUILD")
      const b = yield* store.enqueue({ requestId: crypto.randomUUID(), prompt: "Second change" })
      const expected = [a.id, b.id]
      const order = [b.id, a.id]
      expect(yield* Effect.flip(store.reorder({ expected, order: [b.id, b.id] })))
        .toBeInstanceOf(ImprovementOrderConflict)
      expect((yield* store.reorder({ expected, order })).map((run) => run.id)).toEqual(order)
      expect(yield* Effect.flip(store.reorder({ expected, order }))).toBeInstanceOf(ImprovementOrderConflict)

      yield* prepareQueuedTitles.pipe(Effect.provideService(Database, Context.get(first, Database)))
      const worker = Context.get(yield* Layer.build(storesLayer(filename)), ImprovementStore)
      expect((yield* worker.claim)?.id).toBe(b.id)
      expect(yield* Effect.flip(store.reorder({ expected: order, order: expected })))
        .toBeInstanceOf(ImprovementOrderConflict)
      yield* worker.finish(b.id, "succeeded", "Done")
      expect(yield* worker.claim).toBeNull()
      expect((yield* queue.claim("BUILD"))?.id).toBe(external.id)
      yield* queue.complete(external.id)
      expect((yield* worker.claim)?.id).toBe(a.id)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("stop preserves the session and releases the slot only after the worker finishes stopping", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* ImprovementStore
    const input = (prompt: string) => ({ requestId: crypto.randomUUID(), prompt })
    const first = yield* store.enqueue(input("Resume this change"))
    const next = yield* store.enqueue(input("Another change"))
    yield* prepareQueuedTitles
    expect((yield* store.claim)?.id).toBe(first.id)
    yield* store.recordSession(first.id, "session-existing")
    expect(yield* store.control(first.id, "stop")).toMatchObject({ status: "running", control: "stop" })
    expect(yield* store.readControl(first.id)).toBe("stop")
    expect(yield* store.claim).toBeNull()
    expect(yield* Effect.flip(store.control(first.id, "start"))).toBeInstanceOf(ImprovementControlConflict)
    yield* store.finish(first.id, "stopped", "Paused")
    const samePrompt = yield* store.enqueue(input(first.prompt))
    expect(samePrompt).toMatchObject({ status: "queued", prompt: first.prompt })
    yield* prepareQueuedTitles

    const resumed = yield* store.control(first.id, "start")
    expect(resumed.queuePosition).toBeGreaterThan(samePrompt.queuePosition)
    expect(resumed).toMatchObject({ status: "queued", outcome: null, control: null, sessionId: "session-existing" })
    expect((yield* store.claim)?.id).toBe(next.id)
    yield* store.finish(next.id, "succeeded", "Done")
    expect((yield* store.claim)?.id).toBe(samePrompt.id)
    yield* store.finish(samePrompt.id, "succeeded", "Done")
    expect((yield* store.claim)?.sessionId).toBe("session-existing")
  }))
})

test("cancel removes queued jobs and takes precedence over a pending stop", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* ImprovementStore
    const running = yield* store.enqueue({ requestId: crypto.randomUUID(), prompt: "Running change" })
    const queued = yield* store.enqueue({ requestId: crypto.randomUUID(), prompt: "Queued change" })
    const cancelled = { status: "done", outcome: "cancelled", control: null } as const
    expect(yield* store.control(queued.id, "cancel")).toMatchObject(cancelled)
    yield* prepareQueuedTitles
    expect((yield* store.claim)?.id).toBe(running.id)
    yield* store.control(running.id, "stop")
    expect(yield* store.control(running.id, "cancel")).toMatchObject({ status: "running", control: "cancel" })
    expect(yield* Effect.flip(store.control(running.id, "stop"))).toBeInstanceOf(ImprovementControlConflict)
    yield* store.finish(running.id, "stopped", "Paused")
    expect((yield* store.list).find((run) => run.id === running.id)).toMatchObject(cancelled)
    expect(yield* Effect.flip(store.control(running.id, "start"))).toBeInstanceOf(ImprovementControlConflict)
    expect(yield* store.claim).toBeNull()
  }))
})

test("Improve pins a reviewed project folder and rejects a changed mapping", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* ImprovementStore
    const project = { name: "Product", directory: join(import.meta.dir, "..") }
    const input = { requestId: crypto.randomUUID(), prompt: "Prepare the project integration", project }
    const changed = { ...project, directory: join(project.directory, "different") }

    expect(yield* Effect.flip(store.enqueue(input, () => Effect.succeed(changed)))).toMatchObject({
      _tag: "ProjectError", message: "The project folder changed. Review the project again before queueing this request.",
    })
    expect(yield* store.list).toHaveLength(0)
    const accepted = yield* store.enqueue(input, () => Effect.succeed(project))
    expect((yield* store.enqueue(input, () => Effect.succeed(changed))).project).toEqual(project)
    expect(yield* Effect.flip(store.enqueue({ ...input, project: changed }, () => Effect.succeed(changed))))
      .toBeInstanceOf(ImprovementAlreadySubmitted)
    yield* prepareQueuedTitles
    expect((yield* store.claim)?.project).toEqual(project)
    yield* store.finish(accepted.id, "failed", "Retry fixture")
    expect((yield* store.retry(accepted.id)).project).toEqual(project)
  }))
})
