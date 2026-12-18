import { and, asc, eq, exists, notExists, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect, Layer } from "effect"

import { AgentRunManagedByImprove, AgentRunNotFound, AgentRunNotRunning, type AgentRunKind } from "./api"
import { CompletionNotification } from "./completion-notification"
import { pendingMetadata } from "./metadata-store"
import { agentRuns, improvements, metadataJobs } from "./schema"
import { Database, mapStorageError } from "./db"
import { AgentQueue } from "./services"

export const agentRunPosition = sql`coalesce(${agentRuns.position}, ${agentRuns.id})`.mapWith(Number)
export const nextAgentRunPosition = sql`(select coalesce(max(${agentRunPosition}), 0) + 1 from ${agentRuns})`

const runFields = { id: agentRuns.id, kind: agentRuns.kind, status: agentRuns.status }

const externalOnly = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  notExists(db.select({ id: improvements.id }).from(improvements).where(eq(improvements.id, agentRuns.id)))

const listAgentRuns = (db: EffectSQLiteBunDatabase, includeImprove: boolean) =>
  db.select(runFields).from(agentRuns).where(includeImprove ? undefined : externalOnly(db)).orderBy(asc(agentRuns.id))

const enqueueAgentRun = Effect.fn("enqueueAgentRun")(function*(db: EffectSQLiteBunDatabase, kind: AgentRunKind) {
  const run = yield* db.insert(agentRuns).values({ kind, position: nextAgentRunPosition }).returning(runFields).get()
  if (run === undefined) return yield* Effect.die("Agent run insert did not return a row")
  return run
})

export const claimAgentRun = Effect.fn("claimAgentRun")(function*(
  db: Pick<EffectSQLiteBunDatabase, "select" | "update">,
  kind: AgentRunKind,
  owner: "external" | "improve" = "external",
  includeImprove = true,
) {
  const next = db.select({ id: agentRuns.id }).from(agentRuns)
    .where(and(eq(agentRuns.kind, kind), eq(agentRuns.status, "queued"), includeImprove ? undefined : externalOnly(db)))
    .orderBy(asc(agentRunPosition), asc(agentRuns.id)).limit(1)
  const buildSlotAvailable = kind === "BUILD" ? notExists(
    db.select({ id: agentRuns.id }).from(agentRuns)
      .where(and(eq(agentRuns.kind, "BUILD"), eq(agentRuns.status, "running"), includeImprove ? undefined : externalOnly(db))),
  ) : undefined
  const improveRequest = db.select({ id: improvements.id }).from(improvements)
    .where(eq(improvements.id, next))
  const owned = owner === "improve" ? exists(improveRequest) : notExists(improveRequest)
  const prepared = owner === "improve" ? notExists(pendingMetadata(db, eq(metadataJobs.improvementId, agentRuns.id))) : undefined

  // Selection, slot check, and status change happen under the same SQLite write lock.
  const run = yield* db.update(agentRuns).set({ status: "running" })
    .where(and(eq(agentRuns.id, next), buildSlotAvailable, owned, prepared)).returning(runFields).get()
  return run ?? null
})

const completeAgentRun = (db: EffectSQLiteBunDatabase, id: number, includeImprove: boolean) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* tx.select(runFields).from(agentRuns)
      .where(and(eq(agentRuns.id, id), includeImprove ? undefined : externalOnly(tx))).get()
    if (run === undefined) return yield* new AgentRunNotFound({ id })
    if (run.status === "queued") return yield* new AgentRunNotRunning({ id })
    if (run.status === "done") return { run, completed: false }
    const improvement = yield* tx.select({ id: improvements.id }).from(improvements)
      .where(eq(improvements.id, id)).get()
    if (improvement !== undefined) return yield* new AgentRunManagedByImprove({ id })

    yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, id))
    return { run: { ...run, status: "done" as const }, completed: true }
  }))

export const agentQueueFor = (includeImprove: boolean) => Layer.effect(AgentQueue, Effect.gen(function*() {
  const db = yield* Database
  const notify = yield* CompletionNotification
  return AgentQueue.of({
    list: mapStorageError(listAgentRuns(db, includeImprove)),
    enqueue: (kind) => mapStorageError(enqueueAgentRun(db, kind)),
    claim: (kind) => mapStorageError(claimAgentRun(db, kind, "external", includeImprove)),
    complete: (id) => mapStorageError(completeAgentRun(db, id, includeImprove)).pipe(
      Effect.tap(({ run, completed }) => completed ? notify(`Agent run #${run.id} finished.`) : Effect.void),
      Effect.map(({ run }) => run),
    ),
  })
}))

export const agentQueueLayer = agentQueueFor(true)
