import type { Html, HtmlBuilder } from "foldkit/html"

import type { OpenCodeModel } from "../api"
import { Message } from "./model"
import { modelKey, selectableModels, SettingsMessage, type SettingsModel } from "./settings-model"

const availableModel = (settings: SettingsModel, selection: OpenCodeModel | null) => {
  const requested = selection ?? settings.data?.catalog.defaultModel
  return requested == null ? undefined : selectableModels(settings).find(({ id, providerID, variants }) =>
    id === requested.id && providerID === requested.providerID && (requested.variant === null || variants.includes(requested.variant)))
}

export const chatModelAvailable = (settings: SettingsModel, selection: OpenCodeModel | null) =>
  availableModel(settings, selection) !== undefined

export const chatModelFromKey = (settings: SettingsModel, key: string): OpenCodeModel | null | undefined => {
  if (key === "") return chatModelAvailable(settings, null) ? null : undefined
  const entry = selectableModels(settings).find(({ id, providerID }) => modelKey(providerID, id) === key)
  return entry === undefined ? undefined : { id: entry.id, providerID: entry.providerID, variant: null }
}

export const chatModelPicker = (
  settings: SettingsModel, selection: OpenCodeModel | null, disabled: boolean, onChange: (key: string) => Message, h: HtmlBuilder<Message>,
): Html => {
  const defaultModel = availableModel(settings, null)
  const selectedKey = !chatModelAvailable(settings, selection) ? "unavailable"
    : selection === null ? "" : modelKey(selection.providerID, selection.id)
  const models = selectableModels(settings)
  const state = settings.data === null && settings.busy ? "Loading models…"
    : models.length === 0 ? "No models available" : "Choose a model"
  return h.div([h.Class("chat-model-picker")], [
    h.label([h.Class("chat-model-picker__field")], [
      h.span([h.Class("chat-model-picker__label")], ["Model"]),
      h.select([
        h.Class("task-field__control dropdown chat-model-picker__select"), h.Value(selectedKey),
        h.Disabled(disabled || settings.busy || models.length === 0), h.OnChange(onChange),
      ], [
        ...(selectedKey === "unavailable" ? [h.option([h.Value("unavailable"), h.Selected(true), h.Disabled(true)], [state])] : []),
        ...(defaultModel === undefined ? [] : [h.option([h.Value(""), h.Selected(selectedKey === "")], [
          `OpenCode default · ${defaultModel.name}`,
        ])]),
        ...models.map(({ id, providerID, providerName, name }) => {
          const key = modelKey(providerID, id)
          return h.option([h.Key(key), h.Value(key), h.Selected(selectedKey === key)], [`${providerName} · ${name}`])
        }),
      ]),
    ]),
    ...(settings.data === null && settings.error !== null ? [h.button([
      h.Type("button"), h.Class("button button--compact"), h.Disabled(settings.busy),
      h.OnClick(Message.SettingsEvent({ event: SettingsMessage.Refresh() })),
    ], ["Retry models"])] : []),
  ])
}
