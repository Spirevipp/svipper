import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { Message, type Model } from "./model"

export const chatQueueView = (thread: NonNullable<Model["thread"]>, disabled: boolean, h: HtmlBuilder<Message>): readonly Html[] => {
  const waiting = thread.messages.filter(({ turnState }) => turnState === "queued")
  if (waiting.length === 0) return []
  return [h.section([h.Class("chat-queue"), h.AriaLabelledBy("chat-queue-title")], [
    h.h2([h.Class("chat-queue__title"), h.Id("chat-queue-title")], ["Queued messages"]),
    h.ol([h.Class("chat-queue__list"), h.Role("list")], waiting.map(({ id, text, delivery }, index) => h.li([
      h.Key(String(id)), h.Class([
        "chat-queue__item",
        thread.queueDragged === id ? "chat-queue__item--dragging" : "",
        thread.queueTarget === id ? "chat-queue__item--target" : "",
      ].filter(Boolean).join(" ")),
      ...(waiting.length < 2 ? [] : [
        h.AllowDrop(), h.OnDragEnter(Message.TargetedChatInput({ id })), h.OnDragLeave(Message.LeftChatInput({ id })),
        h.OnDrop(Message.DroppedChatInput({ target: id })),
      ]),
    ], [
      ...(waiting.length < 2 ? [] : [h.button([
        h.Type("button"), h.Class("button button--compact chat-queue__grip"), h.Disabled(disabled),
        h.Draggable(!disabled), h.AriaLabel(`Reorder queued message ${index + 1}`), h.Title("Drag or use the arrow keys to reorder"),
        h.OnDragStart(Message.DraggedChatInput({ id })), h.OnDragEnd(Message.EndedChatInputDrag()),
        h.OnKeyDownPreventDefault((key) => {
          const target = key === "ArrowUp" ? waiting[index - 1] : key === "ArrowDown" ? waiting[index + 1] : undefined
          return target === undefined ? Option.none() : Option.some(Message.MovedChatInput({ id, target: target.id }))
        }),
      ], ["⠿"])]),
      h.p([h.Class("chat-queue__text"), h.Title(text)], [text]),
      h.div([h.Class("chat-queue__actions")], [
        delivery === "steer" ? h.span([h.Class("chat-queue__status")], ["Steer requested"]) : h.button([
          h.Type("button"), h.Class("button button--compact"), h.Disabled(disabled), h.AriaLabel(`Steer queued message ${index + 1}`),
          h.OnClick(Message.ChangedChatQueue({ change: { action: "steer", messageId: id } })),
        ], ["Steer"]),
        h.button([
          h.Type("button"), h.Class("button button--compact"), h.Disabled(disabled), h.AriaLabel(`Edit queued message ${index + 1}`),
          h.OnClick(Message.ChangedChatQueue({ change: { action: "edit", messageId: id } })),
        ], ["Edit"]),
        h.button([
          h.Type("button"), h.Class("button button--compact chat-queue__delete"), h.Disabled(disabled),
          h.AriaLabel(`Delete queued message ${index + 1}`), h.Title("Delete queued message"),
          h.OnClick(Message.ChangedChatQueue({ change: { action: "delete", messageId: id } })),
        ], [h.svg([
          h.Class("chat-queue__trash"), h.Xmlns("http://www.w3.org/2000/svg"), h.ViewBox("0 0 24 24"), h.AriaHidden(true),
        ], [h.path([h.D("M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6")])])]),
      ]),
    ]))),
  ])]
}
