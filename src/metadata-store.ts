import { and, asc, desc, eq, exists, isNotNull, isNull, lte, ne, notExists, or, sql, type SQL } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { alias } from "drizzle-orm/sqlite-core"
import { Clock, Effect } from "effect"

import type { PipelineJob, TaskHandoff } from "./api"
import { improvements, metadataJobs, taskChats, tasks, threadMessages, visibleChatMessage } from "./schema"

type Reader = Pick<EffectSQLiteBunDatabase, "select">
type Job = typeof metadataJobs.$inferSelect
type Target =
  | { readonly kind: "new_task" | "task_title" | "task_summary"; readonly taskId: string }
  | { readonly kind: "chat_title"; readonly chatId: string }
  | { readonly kind: "improve_title"; readonly improvementId: number }

export const temporaryTitle = (text: string, limit: number) => {
  const title = text.trim().replace(/\s+/gu, " ")
  return title.length <= limit ? title : `${title.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd()}…`
}

export const pendingMetadata = (db: Reader, filter: SQL | undefined) =>
  db.select({ id: metadataJobs.id }).from(metadataJobs).where(filter)

export const queueMetadata = (db: Pick<EffectSQLiteBunDatabase, "insert">, target: Target, regenerate = false) => {
  const id = "taskId" in target ? target.taskId : "chatId" in target ? target.chatId : target.improvementId
  const insert = db.insert(metadataJobs).values({ ...target, key: `${target.kind}:${id}`, regeneration: regenerate })
  return regenerate ? insert.onConflictDoUpdate({
    target: metadataJobs.key, set: { leaseUntil: null, regeneration: true },
  }) : insert.onConflictDoNothing()
}

export const keepManualTaskTitle = (db: Pick<EffectSQLiteBunDatabase, "update" | "delete">, taskId: string) =>
  db.update(metadataJobs).set({ writeTitle: false }).where(and(eq(metadataJobs.taskId, taskId), eq(metadataJobs.kind, "new_task")))
    .pipe(Effect.andThen(db.delete(metadataJobs).where(and(eq(metadataJobs.taskId, taskId), eq(metadataJobs.kind, "task_title")))))

export const openingMessage = (db: Reader, chatId: string) =>
  db.select({ text: threadMessages.text }).from(threadMessages)
    .where(and(eq(threadMessages.chatId, chatId), eq(threadMessages.role, "user"), visibleChatMessage))
    .orderBy(asc(threadMessages.id)).limit(1).get()

export const latestTaskMessage = (db: Reader, taskId: string) =>
  db.select({ id: threadMessages.id }).from(threadMessages).innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId))
    .where(and(eq(taskChats.taskId, taskId), visibleChatMessage)).orderBy(desc(threadMessages.id)).limit(1).get()

const child = alias(tasks, "handoff_child")
export const pendingHandoffs = (db: Reader, taskId: string | typeof tasks.id) =>
  db.select({ id: child.id }).from(child)
    .where(and(eq(child.sourceTaskId, taskId), eq(child.status, "done"), exists(pendingMetadata(db, and(
      eq(metadataJobs.taskId, child.id), eq(metadataJobs.kind, "task_summary"),
    )))))

export const readHandoffs = (db: Reader, taskId: string) =>
  db.select({ taskId: child.id, title: child.title, summary: child.summary }).from(child)
    .where(and(eq(child.sourceTaskId, taskId), eq(child.status, "done"), notExists(pendingMetadata(db, and(
      eq(metadataJobs.taskId, child.id), eq(metadataJobs.kind, "task_summary"),
    )))))
    .orderBy(asc(child.updatedAt), asc(child.id))
    .pipe(Effect.map((rows): TaskHandoff[] => rows.flatMap(({ summary, ...row }) => summary === null ? [] : [{ ...row, summary }])))

