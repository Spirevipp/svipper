import { and, asc, eq, isNull, lte, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Stream } from "effect"

import type { ProviderTokenUsage, ChatUsage } from "./api"
import { Database, mapStorageError } from "./db"
import { tokenUsage, tokenUsageRuns, type UsageConnection } from "./schema"
import type { OpenCodeError, StorageError } from "./services"

type UsageRun = typeof tokenUsageRuns.$inferSelect
type Connections = UsageRun["connections"]
export type UsageMessage = ChatUsage["tokens"] & {
  readonly sessionId: string
  readonly messageId: string
  readonly providerId: string
  readonly modelId: string
  readonly recordedAt: number
}
export type ReadUsageMessages = (sessionId: string, from: number, until: number) => Stream.Stream<readonly UsageMessage[], OpenCodeError>

export class TokenUsageStore extends Context.Service<TokenUsageStore, {
  readonly begin: (sessionId: string, connections: Connections) => Effect.Effect<string, StorageError>
  readonly collect: (id: string, read: ReadUsageMessages) => Effect.Effect<void, StorageError | OpenCodeError>
  readonly recover: (read: ReadUsageMessages) => Effect.Effect<void, StorageError>
  readonly totals: Effect.Effect<ProviderTokenUsage, StorageError>
}>()("svipper/TokenUsageStore") {}

export const tokenUsageStoreLayer = Layer.effect(TokenUsageStore, Effect.gen(function*() {
  const db = yield* Database
  const collect = (id: string, read: ReadUsageMessages) => Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    // Seal the window before reading OpenCode so a retry uses the same boundaries.
    const run = yield* db.update(tokenUsageRuns).set({
      closedAt: sql`coalesce(${tokenUsageRuns.closedAt}, ${now + 1})`,
      retryAt: now + 60_000,
    }).where(eq(tokenUsageRuns.id, id)).returning().get()
    if (run?.closedAt == null) return
    const { closedAt } = run
    yield* read(run.sessionId, run.openedAt, closedAt).pipe(Stream.runForEach((page) => {
      const rows = page.filter(({ recordedAt }) => recordedAt >= run.openedAt && recordedAt < closedAt).map((message) => {
        const connection = Object.hasOwn(run.connections, message.providerId) ? run.connections[message.providerId] : undefined
        return {
          ...message, chatSessionId: run.sessionId, kind: connection?.kind ?? "unattributed" as const,
          accountId: connection?.accountId ?? null,
        }
      })
      return rows.length === 0 ? Effect.void : db.insert(tokenUsage).values(rows).onConflictDoNothing()
    }))
    yield* db.delete(tokenUsageRuns).where(eq(tokenUsageRuns.id, id))
  }).pipe(mapStorageError)

  const totals = Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    const day = 24 * 60 * 60 * 1000
    const total = sql`(${tokenUsage.input} + ${tokenUsage.output} + ${tokenUsage.reasoning} + ${tokenUsage.cacheRead} + ${tokenUsage.cacheWrite})`
    const since = (days: number) =>
      sql`sum(case when ${tokenUsage.recordedAt} >= ${now - days * day} then ${total} else 0 end)`.mapWith(Number)
    return yield* db.select({
      providerId: tokenUsage.providerId, kind: tokenUsage.kind,
      last7Days: since(7), last30Days: since(30), allTime: sql`sum(${total})`.mapWith(Number),
    }).from(tokenUsage).groupBy(tokenUsage.kind, tokenUsage.providerId).all()
  }).pipe(mapStorageError)

  return TokenUsageStore.of({
    begin: (sessionId, connections) => mapStorageError(db.transaction(() => Effect.gen(function*() {
      const openedAt = yield* Clock.currentTimeMillis
      const id = crypto.randomUUID()
      // An attempt left open by a crashed worker ends before the next prompt.
      yield* db.update(tokenUsageRuns).set({ closedAt: openedAt, retryAt: openedAt })
        .where(and(eq(tokenUsageRuns.sessionId, sessionId), isNull(tokenUsageRuns.closedAt)))
      // Both chat workers enforce a 30-minute run timeout.
      yield* db.insert(tokenUsageRuns).values({ id, sessionId, openedAt, retryAt: openedAt + 35 * 60_000, connections })
      return id
    }))),
    collect,
    recover: (read) => Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const pending = yield* db.select({ id: tokenUsageRuns.id, sessionId: tokenUsageRuns.sessionId }).from(tokenUsageRuns)
        .where(lte(tokenUsageRuns.retryAt, now)).orderBy(asc(tokenUsageRuns.retryAt)).limit(16).all()
      yield* Effect.forEach(pending, ({ id, sessionId }) => collect(id, read).pipe(
        Effect.timeout("10 seconds"),
        Effect.catch((error) => {
          const cause = error._tag === "OpenCodeError" ? error.cause : undefined
          const reason = typeof cause === "object" && cause !== null && "_tag" in cause && typeof cause._tag === "string"
            ? cause._tag : error._tag
          return Effect.logWarning("Could not reconcile OpenCode token usage").pipe(
            Effect.annotateLogs({ sessionId, reason }),
          )
        }),
      ), { discard: true, concurrency: 2 })
    }).pipe(mapStorageError),
    totals,
  })
}))
