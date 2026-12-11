import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"

import { Idea, IdeaChange, IdeaError, IdeaIssue } from "./ideas-contract"

export const DatabaseStatus = Schema.Struct({ version: Schema.String })

export const TaskId = Schema.String.check(Schema.isUUID(4))
export const TaskStatus = Schema.Literals(["todo", "pending", "in_progress", "blocked", "waiting_on_input", "done"])
export const TaskPriority = Schema.Literals(["low", "normal", "high"])

const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const TaskDescription = Schema.String.check(Schema.isMaxLength(10_000))
export const ProjectName = Schema.String.check(Schema.isMaxLength(100), Schema.isPattern(/^\S(?:[^\r\n]*\S)?$/u))
export const ProjectPath = Schema.String.check(Schema.isMaxLength(4096), Schema.isPattern(/\S/u))
export const ProjectTarget = Schema.Struct({ name: ProjectName, directory: ProjectPath })
export type ProjectTarget = typeof ProjectTarget.Type
export const ProjectFolder = Schema.Struct({
  ...ProjectTarget.fields, path: ProjectPath, source: Schema.Literals(["config", "local", "environment"]), available: Schema.Boolean,
})
export type ProjectFolder = typeof ProjectFolder.Type
export const ProjectSettings = Schema.Struct({
  sourceDir: ProjectPath, configFile: ProjectPath, overrideFile: ProjectPath, projects: Schema.Array(ProjectFolder),
})
export type ProjectSettings = typeof ProjectSettings.Type
export const ProjectEdit = Schema.Struct({
  name: ProjectName, path: Schema.NullOr(ProjectPath), createOnly: Schema.optionalKey(Schema.Literal(true)),
})
export type ProjectEdit = typeof ProjectEdit.Type
export class ProjectError extends Schema.TaggedError<ProjectError>()("ProjectError", { message: Schema.String }, { httpApiStatus: 422 }) {}

export const IdeasBoard = Schema.Struct({
  project: ProjectTarget, ideasDirectory: ProjectPath, ideas: Schema.Array(Idea), issues: Schema.Array(IdeaIssue),
})
export type IdeasBoard = typeof IdeasBoard.Type

export const Title = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(160))
export const SavedTaskSummary = Schema.Struct({
  text: Schema.String, throughMessageId: Schema.Int, generatedAt: Schema.Int,
})
export type SavedTaskSummary = typeof SavedTaskSummary.Type
export const TaskHandoff = Schema.Struct({ taskId: TaskId, title: Title, summary: SavedTaskSummary })
export type TaskHandoff = typeof TaskHandoff.Type
export const TitleChange = Schema.Struct({
  chatId: Schema.optionalKey(TaskId),
  title: Schema.optionalKey(Title),
})
export type TitleChange = typeof TitleChange.Type
const TaskFields = {
  title: Title,
  description: TaskDescription,
  status: TaskStatus,
  priority: TaskPriority,
  tags: Schema.Array(
    Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(32), Schema.isPattern(/^[^,\r\n]+$/u)),
  ).check(Schema.isMaxLength(20)),
  prerequisiteIds: Schema.Array(TaskId).check(Schema.isMaxLength(100)),
}

export const TaskInput = Schema.Struct(TaskFields)
export type TaskInput = typeof TaskInput.Type

export const TaskEdit = Schema.Struct({ ...TaskFields, revision: Revision })
export type TaskEdit = typeof TaskEdit.Type

export const Task = Schema.Struct({
  ...TaskFields,
  id: TaskId,
  sourceTaskId: Schema.NullOr(TaskId),
  project: Schema.optionalKey(Schema.NullOr(ProjectTarget)),
  previewDescription: Schema.optionalKey(Schema.NullOr(TaskDescription)),
  summary: Schema.optionalKey(Schema.NullOr(SavedTaskSummary)),
  metadataPending: Schema.optionalKey(Schema.Boolean),
  revision: Revision,
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
})
export type Task = typeof Task.Type

const OpenCodeId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))
export const OpenCodeModel = Schema.Struct({
  providerID: OpenCodeId,
  id: OpenCodeId,
  variant: Schema.NullOr(OpenCodeId),
})
export type OpenCodeModel = typeof OpenCodeModel.Type
export const ChatModel = Schema.NullOr(OpenCodeModel)
export type ChatModel = typeof ChatModel.Type

