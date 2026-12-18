import type { Html, HtmlBuilder } from "foldkit/html"

import { ModelDefaultScope, PipelineJob, type ChatModel } from "../api"
import { improveAgents, modes, taskAgents } from "./access"
import { activeConnectionName } from "./connections-view"
import { Message } from "./model"
import { searchSelect } from "./search-select"
import {
  canSaveModelSettings, defaultSelection, modelKey, modelSearchOptions, pipelineSelection, selectableModels, SettingsMessage, type SettingsModel,
} from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })
const defaultLabels = {
  model: "Default model",
  chatModel: "Default Chat model",
  improveModel: "Default Improve model",
  pipelineModel: "Default pipeline model",
} satisfies Record<typeof ModelDefaultScope.Type, string>
const pipelineLabels = {
  new_task: "New task title and description",
  task_title: "Task title regeneration",
  chat_title: "Task chat title",
  improve_title: "Improve request title",
  task_summary: "Task summary and handoff",
} satisfies Record<PipelineJob, string>

type ModelRow = {
  readonly id: string
  readonly label: string
  readonly selection: ChatModel
  readonly inherited: ChatModel
  readonly inheritLabel: string
  readonly change: (field: "model" | "reasoning", value: string) => Message
}

const modelRow = ({ id, label, selection, inherited, inheritLabel, change }: ModelRow, state: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const models = selectableModels(state)
  const find = (model: ChatModel) => models.find(({ providerID, id }) => model?.providerID === providerID && model.id === id)
  const inheritedEntry = find(inherited)
  const inheritedLabel = inheritedEntry !== undefined ? `${inheritedEntry.providerName} · ${inheritedEntry.name}`
    : inherited === null ? null : `${inherited.providerID}/${inherited.id} (unavailable)`
  const entry = selection === null ? inheritedEntry : find(selection)
  const key = selection === null ? "" : modelKey(selection.providerID, selection.id)
  const variant = (selection ?? inherited)?.variant ?? ""
  const unsupported = variant !== "" && !entry?.variants.includes(variant)
  const unavailable = selection !== null && entry === undefined
  const showReasoning = entry !== undefined && (entry.variants.length > 0 || unsupported)
  const disabled = state.busy || state.data === null
  const connection = selection === null || state.data === null || unavailable ? undefined
    : activeConnectionName(state.data.catalog, selection.providerID)
  return h.div([h.Key(id), h.Class("settings__model-row")], [
    h.div([h.Class("task-field")], [
      h.span([], [label]),
      searchSelect({
        id: `${id}-model`, label, value: key, disabled,
        onChange: (value) => change("model", value),
        options: [
          { value: "", label: inheritedLabel === null ? inheritLabel : `${inheritLabel} · ${inheritedLabel}` },
          ...(unavailable ? [{ value: key, label: `${selection.providerID}/${selection.id} (unavailable)`, disabled: true }] : []),
          ...modelSearchOptions(models),
        ],
      }, h),
    ]),
    ...(showReasoning ? [h.div([h.Class("task-field")], [
      h.span([], ["Reasoning level"]),
      selection === null ? h.span([h.Class("settings__model-inherited")], [
        unsupported ? `${variant} (unavailable)` : variant || "Model default",
      ]) : searchSelect({
        id: `${id}-reasoning`, label: `${label} reasoning level`, value: variant, disabled,
        onChange: (value) => change("reasoning", value),
        options: [
          { value: "", label: "Model default" },
          ...(unsupported ? [{ value: variant, label: `${variant} (unavailable)`, disabled: true }] : []),
          ...entry.variants.map((level) => ({ value: level, label: level })),
        ],
      }, h),
    ])] : []),
    ...(connection === undefined ? [] : [h.p([h.Class("settings__hint settings__model-note")], [
      "Uses ", h.strong([], [connection]), ".",
    ])]),
    ...(unavailable ? [h.p([h.Class("settings__hint settings__model-note")], [
      "Choose an enabled model or use the inherited default.",
    ])] : []),
  ])
}

export const modelSettingsView = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const pipelineJobs = PipelineJob.literals.filter(job => {
    if (job === "improve_title") return improveAgents()
    return taskAgents() && (job !== "new_task" || modes["tasks.new"])
  })
  const scopes = ModelDefaultScope.literals.filter(scope => {
    if (scope === "chatModel") return taskAgents()
    if (scope === "improveModel") return improveAgents()
    if (scope === "pipelineModel") return pipelineJobs.length > 0
    return true
  })
  const openCodeDefault = model.data?.catalog.defaultModel ?? null
  const overall = defaultSelection(model, "model") ?? openCodeDefault
  const pipeline = defaultSelection(model, "pipelineModel") ?? overall
  return h.section([h.Class("panel settings__models"), h.AriaLabelledBy("model-defaults-title")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title"), h.Id("model-defaults-title")], ["Model defaults"])]),
    h.form([h.Class("settings__body settings__form"), h.OnSubmit(emit(SettingsMessage.SubmitModelSettings()))], [
      ...scopes.map((scope) => modelRow({
        id: `settings-default-${scope}`, label: defaultLabels[scope],
        selection: defaultSelection(model, scope),
        inherited: scope === "model" ? openCodeDefault : overall,
        inheritLabel: scope === "model" ? "Use OpenCode default" : "Use default model",
        change: (field, value) => emit(SettingsMessage.ChangedDefaultSelection({ scope, field, value })),
      }, model, h)),
      !pipelineJobs.length ? null : h.details([h.Class("settings__pipeline-overrides")], [
        h.summary([h.Class("settings__pipeline-summary")], ["Pipeline step overrides"]),
        h.div([h.Class("settings__pipeline-steps")], pipelineJobs.map((job) => modelRow({
          id: `pipeline-${job}`, label: pipelineLabels[job],
          selection: pipelineSelection(model, job),
          inherited: pipeline,
          inheritLabel: "Use pipeline default",
          change: (field, value) => emit(SettingsMessage.ChangedPipelineSelection({ job, field, value })),
        }, model, h))),
      ]),
      h.div([h.Class("settings__actions")], [
        h.button([
          h.Class("button button--primary"), h.Type("submit"), h.Disabled(!canSaveModelSettings(model)),
        ], ["Save model settings"]),
      ]),
    ]),
  ])
}
