import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ThreadTextLimit, type OpenCodeModel } from "../api"
import { alternateChatDelivery, chatDeliveryLabels, chatShortcutLabel, sameChatShortcut, shortcutFromKey, type ChatPreferences } from "./chat-preferences"
import { Message } from "./model"
import { searchSelect } from "./search-select"
import { modelKey, modelSearchOptions, selectableModels, SettingsMessage, type SettingsModel } from "./settings-model"

type ComposerTarget = "new" | "chat" | "improve" | "improve-chat"
const isImproveComposer = (target: ComposerTarget) => target === "improve" || target === "improve-chat"

const scopedDefault = (settings: SettingsModel, target: ComposerTarget) =>
  settings.data?.defaults[isImproveComposer(target) ? "improveModel" : "chatModel"] ?? null

export const effectiveComposerModel = (settings: SettingsModel, target: ComposerTarget, selection: OpenCodeModel | null) =>
  selection ?? scopedDefault(settings, target) ?? settings.data?.defaults.model ?? settings.data?.catalog.defaultModel ?? null

const modelEntry = (settings: SettingsModel, selection: OpenCodeModel | null) => selection === null
  ? undefined
  : selectableModels(settings).find(({ id, providerID }) => id === selection.id && providerID === selection.providerID)

export const composerModelAvailable = (settings: SettingsModel, target: ComposerTarget, selection: OpenCodeModel | null) => {
  const effective = effectiveComposerModel(settings, target, selection)
  const entry = modelEntry(settings, effective)
  return effective !== null && entry !== undefined && (effective.variant === null || entry.variants.includes(effective.variant))
}

export const changeComposerModel = (
  settings: SettingsModel, target: ComposerTarget, selection: OpenCodeModel | null, field: "model" | "reasoning", value: string,
): OpenCodeModel | null | undefined => {
  const effective = effectiveComposerModel(settings, target, selection)
  if (field === "reasoning") {
    const entry = modelEntry(settings, effective)
    return effective !== null && entry !== undefined && (value === "" || entry.variants.includes(value))
      ? { ...effective, variant: value || null } : undefined
  }
  if (value === "") return composerModelAvailable(settings, target, null) ? null : undefined
  const entry = selectableModels(settings).find(({ id, providerID }) => modelKey(providerID, id) === value)
  if (entry === undefined) return undefined
  const preferred = [effective?.variant, effectiveComposerModel(settings, target, null)?.variant]
  const variant = preferred.find((level) => level != null && entry.variants.includes(level)) ?? null
  return { id: entry.id, providerID: entry.providerID, variant }
}

