import { and, asc, desc, eq, inArray, isNotNull, like, or, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { alias } from "drizzle-orm/sqlite-core"
import { Clock, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import {
  ChatNotFound, InvalidPrerequisites, ProjectError, TaskConflict, TaskNotFound, ThreadConflict, type ChatMode, type ChatQueueChange, type ChatQueueResult, type ChatTurnState, type NewThread, type OpenCodeModel, type Task, type TaskInput,
  type ThreadMessage, type ThreadMessageInput, type TitleChange,
} from "./api"
import { activeChatTurnStates, chatTurnOverride, interruptTaskChatTurns, queueOrder, taskChatIsRunning, unmetChatPrerequisites } from "./chat-turn-store"
import { CompletionNotification } from "./completion-notification"
import {
  keepManualTaskTitle, latestTaskMessage, openingMessage, pendingHandoffs, pendingMetadata, queueMetadata, readHandoffs, temporaryTitle,
} from "./metadata-store"
import { metadataJobs, taskChats, taskDependencies, taskTags, tasks, threadMessages, visibleChatMessage } from "./schema"
import { Database, mapStorageError } from "./db"
import { readOpenCodeDefaults } from "./opencode-defaults"
import type { ResolveProject } from "./projects"
import { TaskStore } from "./services"

type TaskReader = Pick<EffectSQLiteBunDatabase, "select">
type TaskRow = typeof tasks.$inferSelect

const toTask = (row: TaskRow, tags: readonly string[], prerequisites: readonly string[], metadataPending = false): Task => ({
  ...row,
  tags: tags.toSorted(),
  prerequisiteIds: prerequisites.toSorted(),
  metadataPending,
})

const readTasks = Effect.fn("readTasks")(function*(db: TaskReader, id?: string) {
  const rows = yield* db.select().from(tasks)
    .where(id === undefined ? undefined : eq(tasks.id, id))
    .orderBy(asc(tasks.createdAt), asc(tasks.id))
  if (rows.length === 0) return []

  const tags = yield* db.select().from(taskTags)
    .where(id === undefined ? undefined : eq(taskTags.taskId, id))
  const prerequisites = yield* db.select().from(taskDependencies)
    .where(id === undefined ? undefined : eq(taskDependencies.taskId, id))
  const metadata = yield* db.select({ taskId: metadataJobs.taskId, chatOwnerId: taskChats.taskId }).from(metadataJobs)
    .leftJoin(taskChats, eq(metadataJobs.chatId, taskChats.id))
    .where(id === undefined ? undefined : or(eq(metadataJobs.taskId, id), eq(taskChats.taskId, id)))
  const pendingTasks = new Set(metadata.map(({ taskId, chatOwnerId }) => taskId ?? chatOwnerId))
  const tagsByTask = Map.groupBy(tags, (tag) => tag.taskId)
  const prerequisitesByTask = Map.groupBy(prerequisites, (dependency) => dependency.taskId)

  return rows.map((row) => toTask(
    row, tagsByTask.get(row.id)?.map(({ tag }) => tag) ?? [],
    prerequisitesByTask.get(row.id)?.map(({ prerequisiteId }) => prerequisiteId) ?? [], pendingTasks.has(row.id),
  ))
})

const listTasks = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => readTasks(tx))

const requireTask = Effect.fn("requireTask")(function*(db: TaskReader, id: string) {
  const [task] = yield* readTasks(db, id)
  if (task === undefined) return yield* new TaskNotFound({ id })
  return task
})

const messageFields = {
  id: threadMessages.id, role: threadMessages.role, text: threadMessages.text, createdAt: threadMessages.createdAt,
}

const parentMessage = alias(threadMessages, "parent_chat_message")
const visibleTurnState = sql<ChatTurnState | null>`${threadMessages.agentState}`
const readMessages = (db: TaskReader, chatId: string) =>
  db.select({ ...messageFields, turnState: visibleTurnState, delivery: threadMessages.agentDelivery }).from(threadMessages)
    .leftJoin(parentMessage, and(eq(parentMessage.chatId, threadMessages.chatId),
      sql`${threadMessages.requestId} like 'agent:%' and ${parentMessage.id} = cast(substr(${threadMessages.requestId}, 7) as integer)`))
    .where(and(eq(threadMessages.chatId, chatId), visibleChatMessage))
    .orderBy(sql`case when ${threadMessages.agentState} = 'queued' then 1 else 0 end`, sql`case
      when ${threadMessages.agentState} = 'queued' then ${queueOrder(threadMessages)}
      else coalesce(${parentMessage.agentDispatchOrder}, ${parentMessage.id}, ${threadMessages.agentDispatchOrder}, ${threadMessages.id}) end`,
      sql`case when ${parentMessage.id} is null then 0 else 1 end`, asc(threadMessages.id))

const findMessage = (db: TaskReader, chatId: string, requestId: string) =>
  db.select({ message: messageFields, override: threadMessages.agentOverride }).from(threadMessages)
    .where(and(eq(threadMessages.chatId, chatId), eq(threadMessages.requestId, requestId))).get()

const insertMessage = Effect.fn("insertMessage")(function*(
  db: Pick<EffectSQLiteBunDatabase, "insert">, chatId: string, input: ThreadMessageInput, createdAt: number, mode: ChatMode,
) {
  if (mode === "discussion" && input.override === true) return yield* new ThreadConflict({ reason: "invalid_override" })
  const message: ThreadMessage | undefined = yield* db.insert(threadMessages)
    .values({ chatId, requestId: input.requestId, role: "user", text: input.text, createdAt, agentState: "queued", agentOverride: input.override, agentDelivery: input.delivery })
    .returning(messageFields).get()
  if (message === undefined) return yield* Effect.die("Thread message insert did not return a row")
  return message
})

// The original chat keeps the task ID for callers of the task-level message API.
const insertInitialChat = (db: Pick<EffectSQLiteBunDatabase, "insert">, task: TaskRow, model: OpenCodeModel | null = null, mode: ChatMode = "build") =>
  db.insert(taskChats).values({
    id: task.id, taskId: task.id, createdAt: task.createdAt,
    context: { description: task.description, summaries: [] },
    model, mode,
  })

const initialChatModel = (db: TaskReader) =>
  readOpenCodeDefaults(db).pipe(Effect.map((defaults) => defaults.chatModel ?? defaults.model))

const requireChat = Effect.fn("requireChat")(function*(db: TaskReader, taskId: string, chatId: string) {
  const chat = yield* db.select({
    context: taskChats.context, model: taskChats.model, mode: taskChats.mode,
    sessionId: taskChats.sessionId, worktreeDirectory: taskChats.worktreeDirectory,
  }).from(taskChats)
    .where(and(eq(taskChats.taskId, taskId), eq(taskChats.id, chatId))).get()
  if (chat === undefined) return yield* new ChatNotFound({ chatId })
  return chat
})

const chatFields = { id: taskChats.id, createdAt: taskChats.createdAt, title: taskChats.title }

const listTaskChats = (db: TaskReader, id: string) =>
  db.select(chatFields).from(taskChats)
    .where(eq(taskChats.taskId, id)).orderBy(asc(taskChats.createdAt), asc(taskChats.id))

const queuedMessage = alias(threadMessages, "queued_chat_message")
const readChatActivity = (db: TaskReader) => {
  const head = db.select({ id: queuedMessage.id }).from(queuedMessage)
    .where(and(eq(queuedMessage.chatId, taskChats.id), eq(queuedMessage.agentState, "queued")))
    .orderBy(desc(eq(queuedMessage.agentDelivery, "steer")), asc(queueOrder(queuedMessage))).limit(1)
  return db.select({
    ...chatFields,
    taskId: taskChats.taskId,
    mode: taskChats.mode,
    lastActivityAt: sql`max(${taskChats.createdAt}, coalesce(max(${threadMessages.createdAt}), ${taskChats.createdAt}))`.mapWith(Number),
    queuedInputs: sql`count(*) filter (where ${threadMessages.agentState} = 'queued')`.mapWith(Number),
    running: sql`count(${threadMessages.agentLeaseUntil}) > 0`.mapWith(Boolean),
    queuePosition: sql`max(${queueOrder(threadMessages)}) filter (where ${threadMessages.id} = (${head}))`.mapWith(Number),
    queueMessageId: sql`(${head})`.mapWith(Number),
    queueOverride: sql`coalesce(max(${chatTurnOverride(threadMessages)}) filter (where ${threadMessages.id} = (${head})), 0)`.mapWith(Boolean),
  }).from(taskChats)
    .leftJoin(threadMessages, and(eq(taskChats.id, threadMessages.chatId), visibleChatMessage))
    .groupBy(taskChats.id)
    .orderBy(asc(taskChats.createdAt), asc(taskChats.id))
}

const overrideQueuedBuild = (db: EffectSQLiteBunDatabase, taskId: string, chatId: string, messageId: number) =>
  db.transaction((tx) => Effect.gen(function*() {
    const { mode } = yield* requireChat(tx, taskId, chatId)
    if (mode === "discussion") return yield* new ThreadConflict({ reason: "invalid_override" })
    const message = and(eq(threadMessages.id, messageId), eq(threadMessages.chatId, chatId), eq(threadMessages.role, "user"))
    const applied = yield* tx.update(threadMessages).set({ agentQueueOverride: true })
      .where(and(message, eq(threadMessages.agentState, "queued"))).returning({ id: threadMessages.id }).get()
    if (applied !== undefined) return
    // A retry after the worker claims the already-overridden message can still succeed.
    const alreadyApplied = yield* tx.select({ id: threadMessages.id }).from(threadMessages)
      .where(and(message, chatTurnOverride(threadMessages))).get()
    if (alreadyApplied === undefined) return yield* new ThreadConflict({ reason: "not_queued" })
  }))

const readTaskConversation = Effect.fn("readTaskConversation")(function*(db: TaskReader, id: string, requestedChatId?: string) {
  const task = yield* requireTask(db, id)
  const chats = yield* listTaskChats(db, id)
  const chatId = requestedChatId ?? chats.at(-1)?.id ?? id
  const { context, model, mode, sessionId, worktreeDirectory } = yield* requireChat(db, id, chatId)
  const latestTurn = yield* db.select({ state: visibleTurnState }).from(threadMessages)
    .where(and(eq(threadMessages.chatId, chatId), isNotNull(threadMessages.agentState), visibleChatMessage))
    .orderBy(desc(eq(threadMessages.agentState, "running")), desc(inArray(threadMessages.agentState, activeChatTurnStates)), desc(threadMessages.id)).limit(1).get()
  const metadata = yield* pendingMetadata(db, or(eq(metadataJobs.taskId, id), eq(metadataJobs.chatId, chatId))).limit(1).get()
  const handoffPending = (yield* pendingHandoffs(db, id).limit(1).get()) !== undefined
  return {
    task, chats, chatId, context, model, mode, worktreeDirectory, modeLocked: sessionId !== null || latestTurn !== undefined,
    messages: yield* readMessages(db, chatId), turnState: latestTurn?.state ?? null,
    metadataPending: metadata !== undefined || handoffPending, handoffs: yield* readHandoffs(db, id),
  }
})

const changeChatQueue = (db: EffectSQLiteBunDatabase, taskId: string, chatId: string, change: ChatQueueChange) =>
  db.transaction((tx) => Effect.gen(function*() {
    yield* requireChat(tx, taskId, chatId)
    const userMessage = and(eq(threadMessages.chatId, chatId), eq(threadMessages.role, "user"))
    const waiting = and(userMessage, eq(threadMessages.agentState, "queued"))
    let draft: ChatQueueResult["draft"] = null
    if (change.action === "reorder") {
      const current = yield* tx.select({ id: threadMessages.id, position: queueOrder(threadMessages) }).from(threadMessages)
        .where(waiting).orderBy(asc(queueOrder(threadMessages)))
      if (change.order.length !== current.length || current.some(({ id }, index) => id !== change.order[index])) {
        const known = new Set(current.map(({ id }) => id))
        if (change.expected.length !== current.length || current.some(({ id }, index) => id !== change.expected[index])
          || change.order.length !== current.length || new Set(change.order).size !== current.length
          || change.order.some((id) => !known.has(id))) return yield* new ThreadConflict({ reason: "queue_changed" })
        for (const [index, id] of change.order.entries()) {
          const entry = current[index]!
          if (entry.id !== id) yield* tx.update(threadMessages).set({ agentPosition: entry.position }).where(eq(threadMessages.id, id))
        }
      }
    } else {
      const item = and(waiting, eq(threadMessages.id, change.messageId))
      if (change.action === "steer") {
        const updated = yield* tx.update(threadMessages).set({ agentDelivery: "steer" }).where(item).returning({ id: threadMessages.id }).get()
        if (updated === undefined) return yield* new ThreadConflict({ reason: "not_queued" })
      } else if (change.action === "edit") {
        // Retain the detached text so a lost response can be retried after the input left the queue.
        const removed = yield* tx.update(threadMessages).set({ agentState: "edited" }).where(and(
          userMessage, eq(threadMessages.id, change.messageId), inArray(threadMessages.agentState, ["queued", "edited"]),
        )).returning({
          text: threadMessages.text, override: threadMessages.agentOverride, queueOverride: threadMessages.agentQueueOverride,
        }).get()
        if (removed === undefined) return yield* new ThreadConflict({ reason: "not_queued" })
        draft = { text: removed.text, override: removed.override || removed.queueOverride }
      } else {
        const removed = yield* tx.delete(threadMessages).where(item).returning({ id: threadMessages.id }).get()
        if (removed === undefined) return yield* new ThreadConflict({ reason: "not_queued" })
      }
    }
    return { conversation: yield* readTaskConversation(tx, taskId, chatId), draft }
  }))

const createTaskChat = (db: EffectSQLiteBunDatabase, id: string, requestId: string) =>
  db.transaction((tx) => Effect.gen(function*() {
    const task = yield* requireTask(tx, id)
    const existing = yield* tx.select({ taskId: taskChats.taskId }).from(taskChats).where(eq(taskChats.id, requestId)).get()
    if (existing !== undefined) {
      if (existing.taskId !== id || requestId === id) return yield* new ThreadConflict({ reason: "request" })
      return yield* readTaskConversation(tx, id, requestId)
    }
    const latestReply = tx.select({ text: threadMessages.text }).from(threadMessages)
      .where(and(eq(threadMessages.chatId, taskChats.id), like(threadMessages.requestId, "agent:%:0")))
      .orderBy(desc(threadMessages.id)).limit(1)
    const previous = yield* tx.select({
      id: taskChats.id, createdAt: taskChats.createdAt, summary: taskChats.summary, reply: sql<string | null>`(${latestReply})`,
    }).from(taskChats).where(eq(taskChats.taskId, id)).orderBy(asc(taskChats.createdAt), asc(taskChats.id))
    const summaries = previous.flatMap(({ id: chatId, summary, reply }) => {
      const text = summary?.trim() || reply?.trim().slice(0, 1800)
      return text ? [{ chatId, summary: text }] : []
    })
    const now = yield* Clock.currentTimeMillis
    yield* tx.insert(taskChats).values({
      id: requestId, taskId: id, createdAt: Math.max(now, (previous.at(-1)?.createdAt ?? 0) + 1),
      context: { description: task.description || task.previewDescription || "", summaries },
      model: yield* initialChatModel(tx),
      mode: "discussion",
    })
    return yield* readTaskConversation(tx, id, requestId)
  }))

const createThread = (db: EffectSQLiteBunDatabase, input: NewThread, resolveProject?: ResolveProject) => db.transaction((tx) => Effect.gen(function*() {
  const id = input.requestId
  const mode = input.mode ?? "build"
  const [previous] = yield* readTasks(tx, id)
  if (previous !== undefined) {
    const message = yield* findMessage(tx, id, id)
    const chat = yield* tx.select({ mode: taskChats.mode }).from(taskChats).where(eq(taskChats.id, id)).get()
    if (message?.message.text !== input.text || (input.projectName !== undefined && previous.project?.name !== input.projectName)
      || (input.expectedProjectDirectory !== undefined && previous.project?.directory !== input.expectedProjectDirectory)
      || (input.mode !== undefined && chat?.mode !== mode)
      || (input.override !== undefined && (message.override ?? false) !== input.override)) {
      return yield* new ThreadConflict({ reason: "request" })
    }
    const [sourceTask] = previous.sourceTaskId === null ? [] : yield* readTasks(tx, previous.sourceTaskId)
    return { task: previous, sourceTask: sourceTask ?? null }
  }

  const reserved = yield* tx.select({ id: taskChats.id }).from(taskChats).where(eq(taskChats.id, id)).get()
  if (reserved !== undefined) return yield* new ThreadConflict({ reason: "request" })
  const source = input.source
  const sourceTask = source === null ? null : yield* requireTask(tx, source.id)
  if (source?.relation === "prerequisite" && sourceTask !== null && sourceTask.prerequisiteIds.length >= 100) {
    return yield* new ThreadConflict({ reason: "prerequisite_limit" })
  }
  const project = sourceTask !== null && input.projectName === undefined ? sourceTask.project ?? null
    : resolveProject === undefined ? null : yield* resolveProject(input.projectName)
  if (input.expectedProjectDirectory !== undefined && input.expectedProjectDirectory !== project?.directory) {
    return yield* new ProjectError({ message: "The Idea’s project folder changed. Return to Ideas and attach it again." })
  }
  const now = yield* Clock.currentTimeMillis
  const task = yield* tx.insert(tasks).values({
    id, title: temporaryTitle(input.text, 80), sourceTaskId: sourceTask?.id ?? null, project, createdAt: now, updatedAt: now,
  }).returning().get()
  if (task === undefined) return yield* Effect.die("Thread task insert did not return a row")
  yield* insertInitialChat(tx, task, input.model === undefined ? yield* initialChatModel(tx) : input.model, mode)
  yield* insertMessage(tx, id, input, now, mode)
  if (sourceTask !== null) {
    const latest = yield* latestTaskMessage(tx, sourceTask.id)
    if (latest !== undefined && (sourceTask.summary?.throughMessageId ?? 0) < latest.id) {
      yield* queueMetadata(tx, { kind: "task_summary", taskId: sourceTask.id })
    }
  }
  yield* queueMetadata(tx, { kind: "new_task", taskId: id })

  const prerequisites = source?.relation === "dependent" ? [source.id] : []
  if (source?.relation === "dependent") {
    yield* tx.insert(taskDependencies).values({ taskId: id, prerequisiteId: source.id })
  }
  if (source?.relation === "prerequisite") {
    yield* tx.insert(taskDependencies).values({ taskId: source.id, prerequisiteId: id })
    yield* tx.update(tasks).set({ revision: sql`${tasks.revision} + 1`, updatedAt: now }).where(eq(tasks.id, source.id))
    return { task: toTask(task, [], [], true), sourceTask: yield* requireTask(tx, source.id) }
  }
  return { task: toTask(task, [], prerequisites, true), sourceTask: sourceTask === null ? null : yield* requireTask(tx, sourceTask.id) }
}))

const sendThreadMessage = (db: EffectSQLiteBunDatabase, id: string, chatId: string, input: ThreadMessageInput) =>
  db.transaction((tx) => Effect.gen(function*() {
    const task = yield* requireTask(tx, id)
    const chat = yield* requireChat(tx, id, chatId)
    const previous = yield* findMessage(tx, chatId, input.requestId)
    if (previous !== undefined) {
      if (previous.message.text !== input.text || (input.mode !== undefined && input.mode !== chat.mode)
        || (input.override !== undefined && (previous.override ?? false) !== input.override)) {
        return yield* new ThreadConflict({ reason: "request" })
      }
      return previous.message
    }
    if (task.status === "done") return yield* new ThreadConflict({ reason: "complete" })
    const unmet = yield* unmetChatPrerequisites(tx, id).limit(1)
    if (task.status === "blocked" || unmet.length > 0) return yield* new ThreadConflict({ reason: "blocked" })
    const mode = input.mode ?? chat.mode
    if (mode !== chat.mode) {
      const existing = yield* tx.select({ id: threadMessages.id }).from(threadMessages)
        .where(and(eq(threadMessages.chatId, chatId), isNotNull(threadMessages.agentState), visibleChatMessage)).limit(1).get()
      if (existing !== undefined || chat.sessionId !== null) return yield* new ThreadConflict({ reason: "chat_mode_locked" })
      yield* tx.update(taskChats).set({ mode }).where(eq(taskChats.id, chatId))
    }
    if (chatId !== id) {
      const chat = yield* tx.select({ title: taskChats.title }).from(taskChats).where(eq(taskChats.id, chatId)).get()
      if (chat?.title === null && (yield* openingMessage(tx, chatId)) === undefined) {
        yield* queueMetadata(tx, { kind: "chat_title", chatId })
      }
    }
    return yield* insertMessage(tx, chatId, input, yield* Clock.currentTimeMillis, mode)
  }))

const changeTitle = (db: EffectSQLiteBunDatabase, id: string, { chatId, title }: TitleChange) =>
  db.transaction((tx) => Effect.gen(function*() {
    yield* requireTask(tx, id)
    if (chatId !== undefined) {
      yield* requireChat(tx, id, chatId)
      if (title !== undefined) {
        yield* tx.delete(metadataJobs).where(eq(metadataJobs.chatId, chatId))
        yield* tx.update(taskChats).set({ title }).where(eq(taskChats.id, chatId))
      } else if ((yield* openingMessage(tx, chatId)) !== undefined) {
        yield* queueMetadata(tx, { kind: "chat_title", chatId }, true)
      }
    } else {
      yield* keepManualTaskTitle(tx, id)
      if (title !== undefined) {
        yield* tx.update(tasks).set({ title, updatedAt: yield* Clock.currentTimeMillis, revision: sql`${tasks.revision} + 1` })
          .where(eq(tasks.id, id))
      } else yield* queueMetadata(tx, { kind: "task_title", taskId: id }, true)
    }
  }))

const saveTask = (
  db: EffectSQLiteBunDatabase,
  input: TaskInput,
  newId: Effect.Effect<string>,
  edit?: { readonly id: string; readonly revision: number },
  agents = true,
) => db.transaction((tx) => Effect.gen(function*() {
  const id = edit?.id ?? (yield* newId)
  const now = yield* Clock.currentTimeMillis
  const beforeEdit = edit === undefined ? undefined
    : yield* tx.select({ status: tasks.status, title: tasks.title }).from(tasks).where(eq(tasks.id, id)).get()
  const values = {
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    updatedAt: now,
  }
  const row = edit === undefined
    ? yield* tx.insert(tasks).values({ ...values, id, createdAt: now }).returning().get()
    : yield* tx.update(tasks).set({ ...values, revision: edit.revision + 1 })
      .where(and(eq(tasks.id, id), eq(tasks.revision, edit.revision))).returning().get()
  if (row === undefined) {
    if (edit === undefined) return yield* Effect.die("Task insert did not return a row")
    const existing = yield* tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).get()
    if (existing === undefined) return yield* new TaskNotFound({ id })
    return yield* new TaskConflict({ reason: "stale" })
  }

  const tags = [...new Map(input.tags.map((tag) => [tag.toLowerCase(), tag])).values()]
  const prerequisites = [...new Set(input.prerequisiteIds)]
  if (prerequisites.length > 0) {
    const existing = yield* tx.select({ id: tasks.id }).from(tasks).where(inArray(tasks.id, prerequisites))
    const known = new Set(existing.map((task) => task.id))
    const missing = prerequisites.filter((prerequisiteId) => !known.has(prerequisiteId))
    if (missing.length > 0) return yield* new InvalidPrerequisites({ ids: missing })

    // A new prerequisite must never reach the edited task via its own prerequisites.
    const cycle = yield* tx.get(sql`
      WITH RECURSIVE ancestry(id) AS (
        SELECT ${tasks.id} FROM ${tasks} WHERE ${inArray(tasks.id, prerequisites)}
        UNION
        SELECT ${taskDependencies.prerequisiteId}
        FROM ${taskDependencies} JOIN ancestry ON ${taskDependencies.taskId} = ancestry.id
      )
      SELECT id FROM ancestry WHERE id = ${id} LIMIT 1
    `)
    if (cycle !== undefined) return yield* new TaskConflict({ reason: "cycle" })
  }

  const completed = edit !== undefined && beforeEdit?.status !== "done" && input.status === "done"
  if (edit === undefined) {
    yield* insertInitialChat(tx, row)
  } else {
    if (beforeEdit?.title !== input.title) yield* keepManualTaskTitle(tx, id)
    if (completed && agents) {
      yield* queueMetadata(tx, { kind: "task_summary", taskId: id }, true)
    }
    yield* tx.delete(taskTags).where(eq(taskTags.taskId, id))
    yield* tx.delete(taskDependencies).where(eq(taskDependencies.taskId, id))
    if (input.status === "done" || input.status === "blocked"
      || (input.status === "pending" && (beforeEdit?.status === "in_progress" || beforeEdit?.status === "waiting_on_input"))) {
      yield* interruptTaskChatTurns(tx, id, input.status !== "blocked")
    }
  }
  if (tags.length > 0) yield* tx.insert(taskTags).values(tags.map((tag) => ({ taskId: id, tag })))
  if (prerequisites.length > 0) {
    yield* tx.insert(taskDependencies).values(prerequisites.map((prerequisiteId) => ({ taskId: id, prerequisiteId })))
  }
  return { task: yield* requireTask(tx, id), completed }
}))

