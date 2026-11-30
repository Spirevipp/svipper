import { Context, Data, type Effect, type Redacted } from "effect"

import type {
  AgentRun, AgentRunKind, AgentRunManagedByImprove, AgentRunNotFound, AgentRunNotRunning,
  ChatGptAuthorization, ChatGptStatus, DatabaseStatus, Improvement, ImprovementAlreadySubmitted,
  CredentialImportPreview, CredentialImportResult, CredentialImportSelection,
  ImprovementInput, ImprovementNotFailed, ImprovementNotFound, ImprovementOutcome, InvalidOpenCodeSelection,
  ImprovementAction, ImprovementControlConflict, ImprovementOrder, ImprovementOrderConflict, ImprovementPendingControl,
  ImproveChatContext, ImproveInputAction, ImproveTaskChange, ImproveTaskConflict, ImproveWorkspace,
  ChatNotFound, ChatQueueChange, ChatQueueResult, CreatedThread, InvalidPrerequisites, NewThread, OpenCodeAccountSelection, OpenCodeCatalog, OpenCodeDefaults, OpenCodeModel, OpenCodeRemovalTarget, Task, TaskChatActivity,
  ModelSettings, ModelSettingsPatch, PipelineModels, ProjectError, TaskConflict, TaskConversation, TaskInput,
  TaskNotFound, ThreadConflict, ThreadMessage, ThreadMessageInput, TitleChange,
} from "./api"
import type { ResolveProject } from "./projects"

export class StorageError extends Data.TaggedError("StorageError")<{ readonly cause: unknown }> {}
export class OpenCodeError extends Data.TaggedError("OpenCodeError")<{ readonly cause: unknown }> {}

export class StorageStatus extends Context.Service<StorageStatus, {
  readonly read: Effect.Effect<typeof DatabaseStatus.Type, StorageError>
}>()("svipper/StorageStatus") {}

export class TaskStore extends Context.Service<TaskStore, {
  readonly list: Effect.Effect<readonly Task[], StorageError>
  readonly chatActivity: Effect.Effect<readonly TaskChatActivity[], StorageError>
  readonly get: (id: string) => Effect.Effect<Task, StorageError | TaskNotFound>
  readonly create: (input: TaskInput) => Effect.Effect<Task, StorageError | InvalidPrerequisites | TaskConflict>
  readonly update: (input: TaskInput, edit: { readonly id: string; readonly revision: number }) =>
    Effect.Effect<Task, StorageError | InvalidPrerequisites | TaskConflict | TaskNotFound>
  readonly remove: (id: string, revision: number) => Effect.Effect<void, StorageError | TaskConflict | TaskNotFound>
  readonly createThread: (input: NewThread, resolveProject?: ResolveProject) =>
    Effect.Effect<CreatedThread, StorageError | TaskNotFound | ThreadConflict | ProjectError>
  readonly threadMessages: (id: string) => Effect.Effect<readonly ThreadMessage[], StorageError | TaskNotFound>
  readonly sendThreadMessage: (id: string, input: ThreadMessageInput) =>
    Effect.Effect<ThreadMessage, StorageError | TaskNotFound | ThreadConflict>
  readonly taskChat: (id: string, chatId?: string) =>
    Effect.Effect<TaskConversation, StorageError | TaskNotFound | ChatNotFound>
  readonly changeTitle: (id: string, change: TitleChange) =>
    Effect.Effect<void, StorageError | TaskNotFound | ChatNotFound>
  readonly createTaskChat: (id: string, requestId: string) =>
    Effect.Effect<TaskConversation, StorageError | TaskNotFound | ChatNotFound | ThreadConflict>
  readonly setTaskChatModel: (id: string, chatId: string, model: OpenCodeModel | null) =>
    Effect.Effect<void, StorageError | ChatNotFound>
  readonly sendTaskChatMessage: (id: string, chatId: string, input: ThreadMessageInput) =>
    Effect.Effect<ThreadMessage, StorageError | TaskNotFound | ChatNotFound | ThreadConflict>
  readonly overrideQueuedBuild: (id: string, chatId: string, messageId: number) =>
    Effect.Effect<void, StorageError | ChatNotFound | ThreadConflict>
  readonly changeChatQueue: (id: string, chatId: string, change: ChatQueueChange) =>
    Effect.Effect<ChatQueueResult, StorageError | TaskNotFound | ChatNotFound | ThreadConflict>
}>()("svipper/TaskStore") {}

type AgentRunInfo = typeof AgentRun.Type

export class AgentQueue extends Context.Service<AgentQueue, {
  readonly list: Effect.Effect<readonly AgentRunInfo[], StorageError>
  readonly enqueue: (kind: AgentRunKind) => Effect.Effect<AgentRunInfo, StorageError>
  readonly claim: (kind: AgentRunKind) => Effect.Effect<AgentRunInfo | null, StorageError>
  readonly complete: (id: number) => Effect.Effect<
    AgentRunInfo, StorageError | AgentRunNotFound | AgentRunNotRunning | AgentRunManagedByImprove
  >
}>()("svipper/AgentQueue") {}

