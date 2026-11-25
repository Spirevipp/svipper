import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import { Improvement, Task, TaskId, TaskPriority, TaskStatus } from "../api"
import { SettingsMessage, SettingsModel } from "./settings-model"

export const Draft = Schema.Struct({
  id: Schema.NullOr(TaskId),
  revision: Schema.Int,
  title: Schema.String,
  description: Schema.String,
  status: TaskStatus,
  priority: TaskPriority,
  tags: Schema.String,
  prerequisiteIds: Schema.Array(TaskId),
})
export type Draft = typeof Draft.Type

export const Theme = Schema.Literals(["dark", "light"])
export const Page = Schema.Literals(["graph", "improve", "settings"])

const ImproveModel = Schema.Struct({
  requests: Schema.Array(Improvement),
  prompt: Schema.String,
  requestId: Schema.NullOr(TaskId),
  sending: Schema.Boolean,
  loading: Schema.Boolean,
  loaded: Schema.Boolean,
  loadFailed: Schema.Boolean,
  sendError: Schema.NullOr(Schema.String),
  retrying: Schema.NullOr(Improvement.fields.id),
  retryError: Schema.NullOr(Schema.String),
})

export const taskDraft = (task?: Task): Draft => ({
  id: task?.id ?? null,
  revision: task?.revision ?? 0,
  title: task?.title ?? "",
  description: task?.description ?? "",
  status: task?.status ?? "todo",
  priority: task?.priority ?? "normal",
  tags: task?.tags.join(", ") ?? "",
  prerequisiteIds: task?.prerequisiteIds ?? [],
})

export const Model = Schema.Struct({
  theme: Theme,
  page: Page,
  improve: ImproveModel,
  settings: SettingsModel,
  tasks: Schema.Array(Task),
  loadState: Schema.Literals(["loading", "ready", "failed"]),
  draft: Schema.NullOr(Draft),
  dirty: Schema.Boolean,
  saving: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
})
export type Model = typeof Model.Type

export const Message = defineMessageUnion({
  SettingsEvent: { event: SettingsMessage },
  SelectedPage: { page: Page },
  ChangedImprovePrompt: { prompt: Schema.String },
  SubmittedImprove: {},
  RefreshImprove: {},
  ReceivedImprovements: { requests: Schema.Array(Improvement) },
  FailedToLoadImprovements: {},
  QueuedImprovement: { request: Improvement },
  FailedToQueueImprovement: { requestId: Schema.NullOr(TaskId), error: Schema.String },
  ClickedRetryImprovement: { id: Improvement.fields.id },
  RetriedImprovement: { request: Improvement },
  FailedToRetryImprovement: { error: Schema.String },
  ClickedTheme: {},
  StoredTheme: {},
  ClickedRefresh: {},
  ClickedNewTask: {},
  SelectedTask: { id: TaskId },
  ClosedEditor: {},
  ChangedText: { field: Schema.Literals(["title", "description", "tags"]), value: Schema.String },
  ChangedStatus: { value: TaskStatus },
  ChangedPriority: { value: TaskPriority },
  ToggledPrerequisite: { id: TaskId },
  SubmittedTask: {},
  ReceivedTasks: { tasks: Schema.Array(Task) },
  FailedToLoadTasks: {},
  SavedTask: { task: Task },
  FailedToSaveTask: { message: Schema.String },
})
export type Message = typeof Message.Type