export const ThreadRelation = Schema.Literals(["follow_up", "prerequisite", "dependent"])
export const ThreadTextLimit = 12_000
const ThreadText = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(ThreadTextLimit))
export const ChatMode = Schema.Literals(["discussion", "build", "worktree"])
export type ChatMode = typeof ChatMode.Type
export const ChatDelivery = Schema.Literals(["queue", "steer"])
export type ChatDelivery = typeof ChatDelivery.Type
export const ThreadMessageInput = Schema.Struct({
  requestId: TaskId, text: ThreadText, mode: Schema.optionalKey(ChatMode), override: Schema.optionalKey(Schema.Boolean),
  delivery: Schema.optionalKey(ChatDelivery),
})
export type ThreadMessageInput = typeof ThreadMessageInput.Type
export const NewThread = Schema.Struct({
  ...ThreadMessageInput.fields,
  model: Schema.optionalKey(ChatModel),
  projectName: Schema.optionalKey(ProjectName),
  expectedProjectDirectory: Schema.optionalKey(ProjectPath),
  source: Schema.NullOr(Schema.Struct({ id: TaskId, relation: ThreadRelation })),
})
export type NewThread = typeof NewThread.Type
export const CreatedThread = Schema.Struct({ task: Task, sourceTask: Schema.NullOr(Task) })
export type CreatedThread = typeof CreatedThread.Type
export const ChatTurnState = Schema.Literals(["queued", "running", "answered", "failed", "interrupted", "model_unavailable", "project_unavailable", "worktree_unavailable"])
export type ChatTurnState = typeof ChatTurnState.Type
export const ThreadMessage = Schema.Struct({
  id: Schema.Int,
  role: Schema.Literals(["user", "assistant"]),
  text: ThreadText,
  createdAt: Schema.Int,
  turnState: Schema.optionalKey(Schema.NullOr(ChatTurnState)),
  delivery: Schema.optionalKey(ChatDelivery),
})
export type ThreadMessage = typeof ThreadMessage.Type

const QueuedMessageId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
export const ChatQueueChange = Schema.Union([
  Schema.Struct({ action: Schema.Literals(["steer", "edit", "delete"]), messageId: QueuedMessageId }),
  Schema.Struct({ action: Schema.Literal("reorder"), expected: Schema.Array(QueuedMessageId), order: Schema.Array(QueuedMessageId) }),
])
export type ChatQueueChange = typeof ChatQueueChange.Type

export const TaskChat = Schema.Struct({ id: TaskId, createdAt: Schema.Int, title: Schema.NullOr(Schema.String) })
export type TaskChat = typeof TaskChat.Type
export const TaskChatActivity = Schema.Struct({
  ...TaskChat.fields,
  taskId: TaskId,
  lastActivityAt: Schema.Int,
  mode: Schema.optionalKey(ChatMode),
  queuedInputs: Schema.optionalKey(Schema.Int),
  running: Schema.optionalKey(Schema.Boolean),
  queuePosition: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  queueMessageId: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  queueOverride: Schema.optionalKey(Schema.Boolean),
})
export type TaskChatActivity = typeof TaskChatActivity.Type
export const ChatContext = Schema.Struct({
  description: TaskDescription,
  summaries: Schema.Array(Schema.Struct({ chatId: TaskId, summary: Schema.String })),
  sourceTask: Schema.optionalKey(Schema.Struct({ taskId: TaskId, title: Title, description: TaskDescription, summary: Schema.NullOr(SavedTaskSummary) })),
})
export type ChatContext = typeof ChatContext.Type
export const ModelContextLimits = Schema.Struct({
  contextWindow: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  inputLimit: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
})
export type ModelContextLimits = typeof ModelContextLimits.Type
export const ChatUsage = Schema.Struct({
  model: ChatModel,
  limits: Schema.NullOr(ModelContextLimits),
  lastInput: Schema.NullOr(Schema.Finite),
  tokens: Schema.Struct({
    input: Schema.Finite, output: Schema.Finite, reasoning: Schema.Finite, cacheRead: Schema.Finite, cacheWrite: Schema.Finite,
  }),
})
export type ChatUsage = typeof ChatUsage.Type
export const ChatKind = Schema.Literals(["task", "improve"])
export type ChatKind = typeof ChatKind.Type
export const ChatOutput = Schema.Union([
  Schema.Struct({ type: Schema.Literal("reasoning"), id: Schema.String, text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("text"), id: Schema.String, text: Schema.String, final: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("tool"), id: Schema.String, name: Schema.String,
    status: Schema.Literals(["streaming", "running", "completed", "error"]),
    input: Schema.String, output: Schema.Array(Schema.String), error: Schema.NullOr(Schema.String),
  }),
])
export type ChatOutput = typeof ChatOutput.Type
export const ChatTranscript = Schema.Array(Schema.Struct({
  inputId: Schema.String, turnId: Schema.Int, outputs: Schema.Array(ChatOutput),
}))
export type ChatTranscript = typeof ChatTranscript.Type
export const TaskConversation = Schema.Struct({
  task: Task,
  chats: Schema.Array(TaskChat),
  chatId: TaskId,
  context: ChatContext,
  model: ChatModel,
  messages: Schema.Array(ThreadMessage),
  turnState: Schema.NullOr(ChatTurnState),
  mode: Schema.optionalKey(ChatMode),
  modeLocked: Schema.optionalKey(Schema.Boolean),
  worktreeDirectory: Schema.optionalKey(Schema.NullOr(ProjectPath)),
  metadataPending: Schema.optionalKey(Schema.Boolean),
  handoffs: Schema.optionalKey(Schema.Array(TaskHandoff)),
})
export type TaskConversation = typeof TaskConversation.Type
export const ChatQueueResult = Schema.Struct({
  conversation: TaskConversation,
  draft: Schema.NullOr(Schema.Struct({ text: ThreadText, override: Schema.Boolean })),
})
export type ChatQueueResult = typeof ChatQueueResult.Type

