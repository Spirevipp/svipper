import { test } from "bun:test"
import { Deferred, Effect, Fiber, Layer, Ref } from "effect"
import { TestClock } from "effect/testing"
import assert from "node:assert/strict"

import { ImprovementRunner, ImprovementStore } from "./services"
import { runWorker } from "./worker"

test("the worker polls the injected queue on the Effect clock", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const first = yield* Deferred.make<void>()
    const second = yield* Deferred.make<void>()
    const claims = yield* Ref.make(0)
    const stores = Layer.mock(ImprovementStore, {
      claim: Effect.gen(function*() {
        const count = yield* Ref.updateAndGet(claims, (count) => count + 1)
        yield* Deferred.succeed(count === 1 ? first : second, undefined)
        return null
      }),
    })
    const worker = yield* Effect.forkScoped(runWorker([], "/test").pipe(
      Effect.provide([stores, Layer.mock(ImprovementRunner, {})]),
    ))
    yield* Deferred.await(first)
    assert.equal(yield* Ref.get(claims), 1)
    yield* TestClock.adjust("1 second")
    yield* Deferred.await(second)
    assert.equal(yield* Ref.get(claims), 2)
    yield* Fiber.interrupt(worker)
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())))
})
