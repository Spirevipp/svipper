import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import {
  ChatGptAuthorization, ChatGptStatus, CredentialImportPreview, CredentialImportResult, CredentialImportSelection,
  openAiProviderId, ChatModel, ModelDefaultsPatch, ModelDefaultScope, ModelSettings, OpenCodeAccountSelection,
  OpenCodeRemovalTarget, OpenCodeSettings, PipelineJob, PipelineModels,
} from "../api"

export const SettingsModel = Schema.Struct({
  data: Schema.NullOr(OpenCodeSettings),
  draft: ModelDefaultsPatch,
  pipelineDraft: PipelineModels,
  connectionFilters: Schema.Struct({ added: Schema.String, available: Schema.String }),
  expandedConnection: Schema.NullOr(Schema.String),
  confirmingConnectionRemoval: Schema.NullOr(OpenCodeRemovalTarget),
  connectionErrors: Schema.Record(Schema.String, Schema.String),
  connectionPickerOpen: Schema.Boolean,
  credentialImport: Schema.NullOr(Schema.Struct({
    sources: Schema.NullOr(CredentialImportPreview),
    selections: Schema.Array(CredentialImportSelection),
    error: Schema.NullOr(Schema.String),
  })),
  busy: Schema.Boolean,
  polling: Schema.Boolean,
  authorization: Schema.NullOr(ChatGptAuthorization),
  notice: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
export type SettingsModel = typeof SettingsModel.Type

export const initialSettings: SettingsModel = {
  data: null, draft: {}, pipelineDraft: [], busy: false, polling: false,
  connectionFilters: { added: "", available: "" }, expandedConnection: null, confirmingConnectionRemoval: null,
  connectionErrors: {}, connectionPickerOpen: false, credentialImport: null,
  authorization: null, notice: null, error: null,
}

export const SettingsMessage = defineMessageUnion({
  Refresh: {},
  Received: { data: OpenCodeSettings },
  ChangedDefaultSelection: { scope: ModelDefaultScope, field: Schema.Literals(["model", "reasoning"]), value: Schema.String },
  ChangedPipelineSelection: { job: PipelineJob, field: Schema.Literals(["model", "reasoning"]), value: Schema.String },
  SubmitModelSettings: {},
  SavedModelSettings: { settings: ModelSettings },
  MountedConnections: {},
  OpenedConnectionPicker: {},
  ClosedConnectionPicker: {},
  ChangedConnectionFilter: { group: Schema.Literals(["added", "available"]), text: Schema.String },
  ToggledConnection: { key: Schema.String },
  RequestedProviderAddition: { id: Schema.String },
  AddedProvider: { id: Schema.String },
  SetProviderVisibility: { id: Schema.String, enabled: Schema.Boolean },
  ProviderVisibilitySaved: { id: Schema.String, enabled: Schema.Boolean },
  SelectedConnectionAccount: { selection: OpenCodeAccountSelection },
  ActivatedConnection: { key: Schema.String },
  CollapsedConnection: {},
  RequestedConnectionRemoval: { target: OpenCodeRemovalTarget },
  CancelledConnectionRemoval: {},
  ConfirmedConnectionRemoval: { target: OpenCodeRemovalTarget },
  RemovedConnection: { target: OpenCodeRemovalTarget },
  FailedToRemoveConnection: { key: Schema.String },
  OpenedCredentialImport: {},
  ClosedCredentialImport: {},
  ReceivedCredentialImport: { sources: CredentialImportPreview },
  ToggledCredentialImportSelection: { selection: CredentialImportSelection },
  SubmittedCredentialImport: {},
  CompletedCredentialImport: { result: CredentialImportResult },
  FailedCredentialImport: { error: Schema.String },
  SubmitKey: { id: Schema.String },
  ConnectedKey: { id: Schema.String },
  ConnectionFailed: { key: Schema.String, error: Schema.String },
  ConnectChatGpt: {},
  Authorized: { authorization: ChatGptAuthorization },
  PollAuthorization: {},
  AuthorizationStatus: { id: Schema.String, status: ChatGptStatus },
  PollFailed: { id: Schema.String },
  CancelAuthorization: {},
  Cancelled: {},
  Failed: { error: Schema.String },
})
export type SettingsMessage = typeof SettingsMessage.Type

export const connectionTargetId = (target: OpenCodeRemovalTarget) => target.kind === "subscription" ? openAiProviderId : target.id

export const sameRemoval = (left: OpenCodeRemovalTarget | null, right: OpenCodeRemovalTarget) =>
  left?.kind === right.kind && connectionTargetId(left) === connectionTargetId(right)

export const sameImportSelection = (left: CredentialImportSelection, right: CredentialImportSelection) =>
  left.source === right.source && left.id === right.id

export const modelKey = (providerID: string, id: string) => JSON.stringify([providerID, id])

export const providerModelsVisible = (model: Pick<SettingsModel, "data">, id: string) => !model.data?.disabledProviders.includes(id)

export const selectableModels = (model: Pick<SettingsModel, "data">) => (model.data?.catalog.models ?? [])
  .filter(({ providerID }) => providerModelsVisible(model, providerID))

export const modelSearchOptions = (models: ReturnType<typeof selectableModels>) =>
  models.map(({ id, providerID, providerName, name }) => ({
    value: modelKey(providerID, id), label: `${providerName} · ${name}`, keywords: `${providerID} ${id}`,
  }))

export const sameModel = (left: ChatModel, right: ChatModel) =>
  left?.providerID === right?.providerID && left?.id === right?.id && left?.variant === right?.variant

export const defaultSelection = (model: SettingsModel, scope: typeof ModelDefaultScope.Type) =>
  model.draft[scope] === undefined ? model.data?.defaults[scope] ?? null : model.draft[scope]

export const changeSettingModel = (
  model: SettingsModel, current: ChatModel, field: "model" | "reasoning", value: string,
): ChatModel | undefined => {
  const models = selectableModels(model)
  if (field === "reasoning") {
    return current !== null && (value === "" || models.some(({ id, providerID, variants }) =>
      id === current.id && providerID === current.providerID && variants.includes(value)))
      ? { ...current, variant: value || null } : undefined
  }
  if (value === "") return null
  const selected = models.find(({ providerID, id }) => modelKey(providerID, id) === value)
  return selected === undefined ? undefined : { providerID: selected.providerID, id: selected.id, variant: null }
}

export const pipelineSelection = (model: SettingsModel, job: PipelineJob) =>
  (model.pipelineDraft.find((entry) => entry.job === job) ?? model.data?.pipelineModels.find((entry) => entry.job === job))?.model ?? null

export const modelSettingsDirty = (model: SettingsModel) => Object.keys(model.draft).length > 0 || model.pipelineDraft.length > 0

export const canSaveModelSettings = (model: SettingsModel) => {
  if (model.busy || model.data === null || !modelSettingsDirty(model)) return false
  const models = selectableModels(model)
  return [...Object.values(model.draft), ...model.pipelineDraft.map(({ model }) => model)].every((selection) => selection == null ||
    models.some(({ id, providerID, variants }) => id === selection.id && providerID === selection.providerID &&
      (selection.variant === null || variants.includes(selection.variant))))
}
