import { and, asc, eq, isNull, lte, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Stream } from "effect"

import type { ApiTokenUsage, ChatUsage } from "./api"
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
  readonly apiTotals: Effect.Effect<ApiTokenUsage, StorageError>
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

  const apiTotals = Effect.gen(function*() {
    const since = (yield* Clock.currentTimeMillis) - 30 * 24 * 60 * 60 * 1000
    const total = sql`(${tokenUsage.input} + ${tokenUsage.output} + ${tokenUsage.reasoning} + ${tokenUsage.cacheRead} + ${tokenUsage.cacheWrite})`
    const rows = yield* db.select({
      providerId: tokenUsage.providerId, accountId: tokenUsage.accountId, modelId: tokenUsage.modelId,
      input: sql`sum(${tokenUsage.input})`.mapWith(Number), output: sql`sum(${tokenUsage.output})`.mapWith(Number),
      reasoning: sql`sum(${tokenUsage.reasoning})`.mapWith(Number), cacheRead: sql`sum(${tokenUsage.cacheRead})`.mapWith(Number),
      cacheWrite: sql`sum(${tokenUsage.cacheWrite})`.mapWith(Number),
      last30Days: sql`sum(case when ${tokenUsage.recordedAt} >= ${since} then ${total} else 0 end)`.mapWith(Number),
      chats: sql`count(distinct ${tokenUsage.chatSessionId})`.mapWith(Number),
    }).from(tokenUsage).where(eq(tokenUsage.kind, "api"))
      .groupBy(tokenUsage.providerId, tokenUsage.accountId, tokenUsage.modelId).all()
    return rows.map(({ providerId, accountId, modelId, last30Days, chats, ...tokens }) =>
      ({ providerId, accountId, modelId, last30Days, chats, tokens }))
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
      const pending = yield* db.select({ id: tokenUsageRuns.id }).from(tokenUsageRuns)
        .where(lte(tokenUsageRuns.retryAt, now)).orderBy(asc(tokenUsageRuns.retryAt)).limit(16).all()
      yield* Effect.forEach(pending, ({ id }) => collect(id, read).pipe(
        Effect.timeout("10 seconds"), Effect.catch(() => Effect.logWarning("Could not reconcile OpenCode token usage")),
      ), { discard: true, concurrency: 2 })
    }).pipe(mapStorageError),
    apiTotals,
  })
}))
