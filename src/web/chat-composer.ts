import type { Html, HtmlBuilder } from "foldkit/html"

import { ThreadTextLimit, type OpenCodeModel } from "../api"
import { Message } from "./model"
import { modelKey, selectableModels, SettingsMessage, type SettingsModel } from "./settings-model"

export const effectiveComposerModel = (settings: SettingsModel, selection: OpenCodeModel | null) =>
  selection ?? settings.data?.defaults.model ?? settings.data?.catalog.defaultModel ?? null

const modelEntry = (settings: SettingsModel, selection: OpenCodeModel | null) => selection === null
  ? undefined
  : selectableModels(settings).find(({ id, providerID }) => id === selection.id && providerID === selection.providerID)

export const composerModelAvailable = (settings: SettingsModel, selection: OpenCodeModel | null) => {
  const effective = effectiveComposerModel(settings, selection)
  const entry = modelEntry(settings, effective)
  return effective !== null && entry !== undefined && (effective.variant === null || entry.variants.includes(effective.variant))
}

export const changeComposerModel = (
  settings: SettingsModel, selection: OpenCodeModel | null, field: "model" | "reasoning", value: string,
): OpenCodeModel | null | undefined => {
  const effective = effectiveComposerModel(settings, selection)
  if (field === "reasoning") {
    const entry = modelEntry(settings, effective)
    return effective !== null && entry !== undefined && (value === "" || entry.variants.includes(value))
      ? { ...effective, variant: value || null } : undefined
  }
  if (value === "") return composerModelAvailable(settings, null) ? null : undefined
  const entry = selectableModels(settings).find(({ id, providerID }) => modelKey(providerID, id) === value)
  if (entry === undefined) return undefined
  const preferred = [effective?.variant, settings.data?.defaults.model?.variant]
  const variant = preferred.find((level) => level != null && entry.variants.includes(level)) ?? null
  return { id: entry.id, providerID: entry.providerID, variant }
}

type ComposerTarget = "new" | "chat" | "improve"

const composerPickers = (
  target: ComposerTarget, settings: SettingsModel, selection: OpenCodeModel | null, disabled: boolean, h: HtmlBuilder<Message>,
): Html => {
  const fallback = modelEntry(settings, effectiveComposerModel(settings, null))
  const effective = effectiveComposerModel(settings, selection)
  const entry = modelEntry(settings, effective)
  const selectedKey = !composerModelAvailable(settings, selection) ? "unavailable"
    : selection === null ? "" : modelKey(selection.providerID, selection.id)
  const models = selectableModels(settings)
  const state = settings.data === null && settings.busy ? "Loading models…"
    : models.length === 0 ? "No models available" : "Choose a model"
  const variant = effective?.variant ?? ""
  const change = (field: "model" | "reasoning") => (value: string) => Message.ChangedComposerSelection({ target, field, value })
  return h.div([h.Class("chat-composer__pickers")], [
    h.label([h.Class("chat-composer__field")], [
      h.span([h.Class("chat-composer__label")], ["Model"]),
      h.select([
        h.Class("task-field__control dropdown chat-composer__select chat-composer__select--model"), h.Value(selectedKey),
        h.Disabled(disabled || settings.busy || models.length === 0), h.OnChange(change("model")),
      ], [
        ...(selectedKey === "unavailable" ? [h.option([h.Value("unavailable"), h.Selected(true), h.Disabled(true)], [state])] : []),
        ...(fallback !== undefined && composerModelAvailable(settings, null)
          ? [h.option([h.Value(""), h.Selected(selectedKey === "")], [
            `${settings.data?.defaults.model == null ? "OpenCode" : "Settings"} default · ${fallback.name}`,
          ])] : []),
        ...models.map(({ id, providerID, providerName, name }) => {
          const key = modelKey(providerID, id)
          return h.option([h.Key(key), h.Value(key), h.Selected(selectedKey === key)], [`${providerName} · ${name}`])
        }),
      ]),
    ]),
    ...(entry !== undefined && entry.variants.length > 0 ? [h.label([h.Class("chat-composer__field")], [
      h.span([h.Class("chat-composer__label")], ["Reasoning level"]),
      h.select([
        h.Class("task-field__control dropdown chat-composer__select"), h.Value(variant),
        h.Disabled(disabled || settings.busy), h.OnChange(change("reasoning")),
      ], [
        h.option([h.Value(""), h.Selected(variant === "")], ["Model default"]),
        ...(variant !== "" && !entry.variants.includes(variant)
          ? [h.option([h.Value(variant), h.Selected(true), h.Disabled(true)], ["Choose a level"])] : []),
        ...entry.variants.map((level) => h.option([h.Key(level), h.Value(level), h.Selected(variant === level)], [level])),
      ]),
    ])] : []),
    ...(settings.data === null && settings.error !== null ? [h.button([
      h.Type("button"), h.Class("button button--compact"), h.Disabled(settings.busy),
      h.OnClick(Message.SettingsEvent({ event: SettingsMessage.Refresh() })),
    ], ["Retry models"])] : []),
  ])
}

type Composer = {
  readonly target: ComposerTarget
  readonly settings: SettingsModel
  readonly selection: OpenCodeModel | null
  readonly text: string
  readonly label: string
  readonly placeholder: string
  readonly rows: number
  readonly submitLabel: string
  readonly onInput: (text: string) => Message
  readonly onSubmit: Message
  readonly busy: boolean
  readonly inputDisabled?: boolean
  readonly submitDisabled?: boolean
  readonly beforeInput?: readonly Html[]
  readonly feedback?: readonly Html[]
}

export const chatComposer = (composer: Composer, h: HtmlBuilder<Message>): Html => h.form([
  h.Class(`chat-composer chat-composer--${composer.target}`), h.OnSubmit(composer.onSubmit),
], [
  ...(composer.beforeInput ?? []),
  h.textarea([
    h.Class("task-field__control task-field__control--multiline chat-composer__input"),
    h.AriaLabel(composer.label), h.Placeholder(composer.placeholder), h.Rows(composer.rows), h.Maxlength(ThreadTextLimit),
    h.Value(composer.text), h.Required(true), h.Disabled(composer.busy || composer.inputDisabled === true), h.OnInput(composer.onInput),
  ]),
  ...(composer.feedback ?? []),
  h.div([h.Class("chat-composer__actions")], [
    composerPickers(composer.target, composer.settings, composer.selection, composer.busy, h),
    h.button([
      h.Class("button button--primary"), h.Type("submit"),
      h.Disabled(composer.busy || composer.submitDisabled === true || composer.settings.busy
        || composer.text.trim() === "" || !composerModelAvailable(composer.settings, composer.selection)),
    ], [composer.submitLabel]),
  ]),
])
