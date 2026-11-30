import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { alternateChatDelivery, chatDeliveryLabels, chatShortcutLabel, ChatShortcutRole, shortcutFromKey } from "./chat-preferences"
import { Message, type Model } from "./model"

export const keybindsView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { delivery, shortcuts } = model.chatPreferences
  const capture = model.editingChatShortcut
  return h.section([h.Class("panel settings__keybinds"), h.AriaLabelledBy("keybinds-title")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title"), h.Id("keybinds-title")], ["Keybinds"])]),
    h.div([h.Class("settings__body settings__form")], [
      h.label([h.Class("task-field settings__delivery")], [
        h.span([], ["Default chat send action"]),
        h.select([
          h.Class("task-field__control dropdown"), h.Value(delivery),
          h.OnChange((value) => Message.SelectedDefaultChatDelivery({ delivery: value === "steer" ? "steer" : "queue" })),
        ], (["queue", "steer"] as const).map((value) => h.option([h.Value(value), h.Selected(value === delivery)], [chatDeliveryLabels[value]]))),
      ]),
      h.div([h.Class("settings__keybinds-list")], ChatShortcutRole.literals.map((role) => {
        const action = chatDeliveryLabels[role === "default" ? delivery : alternateChatDelivery(delivery)]
        const name = role === "default" ? "Default send" : "Alternate send"
        const shortcut = chatShortcutLabel(shortcuts[role])
        return h.div([h.Key(role), h.Class("settings__keybind")], [
          h.span([], [`${name} · ${action}`]),
          h.button([
            h.Class("button button--compact settings__keybind-button"), h.Type("button"), h.AriaPressed(String(capture === role)),
            h.AriaLabel(capture === role ? `${name} · Press a shortcut` : `Change ${name.toLowerCase()} shortcut, currently ${shortcut}`),
            h.OnClick(Message.EditingChatShortcut({ role: capture === role ? null : role })),
            h.OnKeyDownPreventDefault((key, modifiers) => {
              if (capture !== role || ["Alt", "Control", "Meta", "Shift", "Dead", "Unidentified", "Process", "Tab"].includes(key)) return Option.none()
              if (key === "Escape") return Option.some(Message.EditingChatShortcut({ role: null }))
              return Option.some(Message.RecordedChatShortcut({ shortcut: shortcutFromKey(key, modifiers) }))
            }),
          ], [capture === role ? "Press a shortcut…" : shortcut]),
        ])
      })),
      ...(model.chatShortcutError === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.chatShortcutError])]),
      h.button([h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.ResetChatShortcuts())], ["Reset shortcuts"]),
    ]),
  ])
}