const removeTask = (db: EffectSQLiteBunDatabase, id: string, revision: number) =>
  db.transaction((tx) => Effect.gen(function*() {
    const task = yield* tx.select({ revision: tasks.revision }).from(tasks).where(eq(tasks.id, id)).get()
    if (task === undefined) return yield* new TaskNotFound({ id })
    if (task.revision !== revision) return yield* new TaskConflict({ reason: "stale" })
    if ((yield* taskChatIsRunning(tx, id)) !== undefined) return yield* new TaskConflict({ reason: "chat_running" })

    const incomingLink = eq(taskDependencies.prerequisiteId, id)
    const dependentIds = tx.select({ id: taskDependencies.taskId }).from(taskDependencies).where(incomingLink)
    const now = yield* Clock.currentTimeMillis
    yield* tx.update(tasks).set({ revision: sql`${tasks.revision} + 1`, updatedAt: now })
      .where(inArray(tasks.id, dependentIds))
    yield* tx.delete(taskDependencies).where(incomingLink)
    yield* tx.delete(tasks).where(eq(tasks.id, id))
  }))

export const taskStoreFor = (agents: boolean) => Layer.effect(TaskStore, Effect.gen(function*() {
  const db = yield* Database
  const notify = yield* CompletionNotification
  const random = yield* SecureRandom.SecureRandom
  const newId = random.uuidV4()
  return TaskStore.of({
    list: mapStorageError(listTasks(db)),
    chatActivity: mapStorageError(readChatActivity(db)),
    get: (id) => mapStorageError(db.transaction((tx) => requireTask(tx, id))),
    create: (input) => mapStorageError(saveTask(db, input, newId)).pipe(
      Effect.catchTag("TaskNotFound", Effect.die), Effect.map(({ task }) => task),
    ),
    update: (input, edit) => mapStorageError(saveTask(db, input, newId, edit, agents)).pipe(
      Effect.tap(({ completed }) => completed ? notify("A task was marked complete.") : Effect.void),
      Effect.map(({ task }) => task),
    ),
    remove: (id, revision) => mapStorageError(removeTask(db, id, revision)),
    createThread: (input, resolveProject) => mapStorageError(createThread(db, input, resolveProject)),
    threadMessages: (id) => mapStorageError(db.transaction((tx) =>
      requireTask(tx, id).pipe(Effect.andThen(readMessages(tx, id))))),
    sendThreadMessage: (id, input) => mapStorageError(sendThreadMessage(db, id, id, input)).pipe(
      Effect.catchTag("ChatNotFound", () => Effect.fail(new TaskNotFound({ id }))),
    ),
    taskChat: (id, chatId) => mapStorageError(db.transaction((tx) => readTaskConversation(tx, id, chatId))),
    changeTitle: (id, change) => mapStorageError(changeTitle(db, id, change)),
    createTaskChat: (id, requestId) => mapStorageError(createTaskChat(db, id, requestId)),
    setTaskChatModel: (id, chatId, model) => mapStorageError(Effect.gen(function*() {
      const chat = yield* db.update(taskChats).set({ model }).where(and(eq(taskChats.taskId, id), eq(taskChats.id, chatId)))
        .returning({ id: taskChats.id }).get()
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
    })),
    sendTaskChatMessage: (id, chatId, input) => mapStorageError(sendThreadMessage(db, id, chatId, input)),
    overrideQueuedBuild: (id, chatId, messageId) => mapStorageError(overrideQueuedBuild(db, id, chatId, messageId)),
    changeChatQueue: (id, chatId, change) => mapStorageError(changeChatQueue(db, id, chatId, change)),
  })
}))

export const taskStoreLayer = taskStoreFor(true)
