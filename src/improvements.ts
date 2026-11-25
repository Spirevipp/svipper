import { and, desc, eq, getColumns } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Clock, Effect } from "effect"

import { claimAgentRun } from "./agent-queue"
import {
  ImprovementAlreadySubmitted, ImprovementNotFailed, ImprovementNotFound,
  type Improvement, type ImprovementInput, type ImprovementOutcome,
} from "./api"
import { agentRuns, improvements } from "./schema"

const readImprovements = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  db.select({ ...getColumns(improvements), status: agentRuns.status }).from(improvements)
    .innerJoin(agentRuns, eq(agentRuns.id, improvements.id))

export const listImprovements = (db: EffectSQLiteBunDatabase) =>
  readImprovements(db).orderBy(desc(improvements.id))

const insertImprovement = Effect.fn("insertImprovement")(function*(
  tx: Pick<EffectSQLiteBunDatabase, "insert">,
  input: ImprovementInput,
  retryOf: number | null = null,
) {
  const run = yield* tx.insert(agentRuns).values({ kind: "BUILD" }).returning().get()
  if (run === undefined) return yield* Effect.die("Improve queue insert did not return a row")
  const queuedAt = yield* Clock.currentTimeMillis
  const request = yield* tx.insert(improvements).values({ ...input, id: run.id, queuedAt, retryOf }).returning().get()
  if (request === undefined) return yield* Effect.die("Improve request insert did not return a row")
  return { ...request, status: run.status } satisfies Improvement
})

export const enqueueImprovement = (db: EffectSQLiteBunDatabase, input: ImprovementInput) =>
  db.transaction((tx) => Effect.gen(function*() {
    const existing = yield* readImprovements(tx).where(eq(improvements.requestId, input.requestId)).get()
    if (existing !== undefined) {
      if (existing.prompt !== input.prompt) return yield* new ImprovementAlreadySubmitted({})
      return existing
    }
    return yield* insertImprovement(tx, input)
  }))

export const retryImprovement = (db: EffectSQLiteBunDatabase, id: number) =>
  db.transaction((tx) => Effect.gen(function*() {
    const original = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (original === undefined) return yield* new ImprovementNotFound({ id })
    if (original.status !== "done" || original.outcome !== "failed") {
      return yield* new ImprovementNotFailed({ id })
    }
    const existing = yield* readImprovements(tx).where(eq(improvements.retryOf, id)).get()
    if (existing !== undefined) return existing

    const requestId = yield* Effect.sync(() => crypto.randomUUID())
    return yield* insertImprovement(tx, { requestId, prompt: original.prompt }, id)
  }))

export const claimImprovement = (db: EffectSQLiteBunDatabase) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* claimAgentRun(tx, "BUILD", "improve")
    if (run === null) return null
    const request = yield* readImprovements(tx).where(eq(improvements.id, run.id)).get()
    if (request === undefined) return yield* Effect.die("Claimed Improve request was missing")
    return request
  }))

export const recordImprovementSession = (db: EffectSQLiteBunDatabase, id: number, sessionId: string) =>
  db.update(improvements).set({ sessionId }).where(eq(improvements.id, id)).pipe(Effect.asVoid)

export const finishImprovement = (
  db: EffectSQLiteBunDatabase,
  id: number,
  outcome: ImprovementOutcome,
  detail: string,
) => db.transaction((tx) => Effect.gen(function*() {
  const finishedAt = yield* Clock.currentTimeMillis
  const request = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
  if (request?.status !== "running") return false
  yield* tx.update(improvements).set({ outcome, detail, finishedAt }).where(eq(improvements.id, id))
  yield* tx.update(agentRuns).set({ status: "done" })
    .where(and(eq(agentRuns.id, id), eq(agentRuns.status, "running")))
  return true
}))
