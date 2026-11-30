import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import {
  ChatGptAuthorization, ChatGptStatus, CredentialImportPreview, CredentialImportResult, CredentialImportSelection,
  openAiProviderId, OpenCodeAccountSelection, OpenCodeDefaults, OpenCodeRemovalTarget, OpenCodeSettings, PipelineJob, PipelineModels,
} from "../api"

export const SettingsModel = Schema.Struct({
  data: Schema.NullOr(OpenCodeSettings),
  draft: OpenCodeDefaults,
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
  data: null, draft: { model: null }, pipelineDraft: [], busy: false, polling: false,
  connectionFilters: { added: "", available: "" }, expandedConnection: null, confirmingConnectionRemoval: null,
  connectionErrors: {}, connectionPickerOpen: false, credentialImport: null,
  authorization: null, notice: null, error: null,
}

export const SettingsMessage = defineMessageUnion({
  Refresh: {},
  Received: { data: OpenCodeSettings },
  SelectedModel: { key: Schema.String },
  SelectedVariant: { variant: Schema.String },
  Saved: { defaults: OpenCodeDefaults },
  SubmitDefaults: {},
  ChangedPipelineSelection: { job: PipelineJob, field: Schema.Literals(["model", "reasoning"]), value: Schema.String },
  SubmitPipelineModels: {},
  SavedPipelineModels: { models: PipelineModels },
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

export const providerModelsVisible = (model: SettingsModel, id: string) => !model.data?.disabledProviders.includes(id)

export const selectableModels = (model: SettingsModel) => (model.data?.catalog.models ?? [])
  .filter(({ providerID }) => providerModelsVisible(model, providerID))

export const modelSearchOptions = (models: ReturnType<typeof selectableModels>) =>
  models.map(({ id, providerID, providerName, name }) => ({
    value: modelKey(providerID, id), label: `${providerName} · ${name}`, keywords: `${providerID} ${id}`,
  }))

export const sameDefaults = (left: OpenCodeDefaults, right: OpenCodeDefaults) =>
  left.model?.providerID === right.model?.providerID
  && left.model?.id === right.model?.id
  && left.model?.variant === right.model?.variant

export const pipelineSelection = (model: SettingsModel, job: PipelineJob) =>
  (model.pipelineDraft.find((entry) => entry.job === job) ?? model.data?.pipelineModels.find((entry) => entry.job === job))?.model ?? null

export const canSavePipelineModels = (model: SettingsModel) => {
  if (model.busy || model.data === null || model.pipelineDraft.length === 0) return false
  const models = selectableModels(model)
  return model.pipelineDraft.every(({ model: selection }) => selection === null ||
    models.some(({ id, providerID, variants }) => id === selection.id && providerID === selection.providerID &&
      (selection.variant === null || variants.includes(selection.variant))))
}
