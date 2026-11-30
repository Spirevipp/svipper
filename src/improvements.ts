import { and, asc, desc, eq, getColumns, inArray, or, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Clock, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import { agentRunPosition, claimAgentRun, nextAgentRunPosition } from "./agent-queue"
import {
  ImprovementAlreadyQueued, ImprovementAlreadySubmitted, ImprovementNotFailed, ImprovementNotFound,
  ImprovementControlConflict, ImprovementOrderConflict, ProjectError, cancelledImprovementDetail,
  type Improvement, type ImprovementAction, type ImprovementInput, type ImprovementOrder, type ImprovementOutcome,
} from "./api"
import { agentRuns, improvements, metadataJobs } from "./schema"
import { Database, mapStorageError } from "./db"
import { queueMetadata, temporaryTitle } from "./metadata-store"
import { projectPermissionResource, type ResolveProject } from "./projects"
import { ImprovementStore } from "./services"

const readImprovements = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  db.select({
    ...getColumns(improvements), status: agentRuns.status, queuePosition: agentRunPosition,
    preparing: sql<boolean>`exists (select 1 from ${metadataJobs} where ${metadataJobs.improvementId} = ${improvements.id})`.mapWith(Boolean),
  }).from(improvements)
    .innerJoin(agentRuns, eq(agentRuns.id, improvements.id))

const listImprovements = (db: EffectSQLiteBunDatabase) =>
  readImprovements(db).orderBy(desc(improvements.id))

const requireDistinctPrompt = Effect.fn("requireDistinctPrompt")(function*(
  tx: Pick<EffectSQLiteBunDatabase, "select">,
  prompt: string,
) {
  const active = yield* readImprovements(tx)
    .where(and(eq(improvements.prompt, prompt),
      or(inArray(agentRuns.status, ["queued", "running"]), eq(improvements.outcome, "stopped"))))
    .orderBy(asc(improvements.id)).limit(1).get()
  if (active !== undefined) return yield* new ImprovementAlreadyQueued({ id: active.id })
})

const insertImprovement = Effect.fn("insertImprovement")(function*(
  tx: Pick<EffectSQLiteBunDatabase, "insert">,
  input: ImprovementInput,
  retryOf: number | null = null,
  title: string | null = null,
) {
  const run = yield* tx.insert(agentRuns).values({ kind: "BUILD", position: nextAgentRunPosition }).returning().get()
  if (run?.position == null) return yield* Effect.die("Improve queue insert did not return a position")
  const queuedAt = yield* Clock.currentTimeMillis
  const request = yield* tx.insert(improvements).values({
    ...input, id: run.id, queuedAt, retryOf, title: title ?? temporaryTitle(input.prompt, 110),
  }).returning().get()
  if (request === undefined) return yield* Effect.die("Improve request insert did not return a row")
  if (title === null) yield* queueMetadata(tx, { kind: "improve_title", improvementId: run.id })
  return { ...request, status: run.status, queuePosition: run.position, preparing: title === null } satisfies Improvement
})

const enqueueImprovement = (db: EffectSQLiteBunDatabase, input: ImprovementInput, resolveProject?: ResolveProject) =>
  db.transaction((tx) => Effect.gen(function*() {
    const existing = yield* readImprovements(tx).where(eq(improvements.requestId, input.requestId)).get()
    if (existing !== undefined) {
      if (existing.prompt !== input.prompt || existing.model?.providerID !== input.model?.providerID
        || existing.model?.id !== input.model?.id || existing.model?.variant !== input.model?.variant
        || existing.project?.name !== input.project?.name || existing.project?.directory !== input.project?.directory) {
        return yield* new ImprovementAlreadySubmitted({})
      }
      return existing
    }
    if (input.project !== undefined) {
      const selected = yield* (resolveProject?.(input.project.name) ?? Effect.succeed(null))
      if (selected?.directory !== input.project.directory) {
        return yield* new ProjectError({ message: "The project folder changed. Review the project again before queueing this request." })
      }
      if (projectPermissionResource(selected.directory) === null) {
        return yield* new ProjectError({ message: "Choose a project subfolder with a path OpenCode can grant access to." })
      }
    }
    yield* requireDistinctPrompt(tx, input.prompt)
    return yield* insertImprovement(tx, input)
  }))

const retryImprovement = (db: EffectSQLiteBunDatabase, id: number, newId: Effect.Effect<string>) =>
  db.transaction((tx) => Effect.gen(function*() {
    const original = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (original === undefined) return yield* new ImprovementNotFound({ id })
    if (original.status !== "done" || original.outcome !== "failed") {
      return yield* new ImprovementNotFailed({ id })
    }
    const existing = yield* readImprovements(tx).where(eq(improvements.retryOf, id)).get()
    if (existing !== undefined) return existing

    yield* requireDistinctPrompt(tx, original.prompt)
    const requestId = yield* newId
    return yield* insertImprovement(tx, {
      requestId, prompt: original.prompt, model: original.model, ...(original.project === null ? {} : { project: original.project }),
    }, id, original.title)
  }))

const claimImprovement = (db: EffectSQLiteBunDatabase) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* claimAgentRun(tx, "BUILD", "improve")
    if (run === null) return null
    const request = yield* readImprovements(tx).where(eq(improvements.id, run.id)).get()
    if (request === undefined) return yield* Effect.die("Claimed Improve request was missing")
    return request
  }))

