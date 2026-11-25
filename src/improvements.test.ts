import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { claimAgentRun, completeAgentRun, enqueueAgentRun, listAgentRuns } from "./agent-queue"
import { AgentRunManagedByImprove, ImprovementAlreadySubmitted, ImprovementNotFailed, ImprovementNotFound } from "./api"
import { Database, databaseLayer } from "./db"
import { claimImprovement, enqueueImprovement, listImprovements, retryImprovement } from "./improvements"
import { processNextImprovement } from "./run-improvement"

const migrations = join(import.meta.dir, "..", "drizzle")

const withDatabase = <A, E>(program: Effect.Effect<A, E, Database>) =>
  Effect.runPromise(program.pipe(
    Effect.provide(databaseLayer(":memory:", migrations)),
    Effect.provide(BunServices.layer),
  ))

test("Improve submissions are idempotent and share the FIFO BUILD slot", async () => {
  await withDatabase(Effect.gen(function*() {
    const db = yield* Database
    const earlier = yield* enqueueAgentRun(db, "BUILD")
    const input = { requestId: crypto.randomUUID(), prompt: "Show dependency labels." }
    const request = yield* enqueueImprovement(db, input)
    expect(yield* enqueueImprovement(db, input)).toEqual(request)
    expect(yield* Effect.flip(enqueueImprovement(db, { ...input, prompt: "Another change" })))
      .toBeInstanceOf(ImprovementAlreadySubmitted)
    const later = yield* enqueueAgentRun(db, "BUILD")

    expect(yield* claimImprovement(db)).toBeNull()
    expect((yield* claimAgentRun(db, "BUILD"))?.id).toBe(earlier.id)
    expect(yield* claimImprovement(db)).toBeNull()
    yield* completeAgentRun(db, earlier.id)

    expect(yield* claimAgentRun(db, "BUILD")).toBeNull()
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const worker = yield* Effect.forkScoped(processNextImprovement(db, (run, recordSession) => Effect.gen(function*() {
      expect(run.prompt).toBe(input.prompt)
      yield* recordSession("ses_test")
      yield* Deferred.succeed(started, undefined)
      yield* Deferred.await(release)
      return { outcome: "succeeded", detail: "Added labels." }
    })))
    yield* Deferred.await(started)
    expect((yield* listImprovements(db))[0]).toMatchObject({ status: "running", sessionId: "ses_test" })
    expect(yield* Effect.flip(completeAgentRun(db, request.id))).toBeInstanceOf(AgentRunManagedByImprove)
    expect(yield* claimAgentRun(db, "BUILD")).toBeNull()
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(worker)).toBe(true)

    expect((yield* listImprovements(db))[0]).toMatchObject({
      status: "done", outcome: "succeeded", detail: "Added labels.",
    })
    expect((yield* claimAgentRun(db, "BUILD"))?.id).toBe(later.id)
  }).pipe(Effect.scoped))
})

test("a stopped Improve worker records interruption without rerunning the prompt", async () => {
  await withDatabase(Effect.gen(function*() {
    const db = yield* Database
    yield* enqueueImprovement(db, { requestId: crypto.randomUUID(), prompt: "Improve graph layout." })
    const started = yield* Deferred.make<void>()
    const worker = yield* Effect.forkScoped(processNextImprovement(
      db,
      () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
    ))
    yield* Deferred.await(started)
    yield* Fiber.interrupt(worker)

    expect((yield* listImprovements(db))[0]).toMatchObject({ status: "done", outcome: "interrupted" })
    expect((yield* listAgentRuns(db))[0]?.status).toBe("done")
    expect(yield* claimImprovement(db)).toBeNull()
  }).pipe(Effect.scoped))
})

test("retrying a failed run creates one new queue entry across connections", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-retry-test-"))
  try {
    const filename = join(folder, "queue.sqlite")
    await Effect.runPromise(Effect.gen(function*() {
      const first = Context.get(yield* Layer.build(databaseLayer(filename, migrations)), Database)
      const second = Context.get(yield* Layer.build(databaseLayer(filename, migrations)), Database)
      const original = yield* enqueueImprovement(first, {
        requestId: crypto.randomUUID(), prompt: "Improve dependency labels.",
      })
      expect(yield* Effect.flip(retryImprovement(first, original.id))).toBeInstanceOf(ImprovementNotFailed)
      expect(yield* Effect.flip(retryImprovement(first, original.id + 1))).toBeInstanceOf(ImprovementNotFound)
      yield* processNextImprovement(first, (_request, recordSession) => recordSession("ses_failed").pipe(
        Effect.as({ outcome: "failed", detail: "Model unavailable." }),
      ))
      const history = yield* listImprovements(first)
      const [retry, replay] = yield* Effect.all([
        retryImprovement(first, original.id),
        retryImprovement(second, original.id),
      ], { concurrency: 2 })

      expect(replay).toEqual(retry)
      expect(retry).toMatchObject({
        retryOf: original.id, prompt: original.prompt, status: "queued",
        outcome: null, detail: null, sessionId: null, finishedAt: null,
      })
      expect(retry.id).not.toBe(original.id)
      expect(retry.requestId).not.toBe(original.requestId)
      expect(yield* listImprovements(first)).toEqual([retry, ...history])
      expect(yield* listAgentRuns(first)).toHaveLength(2)

      yield* processNextImprovement(second, () => Effect.succeed({ outcome: "failed", detail: "Still unavailable." }))
      const next = yield* retryImprovement(first, retry.id)
      expect(next.retryOf).toBe(retry.id)
      expect(next.prompt).toBe(original.prompt)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
