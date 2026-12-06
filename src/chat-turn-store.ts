import { and, asc, eq, exists, inArray, isNotNull, isNull, lt, lte, not, notExists, or, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core"
import { Clock, Context, Effect, Layer } from "effect"

import { defaultExecutionSettings, ThreadTextLimit, type ChatContext, type ChatDelivery, type ChatMode, type ChatTurnState, type OpenCodeModel, type ProjectTarget, type TaskHandoff, type ThreadMessage } from "./api"
import { CompletionNotification } from "./completion-notification"
import { Database, mapStorageError } from "./db"
import { pendingHandoffs, pendingMetadata, readHandoffs } from "./metadata-store"
import { executionSettings, metadataJobs, taskChats, taskDependencies, tasks, threadMessages } from "./schema"
import type { StorageError } from "./services"

type Reader = Pick<EffectSQLiteBunDatabase, "select">
export const activeChatTurnStates = ["queued", "running"] as const
const leaseDuration = 30_000

export type ChatTurn = {
  readonly id: number
  readonly taskId: string
  readonly title: string
  readonly chatId: string
  readonly sessionId: string | null
  readonly mode: ChatMode
  readonly worktreeDirectory: string | null
  readonly context: ChatContext
  readonly handoffs: readonly TaskHandoff[]
  readonly model: OpenCodeModel | null
  readonly project: ProjectTarget | null
  readonly text: string
  readonly delivery: ChatDelivery
}

type ChatTurnResult = {
  readonly state: Exclude<ChatTurnState, "queued" | "running">
  readonly text?: string
  readonly steeredReplies?: ReadonlyMap<number, string>
}

export class ChatTurnStore extends Context.Service<ChatTurnStore, {
  readonly claim: Effect.Effect<ChatTurn | undefined, StorageError>
  readonly takeSteer: (turn: ChatTurn) => Effect.Effect<Pick<ChatTurn, "id" | "text"> | undefined, StorageError>
  readonly recover: Effect.Effect<void, StorageError>
  readonly renew: (turn: ChatTurn) => Effect.Effect<boolean, StorageError>
  readonly bindSession: (turn: ChatTurn, sessionId: string) => Effect.Effect<void, StorageError>
  readonly bindWorktree: (turn: ChatTurn, directory: string) => Effect.Effect<void, StorageError>
  readonly previousMessages: (chatId: string) => Effect.Effect<readonly Pick<ThreadMessage, "role" | "text">[], StorageError>
  readonly abandonedInputs: (chatId: string) => Effect.Effect<readonly number[], StorageError>
  readonly finish: (turn: ChatTurn, result: ChatTurnResult) => Effect.Effect<void, StorageError>
}>()("svipper/ChatTurnStore") {}

const prerequisite = alias(tasks, "prerequisite")
export const unmetChatPrerequisites = (db: Reader, id: string | typeof tasks.id) => db.select({ id: taskDependencies.prerequisiteId })
  .from(taskDependencies).innerJoin(prerequisite, eq(prerequisite.id, taskDependencies.prerequisiteId))
  .where(and(eq(taskDependencies.taskId, id), sql`${prerequisite.status} <> 'done'`))

const chatIdsForTask = (db: Reader, taskId: string | typeof tasks.id) =>
  db.select({ id: taskChats.id }).from(taskChats).where(eq(taskChats.taskId, taskId))

export const interruptTaskChatTurns = (
  db: Pick<EffectSQLiteBunDatabase, "select" | "update">, taskId: string, cancelQueued: boolean,
) =>
  // Keep a running turn's reservation until its worker has stopped the SDK session.
  db.update(threadMessages).set({ agentState: "interrupted" }).where(and(
    inArray(threadMessages.chatId, chatIdsForTask(db, taskId)), inArray(threadMessages.agentState, cancelQueued ? activeChatTurnStates : ["running"]),
  ))

const runningMessage = alias(threadMessages, "running_chat_message")
const runningForTask = (db: Reader) => db.select({ id: runningMessage.id }).from(runningMessage).where(and(
  inArray(runningMessage.chatId, chatIdsForTask(db, tasks.id)), isNotNull(runningMessage.agentLeaseUntil),
))

export const taskChatIsRunning = (db: Reader, id: string) => db.select({ id: threadMessages.id }).from(threadMessages)
  .where(and(inArray(threadMessages.chatId, chatIdsForTask(db, id)), isNotNull(threadMessages.agentLeaseUntil))).limit(1).get()

const pauseIfIdle = (db: Pick<EffectSQLiteBunDatabase, "select" | "update">, taskIds: readonly string[], now: number) =>
  db.update(tasks).set({ status: "pending", updatedAt: now, revision: sql`${tasks.revision} + 1` }).where(and(
    inArray(tasks.id, taskIds), eq(tasks.status, "in_progress"), notExists(runningForTask(db)),
  ))

const previousMessage = alias(threadMessages, "previous_chat_message")
const runningChat = alias(taskChats, "running_chat")

export const chatTurnOverride = (message: Record<"agentOverride" | "agentQueueOverride", AnySQLiteColumn>) =>
  sql<boolean>`(${message.agentOverride} = 1 or ${message.agentQueueOverride} = 1)`

export const queueOrder = (message: Record<"id" | "agentPosition", AnySQLiteColumn>) =>
  sql`coalesce(${message.agentPosition}, ${message.id})`.mapWith(Number)

// Keep transcript order independent from insertion time when users reorder inputs.
const nextDispatchOrder = sql`(select max(coalesce(max(${threadMessages.agentDispatchOrder}), 0), coalesce(max(${threadMessages.id}), 0)) + 1 from ${threadMessages})`

const nextEligibleTurn = (db: Reader) => {
  const active = isNotNull(runningMessage.agentLeaseUntil)
  const activeCount = db.select({ count: sql`count(*)` }).from(runningMessage).where(active)
  const sharedBuildRunning = db.select({ id: runningMessage.id }).from(runningMessage)
    .innerJoin(runningChat, eq(runningMessage.chatId, runningChat.id))
    .where(and(active, eq(runningChat.mode, "build"), not(chatTurnOverride(runningMessage))))
  const capacity = sql`(
    (${activeCount}) < coalesce((select ${executionSettings.parallelLimit} from ${executionSettings}), ${defaultExecutionSettings.parallelLimit})
    or (${chatTurnOverride(threadMessages)} and (select ${executionSettings.overrideIgnoresLimit} from ${executionSettings}) = 1)
  )`
  return db.select({ id: threadMessages.id }).from(threadMessages)
    .innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId)).innerJoin(tasks, eq(tasks.id, taskChats.taskId))
    .where(and(
      eq(threadMessages.agentState, "queued"), sql`${tasks.status} not in ('done', 'blocked')`,
      notExists(unmetChatPrerequisites(db, tasks.id)), capacity,
      or(sql`${taskChats.mode} <> 'build'`, chatTurnOverride(threadMessages), notExists(sharedBuildRunning)),
      // One live turn per OpenCode session, even when a queued input has Override.
      notExists(db.select({ id: previousMessage.id }).from(previousMessage).where(and(
        eq(previousMessage.chatId, taskChats.id), or(isNotNull(previousMessage.agentLeaseUntil),
          and(eq(previousMessage.agentState, "queued"), or(
            and(eq(previousMessage.agentDelivery, "steer"), eq(threadMessages.agentDelivery, "queue")),
            and(eq(previousMessage.agentDelivery, threadMessages.agentDelivery), lt(queueOrder(previousMessage), queueOrder(threadMessages))),
          ))),
      ))),
      notExists(pendingMetadata(db, or(
        and(eq(metadataJobs.taskId, tasks.id), eq(metadataJobs.kind, "new_task")),
        and(eq(metadataJobs.chatId, taskChats.id), eq(metadataJobs.kind, "chat_title"), isNull(taskChats.sessionId)),
      ))), notExists(pendingHandoffs(db, tasks.id)),
    )).orderBy(asc(queueOrder(threadMessages))).limit(1)
}

