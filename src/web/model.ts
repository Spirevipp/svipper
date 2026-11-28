import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import {
  ChatContext, CreatedThread, Improvement, ImprovementAction, NewThread, Task, TaskChatActivity, TaskConversation, TaskId, TaskPriority,
  TaskStatus, ThreadMessage, ThreadRelation,
} from "../api"
import { SettingsMessage, SettingsModel } from "./settings-model"

export const Draft = Schema.Struct({
  id: TaskId,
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
export const Page = Schema.Literals(["new", "chats", "graph", "improve", "settings"])
const LoadState = Schema.Literals(["loading", "ready", "failed"])
export const GraphChatOrigin = Schema.Struct({
  left: Schema.Number,
  top: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  zoom: Schema.Number,
})

const ThreadState = Schema.Struct({
  ...TaskConversation.fields,
  taskId: TaskId,
  chatId: Schema.NullOr(TaskId),
  context: Schema.NullOr(ChatContext),
  listOpen: Schema.Boolean,
  entrance: Schema.Union([Schema.Literals(["slide", "none"]), GraphChatOrigin]),
  loadState: LoadState,
  reply: Schema.String,
  requestId: Schema.NullOr(TaskId),
  sending: Schema.Boolean,
  creatingChat: Schema.Boolean,
  createChatRequestId: Schema.NullOr(TaskId),
  error: Schema.NullOr(Schema.String),
})

const NewThreadState = Schema.Struct({
  text: Schema.String,
  source: NewThread.fields.source,
  requestId: Schema.NullOr(TaskId),
  saving: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
})

const ImproveModel = Schema.Struct({
  requests: Schema.Array(Improvement),
  prompt: Schema.String,
  requestId: Schema.NullOr(TaskId),
  sending: Schema.Boolean,
  loading: Schema.Boolean,
  loadVersion: Schema.Int,
  loaded: Schema.Boolean,
  loadFailed: Schema.Boolean,
  sendError: Schema.NullOr(Schema.String),
  retrying: Schema.NullOr(Improvement.fields.id),
  retryError: Schema.NullOr(Schema.String),
  queueMutation: Schema.Boolean,
  queueError: Schema.NullOr(Schema.String),
  draggedId: Schema.NullOr(Improvement.fields.id),
  dropTarget: Schema.NullOr(Improvement.fields.id),
})

export const taskDraft = (task: Task): Draft => ({
  id: task.id,
  revision: task.revision,
  title: task.title,
  description: task.description,
  status: task.status,
  priority: task.priority,
  tags: task.tags.join(", "),
  prerequisiteIds: task.prerequisiteIds,
})

export const Model = Schema.Struct({
  theme: Theme,
  page: Page,
  improve: ImproveModel,
  settings: SettingsModel,
  tasks: Schema.Array(Task),
  chatList: Schema.Struct({
    activity: Schema.Array(TaskChatActivity),
    expandedTaskIds: Schema.Array(TaskId),
    loadState: LoadState,
    version: Schema.Int,
  }),
  graphRootId: Schema.NullOr(TaskId),
  graphTaskId: Schema.NullOr(TaskId),
  graphPreviewTaskId: Schema.NullOr(TaskId),
  graphTransition: Schema.Struct({ version: Schema.Int, active: Schema.Boolean, fromRootId: Schema.NullOr(TaskId) }),
  loadState: LoadState,
  newThread: NewThreadState,
  thread: Schema.NullOr(ThreadState),
  threadVersion: Schema.Int,
  draft: Schema.NullOr(Draft),
  dirty: Schema.Boolean,
  taskAction: Schema.Literals(["idle", "saving", "confirmingRemoval", "removing"]),
  error: Schema.NullOr(Schema.String),
})
export type Model = typeof Model.Type

export const Message = defineMessageUnion({
  SettingsEvent: { event: SettingsMessage },
  SelectedPage: { page: Page },
  ChangedImprovePrompt: { prompt: Schema.String },
  SubmittedImprove: {},
  RefreshImprove: {},
  ReceivedImprovements: { requests: Schema.Array(Improvement), version: Schema.Int },
  FailedToLoadImprovements: { version: Schema.Int },
  QueuedImprovement: { request: Improvement },
  FailedToQueueImprovement: { requestId: Schema.NullOr(TaskId), error: Schema.String },
  ClickedRetryImprovement: { id: Improvement.fields.id },
  RetriedImprovement: { request: Improvement },
  FailedToRetryImprovement: { error: Schema.String },
  ClickedImprovementControl: { id: Improvement.fields.id, action: ImprovementAction },
  DraggedImprovement: { id: Improvement.fields.id },
  EnteredImprovementDropTarget: { id: Improvement.fields.id },
  LeftImprovementDropTarget: { id: Improvement.fields.id },
  EndedImprovementDrag: {},
  DroppedImprovement: { target: Improvement.fields.id },
  MovedImprovement: { id: Improvement.fields.id, target: Improvement.fields.id },
  ChangedImprovementQueue: { requests: Schema.Array(Improvement) },
  FailedToChangeImprovementQueue: { error: Schema.String },
  ClickedTheme: {},
  StoredTheme: {},
  FinishedGraphTransition: { version: Schema.Int },
  SelectedGraphRoot: { id: Schema.NullOr(TaskId) },
  ClickedRefresh: {},
  DeselectedGraphTask: {},
  ClickedGraphTask: { id: TaskId },
  DismissedGraphTaskPreview: { id: TaskId },
  SelectedTask: { id: TaskId, chatId: Schema.optionalKey(TaskId) },
  ToggledTaskChats: { id: TaskId },
  FollowingNewMessages: {},
  RetriedChatActivity: {},
  ReceivedChatActivity: { activity: Schema.Array(TaskChatActivity), version: Schema.Int },
  FailedToLoadChatActivity: { version: Schema.Int },
  MeasuredGraphChatOrigin: { id: TaskId, origin: Schema.NullOr(GraphChatOrigin) },
  FinishedGraphChatEntrance: { version: Schema.Int },
  ToggledChatList: {},
  ClosedThread: {},
  ViewedThreadGraph: {},
  ClickedThreadDetails: { id: TaskId },
  ChangedThreadPrompt: { text: Schema.String },
  StartedFollowUp: { id: TaskId },
  ChangedThreadRelation: { relation: ThreadRelation },
  ClearedThreadSource: {},
  SubmittedNewThread: {},
  CreatedThread: { result: CreatedThread },
  FailedToCreateThread: { error: Schema.String, requestId: TaskId },
  SelectedTaskChat: { id: TaskId },
  ClickedNewTaskChat: {},
  CreatedTaskChat: { conversation: TaskConversation, version: Schema.Int },
  FailedToCreateTaskChat: { error: Schema.String, requestId: TaskId, version: Schema.Int },
  RetryTaskChat: {},
  ReceivedTaskChat: { conversation: TaskConversation, version: Schema.Int },
  RevealedTaskChat: {},
  FailedToLoadTaskChat: { version: Schema.Int },
  ChangedThreadReply: { text: Schema.String },
  SubmittedThreadReply: {},
  SentThreadReply: { message: ThreadMessage, version: Schema.Int },
  FailedToSendThreadReply: { error: Schema.String, requestId: TaskId, version: Schema.Int },
  SubmittedThreadStatus: { status: Schema.Literals(["pending", "done"]) },
  ClosedEditor: {},
  ChangedText: { field: Schema.Literals(["title", "description", "tags"]), value: Schema.String },
  ChangedPriority: { value: TaskPriority },
  ToggledPrerequisite: { id: TaskId },
  SubmittedTask: {},
  ClickedRemoveTask: {},
  CancelledTaskRemoval: {},
  ConfirmedTaskRemoval: {},
  ReceivedTasks: { tasks: Schema.Array(Task) },
  FailedToLoadTasks: {},
  SavedTask: { task: Task, keepEditor: Schema.Boolean },
  RemovedTask: { id: TaskId },
  FailedTaskAction: { message: Schema.String },
})
export type Message = typeof Message.Type