const composerPickers = (
  target: ComposerTarget, settings: SettingsModel, selection: OpenCodeModel | null, disabled: boolean, h: HtmlBuilder<Message>,
): Html => {
  const fallback = modelEntry(settings, effectiveComposerModel(settings, target, null))
  const defaultLabel = scopedDefault(settings, target) !== null
    ? isImproveComposer(target) ? "Improve default" : "Chat default"
    : settings.data?.defaults.model == null ? "OpenCode default" : "Settings default"
  const effective = effectiveComposerModel(settings, target, selection)
  const entry = modelEntry(settings, effective)
  const selectedKey = !composerModelAvailable(settings, target, selection) ? "unavailable"
    : selection === null ? "" : modelKey(selection.providerID, selection.id)
  const models = selectableModels(settings)
  const state = settings.data === null && settings.busy ? "Loading models…"
    : models.length === 0 ? "No models available" : "Choose a model"
  const variant = effective?.variant ?? ""
  const change = (field: "model" | "reasoning") => (value: string) => Message.ChangedComposerSelection({ target, field, value })
  return h.div([h.Class("chat-composer__pickers")], [
    h.div([h.Class("chat-composer__field")], [
      h.span([h.Class("chat-composer__label")], ["Model"]),
      searchSelect({
        id: `composer-${target}-model`, label: "Model", value: selectedKey, className: "chat-composer__select chat-composer__select--model",
        disabled: disabled || settings.busy || models.length === 0,
        onChange: change("model"),
        options: [
          ...(selectedKey === "unavailable" ? [{ value: "unavailable", label: state, disabled: true }] : []),
          ...(fallback !== undefined && composerModelAvailable(settings, target, null) ? [{
            value: "", label: `${defaultLabel} · ${fallback.name}`,
          }] : []),
          ...modelSearchOptions(models),
        ],
      }, h),
    ]),
    ...(entry !== undefined && entry.variants.length > 0 ? [h.div([h.Class("chat-composer__field")], [
      h.span([h.Class("chat-composer__label")], ["Reasoning level"]),
      searchSelect({
        id: `composer-${target}-reasoning`, label: "Reasoning level", value: variant, className: "chat-composer__select",
        disabled: disabled || settings.busy,
        onChange: change("reasoning"),
        options: [
          { value: "", label: "Model default" },
          ...(variant !== "" && !entry.variants.includes(variant) ? [{ value: variant, label: "Choose a level", disabled: true }] : []),
          ...entry.variants.map((level) => ({ value: level, label: level })),
        ],
      }, h),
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
  readonly allowEmpty?: boolean
  readonly submitDisabled?: boolean
  readonly beforeInput?: readonly Html[]
  readonly feedback?: readonly Html[]
  readonly delivery?: ChatPreferences
  readonly onAlternateSubmit?: Message
}

export const chatComposer = (composer: Composer, h: HtmlBuilder<Message>): Html => {
  const { delivery } = composer
  const alternateSubmit = delivery === undefined ? undefined
    : composer.onAlternateSubmit ?? Message.SubmittedThreadReply({ delivery: alternateChatDelivery(delivery.delivery) })
  const disabled = composer.busy || composer.submitDisabled === true || composer.settings.busy
    || (composer.text.trim() === "" && !composer.allowEmpty) || composer.text.trim().length > ThreadTextLimit
    || !composerModelAvailable(composer.settings, composer.target, composer.selection)
  return h.form([
    h.Class(`chat-composer chat-composer--${composer.target}`), h.OnSubmit(composer.onSubmit),
  ], [
    ...(composer.beforeInput ?? []),
    h.textarea([
      h.Class("task-field__control task-field__control--multiline chat-composer__input"),
      h.AriaLabel(composer.label), h.Placeholder(composer.placeholder), h.Rows(composer.rows), h.Maxlength(ThreadTextLimit),
      h.Value(composer.text), h.Required(!composer.allowEmpty), h.Disabled(composer.busy || composer.inputDisabled === true), h.OnInput(composer.onInput),
      ...(delivery === undefined || alternateSubmit === undefined ? [] : [h.OnKeyDownPreventDefault((key, modifiers) => {
        if (disabled) return Option.none()
        const chord = shortcutFromKey(key, modifiers)
        if (sameChatShortcut(chord, delivery.shortcuts.default)) return Option.some(composer.onSubmit)
        return sameChatShortcut(chord, delivery.shortcuts.alternate)
          ? Option.some(alternateSubmit) : Option.none()
      })]),
    ]),
    ...(composer.feedback ?? []),
    h.div([h.Class("chat-composer__actions")], [
      composerPickers(composer.target, composer.settings, composer.selection, composer.busy, h),
      h.div([h.Class("chat-composer__send")], [
        ...(delivery === undefined || alternateSubmit === undefined ? [] : [h.button([
          h.Class("button"), h.Type("button"), h.Disabled(disabled), h.Title(chatShortcutLabel(delivery.shortcuts.alternate)),
          h.OnClick(alternateSubmit),
        ], [chatDeliveryLabels[alternateChatDelivery(delivery.delivery)]])]),
        h.button([
          h.Class("button button--primary"), h.Type("submit"), h.Disabled(disabled),
          ...(delivery === undefined ? [] : [h.Title(chatShortcutLabel(delivery.shortcuts.default))]),
        ], [composer.submitLabel]),
      ]),
    ]),
  ])
}

type NewConversation = Pick<Composer, "settings" | "selection" | "text" | "busy" | "submitLabel" | "onInput" | "onSubmit"
  | "submitDisabled" | "beforeInput" | "feedback" | "allowEmpty"> & {
  readonly target: "new" | "improve"
  readonly title: string
  readonly error: string | null
}

export const newConversationForm = ({ title, error, feedback, ...composer }: NewConversation, h: HtmlBuilder<Message>): Html => {
  const headingId = `new-conversation-${composer.target}`
  return h.section([h.Key(headingId), h.Class("panel new-conversation"), h.AriaLabelledBy(headingId)], [
    h.div([h.Class("panel__heading")], [h.h2([h.Id(headingId), h.Class("panel__title")], [title])]),
    chatComposer({
      ...composer, label: composer.allowEmpty ? "Additional instructions" : "Prompt",
      placeholder: composer.allowEmpty ? "Add instructions (optional)" : "What would you like to do?", rows: 7,
      submitLabel: composer.busy ? "Queuing…" : composer.submitLabel,
      feedback: [
        ...(feedback ?? []),
        ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      ],
    }, h),
  ])
}