export class ChatNotFound extends Schema.TaggedError<ChatNotFound>()("ChatNotFound", {
  chatId: TaskId,
}, { httpApiStatus: 404 }) {}

export class ThreadConflict extends Schema.TaggedError<ThreadConflict>()("ThreadConflict", {
  reason: Schema.Literals(["blocked", "complete", "request", "prerequisite_limit", "chat_mode_locked", "invalid_override", "not_queued", "queue_changed"]),
}, { httpApiStatus: 409 }) {}

export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()("TaskNotFound", {
  id: TaskId,
}, { httpApiStatus: 404 }) {}

export class InvalidPrerequisites extends Schema.TaggedError<InvalidPrerequisites>()("InvalidPrerequisites", {
  ids: Schema.Array(TaskId),
}, { httpApiStatus: 422 }) {}

export class TaskConflict extends Schema.TaggedError<TaskConflict>()("TaskConflict", {
  reason: Schema.Literals(["cycle", "stale", "chat_running"]),
}, { httpApiStatus: 409 }) {}

export const AgentRunKind = Schema.Literals(["BUILD", "DISCUSS"])
export type AgentRunKind = typeof AgentRunKind.Type

const AgentRunId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const AgentRunInput = Schema.Struct({ kind: AgentRunKind })
const AgentRunStatus = Schema.Literals(["queued", "running", "done"])
export const AgentRun = Schema.Struct({
  ...AgentRunInput.fields,
  id: AgentRunId,
  status: AgentRunStatus,
})

export const ExecutionSettings = Schema.Struct({
  parallelLimit: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(32)),
  overrideIgnoresLimit: Schema.Boolean,
})
export type ExecutionSettings = typeof ExecutionSettings.Type
export const defaultExecutionSettings: ExecutionSettings = { parallelLimit: 4, overrideIgnoresLimit: false }

export const ImprovementPrompt = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(12_000))
export const ImprovementInput = Schema.Struct({
  requestId: TaskId, prompt: ImprovementPrompt, model: Schema.optionalKey(ChatModel), project: Schema.optionalKey(ProjectTarget),
  chatId: Schema.optionalKey(TaskId),
  delivery: Schema.optionalKey(ChatDelivery),
})
export type ImprovementInput = typeof ImprovementInput.Type
export const ImprovementOutcome = Schema.Literals(["succeeded", "failed", "interrupted", "skipped", "stopped", "cancelled"])
export type ImprovementOutcome = typeof ImprovementOutcome.Type
export const ImprovementPendingControl = Schema.Literals(["stop", "cancel"])
export type ImprovementPendingControl = typeof ImprovementPendingControl.Type
export const cancelledImprovementDetail = "Cancelled. Any edits made before cancellation remain in the working tree."
export const improvementPermissionDetail = "OpenCode requested a permission decision. Review the local OpenCode permissions and submit a new request."
export const ImprovementAction = Schema.Literals(["stop", "cancel", "start"])
export type ImprovementAction = typeof ImprovementAction.Type
export const ImprovementOrder = Schema.Struct({ expected: Schema.Array(AgentRunId), order: Schema.Array(AgentRunId) })
export type ImprovementOrder = typeof ImprovementOrder.Type
export const Improvement = Schema.Struct({
  ...ImprovementInput.fields,
  project: Schema.optionalKey(Schema.NullOr(ProjectTarget)),
  id: AgentRunId,
  retryOf: Schema.NullOr(AgentRunId),
  title: Schema.optionalKey(Schema.NullOr(Title)),
  preparing: Schema.optionalKey(Schema.Boolean),
  status: AgentRunStatus,
  queuePosition: AgentRunId,
  control: Schema.NullOr(ImprovementPendingControl),
  outcome: Schema.NullOr(ImprovementOutcome),
  detail: Schema.NullOr(Schema.String),
  sessionId: Schema.NullOr(Schema.String),
  chatId: Schema.optionalKey(Schema.NullOr(TaskId)),
  steeringOf: Schema.optionalKey(Schema.NullOr(AgentRunId)),
  queuedAt: Schema.Int,
  finishedAt: Schema.NullOr(Schema.Int),
})
export type Improvement = typeof Improvement.Type

