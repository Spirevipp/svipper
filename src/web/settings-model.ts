import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"

import { ChatGptAuthorization, ChatGptStatus, OpenCodeDefaults, OpenCodeSettings } from "../api"

export const SettingsModel = Schema.Struct({
  data: Schema.NullOr(OpenCodeSettings),
  draft: OpenCodeDefaults,
  integrationID: Schema.String,
  busy: Schema.Boolean,
  polling: Schema.Boolean,
  authorization: Schema.NullOr(ChatGptAuthorization),
  notice: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
export type SettingsModel = typeof SettingsModel.Type

export const initialSettings: SettingsModel = {
  data: null, draft: { model: null }, integrationID: "", busy: false, polling: false,
  authorization: null, notice: null, error: null,
}

export const SettingsMessage = defineMessageUnion({
  Refresh: {},
  Received: { data: OpenCodeSettings },
  SelectedModel: { key: Schema.String },
  SelectedVariant: { variant: Schema.String },
  Saved: { defaults: OpenCodeDefaults },
  SubmitDefaults: {},
  SelectedIntegration: { id: Schema.String },
  SubmitKey: {},
  ConnectedKey: {},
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

export const modelKey = (providerID: string, id: string) => JSON.stringify([providerID, id])

export const sameDefaults = (left: OpenCodeDefaults, right: OpenCodeDefaults) =>
  left.model?.providerID === right.model?.providerID
  && left.model?.id === right.model?.id
  && left.model?.variant === right.model?.variant