export const claimMetadata = (db: EffectSQLiteBunDatabase, scope: "tasks" | "improve") => db.transaction((tx) => Effect.gen(function*() {
  const now = yield* Clock.currentTimeMillis
  const source = alias(tasks, "preparation_source")
  const owner = alias(tasks, "preparation_task")
  const sourceJob = alias(metadataJobs, "source_job")
  const sourcePending = tx.select({ id: source.id }).from(owner)
    .innerJoin(source, eq(owner.sourceTaskId, source.id))
    .where(and(eq(owner.id, metadataJobs.taskId), exists(tx.select({ id: sourceJob.id }).from(sourceJob)
      .where(and(eq(sourceJob.taskId, source.id), eq(sourceJob.kind, "task_summary"))))))
  const startup = alias(metadataJobs, "task_startup")
  const startupPending = tx.select({ id: startup.id }).from(startup)
    .where(and(eq(startup.taskId, metadataJobs.taskId), eq(startup.kind, "new_task")))
  const next = tx.select({ id: metadataJobs.id }).from(metadataJobs).where(and(
    scope === "improve" ? eq(metadataJobs.kind, "improve_title") : ne(metadataJobs.kind, "improve_title"),
    or(isNull(metadataJobs.leaseUntil), lte(metadataJobs.leaseUntil, now)),
    or(ne(metadataJobs.kind, "new_task"), notExists(sourcePending)),
    or(ne(metadataJobs.kind, "task_summary"), notExists(startupPending)),
  )).orderBy(asc(metadataJobs.id)).limit(1)
  return yield* tx.update(metadataJobs).set({ leaseUntil: now + 25_000, attempt: sql`${metadataJobs.attempt} + 1` })
    .where(eq(metadataJobs.id, next)).returning().get()
}))

export type MetadataInput = {
  readonly kind: PipelineJob
  readonly data: object
  readonly fallbackText?: string
  readonly throughMessageId?: number
}

export const readMetadataInput = (db: EffectSQLiteBunDatabase, job: Job) => db.transaction((tx) => Effect.gen(function*() {
  const { kind, taskId, chatId, improvementId } = job
  if (kind === "improve_title" && improvementId !== null) {
    const run = yield* tx.select({ prompt: improvements.prompt }).from(improvements).where(eq(improvements.id, improvementId)).get()
    return run === undefined ? undefined : { kind, data: run, fallbackText: run.prompt }
  }
  if (kind === "chat_title" && chatId !== null) {
    const chat = yield* tx.select({ taskId: taskChats.taskId }).from(taskChats).where(eq(taskChats.id, chatId)).get()
    const opening = yield* openingMessage(tx, chatId)
    if (chat === undefined || opening === undefined) return undefined
    const task = yield* tx.select({ title: tasks.title, description: tasks.description, previewDescription: tasks.previewDescription })
      .from(tasks).where(eq(tasks.id, chat.taskId)).get()
    const siblings = yield* tx.select({ title: taskChats.title }).from(taskChats)
      .where(and(eq(taskChats.taskId, chat.taskId), ne(taskChats.id, chatId))).orderBy(desc(taskChats.createdAt)).limit(20)
    return { kind, data: { prompt: opening.text, task, siblingTitles: siblings.flatMap(({ title }) => title ?? []) }, fallbackText: opening.text }
  }
  if (taskId === null) return undefined
  const task = yield* tx.select().from(tasks).where(eq(tasks.id, taskId)).get()
  if (task === undefined) return undefined
  const opening = yield* openingMessage(tx, taskId)
  if (kind === "task_summary") {
    const throughMessageId = (yield* latestTaskMessage(tx, taskId))?.id ?? 0
    const transcript = yield* tx.select({
      role: threadMessages.role, text: threadMessages.text, chatTitle: taskChats.title,
    }).from(threadMessages).innerJoin(taskChats, eq(taskChats.id, threadMessages.chatId))
      .where(and(eq(taskChats.taskId, taskId), visibleChatMessage)).orderBy(desc(threadMessages.id)).limit(30)
    const chatSummaries = yield* tx.select({ title: taskChats.title, summary: taskChats.summary }).from(taskChats)
      .where(and(eq(taskChats.taskId, taskId), isNotNull(taskChats.summary))).orderBy(desc(taskChats.createdAt)).limit(12)
    const latestReply = transcript.find(({ role }) => role === "assistant")?.text
    return {
      kind, throughMessageId,
      data: { title: task.title, description: task.description || task.previewDescription, originalRequest: opening?.text,
        status: task.status, previousSummary: task.summary?.text,
        chatSummaries: chatSummaries.map(({ title, summary }) => ({ title, summary: summary?.slice(0, 1_600) })),
        recentMessages: transcript.reverse().map((message) => ({ ...message, text: message.text.slice(0, 1_600) })) },
      fallbackText: latestReply === undefined ? task.summary?.text ?? "No agent result has been recorded."
        : `Excerpt from the latest saved agent reply:\n\n${latestReply.slice(0, 1_400)}`,
    }
  }
  const source = task.sourceTaskId === null ? undefined : yield* tx.select({
    title: tasks.title, description: tasks.description, previewDescription: tasks.previewDescription, summary: tasks.summary,
  }).from(tasks).where(eq(tasks.id, task.sourceTaskId)).get()
  return { kind, data: { prompt: opening?.text, title: task.title, description: task.description || task.previewDescription, source } }
}))

