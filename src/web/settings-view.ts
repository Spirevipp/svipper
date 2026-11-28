import type { Html, HtmlBuilder } from "foldkit/html"

import { Message } from "./model"
import { apiKeyInputId } from "./services"
import { modelKey, sameDefaults, SettingsMessage, type SettingsModel } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const connections = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const catalog = model.data?.catalog
  const connected = catalog?.providers.filter((provider) => provider.connected) ?? []
  const keyProviders = catalog?.providers.filter((provider) => provider.acceptsKey) ?? []
  const auth = model.authorization

  return h.section([h.Class("panel"), h.AriaLabel("OpenCode connections")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Connections"])]),
    h.div([h.Class("settings__body")], [
      h.div([h.Class("settings__connection")], [
        h.h3([h.Class("settings__subtitle")], ["ChatGPT"]),
        h.p([h.Class("settings__hint")], [catalog?.chatGptConnected
          ? "Connected to OpenCode."
          : "Use your ChatGPT subscription with OpenCode."]),
        auth !== null ? h.div([h.Class("settings__actions")], [
          h.a([
            h.Class("button button--primary settings__link"),
            h.Href(auth.url),
            h.Target("_blank"),
            h.Rel("noopener noreferrer"),
          ], ["Open ChatGPT sign-in"]),
          h.button([
            h.Class("button"), h.Type("button"), h.Disabled(model.busy),
            h.OnClick(emit(SettingsMessage.CancelAuthorization())),
          ], ["Cancel"]),
        ]) : h.button([
          h.Class("button"), h.Type("button"), h.Disabled(model.busy || catalog?.chatGptAvailable !== true),
          h.OnClick(emit(SettingsMessage.ConnectChatGpt())),
        ], [catalog?.chatGptConnected ? "Sign in again" : "Sign in with ChatGPT"]),
        ...(auth === null ? [] : [
          h.p([h.Class("settings__hint"), h.Role("status")], ["Waiting for browser authorization."]),
        ]),
      ]),
      ...(connected.length === 0 ? [] : [
        h.p([h.Class("settings__hint")], [`Available connections: ${connected.map((provider) => provider.name).join(", ")}`]),
      ]),
      ...(keyProviders.length === 0 ? [] : [
        h.details([h.Class("settings__connection")], [
          h.summary([h.Class("settings__summary")], ["Add a provider API key"]),
          h.form([h.Class("settings__form"), h.OnSubmit(emit(SettingsMessage.SubmitKey()))], [
            h.label([h.Class("task-field")], [
              h.span([], ["Provider"]),
              h.select([
                h.Class("task-field__control dropdown"), h.Value(model.integrationID), h.Disabled(model.busy),
                h.OnChange((id) => emit(SettingsMessage.SelectedIntegration({ id }))),
              ], [
                h.option([h.Value(""), h.Selected(model.integrationID === "")], ["Select a provider"]),
                ...keyProviders.map((provider) => h.option([
                  h.Key(provider.id), h.Value(provider.id), h.Selected(provider.id === model.integrationID),
                ], [provider.name])),
              ]),
            ]),
            h.label([h.Class("task-field")], [
              h.span([], ["API key"]),
              h.input([
                h.Key(model.integrationID),
                h.Id(apiKeyInputId), h.Class("task-field__control"), h.Type("password"),
                h.Autocomplete("off"), h.Required(true), h.Maxlength(4096),
                h.Disabled(model.busy || model.integrationID === ""),
              ]),
            ]),
            h.button([
              h.Class("button"), h.Type("submit"), h.Disabled(model.busy || model.integrationID === ""),
            ], ["Save API key"]),
          ]),
        ]),
      ]),
    ]),
  ])
}

const defaults = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const saved = model.data?.defaults
  const models = model.data?.catalog.models ?? []
  const draft = model.draft.model
  const key = draft === null ? "" : modelKey(draft.providerID, draft.id)
  const selected = models.find((entry) => modelKey(entry.providerID, entry.id) === key)
  const variant = draft?.variant ?? ""
  const unavailable = draft !== null && selected === undefined

  return h.section([h.Class("panel"), h.AriaLabel("Improve defaults")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Improve defaults"])]),
    h.form([h.Class("settings__body settings__form"), h.OnSubmit(emit(SettingsMessage.SubmitDefaults()))], [
      h.label([h.Class("task-field")], [
        h.span([], ["Default model"]),
        h.select([
          h.Class("task-field__control dropdown"), h.Value(key), h.Disabled(model.busy || saved === undefined),
          h.OnChange((key) => emit(SettingsMessage.SelectedModel({ key }))),
        ], [
          h.option([h.Value(""), h.Selected(key === "")], ["Use OpenCode default"]),
          ...(unavailable ? [h.option([h.Value(key), h.Selected(true)], [`${draft.providerID}/${draft.id} (unavailable)`])] : []),
          ...models.map((entry) => {
            const optionKey = modelKey(entry.providerID, entry.id)
            return h.option([h.Key(optionKey), h.Value(optionKey), h.Selected(key === optionKey)], [
              `${entry.providerName} · ${entry.name}`,
            ])
          }),
        ]),
      ]),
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
    h.div([h.Class("settings__grid")], [connections(model, h), defaults(model, h)]),
  ])
