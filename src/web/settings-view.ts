import type { Html, HtmlBuilder } from "foldkit/html"

import { activeConnectionName, connectionsView } from "./connections-view"
import { Message } from "./model"
import { modelKey, providerModelsVisible, sameDefaults, selectableModels, SettingsMessage, type SettingsModel } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const defaults = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const saved = model.data?.defaults
  const models = selectableModels(model)
  const draft = model.draft.model
  const key = draft === null ? "" : modelKey(draft.providerID, draft.id)
  const selected = models.find((entry) => modelKey(entry.providerID, entry.id) === key)
  const variant = draft?.variant ?? ""
  const unavailable = draft !== null && selected === undefined
  const hidden = draft !== null && !providerModelsVisible(model, draft.providerID)
  const connection = draft === null || model.data === null || hidden ? undefined : activeConnectionName(model.data.catalog, draft.providerID)

  return h.section([h.Class("panel"), h.AriaLabel("Improve defaults")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Improve defaults"])]),
    h.form([h.Class("settings__body settings__form"), h.OnSubmit(emit(SettingsMessage.SubmitDefaults()))], [
      h.label([h.Class("task-field")], [
        h.span([], ["Default model"]),
        h.select([
          h.Class("task-field__control dropdown"), h.Value(hidden ? "hidden" : key), h.Disabled(model.busy || saved === undefined),
          h.OnChange((key) => emit(SettingsMessage.SelectedModel({ key }))),
        ], [
          h.option([h.Value(""), h.Selected(key === "")], ["Use OpenCode default"]),
          ...(unavailable ? [h.option([h.Value(hidden ? "hidden" : key), h.Selected(true), h.Disabled(hidden)], [
            hidden ? "Choose a model" : `${draft.providerID}/${draft.id} (unavailable)`,
          ])] : []),
          ...models.map((entry) => {
            const optionKey = modelKey(entry.providerID, entry.id)
            return h.option([h.Key(optionKey), h.Value(optionKey), h.Selected(key === optionKey)], [
              `${entry.providerName} · ${entry.name}`,
            ])
          }),
        ]),
      ]),
      ...(hidden ? [h.p([h.Class("settings__hint settings__connection-hint")], [
        saved && sameDefaults(model.draft, saved) ? "Your saved default is hidden. It still applies until you save another model."
          : "This provider’s models are hidden. Choose another model or show them in Connections.",
      ])] : []),
      ...(connection === undefined ? [] : [h.p([h.Class("settings__hint settings__connection-hint")], ["Uses ", h.strong([], [connection]), "."])]),
      h.label([h.Class("task-field")], [
        h.span([], ["Reasoning level"]),
        h.select([
          h.Class("task-field__control dropdown"), h.Value(variant),
          h.Disabled(model.busy || selected === undefined || (selected.variants.length === 0 && variant === "")),
          h.OnChange((variant) => emit(SettingsMessage.SelectedVariant({ variant }))),
        ], [
          h.option([h.Value(""), h.Selected(variant === "")], ["Model default"]),
          ...(variant !== "" && !selected?.variants.includes(variant)
            ? [h.option([h.Value(variant), h.Selected(true)], [`${variant} (unavailable)`])]
            : []),
          ...(selected?.variants ?? []).map((level) =>
            h.option([h.Key(level), h.Value(level), h.Selected(variant === level)], [level])),
        ]),
      ]),
      h.p([h.Class("settings__hint")], [
        "Reasoning options come from the selected model. Saved defaults apply when an Improve run starts.",
      ]),
      h.div([h.Class("settings__actions")], [
        h.button([
          h.Class("button button--primary"), h.Type("submit"),
          h.Disabled(model.busy || saved === undefined || unavailable || sameDefaults(model.draft, saved)),
        ], ["Save defaults"]),
      ]),
    ]),
  ])
}

export const settingsView = (model: SettingsModel, h: HtmlBuilder<Message>): Html =>
  h.main([h.Key("settings"), h.Class("app__page workspace settings")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Settings"]),
        h.p([h.Class("workspace__description")], ["OpenCode connections and defaults for Svipper Improve."]),
      ]),
      h.button([
        h.Class("button"), h.Type("button"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.Refresh())),
      ], [model.busy && model.data === null ? "Loading…" : "Refresh"]),
    ]),
    ...(model.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.error])]),
    ...(model.notice === null ? [] : [h.p([h.Class("settings__notice"), h.Role("status")], [model.notice])]),
    h.div([h.Class("settings__grid")], [connectionsView(model, h), defaults(model, h)]),
  ])
