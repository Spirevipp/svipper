import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import {
  ChatGptAuthorization, ChatGptStatus, CredentialImportPreview, CredentialImportResult, CredentialImportSelection,
  OpenCodeAccountSelection, OpenCodeConnectionTarget, OpenCodeDefaults, OpenCodeSettings,
} from "../api"

export const SettingsModel = Schema.Struct({
  data: Schema.NullOr(OpenCodeSettings),
  draft: OpenCodeDefaults,
  connectionFilters: Schema.Struct({ configured: Schema.String, available: Schema.String }),
  expandedConnection: Schema.NullOr(Schema.String),
  confirmingConnectionRemoval: Schema.NullOr(Schema.String),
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
  data: null, draft: { model: null }, busy: false, polling: false,
  connectionFilters: { configured: "", available: "" }, expandedConnection: null, confirmingConnectionRemoval: null,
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
  MountedConnections: {},
  OpenedConnectionPicker: {},
  ClosedConnectionPicker: {},
  ChangedConnectionFilter: { group: Schema.Literals(["configured", "available"]), text: Schema.String },
  ToggledConnection: { key: Schema.String },
  SelectedConnectionAccount: { selection: OpenCodeAccountSelection },
  ActivatedConnection: { key: Schema.String },
  CollapsedConnection: {},
  RequestedConnectionRemoval: { key: Schema.String },
  CancelledConnectionRemoval: {},
  ConfirmedConnectionRemoval: { target: OpenCodeConnectionTarget },
  RemovedConnection: { key: Schema.String },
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

export const chatGptConnectionKey = "oauth:chatgpt"
export const providerConnectionKey = (id: string) => `provider:${id}`
export const connectionTargetKey = (target: OpenCodeConnectionTarget) =>
  target.kind === "subscription" ? chatGptConnectionKey : providerConnectionKey(target.id)

export const sameImportSelection = (left: CredentialImportSelection, right: CredentialImportSelection) =>
  left.source === right.source && left.id === right.id

export const modelKey = (providerID: string, id: string) => JSON.stringify([providerID, id])

export const sameDefaults = (left: OpenCodeDefaults, right: OpenCodeDefaults) =>
  left.model?.providerID === right.model?.providerID
  && left.model?.id === right.model?.id
  && left.model?.variant === right.model?.variant
