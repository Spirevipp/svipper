import { modes } from "./access"
import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ThreadTextLimit, type OpenCodeModel } from "../api"
import { alternateChatDelivery, chatDeliveryLabels, chatShortcutLabel, sameChatShortcut, shortcutFromKey, type ChatPreferences } from "./chat-preferences"
import { composerModelAvailable, composerPickers, type ChatComposerTarget } from "./composer-model"
import { Message } from "./model"
import { SettingsMessage, type SettingsModel } from "./settings-model"

export { changeComposerModel, composerModelAvailable, effectiveComposerModel } from "./composer-model"

type Composer = {
  readonly target: ChatComposerTarget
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
  const feature = composer.target === "improve" || composer.target === "improve-chat" ? "improve" : "tasks"
  if (!modes.agents || modes[feature] !== true) {
    const reason = modes[feature] === "readonly" ? "This workspace is read-only." : "Agents are disabled on this instance."
    return h.div([h.Class("chat-composer")], [
      h.textarea([h.Class("task-field__control chat-composer__input"), h.AriaLabel(composer.label),
        h.Rows(2), h.Disabled(true), h.Placeholder(reason)]),
    ])
  }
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
      composerPickers<Message>(composer.target, composer.settings, composer.selection, composer.busy,
        (field, value) => Message.ChangedComposerSelection({ target: composer.target, field, value }),
        Message.SettingsEvent({ event: SettingsMessage.Refresh() }), h),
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