const ImproveChatContext = Schema.Struct({
  description: Schema.String,
  summaries: Schema.Array(Schema.Struct({ chatId: TaskId, summary: Schema.String })),
})
export type ImproveChatContext = typeof ImproveChatContext.Type
export const ImproveChat = Schema.Struct({
  ...TaskChat.fields,
  model: ChatModel,
  context: Schema.NullOr(ImproveChatContext),
})
export const ImproveTask = Schema.Struct({
  id: TaskId, title: Title, description: Schema.String, complete: Schema.Boolean,
  project: Schema.NullOr(ProjectTarget), chats: Schema.Array(ImproveChat),
})
export type ImproveTask = typeof ImproveTask.Type
export const ImproveWorkspace = Schema.Struct({ tasks: Schema.Array(ImproveTask), requests: Schema.Array(Improvement) })
export type ImproveWorkspace = typeof ImproveWorkspace.Type
export const ImproveTaskChange = Schema.Union([
  Schema.Struct({ action: Schema.Literal("new_chat"), chatId: TaskId }),
  Schema.Struct({ action: Schema.Literal("model"), chatId: TaskId, model: ChatModel }),
  Schema.Struct({ action: Schema.Literal("rename"), chatId: Schema.optionalKey(TaskId), title: Title }),
  Schema.Struct({ action: Schema.Literal("complete"), value: Schema.Boolean }),
])
export type ImproveTaskChange = typeof ImproveTaskChange.Type
export const ImproveInputAction = Schema.Literals(["steer", "edit", "delete"])

export class ImproveTaskConflict extends Schema.TaggedError<ImproveTaskConflict>()(
  "ImproveTaskConflict", {}, { httpApiStatus: 409 },
) {}

export class ImprovementAlreadySubmitted extends Schema.TaggedError<ImprovementAlreadySubmitted>()(
  "ImprovementAlreadySubmitted", {}, { httpApiStatus: 409 },
) {}

export class ImprovementNotFound extends Schema.TaggedError<ImprovementNotFound>()(
  "ImprovementNotFound", { id: AgentRunId }, { httpApiStatus: 404 },
) {}

export class ImprovementNotFailed extends Schema.TaggedError<ImprovementNotFailed>()(
  "ImprovementNotFailed", { id: AgentRunId }, { httpApiStatus: 409 },
) {}

export class ImprovementControlConflict extends Schema.TaggedError<ImprovementControlConflict>()(
  "ImprovementControlConflict", { id: AgentRunId }, { httpApiStatus: 409 },
) {}

export class ImprovementOrderConflict extends Schema.TaggedError<ImprovementOrderConflict>()(
  "ImprovementOrderConflict", {}, { httpApiStatus: 409 },
) {}

export const openAiProviderId = "openai"
export const builtInOpenCodeProviderId = "opencode"
export const openCodeGoProviderId = "opencode-go"
export const OpenCodeConnectionTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("subscription") }),
  Schema.Struct({ kind: Schema.Literal("provider"), id: OpenCodeId }),
])
export type OpenCodeConnectionTarget = typeof OpenCodeConnectionTarget.Type
export const OpenCodeRemovalTarget = Schema.Union([
  OpenCodeConnectionTarget,
  Schema.Struct({ kind: Schema.Literal("all"), id: OpenCodeId }),
])
export type OpenCodeRemovalTarget = typeof OpenCodeRemovalTarget.Type
export const OpenCodeAccountSelection = Schema.Struct({ target: OpenCodeConnectionTarget, accountId: OpenCodeId })
export type OpenCodeAccountSelection = typeof OpenCodeAccountSelection.Type
const CredentialMethod = Schema.Literals(["key", "oauth", "external"])
export const OpenCodeConnectionAccount = Schema.Struct({
  id: OpenCodeId,
  label: Schema.String,
  email: Schema.optionalKey(Schema.String),
  active: Schema.Boolean,
  needsAuth: Schema.Boolean,
  method: Schema.optionalKey(CredentialMethod),
})
export type OpenCodeConnectionAccount = typeof OpenCodeConnectionAccount.Type