const recordImprovementSession = (db: EffectSQLiteBunDatabase, id: number, sessionId: string) =>
  db.update(improvements).set({ sessionId }).where(eq(improvements.id, id)).pipe(Effect.asVoid)

const readControl = (db: EffectSQLiteBunDatabase, id: number) =>
  db.select({ control: improvements.control }).from(improvements).where(eq(improvements.id, id)).get().pipe(
    Effect.map((row) => row?.control ?? null),
  )

const controlImprovement = (db: EffectSQLiteBunDatabase, id: number, action: ImprovementAction) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (run === undefined) return yield* new ImprovementNotFound({ id })
    const stopped = run.status === "done" && run.outcome === "stopped"
    if (action === "start" && stopped) {
      const resumed = yield* tx.update(agentRuns).set({ status: "queued", position: nextAgentRunPosition })
        .where(eq(agentRuns.id, id)).returning({ position: agentRuns.position }).get()
      if (resumed?.position == null) return yield* Effect.die("Restart did not assign a queue position")
      const reset = { control: null, outcome: null, detail: null, finishedAt: null }
      yield* tx.update(improvements).set(reset).where(eq(improvements.id, id))
      return { ...run, ...reset, status: "queued", queuePosition: resumed.position } satisfies Improvement
    }
    if (action === "cancel" && (run.status === "queued" || stopped)) {
      const finishedAt = yield* Clock.currentTimeMillis
      const result = {
        control: null, outcome: "cancelled",
        detail: stopped || run.sessionId !== null ? cancelledImprovementDetail : "Cancelled while queued.",
        finishedAt,
      } as const
      yield* tx.update(improvements).set(result).where(eq(improvements.id, id))
      yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, id))
      yield* tx.delete(metadataJobs).where(eq(metadataJobs.improvementId, id))
      return { ...run, ...result, status: "done", preparing: false } satisfies Improvement
    }
    if (run.status === "running" && action !== "start" && (run.control !== "cancel" || action === "cancel")) {
      yield* tx.update(improvements).set({ control: action }).where(eq(improvements.id, id))
      return { ...run, control: action }
    }
    return yield* new ImprovementControlConflict({ id })
  }))

const reorderImprovements = (db: EffectSQLiteBunDatabase, { expected, order }: ImprovementOrder) =>
  db.transaction((tx) => Effect.gen(function*() {
    const queued = yield* readImprovements(tx).where(eq(agentRuns.status, "queued"))
      .orderBy(asc(agentRunPosition), asc(improvements.id))
    const byId = new Map(queued.map((run) => [run.id, run]))
    if (queued.length !== expected.length || queued.some((run, index) => run.id !== expected[index])
        || order.length !== queued.length || new Set(order).size !== queued.length
        || order.some((id) => !byId.has(id))) {
      return yield* new ImprovementOrderConflict({})
    }

    // Reassign only the queued Improve slots in the shared BUILD queue.
    const reordered: Improvement[] = []
    for (const [index, id] of order.entries()) {
      const run = byId.get(id)!
      const queuePosition = queued[index]!.queuePosition
      if (queuePosition !== run.queuePosition) {
        yield* tx.update(agentRuns).set({ position: queuePosition }).where(eq(agentRuns.id, id))
      }
      reordered.push({ ...run, queuePosition })
    }
    return reordered
  }))

const finishImprovement = (
  db: EffectSQLiteBunDatabase,
  id: number,
  outcome: ImprovementOutcome,
  detail: string,
) => db.transaction((tx) => Effect.gen(function*() {
  const finishedAt = yield* Clock.currentTimeMillis
  const request = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
  if (request?.status !== "running") return false
  const result = outcome === "stopped" && request.control === "cancel"
    ? { outcome: "cancelled", detail: cancelledImprovementDetail } as const
    : { outcome, detail }
  yield* tx.update(improvements).set({ ...result, finishedAt, control: null }).where(eq(improvements.id, id))
  yield* tx.update(agentRuns).set({ status: "done" })
    .where(and(eq(agentRuns.id, id), eq(agentRuns.status, "running")))
  return true
}))

export const improvementStoreLayer = Layer.effect(ImprovementStore, Effect.gen(function*() {
  const db = yield* Database
  const random = yield* SecureRandom.SecureRandom
  const newId = random.uuidV4()
  return ImprovementStore.of({
    list: mapStorageError(listImprovements(db)),
    enqueue: (input, resolveProject) => mapStorageError(enqueueImprovement(db, input, resolveProject)),
    retry: (id) => mapStorageError(retryImprovement(db, id, newId)),
    control: (id, action) => mapStorageError(controlImprovement(db, id, action)),
    readControl: (id) => mapStorageError(readControl(db, id)),
    reorder: (order) => mapStorageError(reorderImprovements(db, order)),
    claim: mapStorageError(claimImprovement(db)),
    recordSession: (id, sessionId) => mapStorageError(recordImprovementSession(db, id, sessionId)),
    finish: (id, outcome, detail) => mapStorageError(finishImprovement(db, id, outcome, detail)),
  })
}))
