import type { Html, HtmlBuilder } from "foldkit/html"

import { PipelineJob } from "../api"
import { activeConnectionName, connectionsView } from "./connections-view"
import { Message } from "./model"
import {
  canSavePipelineModels, modelKey, pipelineSelection, providerModelsVisible, sameDefaults, selectableModels, SettingsMessage, type SettingsModel,
} from "./settings-model"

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

  return h.section([h.Class("panel"), h.AriaLabel("Model defaults")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Model defaults"])]),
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
        "This provider’s models are hidden. Choose another default or show them in Connections.",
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
        "These defaults are used for new chats and Improve requests.",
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

const pipelineJobLabels = {
  new_task: "New task title and description",
  task_title: "Task title regeneration",
  chat_title: "Task chat title",
  improve_title: "Improve request title",
  task_summary: "Task summary and handoff",
} satisfies Record<PipelineJob, string>

const pipelineModels = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const models = selectableModels(model)
  const findModel = (selection: { readonly providerID: string; readonly id: string }) =>
    models.find(({ id, providerID }) => id === selection.id && providerID === selection.providerID)
  const inherited = model.data?.defaults.model ?? model.data?.catalog.defaultModel ?? null
  const inheritedEntry = inherited === null ? undefined : findModel(inherited)
  const inheritedLabel = inheritedEntry !== undefined ? `${inheritedEntry.providerName} · ${inheritedEntry.name}`
    : inherited === null ? null : `${inherited.providerID}/${inherited.id} (unavailable)`
  const disabled = model.busy || model.data === null
  return h.section([h.Class("panel settings__pipeline"), h.AriaLabelledBy("pipeline-models-heading")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title"), h.Id("pipeline-models-heading")], ["Pipeline models"])]),
    h.form([h.Class("settings__body settings__form"), h.OnSubmit(emit(SettingsMessage.SubmitPipelineModels()))], [
      h.p([h.Class("settings__hint settings__pipeline-hint")], [
        "Choose which models Svipper uses for automatic jobs across all tasks and chats.",
      ]),
      ...PipelineJob.literals.map((job) => {
        const name = pipelineJobLabels[job]
        const labelId = `pipeline-job-${job}`
        const selection = pipelineSelection(model, job)
        const key = selection === null ? "" : modelKey(selection.providerID, selection.id)
        const entry = selection === null ? inheritedEntry : findModel(selection)
        const variant = (selection ?? inherited)?.variant ?? ""
        const invalidVariant = variant !== "" && !entry?.variants.includes(variant)
        const unavailable = selection !== null && entry === undefined
        const change = (field: "model" | "reasoning") => (value: string) =>
          emit(SettingsMessage.ChangedPipelineSelection({ job, field, value }))
        return h.div([h.Key(job), h.Class("settings__pipeline-job"), h.Role("group"), h.AriaLabelledBy(labelId)], [
          h.h3([h.Class("settings__pipeline-title"), h.Id(labelId)], [name]),
          h.label([h.Class("task-field")], [
            h.span([], ["Model"]),
            h.select([
              h.Class("task-field__control dropdown"), h.Value(key), h.Disabled(disabled), h.OnChange(change("model")),
            ], [
              h.option([h.Value(""), h.Selected(selection === null)], [
                inheritedLabel === null ? "Use Settings default" : `Use Settings default · ${inheritedLabel}`,
              ]),
              ...(unavailable ? [h.option([h.Value(key), h.Selected(true), h.Disabled(true)], [
                `${selection.providerID}/${selection.id} (unavailable)`,
              ])] : []),
              ...models.map(({ id, providerID, providerName, name }) => {
                const optionKey = modelKey(providerID, id)
                return h.option([h.Key(optionKey), h.Value(optionKey), h.Selected(key === optionKey)], [`${providerName} · ${name}`])
              }),
            ]),
          ]),
          ...(selection === null && (entry?.variants.length || variant !== "") ? [
            h.div([h.Class("task-field")], [
              h.span([], ["Reasoning level"]),
              h.span([h.Class("settings__pipeline-inherited")], [
                invalidVariant ? `${variant} (unavailable)` : variant || "Model default",
              ]),
            ]),
          ] : []),
          ...(selection !== null && entry !== undefined && (entry.variants.length > 0 || invalidVariant) ? [
            h.label([h.Class("task-field")], [
              h.span([], ["Reasoning level"]),
              h.select([
                h.Class("task-field__control dropdown"), h.Value(variant), h.Disabled(disabled), h.OnChange(change("reasoning")),
              ], [
                h.option([h.Value(""), h.Selected(variant === "")], ["Model default"]),
                ...(invalidVariant ? [h.option([h.Value(variant), h.Selected(true), h.Disabled(true)], [`${variant} (unavailable)`])] : []),
                ...entry.variants.map((level) => h.option([h.Key(level), h.Value(level), h.Selected(variant === level)], [level])),
              ]),
            ]),
          ] : []),
          ...(unavailable ? [h.p([h.Class("settings__hint settings__pipeline-unavailable")], [
            "Choose an enabled model or use the Settings default.",
          ])] : []),
        ])
      }),
      h.div([h.Class("settings__actions")], [
        h.button([h.Class("button button--primary"), h.Type("submit"), h.Disabled(!canSavePipelineModels(model))], ["Save pipeline models"]),
      ]),
    ]),
  ])
}

export const settingsView = (model: SettingsModel, h: HtmlBuilder<Message>): Html =>
  h.main([h.Key("settings"), h.Class("app__page workspace settings")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Settings"]),
        h.p([h.Class("workspace__description")], ["OpenCode connections and model defaults for Svipper."]),
      ]),
      h.button([
        h.Class("button"), h.Type("button"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.Refresh())),
      ], [model.busy && model.data === null ? "Loading…" : "Refresh"]),
    ]),
    ...(model.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.error])]),
    ...(model.notice === null ? [] : [h.p([h.Class("settings__notice"), h.Role("status")], [model.notice])]),
    h.div([h.Class("settings__grid")], [connectionsView(model, h), defaults(model, h)]),
    pipelineModels(model, h),
  ])