export const CredentialImportSource = Schema.Literals(["legacy", "database"])
export const CredentialImportSelection = Schema.Struct({ source: CredentialImportSource, id: OpenCodeId })
export type CredentialImportSelection = typeof CredentialImportSelection.Type
export const CredentialImportPreview = Schema.Array(Schema.Struct({
  source: CredentialImportSource,
  status: Schema.Literals(["ready", "missing", "unreadable"]),
  accounts: Schema.Array(Schema.Struct({
    id: OpenCodeId,
    provider: OpenCodeId,
    label: Schema.String,
    method: Schema.Literals(["key", "oauth"]),
  })),
}))
export type CredentialImportPreview = typeof CredentialImportPreview.Type
export const CredentialImportResult = Schema.Struct({ imported: Schema.Int, skipped: Schema.Int, failed: Schema.Int })
export type CredentialImportResult = typeof CredentialImportResult.Type

export const ScopedModelDefault = Schema.Literals(["chatModel", "improveModel", "pipelineModel"])
export const ModelDefaultScope = Schema.Literals(["model", ...ScopedModelDefault.literals])
export const OpenCodeDefaults = Schema.Struct({
  model: ChatModel,
  chatModel: Schema.optionalKey(ChatModel),
  improveModel: Schema.optionalKey(ChatModel),
  pipelineModel: Schema.optionalKey(ChatModel),
})
export type OpenCodeDefaults = typeof OpenCodeDefaults.Type
export const ModelDefaultsPatch = Schema.Struct({
  ...OpenCodeDefaults.fields,
  model: Schema.optionalKey(ChatModel),
})
export type ModelDefaultsPatch = typeof ModelDefaultsPatch.Type

export const PipelineJob = Schema.Literals(["new_task", "task_title", "chat_title", "improve_title", "task_summary"])
export type PipelineJob = typeof PipelineJob.Type
export const PipelineModels = Schema.Array(Schema.Struct({ job: PipelineJob, model: ChatModel })).check(
  Schema.makeFilter((entries) => new Set(entries.map(({ job }) => job)).size === entries.length || "Use one model selection per job"),
)
export type PipelineModels = typeof PipelineModels.Type
export const ModelSettings = Schema.Struct({ defaults: OpenCodeDefaults, pipelineModels: PipelineModels })
export type ModelSettings = typeof ModelSettings.Type
export const ModelSettingsPatch = Schema.Struct({ defaults: ModelDefaultsPatch, pipelineModels: PipelineModels })
export type ModelSettingsPatch = typeof ModelSettingsPatch.Type

export const ChatGptAuthorization = Schema.Struct({
  id: OpenCodeId,
  url: Schema.String,
  expiresAt: Schema.Int,
})
export type ChatGptAuthorization = typeof ChatGptAuthorization.Type

export const ChatGptStatus = Schema.Literals(["pending", "complete", "failed", "expired"])
const OpenCodeConnection = Schema.Struct({
  connected: Schema.Boolean,
  needsAuth: Schema.Boolean,
  removable: Schema.Boolean,
  active: Schema.Boolean,
  activeMethod: Schema.optionalKey(Schema.Literals([...CredentialMethod.literals, "env"])),
  accounts: Schema.Array(OpenCodeConnectionAccount),
})
export const OpenCodeProvider = Schema.Struct({
  id: OpenCodeId,
  name: Schema.String,
  acceptsKey: Schema.Boolean,
  connection: OpenCodeConnection,
  subscription: Schema.NullOr(Schema.Struct({ available: Schema.Boolean, ...OpenCodeConnection.fields })),
})
export type OpenCodeProvider = typeof OpenCodeProvider.Type
export const OpenCodeCatalog = Schema.Struct({
  defaultModel: ChatModel,
  models: Schema.Array(Schema.Struct({
    providerID: OpenCodeId,
    providerName: Schema.String,
    id: OpenCodeId,
    name: Schema.String,
    variants: Schema.Array(OpenCodeId),
    contextLimits: Schema.optionalKey(ModelContextLimits),
  })),
  providers: Schema.Array(OpenCodeProvider),
  authorization: Schema.NullOr(ChatGptAuthorization),
})
export type OpenCodeCatalog = typeof OpenCodeCatalog.Type

export const OpenCodeSettings = Schema.Struct({
  ...ModelSettings.fields,
  catalog: OpenCodeCatalog,
  addedProviders: Schema.Array(OpenCodeId),
  disabledProviders: Schema.Array(OpenCodeId),
})
export type OpenCodeSettings = typeof OpenCodeSettings.Type

export const TokenUsageKind = Schema.Literals(["api", "subscription", "unattributed"])
export const ProviderTokenUsage = Schema.Array(Schema.Struct({
  providerId: OpenCodeId,
  kind: TokenUsageKind,
  last7Days: Schema.Finite,
  last30Days: Schema.Finite,
  allTime: Schema.Finite,
}))
export type ProviderTokenUsage = typeof ProviderTokenUsage.Type

export class InvalidOpenCodeSelection extends Schema.TaggedError<InvalidOpenCodeSelection>()(
  "InvalidOpenCodeSelection", {}, { httpApiStatus: 422 },
) {}

