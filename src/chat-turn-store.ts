import { and, asc, eq, exists, inArray, isNull, lte, notExists, or, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { alias } from "drizzle-orm/sqlite-core"
import { Clock, Context, Effect, Layer } from "effect"

import { ThreadTextLimit, type ChatContext, type ChatTurnState, type OpenCodeModel, type ProjectTarget, type TaskHandoff, type ThreadMessage } from "./api"
import { Database, mapStorageError } from "./db"
import { pendingHandoffs, pendingMetadata, readHandoffs } from "./metadata-store"
import { metadataJobs, taskChats, taskDependencies, tasks, threadMessages } from "./schema"
import type { StorageError } from "./services"

type Reader = Pick<EffectSQLiteBunDatabase, "select">
export const activeChatTurnStates = ["queued", "running"] as const
const leaseDuration = 8_000

export type ChatTurn = {
  readonly id: number
  readonly taskId: string
  readonly title: string
  readonly chatId: string
  readonly sessionId: string | null
  readonly context: ChatContext
  readonly handoffs: readonly TaskHandoff[]
  readonly model: OpenCodeModel | null
  readonly project: ProjectTarget | null
  readonly text: string
}

type ChatTurnResult = { readonly state: Exclude<ChatTurnState, "queued" | "running">; readonly text?: string }

export class ChatTurnStore extends Context.Service<ChatTurnStore, {
  readonly claim: Effect.Effect<ChatTurn | undefined, StorageError>
  readonly recover: Effect.Effect<void, StorageError>
  readonly renew: (turn: ChatTurn) => Effect.Effect<boolean, StorageError>
  readonly bindSession: (turn: ChatTurn, sessionId: string) => Effect.Effect<void, StorageError>
  readonly previousMessages: (chatId: string) => Effect.Effect<readonly Pick<ThreadMessage, "role" | "text">[], StorageError>
  readonly finish: (turn: ChatTurn, result: ChatTurnResult) => Effect.Effect<void, StorageError>
}>()("svipper/ChatTurnStore") {}

const prerequisite = alias(tasks, "prerequisite")
export const unmetChatPrerequisites = (db: Reader, id: string | typeof tasks.id) => db.select({ id: taskDependencies.prerequisiteId })
  .from(taskDependencies).innerJoin(prerequisite, eq(prerequisite.id, taskDependencies.prerequisiteId))
  .where(and(eq(taskDependencies.taskId, id), sql`${prerequisite.status} <> 'done'`))

const chatIdsForTask = (db: Reader, taskId: string | typeof tasks.id) =>
  db.select({ id: taskChats.id }).from(taskChats).where(eq(taskChats.taskId, taskId))

export const interruptTaskChatTurns = (db: Pick<EffectSQLiteBunDatabase, "select" | "update">, taskId: string) =>
  db.update(threadMessages).set({ agentState: "interrupted", agentLeaseUntil: null }).where(and(
    inArray(threadMessages.chatId, chatIdsForTask(db, taskId)), inArray(threadMessages.agentState, activeChatTurnStates),
  ))

const runningMessage = alias(threadMessages, "running_chat_message")
const runningForTask = (db: Reader) => db.select({ id: runningMessage.id }).from(runningMessage).where(and(
  inArray(runningMessage.chatId, chatIdsForTask(db, tasks.id)), eq(runningMessage.agentState, "running"),
))

const pauseIfIdle = (db: Pick<EffectSQLiteBunDatabase, "select" | "update">, taskIds: readonly string[], now: number) =>
  db.update(tasks).set({ status: "pending", updatedAt: now, revision: sql`${tasks.revision} + 1` }).where(and(
    inArray(tasks.id, taskIds), eq(tasks.status, "in_progress"), notExists(runningForTask(db)),
  ))

const claimTurn = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const [turn] = yield* tx.select({
    id: threadMessages.id, taskId: tasks.id, title: sql<string>`coalesce(${taskChats.title}, ${tasks.title})`,
    chatId: taskChats.id, context: taskChats.context, sessionId: taskChats.sessionId, text: threadMessages.text, model: taskChats.model, project: tasks.project,
  }).from(threadMessages).innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId)).innerJoin(tasks, eq(tasks.id, taskChats.taskId))
    .where(and(eq(threadMessages.agentState, "queued"), sql`${tasks.status} not in ('done', 'blocked')`,
      notExists(unmetChatPrerequisites(tx, tasks.id)), notExists(runningForTask(tx)),
      notExists(pendingMetadata(tx, or(
        and(eq(metadataJobs.taskId, tasks.id), eq(metadataJobs.kind, "new_task")),
        and(eq(metadataJobs.chatId, taskChats.id), eq(metadataJobs.kind, "chat_title"), isNull(taskChats.sessionId)),
      ))), notExists(pendingHandoffs(tx, tasks.id))))
    .orderBy(asc(threadMessages.id)).limit(1)
  if (turn === undefined) return undefined
  yield* tx.update(threadMessages).set({ agentState: "running", agentLeaseUntil: now + leaseDuration })
    .where(eq(threadMessages.id, turn.id))
  yield* tx.update(tasks).set({ status: "in_progress", updatedAt: now, revision: sql`${tasks.revision} + 1` })
    .where(and(eq(tasks.id, turn.taskId), sql`${tasks.status} <> 'in_progress'`))
  return { ...turn, handoffs: yield* readHandoffs(tx, turn.taskId) }
}))