const claimTurn = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  // Choose and reserve under the same SQLite write lock across all worker processes.
  const claimed = yield* tx.update(threadMessages).set({
    agentState: "running", agentLeaseUntil: now + leaseDuration, agentDispatchOrder: nextDispatchOrder,
  })
    .where(eq(threadMessages.id, nextEligibleTurn(tx))).returning({ id: threadMessages.id }).get()
  if (claimed === undefined) return undefined
  const [turn] = yield* tx.select({
    id: threadMessages.id, taskId: tasks.id, title: sql<string>`coalesce(${taskChats.title}, ${tasks.title})`,
    chatId: taskChats.id, context: taskChats.context, sessionId: taskChats.sessionId, text: threadMessages.text, model: taskChats.model, project: tasks.project,
    mode: taskChats.mode, worktreeDirectory: taskChats.worktreeDirectory, delivery: threadMessages.agentDelivery,
  }).from(threadMessages).innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId)).innerJoin(tasks, eq(tasks.id, taskChats.taskId))
    .where(eq(threadMessages.id, claimed.id)).limit(1)
  if (turn === undefined) return yield* Effect.die("Claimed chat input was missing")
  yield* tx.update(tasks).set({ status: "in_progress", updatedAt: now, revision: sql`${tasks.revision} + 1` })
    .where(and(eq(tasks.id, turn.taskId), sql`${tasks.status} <> 'in_progress'`))
  return { ...turn, handoffs: yield* readHandoffs(tx, turn.taskId) }
}))

