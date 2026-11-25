import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { agentQueueLayer } from "./agent-queue"
import {
  AgentRunManagedByImprove, ImprovementAlreadyQueued, ImprovementAlreadySubmitted, ImprovementNotFailed,
  ImprovementNotFound,
} from "./api"
import { databaseLayer } from "./db"
import { improvementStoreLayer } from "./improvements"
import { processNextImprovement } from "./run-improvement"
import { AgentQueue, ImprovementRunner, ImprovementStore } from "./services"

const migrations = join(import.meta.dir, "..", "drizzle")

const storesLayer = (filename: string) => Layer.merge(agentQueueLayer, improvementStoreLayer).pipe(
  Layer.provide(databaseLayer(filename, migrations)),
  Layer.provide(SecureRandom.layerWebCrypto),
)

const processWith = (run: ImprovementRunner["Service"]["run"]) =>
  processNextImprovement.pipe(Effect.provide(Layer.mock(ImprovementRunner, { run })))

const withDatabase = <A, E>(program: Effect.Effect<A, E, AgentQueue | ImprovementStore>) =>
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

test("identical prompts cannot queue concurrently and may be submitted again after completion", async () => {
  await withDatabase(Effect.gen(function*() {
    const store = yield* ImprovementStore
    const prompt = "Polish the graph actions."
    const first = yield* store.enqueue({ requestId: crypto.randomUUID(), prompt })
    const enqueueAgain = store.enqueue({ requestId: crypto.randomUUID(), prompt })
    expect(yield* Effect.flip(enqueueAgain)).toEqual(new ImprovementAlreadyQueued({ id: first.id }))
    expect((yield* store.claim)?.id).toBe(first.id)
    expect(yield* Effect.flip(enqueueAgain)).toEqual(new ImprovementAlreadyQueued({ id: first.id }))
    yield* store.finish(first.id, "failed", "Retry after updating settings.")
    const second = yield* enqueueAgain
    expect(second.id).not.toBe(first.id)
    expect(yield* Effect.flip(store.retry(first.id))).toEqual(new ImprovementAlreadyQueued({ id: second.id }))
    expect(yield* store.list).toHaveLength(2)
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
      })
      expect(yield* Effect.flip(first.retry(original.id))).toBeInstanceOf(ImprovementNotFailed)
      expect(yield* Effect.flip(first.retry(original.id + 1))).toBeInstanceOf(ImprovementNotFound)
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