const recoverTurns = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const expired = and(eq(threadMessages.agentState, "running"), lte(threadMessages.agentLeaseUntil, now))
  const owners = yield* tx.selectDistinct({ taskId: taskChats.taskId }).from(threadMessages)
    .innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId)).where(expired)
  if (owners.length === 0) return
  yield* tx.update(threadMessages).set({ agentState: "interrupted", agentLeaseUntil: null }).where(expired)
  yield* pauseIfIdle(tx, owners.map(({ taskId }) => taskId), now)
}))

const stillRunning = (id: number) => and(eq(threadMessages.id, id), eq(threadMessages.agentState, "running"))

const finishTurn = (db: EffectSQLiteBunDatabase, turn: ChatTurn, result: ChatTurnResult) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const updated = yield* tx.update(threadMessages).set({ agentState: result.state, agentLeaseUntil: null })
    .where(stillRunning(turn.id)).returning({ id: threadMessages.id }).get()
  if (updated === undefined) return
  const text = result.text ?? ""
  for (let offset = 0, part = 0; offset < text.length; part++) {
    let end = Math.min(text.length, offset + ThreadTextLimit)
    // Keep a surrogate pair together when it crosses the message size limit.
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--
    const chunk = text.slice(offset, end).trim()
    if (chunk !== "") yield* tx.insert(threadMessages).values({
      chatId: turn.chatId, requestId: `agent:${turn.id}:${part}`, role: "assistant", text: chunk, createdAt: now,
    })
    offset = end
  }
  yield* pauseIfIdle(tx, [turn.taskId], now)
}))

export const chatTurnStoreLayer = Layer.effect(ChatTurnStore, Effect.gen(function*() {
  const db = yield* Database
  return ChatTurnStore.of({
    claim: mapStorageError(claimTurn(db)),
    recover: mapStorageError(recoverTurns(db)),
    renew: (turn) => mapStorageError(Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const updated = yield* db.update(threadMessages).set({ agentLeaseUntil: now + leaseDuration }).where(and(
        stillRunning(turn.id), exists(db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, turn.taskId),
          sql`${tasks.status} not in ('done', 'blocked')`, notExists(unmetChatPrerequisites(db, turn.taskId))))),
      )).returning({ id: threadMessages.id }).get()
      return updated !== undefined
    })),
    bindSession: (turn, sessionId) => mapStorageError(db.update(taskChats).set({ sessionId }).where(and(
      eq(taskChats.id, turn.chatId), isNull(taskChats.sessionId),
    ))).pipe(Effect.asVoid),
    previousMessages: (chatId) => mapStorageError(db.select({ role: threadMessages.role, text: threadMessages.text })
      .from(threadMessages).where(and(eq(threadMessages.chatId, chatId), isNull(threadMessages.agentState)))
      .orderBy(sql`${threadMessages.id} desc`).limit(12)).pipe(Effect.map((rows) => rows.reverse())),
    finish: (turn, result) => mapStorageError(finishTurn(db, turn, result)),
  })
}))
