import { and, asc, eq, notExists } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect } from "effect"

import { AgentRunNotFound, AgentRunNotRunning, type AgentRunKind } from "./api"
import { agentRuns } from "./schema"

export const listAgentRuns = (db: EffectSQLiteBunDatabase) =>
  db.select().from(agentRuns).orderBy(asc(agentRuns.id))

export const enqueueAgentRun = Effect.fn("enqueueAgentRun")(function*(db: EffectSQLiteBunDatabase, kind: AgentRunKind) {
  const run = yield* db.insert(agentRuns).values({ kind }).returning().get()
  if (run === undefined) return yield* Effect.die("Agent run insert did not return a row")
  return run
})

export const claimAgentRun = Effect.fn("claimAgentRun")(function*(db: EffectSQLiteBunDatabase, kind: AgentRunKind) {
  const next = db.select({ id: agentRuns.id }).from(agentRuns)
    .where(and(eq(agentRuns.kind, kind), eq(agentRuns.status, "queued")))
    .orderBy(asc(agentRuns.id)).limit(1)
  const buildSlotAvailable = kind === "BUILD" ? notExists(
    db.select({ id: agentRuns.id }).from(agentRuns)
      .where(and(eq(agentRuns.kind, "BUILD"), eq(agentRuns.status, "running"))),
  ) : undefined

  // Selection, slot check, and status change happen under the same SQLite write lock.
  const run = yield* db.update(agentRuns).set({ status: "running" })
    .where(and(eq(agentRuns.id, next), buildSlotAvailable)).returning().get()
  return run ?? null
})

export const completeAgentRun = (db: EffectSQLiteBunDatabase, id: number) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* tx.select().from(agentRuns).where(eq(agentRuns.id, id)).get()
    if (run === undefined) return yield* new AgentRunNotFound({ id })
    if (run.status === "queued") return yield* new AgentRunNotRunning({ id })
    if (run.status === "done") return run

    yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, id))
    return { ...run, status: "done" as const }
  }))