const takeSteer = (db: EffectSQLiteBunDatabase, turn: ChatTurn) => {
  const next = db.select({ id: threadMessages.id }).from(threadMessages).where(and(
    eq(threadMessages.chatId, turn.chatId), eq(threadMessages.agentState, "queued"), eq(threadMessages.agentDelivery, "steer"),
  )).orderBy(asc(queueOrder(threadMessages))).limit(1)
  const owner = db.select({ id: runningMessage.id }).from(runningMessage).where(and(
    eq(runningMessage.id, turn.id), eq(runningMessage.agentState, "running"), isNotNull(runningMessage.agentLeaseUntil),
    notExists(unmetChatPrerequisites(db, turn.taskId)),
  ))
  // A steered input goes through the active worker and uses its existing reservation.
  return Effect.gen(function*() {
    if ((yield* next.get()) === undefined) return undefined
    return yield* db.update(threadMessages).set({ agentState: "running", agentSteerOf: turn.id, agentDispatchOrder: nextDispatchOrder })
      .where(and(eq(threadMessages.id, next), exists(owner))).returning({ id: threadMessages.id, text: threadMessages.text }).get()
  })
}

const recoverTurns = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const expired = lte(threadMessages.agentLeaseUntil, now)
  const owners = yield* tx.select({ id: threadMessages.id, taskId: taskChats.taskId }).from(threadMessages)
    .innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId)).where(expired)
  if (owners.length === 0) return
  const ids = owners.map(({ id }) => id)
  yield* tx.update(threadMessages).set({ agentState: "interrupted", agentLeaseUntil: null, agentSteerOf: null })
    .where(or(inArray(threadMessages.id, ids), inArray(threadMessages.agentSteerOf, ids)))
  yield* pauseIfIdle(tx, [...new Set(owners.map(({ taskId }) => taskId))], now)
}))

const stillRunning = (id: number) => and(eq(threadMessages.id, id), eq(threadMessages.agentState, "running"))

const writeReply = (db: Pick<EffectSQLiteBunDatabase, "insert">, chatId: string, id: number, text: string, now: number) => Effect.gen(function*() {
  for (let offset = 0, part = 0; offset < text.length; part++) {
    let end = Math.min(text.length, offset + ThreadTextLimit)
    // Keep a surrogate pair together when it crosses the message size limit.
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--
    const chunk = text.slice(offset, end).trim()
    if (chunk !== "") yield* db.insert(threadMessages).values({
      chatId, requestId: `agent:${id}:${part}`, role: "assistant", text: chunk, createdAt: now,
    })
    offset = end
  }
})

const finishTurn = (db: EffectSQLiteBunDatabase, turn: ChatTurn, result: ChatTurnResult) => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const updated = yield* tx.update(threadMessages).set({
    agentState: sql`case when ${threadMessages.agentState} = 'running' then ${result.state} else 'interrupted' end`, agentLeaseUntil: null,
  }).where(and(eq(threadMessages.id, turn.id), isNotNull(threadMessages.agentLeaseUntil)))
    .returning({ state: threadMessages.agentState }).get()
  if (updated === undefined) return
  const steered = yield* tx.update(threadMessages).set({
    agentState: sql`case when ${threadMessages.agentState} = 'running' then ${updated.state} else 'interrupted' end`, agentSteerOf: null,
  }).where(eq(threadMessages.agentSteerOf, turn.id)).returning({ id: threadMessages.id, state: threadMessages.agentState })
  if (updated.state !== "interrupted") yield* writeReply(tx, turn.chatId, turn.id, result.text ?? "", now)
  for (const { id, state } of steered) {
    if (state !== "interrupted") yield* writeReply(tx, turn.chatId, id, result.steeredReplies?.get(id) ?? "", now)
  }
  yield* pauseIfIdle(tx, [turn.taskId], now)
  return updated.state
}))

export const chatTurnStoreLayer = Layer.effect(ChatTurnStore, Effect.gen(function*() {
  const db = yield* Database
  const notify = yield* CompletionNotification
  return ChatTurnStore.of({
    claim: mapStorageError(claimTurn(db)),
    takeSteer: (turn) => mapStorageError(takeSteer(db, turn)),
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
    bindWorktree: (turn, directory) => mapStorageError(db.update(taskChats).set({ worktreeDirectory: directory }).where(and(
      eq(taskChats.id, turn.chatId), isNull(taskChats.worktreeDirectory),
    ))).pipe(Effect.asVoid),
    previousMessages: (chatId) => mapStorageError(db.select({ role: threadMessages.role, text: threadMessages.text })
      .from(threadMessages).where(and(eq(threadMessages.chatId, chatId), isNull(threadMessages.agentState)))
      .orderBy(sql`${threadMessages.id} desc`).limit(12)).pipe(Effect.map((rows) => rows.reverse())),
    abandonedInputs: (chatId) => mapStorageError(db.select({ id: threadMessages.id }).from(threadMessages).where(and(
      eq(threadMessages.chatId, chatId), isNotNull(threadMessages.agentDispatchOrder), inArray(threadMessages.agentState, ["interrupted", "failed"]),
    ))).pipe(Effect.map((rows) => rows.map(({ id }) => id))),
    finish: (turn, result) => mapStorageError(finishTurn(db, turn, result)).pipe(
      Effect.flatMap((state) => {
        switch (state) {
          case "answered": return notify("A task chat reply is ready.")
          case "failed":
          case "model_unavailable":
          case "project_unavailable":
          case "worktree_unavailable": return notify("A task chat needs attention.")
          default: return Effect.void
        }
      }),
    ),
  })
}))
