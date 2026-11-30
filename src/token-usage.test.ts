import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Database, databaseLayer } from "./db"
import { tokenUsage } from "./schema"
import { OpenCodeError } from "./services"
import { TokenUsageStore, tokenUsageStoreLayer, type UsageMessage } from "./token-usage"

test("token usage survives a restart, recovers partial writes, and preserves billing attribution across a resumed chat", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-token-usage-"))
  const database = databaseLayer(join(folder, "svipper.sqlite"), join(import.meta.dir, "..", "drizzle"))
  const stores = tokenUsageStoreLayer.pipe(Layer.provideMerge(database), Layer.provide(BunServices.layer))
  const step = (messageId: string, modelId: string, recordedAt: number, sessionId = "chat"): UsageMessage => ({
    sessionId, messageId, modelId, providerId: "openai", recordedAt,
    input: 2, output: 3, reasoning: 5, cacheRead: 7, cacheWrite: 11,
  })
  const first = step("first", "model-a", 150)
  const child = step("child", "model-b", 175, "subagent")
  const later = step("later", "model-a", 250)
  const historical = step("old", "model-a", 99)
  const read = () => Stream.fromIterable([[later, child, first, historical]])
  try {
    await Effect.runPromise(Effect.gen(function*() {
      yield* TestClock.adjust("100 millis")
      const earlierRun = yield* Effect.gen(function*() {
        const store = yield* TokenUsageStore
        const id = yield* store.begin("chat", { openai: { kind: "api", accountId: "key-a" } })
        yield* TestClock.adjust("100 millis")
        // Retry after a partial scan. The first page was already committed.
        yield* store.collect(id, () => Stream.concat(Stream.succeed([first]), Stream.fail(new OpenCodeError({ cause: "fixture" }))))
          .pipe(Effect.flip)
        return id
      }).pipe(Effect.provide(stores))

      yield* Effect.gen(function*() {
        const store = yield* TokenUsageStore
        yield* TestClock.adjust("25 millis")
        const resumed = yield* store.begin("chat", { openai: { kind: "subscription", accountId: "plan-a" } })
        yield* TestClock.adjust("75 millis")
        yield* store.collect(resumed, read)
        yield* TestClock.adjust("1 minute")
        yield* store.recover(read)
        yield* store.collect(earlierRun, read)

        const rows = (yield* store.apiTotals).toSorted((a, b) => a.modelId.localeCompare(b.modelId))
        expect(rows).toEqual([first, child].map(({ modelId, input, output, reasoning, cacheRead, cacheWrite }) => ({
          providerId: "openai", accountId: "key-a", modelId, chats: 1, last30Days: 28,
          tokens: { input, output, reasoning, cacheRead, cacheWrite },
        })))
        const db = yield* Database
        const ledger = yield* db.select().from(tokenUsage).all()
        expect(ledger).toHaveLength(3)
        expect(ledger.find(({ messageId }) => messageId === "later")).toMatchObject({ kind: "subscription", accountId: "plan-a" })

        yield* TestClock.adjust("31 days")
        expect((yield* store.apiTotals).map(({ last30Days }) => last30Days)).toEqual([0, 0])
      }).pipe(Effect.provide(stores))
    }).pipe(Effect.provide(TestClock.layer())))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