export class AgentRunNotFound extends Schema.TaggedError<AgentRunNotFound>()("AgentRunNotFound", {
  id: AgentRunId,
}, { httpApiStatus: 404 }) {}

export class AgentRunNotRunning extends Schema.TaggedError<AgentRunNotRunning>()("AgentRunNotRunning", {
  id: AgentRunId,
}, { httpApiStatus: 409 }) {}

export class AgentRunManagedByImprove extends Schema.TaggedError<AgentRunManagedByImprove>()("AgentRunManagedByImprove", {
  id: AgentRunId,
}, { httpApiStatus: 409 }) {}

const TaskPath = { id: TaskId }
const ChatIntent = { "x-svipper-intent": Schema.Literal("chat") }
const Unavailable = HttpApiError.ServiceUnavailable
const SettingsIntent = { "x-svipper-intent": Schema.Literal("settings") }
const SettingsErrors = [HttpApiError.Forbidden, Unavailable] as const

export const Api = HttpApi.make("Svipper").add(
  HttpApiGroup.make("system").add(
    HttpApiEndpoint.get("status", "/api/status", {
      success: DatabaseStatus,
      error: HttpApiError.ServiceUnavailable,
    }),
  ),
  HttpApiGroup.make("projects").add(
    HttpApiEndpoint.get("read", "/api/projects", { success: ProjectSettings, error: [...SettingsErrors, ProjectError] }),
    HttpApiEndpoint.put("save", "/api/projects", {
      headers: SettingsIntent, payload: ProjectEdit, success: ProjectSettings, error: [...SettingsErrors, ProjectError],
    }),
  ),
  HttpApiGroup.make("ideas").add(
    HttpApiEndpoint.get("list", "/api/ideas", {
      query: { projectName: Schema.optionalKey(ProjectName) },
      success: IdeasBoard, error: [...SettingsErrors, ProjectError, IdeaError],
    }),
    HttpApiEndpoint.post("change", "/api/ideas", {
      query: { projectName: Schema.optionalKey(ProjectName) },
      headers: { "x-svipper-intent": Schema.Literal("ideas") },
      payload: Schema.Struct({ directory: ProjectPath, ideasDirectory: ProjectPath, change: IdeaChange }),
      success: Idea, error: [...SettingsErrors, ProjectError, IdeaError],
    }),
  ),
  HttpApiGroup.make("chatUsage").add(
    HttpApiEndpoint.get("providerTokens", "/api/usage/tokens", {
      success: ProviderTokenUsage, error: [Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.get("read", "/api/tasks/:id/chats/:chatId/usage", {
      params: { ...TaskPath, chatId: TaskId }, success: Schema.NullOr(ChatUsage),
      error: [ChatNotFound, Unavailable, HttpApiError.Forbidden],
    }),
  ),
  HttpApiGroup.make("chatTranscript").add(
    HttpApiEndpoint.get("read", "/api/chat-transcript/:kind/:chatId", {
      params: { kind: ChatKind, chatId: TaskId }, query: { from: Schema.optionalKey(OpenCodeId) },
      success: ChatTranscript, error: [ChatNotFound, Unavailable, HttpApiError.Forbidden],
    }),
  ),
  HttpApiGroup.make("tasks").add(
    HttpApiEndpoint.get("list", "/api/tasks", { success: Schema.Array(Task), error: Unavailable }),
    HttpApiEndpoint.get("chatActivity", "/api/tasks/chat-activity", {
      success: Schema.Array(TaskChatActivity), error: Unavailable,
    }),
    HttpApiEndpoint.get("get", "/api/tasks/:id", { params: TaskPath, success: Task, error: [TaskNotFound, Unavailable] }),
    HttpApiEndpoint.post("create", "/api/tasks", {
      payload: TaskInput,
      success: Task.pipe(HttpApiSchema.status(201)),
      error: [InvalidPrerequisites, TaskConflict, Unavailable],
    }),
    HttpApiEndpoint.post("createThread", "/api/tasks/threads", {
      headers: ChatIntent,
      payload: NewThread,
      success: CreatedThread.pipe(HttpApiSchema.status(201)),
      error: [TaskNotFound, ThreadConflict, InvalidOpenCodeSelection, ProjectError, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.get("threadMessages", "/api/tasks/:id/messages", {
      params: TaskPath, success: Schema.Array(ThreadMessage), error: [TaskNotFound, Unavailable],
    }),
    HttpApiEndpoint.post("sendThreadMessage", "/api/tasks/:id/messages", {
      headers: ChatIntent,
      params: TaskPath,
      payload: ThreadMessageInput,
      success: ThreadMessage.pipe(HttpApiSchema.status(201)),
      error: [TaskNotFound, ThreadConflict, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.get("taskChat", "/api/tasks/:id/chats", {
      params: TaskPath,
      query: { chatId: Schema.optionalKey(TaskId) },
      success: TaskConversation,
      error: [TaskNotFound, ChatNotFound, Unavailable],
    }),
    HttpApiEndpoint.post("createTaskChat", "/api/tasks/:id/chats", {
      params: TaskPath,
      payload: Schema.Struct({ requestId: TaskId }),
      success: TaskConversation.pipe(HttpApiSchema.status(201)),
      error: [TaskNotFound, ChatNotFound, ThreadConflict, Unavailable],
    }),
    HttpApiEndpoint.put("setTaskChatModel", "/api/tasks/:id/chats/:chatId/model", {
      headers: ChatIntent,
      params: { ...TaskPath, chatId: TaskId },
      payload: Schema.Struct({ model: ChatModel }),
      success: HttpApiSchema.NoContent,
      error: [ChatNotFound, InvalidOpenCodeSelection, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.post("changeTitle", "/api/tasks/:id/metadata/title", {
      headers: ChatIntent,
      params: TaskPath,
      payload: TitleChange,
      success: HttpApiSchema.NoContent,
      error: [TaskNotFound, ChatNotFound, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.post("sendTaskChatMessage", "/api/tasks/:id/chats/:chatId/messages", {
      headers: ChatIntent,
      params: { ...TaskPath, chatId: TaskId },
      payload: ThreadMessageInput,
      success: ThreadMessage.pipe(HttpApiSchema.status(201)),
      error: [TaskNotFound, ChatNotFound, ThreadConflict, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.put("overrideQueuedBuild", "/api/tasks/:id/chats/:chatId/messages/:messageId/override", {
      headers: ChatIntent,
      params: { ...TaskPath, chatId: TaskId, messageId: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      success: HttpApiSchema.NoContent,
      error: [ChatNotFound, ThreadConflict, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.post("changeChatQueue", "/api/tasks/:id/chats/:chatId/queue", {
      headers: ChatIntent,
      params: { ...TaskPath, chatId: TaskId },
      payload: ChatQueueChange,
      success: ChatQueueResult,
      error: [TaskNotFound, ChatNotFound, ThreadConflict, Unavailable, HttpApiError.Forbidden],
    }),
    HttpApiEndpoint.put("update", "/api/tasks/:id", {
      params: TaskPath,
      payload: TaskEdit,
      success: Task,
      error: [TaskNotFound, InvalidPrerequisites, TaskConflict, Unavailable],
    }),
    HttpApiEndpoint.delete("remove", "/api/tasks/:id", {
      params: TaskPath,
      query: { revision: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      success: HttpApiSchema.NoContent,
      error: [TaskNotFound, TaskConflict, Unavailable],
    }),
  ),
  HttpApiGroup.make("agentRuns").add(
    HttpApiEndpoint.get("list", "/api/agent-runs", { success: Schema.Array(AgentRun), error: Unavailable }),
    HttpApiEndpoint.post("enqueue", "/api/agent-runs", {
      payload: AgentRunInput,
      success: AgentRun.pipe(HttpApiSchema.status(201)),
      error: Unavailable,
    }),
    HttpApiEndpoint.post("claim", "/api/agent-runs/claim", {
      payload: AgentRunInput,
      success: Schema.NullOr(AgentRun),
      error: Unavailable,
    }),
    HttpApiEndpoint.post("complete", "/api/agent-runs/:id/complete", {
      params: { id: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      success: AgentRun,
      error: [AgentRunNotFound, AgentRunNotRunning, AgentRunManagedByImprove, Unavailable],
    }),
  ),
  HttpApiGroup.make("improve").add(
    HttpApiEndpoint.get("workspace", "/api/improve/workspace", {
      success: ImproveWorkspace, error: [HttpApiError.Forbidden, Unavailable],
    }),
    HttpApiEndpoint.put("changeTask", "/api/improve/tasks/:id", {
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      params: { id: TaskId }, payload: ImproveTaskChange, success: ImproveWorkspace,
      error: [HttpApiError.Forbidden, TaskNotFound, ChatNotFound, ImproveTaskConflict, InvalidOpenCodeSelection, Unavailable],
    }),
    HttpApiEndpoint.get("chatUsage", "/api/improve/chats/:chatId/usage", {
      params: { chatId: TaskId }, success: Schema.NullOr(ChatUsage),
      error: [HttpApiError.Forbidden, ChatNotFound, Unavailable],
    }),
    HttpApiEndpoint.put("changeInput", "/api/improve/inputs/:id", {
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      params: { id: AgentRunId }, payload: Schema.Struct({ action: ImproveInputAction }),
      success: ImproveWorkspace, error: [HttpApiError.Forbidden, ImprovementNotFound, ImprovementControlConflict, Unavailable],
    }),
    HttpApiEndpoint.get("list", "/api/improve", {
      success: Schema.Array(Improvement),
      error: [HttpApiError.Forbidden, Unavailable],
    }),
    HttpApiEndpoint.post("enqueue", "/api/improve", {
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      payload: ImprovementInput,
      success: Improvement.pipe(HttpApiSchema.status(202)),
      error: [HttpApiError.Forbidden, ImprovementAlreadySubmitted, InvalidOpenCodeSelection, ProjectError, ChatNotFound, ImproveTaskConflict, Unavailable],
    }),
    HttpApiEndpoint.post("retry", "/api/improve/:id/retry", {
      params: { id: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      success: Improvement.pipe(HttpApiSchema.status(202)),
      error: [HttpApiError.Forbidden, ImprovementNotFound, ImprovementNotFailed, Unavailable],
    }),
    HttpApiEndpoint.post("control", "/api/improve/:id/control", {
      params: { id: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      payload: Schema.Struct({ action: ImprovementAction }),
      success: Improvement,
      error: [HttpApiError.Forbidden, ImprovementNotFound, ImprovementControlConflict, Unavailable],
    }),
    HttpApiEndpoint.put("reorder", "/api/improve/order", {
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      payload: ImprovementOrder,
      success: Schema.Array(Improvement),
      error: [HttpApiError.Forbidden, ImprovementOrderConflict, Unavailable],
    }),
  ),
  HttpApiGroup.make("execution").add(
    HttpApiEndpoint.get("read", "/api/settings/execution", { success: ExecutionSettings, error: Unavailable }),
    HttpApiEndpoint.put("save", "/api/settings/execution", {
      headers: SettingsIntent, payload: ExecutionSettings, success: ExecutionSettings, error: SettingsErrors,
    }),
  ),
  HttpApiGroup.make("settings").add(
    HttpApiEndpoint.get("read", "/api/settings", { success: OpenCodeSettings, error: SettingsErrors }),
    HttpApiEndpoint.put("save", "/api/settings", {
      headers: SettingsIntent,
      payload: OpenCodeDefaults,
      success: OpenCodeDefaults,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.put("savePipelineModels", "/api/settings/pipeline-models", {
      headers: SettingsIntent,
      payload: PipelineModels,
      success: PipelineModels,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.put("saveModelSettings", "/api/settings/models", {
      headers: SettingsIntent,
      payload: ModelSettingsPatch,
      success: ModelSettings,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.post("connectKey", "/api/settings/key", {
      headers: SettingsIntent,
      payload: Schema.Struct({
        integrationID: OpenCodeId,
        key: Schema.RedactedFromValue(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096))),
      }),
      success: HttpApiSchema.NoContent,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.put("addProvider", "/api/settings/providers/:id", {
      headers: SettingsIntent,
      params: { id: OpenCodeId },
      success: HttpApiSchema.NoContent,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.put("setProviderVisibility", "/api/settings/providers/:id/visibility", {
      headers: SettingsIntent,
      params: { id: OpenCodeId },
      payload: Schema.Struct({ enabled: Schema.Boolean }),
      success: HttpApiSchema.NoContent,
      error: SettingsErrors,
    }),
    HttpApiEndpoint.delete("removeConnection", "/api/settings/connection", {
      headers: SettingsIntent,
      payload: OpenCodeRemovalTarget,
      success: HttpApiSchema.NoContent,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.post("activateConnection", "/api/settings/connection/activate", {
      headers: SettingsIntent,
      payload: OpenCodeAccountSelection,
      success: HttpApiSchema.NoContent,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.get("previewCredentialImport", "/api/settings/credential-import", {
      success: CredentialImportPreview, error: SettingsErrors,
    }),
    HttpApiEndpoint.post("importCredentials", "/api/settings/credential-import", {
      headers: SettingsIntent,
      payload: Schema.Struct({ selections: Schema.Array(CredentialImportSelection) }),
      success: CredentialImportResult, error: SettingsErrors,
    }),
    HttpApiEndpoint.post("startChatGpt", "/api/settings/chatgpt", {
      headers: SettingsIntent,
      success: ChatGptAuthorization,
      error: [...SettingsErrors, InvalidOpenCodeSelection],
    }),
    HttpApiEndpoint.get("chatGptStatus", "/api/settings/chatgpt/:id", {
      params: { id: OpenCodeId },
      success: Schema.Struct({ status: ChatGptStatus }),
      error: SettingsErrors,
    }),
    HttpApiEndpoint.post("cancelChatGpt", "/api/settings/chatgpt/:id/cancel", {
      headers: SettingsIntent,
      params: { id: OpenCodeId },
      success: HttpApiSchema.NoContent,
      error: SettingsErrors,
    }),
  ),
)
