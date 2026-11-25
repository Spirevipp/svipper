import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Deferred, Effect, Fiber } from "effect"
import { join } from "node:path"

import { claimAgentRun, completeAgentRun, enqueueAgentRun, listAgentRuns } from "./agent-queue"
import { AgentRunManagedByImprove, ImprovementAlreadySubmitted } from "./api"
import { Database, databaseLayer } from "./db"
import { claimImprovement, enqueueImprovement, listImprovements } from "./improvements"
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
