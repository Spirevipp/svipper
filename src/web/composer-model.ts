import type { Html, HtmlBuilder } from "foldkit/html"
import type { OpenCodeModel } from "../api"
import { searchSelect, type SearchSelectMessage } from "./search-select"
import { modelKey, modelSearchOptions, selectableModels, type SettingsModel } from "./settings-model"

export type ComposerSettings = Pick<SettingsModel, "data" | "busy" | "error">
export type ChatComposerTarget = "new" | "chat" | "improve" | "improve-chat"
const isImproveComposer = (target: ChatComposerTarget) => target === "improve" || target === "improve-chat"

const scopedDefault = (settings: ComposerSettings, target: ChatComposerTarget) =>
  settings.data?.defaults[isImproveComposer(target) ? "improveModel" : "chatModel"] ?? null

export const effectiveComposerModel = (settings: ComposerSettings, target: ChatComposerTarget, selection: OpenCodeModel | null) =>
  selection ?? scopedDefault(settings, target) ?? settings.data?.defaults.model ?? settings.data?.catalog.defaultModel ?? null

const modelEntry = (settings: ComposerSettings, selection: OpenCodeModel | null) => selection === null
  ? undefined
  : selectableModels(settings).find(({ id, providerID }) => id === selection.id && providerID === selection.providerID)

export const composerModelAvailable = (settings: ComposerSettings, target: ChatComposerTarget, selection: OpenCodeModel | null) => {
  const effective = effectiveComposerModel(settings, target, selection)
  const entry = modelEntry(settings, effective)
  return effective !== null && entry !== undefined && (effective.variant === null || entry.variants.includes(effective.variant))
}

export const changeComposerModel = (
  settings: ComposerSettings, target: ChatComposerTarget, selection: OpenCodeModel | null, field: "model" | "reasoning", value: string,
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

export const composerPickers = <M>(
  target: ChatComposerTarget, settings: ComposerSettings, selection: OpenCodeModel | null, disabled: boolean,
  onChange: (field: "model" | "reasoning", value: string) => M, retry: M, h: HtmlBuilder<M | SearchSelectMessage>,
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
  const change = (field: "model" | "reasoning") => (value: string) => onChange(field, value)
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
      h.OnClick(retry),
    ], ["Retry models"])] : []),
  ])
}
