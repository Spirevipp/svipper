import type { Html, HtmlBuilder } from "foldkit/html"

import { PipelineJob } from "../api"
import { composerModelAvailable } from "./chat-composer"
import { activeConnectionName, connectionsView } from "./connections-view"
import { Message, SetupStep, ThemeName, type Model } from "./model"
import { projectsView, setupLayoutView } from "./projects-view"
import { searchSelect } from "./search-select"
import {
  canSavePipelineModels, modelKey, modelSearchOptions, pipelineSelection, providerModelsVisible, sameDefaults, selectableModels, SettingsMessage,
  type SettingsModel,
} from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const themeLabels: Record<typeof ThemeName.Type, string> = { "svipper-default": "Svipper Default" }

const appearance = (preferences: Model["theme"], h: HtmlBuilder<Message>): Html =>
  h.section([h.Class("panel settings__appearance"), h.AriaLabelledBy("appearance-title")], [
    h.div([h.Class("panel__heading")], [
      h.h2([h.Class("panel__title"), h.Id("appearance-title")], ["Appearance"]),
    ]),
    h.div([h.Class("settings__body settings__themes")], (["light", "dark"] as const).map((scheme) => h.label([h.Class("task-field")], [
      h.span([], [scheme === "light" ? "Light theme" : "Dark theme"]),
      h.select([
        h.Class("task-field__control dropdown"), h.Value(preferences.themes[scheme]),
        h.OnChange((value) => Message.SelectedTheme({
          scheme, theme: ThemeName.literals.find((name) => name === value) ?? preferences.themes[scheme],
        })),
      ], ThemeName.literals.map((theme) => h.option([
        h.Key(theme), h.Value(theme), h.Selected(theme === preferences.themes[scheme]),
      ], [themeLabels[theme]]))),
    ]))),
  ])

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
      h.div([h.Class("task-field")], [
        h.span([], ["Default model"]),
        searchSelect({
          id: "settings-default-model", label: "Default model", value: key, disabled: model.busy || saved === undefined,
          onChange: (key) => emit(SettingsMessage.SelectedModel({ key })),
          options: [
            { value: "", label: "Use OpenCode default" },
            ...(unavailable ? [{ value: key, label: hidden ? "Choose a model" : `${draft.providerID}/${draft.id} (unavailable)`, disabled: true }] : []),
            ...modelSearchOptions(models),
          ],
        }, h),
      ]),
      ...(hidden ? [h.p([h.Class("settings__hint settings__connection-hint")], [
        "This provider’s models are hidden. Choose another default or show them in Connections.",
      ])] : []),
      ...(connection === undefined ? [] : [h.p([h.Class("settings__hint settings__connection-hint")], ["Uses ", h.strong([], [connection]), "."])]),
      h.div([h.Class("task-field")], [
        h.span([], ["Reasoning level"]),
        searchSelect({
          id: "settings-default-reasoning", label: "Reasoning level", value: variant,
          disabled: model.busy || selected === undefined || (selected.variants.length === 0 && variant === ""),
          onChange: (variant) => emit(SettingsMessage.SelectedVariant({ variant })),
          options: [
            { value: "", label: "Model default" },
            ...(variant !== "" && !selected?.variants.includes(variant)
              ? [{ value: variant, label: `${variant} (unavailable)`, disabled: true }] : []),
            ...(selected?.variants ?? []).map((level) => ({ value: level, label: level })),
          ],
        }, h),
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
          h.div([h.Class("task-field")], [
            h.span([], ["Model"]),
            searchSelect({
              id: `pipeline-${job}-model`, label: "Model", value: key, disabled, onChange: change("model"),
              options: [
                { value: "", label: inheritedLabel === null ? "Use Settings default" : `Use Settings default · ${inheritedLabel}` },
                ...(unavailable ? [{ value: key, label: `${selection.providerID}/${selection.id} (unavailable)`, disabled: true }] : []),
                ...modelSearchOptions(models),
              ],
            }, h),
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
            h.div([h.Class("task-field")], [
              h.span([], ["Reasoning level"]),
              searchSelect({
                id: `pipeline-${job}-reasoning`, label: "Reasoning level", value: variant, disabled, onChange: change("reasoning"),
                options: [
                  { value: "", label: "Model default" },
                  ...(invalidVariant ? [{ value: variant, label: `${variant} (unavailable)`, disabled: true }] : []),
                  ...entry.variants.map((level) => ({ value: level, label: level })),
                ],
              }, h),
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

const setupView = (model: Model, step: typeof SetupStep.Type, h: HtmlBuilder<Message>): Html => {
  const index = SetupStep.literals.indexOf(step)
  const previous = SetupStep.literals[index - 1]
  const next = SetupStep.literals[index + 1]
  const ready = step === "connections" ? selectableModels(model.settings).length > 0
    : step === "models" ? composerModelAvailable(model.settings, null) && model.settings.data !== null
      && sameDefaults(model.settings.draft, model.settings.data.defaults)
    : !model.projects.saving && (model.projects.data?.projects.some(({ available }) => available) ?? false)
  const panel = step === "connections" ? connectionsView(model.settings, h)
    : step === "models" ? defaults(model.settings, h)
    : step === "projects" ? projectsView(model.projects, h) : setupLayoutView(model, h)
  return h.div([h.Class("setup")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Set up Svipper"]),
        h.p([h.Class("workspace__description")], [`Step ${index + 1} of ${SetupStep.literals.length}`]),
      ]),
      h.button([
        h.Class("button"), h.Type("button"), h.OnClick(Message.DismissedSetup()),
      ], ["Finish later"]),
    ]),
    ...(model.settings.error === null || (step !== "connections" && step !== "models") ? [] : [
      h.div([h.Class("workspace__error"), h.Role("alert")], [
        h.span([], [model.settings.error]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(model.settings.busy), h.OnClick(emit(SettingsMessage.Refresh())),
        ], ["Retry"]),
      ]),
    ]),
    panel,
    h.div([h.Class("setup__actions")], [
      ...(previous === undefined ? [] : [h.button([
        h.Class("button"), h.Type("button"), h.OnClick(Message.SelectedSetupStep({ step: previous })),
      ], ["Back"])]),
      h.button([
        h.Class("button button--primary"), h.Type("button"), h.Disabled(next !== undefined && !ready),
        h.OnClick(next === undefined ? Message.FinishedSetup() : Message.SelectedSetupStep({ step: next })),
      ], [next === undefined ? "Finish setup" : "Next"]),
    ]),
  ])
}

export const settingsView = (app: Model, h: HtmlBuilder<Message>): Html => {
  const model = app.settings
  return h.main([h.Key("settings"), h.Class("app__page workspace settings")], app.setup.step !== null ? [
    setupView(app, app.setup.step, h),
  ] : [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Settings"]),
        h.p([h.Class("workspace__description")], ["Projects, OpenCode connections, and model defaults."]),
      ]),
      h.div([h.Class("settings__actions")], [
        h.button([h.Class("button"), h.Type("button"), h.OnClick(Message.OpenedSetup())], ["Start setup"]),
        h.button([
          h.Class("button"), h.Type("button"), h.Disabled(model.busy), h.OnClick(emit(SettingsMessage.Refresh())),
        ], [model.busy && model.data === null ? "Loading…" : "Refresh"]),
      ]),
    ]),
    ...(model.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.error])]),
    ...(model.notice === null ? [] : [h.p([h.Class("settings__notice"), h.Role("status")], [model.notice])]),
    h.div([h.Class("settings__grid")], [connectionsView(model, h), defaults(model, h)]),
    appearance(app.theme, h),
    projectsView(app.projects, h),
    pipelineModels(model, h),
  ])
}
