import { Schema } from "effect"
import type { KeyboardModifiers } from "foldkit/html"

import { ChatDelivery } from "../api"

export const ChatShortcutRole = Schema.Literals(["default", "alternate"])
const Shortcut = Schema.Struct({
  key: Schema.String,
  primary: Schema.Boolean,
  alt: Schema.Boolean,
  shift: Schema.Boolean,
})
export type ChatShortcut = typeof Shortcut.Type

export const ChatPreferences = Schema.Struct({
  delivery: ChatDelivery,
  shortcuts: Schema.Struct({ default: Shortcut, alternate: Shortcut }),
})
export type ChatPreferences = typeof ChatPreferences.Type

export const defaultChatPreferences: ChatPreferences = {
  delivery: "queue",
  shortcuts: {
    default: { key: "Enter", primary: true, alt: false, shift: false },
    alternate: { key: "Enter", primary: true, alt: false, shift: true },
  },
}

export const alternateChatDelivery = (delivery: ChatDelivery): ChatDelivery => delivery === "queue" ? "steer" : "queue"
export const chatDeliveryLabels = { queue: "Queue", steer: "Steer" } as const

export const shortcutFromKey = (key: string, modifiers: KeyboardModifiers): ChatShortcut => ({
  key: key.length === 1 ? key.toLowerCase() : key,
  primary: modifiers.ctrlKey || modifiers.metaKey,
  alt: modifiers.altKey,
  shift: modifiers.shiftKey,
})

export const sameChatShortcut = (a: ChatShortcut, b: ChatShortcut) =>
  a.key === b.key && a.primary === b.primary && a.alt === b.alt && a.shift === b.shift

export const chatShortcutLabel = ({ key, primary, alt, shift }: ChatShortcut) => [
  ...(primary ? ["Ctrl/Cmd"] : []), ...(alt ? ["Alt"] : []), ...(shift ? ["Shift"] : []),
  key === " " ? "Space" : key.charAt(0).toUpperCase() + key.slice(1),
].join("+")