export type MetadataOutput = { readonly title?: string; readonly description?: string; readonly summary?: string }

const activeAttempt = (job: Job) => and(
  eq(metadataJobs.id, job.id), eq(metadataJobs.attempt, job.attempt), isNotNull(metadataJobs.leaseUntil),
)

export const releaseMetadata = (db: EffectSQLiteBunDatabase, job: Job) =>
  db.update(metadataJobs).set({ leaseUntil: null }).where(activeAttempt(job))

export const finishMetadata = (
  db: EffectSQLiteBunDatabase, job: Job, input: MetadataInput | undefined, output: MetadataOutput,
) => db.transaction((tx) => Effect.gen(function*() {
  const saved = yield* tx.delete(metadataJobs).where(activeAttempt(job)).returning().get()
  if (saved === undefined || input === undefined) return
  const { kind, taskId, chatId, improvementId } = saved
  if (kind === "improve_title" && improvementId !== null && output.title !== undefined) {
    yield* tx.update(improvements).set({ title: output.title }).where(eq(improvements.id, improvementId))
  }
  if (kind === "chat_title" && chatId !== null && output.title !== undefined) {
    yield* tx.update(taskChats).set({ title: output.title }).where(eq(taskChats.id, chatId))
  }
  if (taskId === null) return
  const now = yield* Clock.currentTimeMillis
  const touch = { updatedAt: now, revision: sql`${tasks.revision} + 1` }
  if (kind === "task_summary" && output.summary !== undefined && input.throughMessageId !== undefined) {
    yield* tx.update(tasks).set({
      ...touch, summary: { text: output.summary, throughMessageId: input.throughMessageId, generatedAt: now },
    }).where(eq(tasks.id, taskId))
  }
  const title = saved.writeTitle ? output.title : undefined
  if (kind === "task_title" && title !== undefined) {
    yield* tx.update(tasks).set({ ...touch, title }).where(eq(tasks.id, taskId))
  }
  if (kind === "new_task") {
    const task = yield* tx.update(tasks).set({ ...touch, title, previewDescription: output.description })
      .where(eq(tasks.id, taskId)).returning().get()
    if (task === undefined) return
    const source = task.sourceTaskId === null ? undefined : yield* tx.select({
      taskId: tasks.id, title: tasks.title, description: tasks.description, previewDescription: tasks.previewDescription, summary: tasks.summary,
    }).from(tasks).where(eq(tasks.id, task.sourceTaskId)).get()
    yield* tx.update(taskChats).set({ context: {
      description: task.description || task.previewDescription || "", summaries: [],
      ...(source === undefined ? {} : { sourceTask: {
        taskId: source.taskId, title: source.title, description: source.description || source.previewDescription || "", summary: source.summary,
      } }),
    } }).where(eq(taskChats.id, taskId))
  }
}))