export type ImprovementExecution = Improvement & {
  readonly chatSessionId?: string | null
  readonly chatContext?: ImproveChatContext | null
}

export class ImprovementStore extends Context.Service<ImprovementStore, {
  readonly list: Effect.Effect<readonly Improvement[], StorageError>
  readonly workspace: Effect.Effect<ImproveWorkspace, StorageError>
  readonly changeTask: (id: string, change: ImproveTaskChange) =>
    Effect.Effect<ImproveWorkspace, StorageError | TaskNotFound | ChatNotFound | ImproveTaskConflict>
  readonly enqueue: (input: ImprovementInput, resolveProject?: ResolveProject) =>
    Effect.Effect<Improvement, StorageError | ImprovementAlreadySubmitted | ProjectError | ChatNotFound | ImproveTaskConflict>
  readonly retry: (id: number) =>
    Effect.Effect<Improvement, StorageError | ImprovementNotFound | ImprovementNotFailed>
  readonly control: (id: number, action: ImprovementAction) =>
    Effect.Effect<Improvement, StorageError | ImprovementNotFound | ImprovementControlConflict>
  readonly readControl: (id: number) => Effect.Effect<ImprovementPendingControl | null, StorageError>
  readonly changeInput: (id: number, action: typeof ImproveInputAction.Type) =>
    Effect.Effect<ImproveWorkspace, StorageError | ImprovementNotFound | ImprovementControlConflict>
  readonly takeSteer: (request: ImprovementExecution) => Effect.Effect<Improvement | null, StorageError>
  readonly reorder: (order: ImprovementOrder) =>
    Effect.Effect<readonly Improvement[], StorageError | ImprovementOrderConflict>
  readonly claim: Effect.Effect<ImprovementExecution | null, StorageError>
  readonly recordSession: (id: number, sessionId: string) => Effect.Effect<void, StorageError>
  readonly finish: (id: number, outcome: ImprovementOutcome, detail: string, steered?: ReadonlyMap<number, string>) => Effect.Effect<boolean, StorageError>
}>()("svipper/ImprovementStore") {}

export class OpenCodeDefaultsStore extends Context.Service<OpenCodeDefaultsStore, {
  readonly read: Effect.Effect<OpenCodeDefaults, StorageError>
  readonly write: (defaults: OpenCodeDefaults) => Effect.Effect<OpenCodeDefaults, StorageError>
  readonly pipelineModels: Effect.Effect<PipelineModels, StorageError>
  readonly writePipelineModels: (changes: PipelineModels) => Effect.Effect<PipelineModels, StorageError>
  readonly modelSettings: Effect.Effect<ModelSettings, StorageError>
  readonly writeModelSettings: (changes: ModelSettingsPatch) => Effect.Effect<ModelSettings, StorageError>
}>()("svipper/OpenCodeDefaultsStore") {}

export class ProviderSettingsStore extends Context.Service<ProviderSettingsStore, {
  readonly added: Effect.Effect<readonly string[], StorageError>
  readonly disabled: Effect.Effect<readonly string[], StorageError>
  readonly add: (id: string) => Effect.Effect<void, StorageError>
  readonly remove: (id: string) => Effect.Effect<void, StorageError>
  readonly setEnabled: (id: string, enabled: boolean) => Effect.Effect<void, StorageError>
}>()("svipper/ProviderSettingsStore") {}

export class OpenCodeSettingsService extends Context.Service<OpenCodeSettingsService, {
  readonly catalog: Effect.Effect<OpenCodeCatalog, OpenCodeError>
  readonly validate: (defaults: OpenCodeDefaults) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly connectKey: (id: string, secret: Redacted.Redacted<string>) =>
    Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly checkProvider: (id: string) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly removeConnection: (target: OpenCodeRemovalTarget) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly activateConnection: (selection: OpenCodeAccountSelection) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly previewCredentialImport: Effect.Effect<CredentialImportPreview>
  readonly importCredentials: (selections: readonly CredentialImportSelection[]) => Effect.Effect<CredentialImportResult, OpenCodeError>
  readonly begin: Effect.Effect<ChatGptAuthorization, OpenCodeError | InvalidOpenCodeSelection>
  readonly status: (id: string) => Effect.Effect<typeof ChatGptStatus.Type, OpenCodeError>
  readonly cancel: (id: string) => Effect.Effect<void, OpenCodeError>
}>()("svipper/OpenCodeSettings") {}

export type RunResult = { readonly outcome: ImprovementOutcome; readonly detail: string; readonly steered?: ReadonlyMap<number, string> }

export class ImprovementRunner extends Context.Service<ImprovementRunner, {
  readonly run: (
    request: ImprovementExecution,
    recordSession: (sessionId: string) => Effect.Effect<void, StorageError>,
    readControl: Effect.Effect<ImprovementPendingControl | null, StorageError>,
    takeSteer?: Effect.Effect<Improvement | null, StorageError>,
  ) => Effect.Effect<RunResult, OpenCodeError | StorageError>
}>()("svipper/ImprovementRunner") {}
