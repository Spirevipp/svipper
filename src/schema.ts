import { sql } from "drizzle-orm"
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core"
import { ChatDelivery, ChatMode, ChatTurnState, PipelineJob, ScopedModelDefault, type ChatContext, type ImproveChatContext, type OpenCodeModel, type ProjectTarget, type SavedTaskSummary } from "./api"

export const tasks = sqliteTable("tasks", {
  id: text().primaryKey(),
  sourceTaskId: text("source_task_id").references((): AnySQLiteColumn => tasks.id, { onDelete: "set null" }),
  project: text({ mode: "json" }).$type<ProjectTarget>(),
  title: text().notNull(),
  description: text().notNull().default(""),
  previewDescription: text("preview_description"),
  summary: text({ mode: "json" }).$type<SavedTaskSummary>(),
  status: text({ enum: ["todo", "pending", "in_progress", "blocked", "waiting_on_input", "done"] }).notNull().default("todo"),
  priority: text({ enum: ["low", "normal", "high"] }).notNull().default("normal"),
  revision: integer().notNull().default(1),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (task) => [
  check("tasks_title_length", sql`length(trim(${task.title})) between 1 and 160`),
  check("tasks_description_length", sql`length(${task.description}) <= 10000`),
  check("tasks_valid_status", sql`${task.status} in ('todo', 'pending', 'in_progress', 'blocked', 'waiting_on_input', 'done')`),
  check("tasks_valid_priority", sql`${task.priority} in ('low', 'normal', 'high')`),
  check("tasks_positive_revision", sql`${task.revision} > 0`),
])

export const taskTags = sqliteTable("task_tags", {
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  tag: text().notNull(),
}, (tag) => [
  primaryKey({ columns: [tag.taskId, tag.tag] }),
  check("task_tags_length", sql`length(trim(${tag.tag})) between 1 and 32`),
])

export const taskDependencies = sqliteTable("task_dependencies", {
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  prerequisiteId: text("prerequisite_id").notNull().references(() => tasks.id, { onDelete: "restrict" }),
}, (edge) => [
  primaryKey({ columns: [edge.taskId, edge.prerequisiteId] }),
  index("task_dependencies_by_prerequisite").on(edge.prerequisiteId),
  check("task_dependencies_distinct_tasks", sql`${edge.taskId} <> ${edge.prerequisiteId}`),
])

export const taskChats = sqliteTable("task_chats", {
  id: text().primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
  context: text({ mode: "json" }).$type<ChatContext>().notNull(),
  summary: text(),
  title: text(),
  sessionId: text("session_id"),
  model: text({ mode: "json" }).$type<OpenCodeModel>(),
  mode: text({ enum: ChatMode.literals }).notNull().default("build"),
  worktreeDirectory: text("worktree_directory"),
}, (chat) => [
  index("task_chats_by_task").on(chat.taskId, chat.createdAt),
  uniqueIndex("task_chats_by_session").on(chat.sessionId),
])

export const threadMessages = sqliteTable("thread_messages", {
  id: integer().primaryKey({ autoIncrement: true }),
  chatId: text("chat_id").notNull().references(() => taskChats.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  role: text({ enum: ["user", "assistant"] }).notNull(),
  text: text().notNull(),
  createdAt: integer("created_at").notNull(),
  agentState: text("agent_state", { enum: [...ChatTurnState.literals, "edited"] }),
  agentLeaseUntil: integer("agent_lease_until"),
  agentOverride: integer("agent_override", { mode: "boolean" }).notNull().default(false),
  agentQueueOverride: integer("agent_queue_override", { mode: "boolean" }).notNull().default(false),
  agentDelivery: text("agent_delivery", { enum: ChatDelivery.literals }).notNull().default("queue"),
  agentPosition: integer("agent_position"),
  agentDispatchOrder: integer("agent_dispatch_order"),
  agentSteerOf: integer("agent_steer_of"),
}, (message) => [
  uniqueIndex("thread_messages_by_request").on(message.chatId, message.requestId),
  index("thread_messages_agent_queue").on(message.agentState, message.id),
  index("thread_messages_by_lease").on(message.agentLeaseUntil).where(sql`${message.agentLeaseUntil} is not null`),
  check("thread_messages_valid_role", sql`${message.role} in ('user', 'assistant')`),
  check("thread_messages_text_length", sql`length(trim(${message.text})) between 1 and 12000`),
])

export const visibleChatMessage = sql`${threadMessages.agentState} is not 'edited'`

export const agentRuns = sqliteTable("agent_runs", {
  id: integer().primaryKey({ autoIncrement: true }),
  kind: text({ enum: ["BUILD", "DISCUSS"] }).notNull(),
  status: text({ enum: ["queued", "running", "done"] }).notNull().default("queued"),
  position: integer(),
}, (run) => [
  check("agent_runs_valid_kind", sql`${run.kind} in ('BUILD', 'DISCUSS')`),
  check("agent_runs_valid_status", sql`${run.status} in ('queued', 'running', 'done')`),
  index("agent_runs_by_queue").on(run.kind, run.status, run.id),
  uniqueIndex("agent_runs_one_running_build").on(run.kind)
    .where(sql`${run.kind} = 'BUILD' and ${run.status} = 'running'`),
])

export const executionSettings = sqliteTable("execution_settings", {
  singleton: integer().primaryKey(),
  parallelLimit: integer("parallel_limit").notNull(),
  overrideIgnoresLimit: integer("override_ignores_limit", { mode: "boolean" }).notNull(),
}, (settings) => [
  check("execution_settings_singleton", sql`${settings.singleton} = 1`),
  check("execution_settings_parallel_limit", sql`${settings.parallelLimit} between 1 and 32`),
])

export const improveTasks = sqliteTable("improve_tasks", {
  id: text().primaryKey(),
  title: text(),
  description: text().notNull(),
  complete: integer({ mode: "boolean" }).notNull().default(false),
  project: text({ mode: "json" }).$type<ProjectTarget>(),
  createdAt: integer("created_at").notNull(),
})

export const improveChats = sqliteTable("improve_chats", {
  id: text().primaryKey(),
  taskId: text("task_id").notNull().references(() => improveTasks.id, { onDelete: "cascade" }),
  title: text(),
  createdAt: integer("created_at").notNull(),
  model: text({ mode: "json" }).$type<OpenCodeModel>(),
  sessionId: text("session_id"),
  context: text({ mode: "json" }).$type<ImproveChatContext>(),
}, (chat) => [
  index("improve_chats_by_task").on(chat.taskId, chat.createdAt),
])

export const improvements = sqliteTable("improvements", {
  id: integer().primaryKey().references(() => agentRuns.id, { onDelete: "cascade" }),
  retryOf: integer("retry_of").references((): AnySQLiteColumn => improvements.id),
  requestId: text("request_id").notNull().unique(),
  prompt: text().notNull(),
  project: text({ mode: "json" }).$type<ProjectTarget>(),
  title: text(),
  model: text({ mode: "json" }).$type<OpenCodeModel>(),
  queuedAt: integer("queued_at").notNull(),
  sessionId: text("session_id"),
  chatId: text("chat_id").references(() => improveChats.id),
  delivery: text({ enum: ChatDelivery.literals }).notNull().default("queue"),
  steeringOf: integer("steering_of").references((): AnySQLiteColumn => improvements.id),
  discarded: integer({ mode: "boolean" }).notNull().default(false),
  outcome: text({ enum: ["succeeded", "failed", "interrupted", "skipped", "stopped", "cancelled"] }),
  control: text({ enum: ["stop", "cancel"] }),
  detail: text(),
  finishedAt: integer("finished_at"),
}, (improvement) => [
  index("improvements_by_chat").on(improvement.chatId, improvement.id),
  uniqueIndex("improvements_one_retry_per_run").on(improvement.retryOf),
  check("improvements_prompt_length", sql`length(trim(${improvement.prompt})) between 1 and 12000`),
  check("improvements_valid_outcome", sql`${improvement.outcome} in ('succeeded', 'failed', 'interrupted', 'skipped', 'stopped', 'cancelled')`),
  check("improvements_valid_control", sql`${improvement.control} in ('stop', 'cancel')`),
])

export const metadataJobs = sqliteTable("metadata_jobs", {
  id: integer().primaryKey({ autoIncrement: true }),
  key: text().notNull().unique(),
  kind: text({ enum: PipelineJob.literals }).notNull(),
  taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  chatId: text("chat_id").references(() => taskChats.id, { onDelete: "cascade" }),
  improvementId: integer("improvement_id").references(() => improvements.id, { onDelete: "cascade" }),
  leaseUntil: integer("lease_until"),
  attempt: integer().notNull().default(0),
  writeTitle: integer("write_title", { mode: "boolean" }).notNull().default(true),
  regeneration: integer({ mode: "boolean" }).notNull().default(false),
}, (job) => [
  index("metadata_jobs_by_task").on(job.taskId, job.kind),
  index("metadata_jobs_by_chat").on(job.chatId),
  index("metadata_jobs_by_improvement").on(job.improvementId),
])

export const opencodeSettings = sqliteTable("opencode_settings", {
  singleton: integer().primaryKey(),
  providerID: text("provider_id").notNull(),
  modelID: text("model_id").notNull(),
  variant: text(),
}, (settings) => [
  check("opencode_settings_singleton", sql`${settings.singleton} = 1`),
])

export const pipelineModels = sqliteTable("pipeline_models", {
  job: text({ enum: PipelineJob.literals }).primaryKey(),
  providerID: text("provider_id").notNull(),
  modelID: text("model_id").notNull(),
  variant: text(),
})

export const scopedModelDefaults = sqliteTable("scoped_model_defaults", {
  scope: text({ enum: ScopedModelDefault.literals }).primaryKey().notNull(),
  providerID: text("provider_id").notNull(),
  modelID: text("model_id").notNull(),
  variant: text(),
})

export const opencodeAddedProviders = sqliteTable("opencode_added_providers", {
  id: text().primaryKey(),
})

export const opencodeDisabledProviders = sqliteTable("opencode_disabled_providers", {
  id: text().primaryKey(),
})

export type UsageConnection = {
  readonly kind: "api" | "subscription"
  readonly accountId: string | null
}

export const tokenUsageRuns = sqliteTable("token_usage_runs", {
  id: text().primaryKey(),
  sessionId: text("session_id").notNull(),
  openedAt: integer("opened_at").notNull(),
  closedAt: integer("closed_at"),
  retryAt: integer("retry_at").notNull(),
  connections: text({ mode: "json" }).$type<Readonly<Record<string, UsageConnection>>>().notNull(),
}, (run) => [
  index("token_usage_runs_by_retry").on(run.retryAt),
  index("token_usage_runs_by_session").on(run.sessionId),
])

export const tokenUsage = sqliteTable("token_usage", {
  sessionId: text("session_id").notNull(),
  messageId: text("message_id").notNull(),
  chatSessionId: text("chat_session_id").notNull(),
  providerId: text("provider_id").notNull(),
  modelId: text("model_id").notNull(),
  accountId: text("account_id"),
  kind: text({ enum: ["api", "subscription", "unattributed"] }).notNull(),
  recordedAt: integer("recorded_at").notNull(),
  input: integer().notNull(),
  output: integer().notNull(),
  reasoning: integer().notNull(),
  cacheRead: integer("cache_read").notNull(),
  cacheWrite: integer("cache_write").notNull(),
}, (usage) => [
  primaryKey({ columns: [usage.sessionId, usage.messageId] }),
  index("token_usage_by_connection").on(usage.kind, usage.providerId, usage.accountId, usage.modelId),
])
