import type { Html, HtmlBuilder } from "foldkit/html"

import type { Message } from "./model"

type ToggleSwitch = {
  readonly label: string
  readonly checked: boolean
  readonly disabled?: boolean
  readonly onClick: Message
}

export const toggleSwitch = ({ label, checked, disabled = false, onClick }: ToggleSwitch, h: HtmlBuilder<Message>): Html =>
  h.button([
    h.Class("toggle-switch"), h.Type("button"), h.Role("switch"), h.AriaChecked(checked), h.Disabled(disabled), h.OnClick(onClick),
  ], [h.span([h.Class("toggle-switch__track"), h.AriaHidden(true)], []), label])
