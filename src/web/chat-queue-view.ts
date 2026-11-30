import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import type { ChatDelivery } from "../api"
import { Message, type Model } from "./model"

type QueueMessage = {
  readonly id: number
  readonly text: string
  readonly delivery?: ChatDelivery | undefined
  readonly locked?: boolean
  readonly annotation?: string | undefined
}

type QueueActions = {
  readonly disabled: boolean
  readonly editDisabled?: boolean
  readonly dragged: number | null
  readonly target: number | null
  readonly onTarget: (id: number) => Message
  readonly onLeave: (id: number) => Message
  readonly onDrop: (id: number) => Message
  readonly onDrag: (id: number) => Message
  readonly onDragEnd: Message
  readonly onMove: (id: number, target: number) => Message
  readonly onChange: (id: number, action: "steer" | "edit" | "delete") => Message
  readonly onCancel?: (id: number) => Message
}

export const queuedMessageList = (waiting: readonly QueueMessage[], actions: QueueActions, h: HtmlBuilder<Message>): readonly Html[] => {
  const { disabled } = actions
  if (waiting.length === 0) return []
  return [h.section([h.Class("chat-queue"), h.AriaLabelledBy("chat-queue-title")], [
    h.h2([h.Class("chat-queue__title"), h.Id("chat-queue-title")], ["Queued messages"]),
    h.ol([h.Class("chat-queue__list"), h.Role("list")], waiting.map(({ id, text, delivery, locked, annotation }, index) => h.li([
      h.Key(String(id)), h.Class([
        "chat-queue__item",
        actions.dragged === id ? "chat-queue__item--dragging" : "",
        actions.target === id ? "chat-queue__item--target" : "",
      ].filter(Boolean).join(" ")),
      ...(waiting.length < 2 ? [] : [
        h.AllowDrop(), h.OnDragEnter(actions.onTarget(id)), h.OnDragLeave(actions.onLeave(id)),
        h.OnDrop(actions.onDrop(id)),
      ]),
    ], [
      ...(waiting.length < 2 ? [] : [h.button([
        h.Type("button"), h.Class("button button--compact chat-queue__grip"), h.Disabled(disabled),
        h.Draggable(!disabled), h.AriaLabel(`Reorder queued message ${index + 1}`), h.Title("Drag or use the arrow keys to reorder"),
        h.OnDragStart(actions.onDrag(id)), h.OnDragEnd(actions.onDragEnd),
        h.OnKeyDownPreventDefault((key) => {
          const target = key === "ArrowUp" ? waiting[index - 1] : key === "ArrowDown" ? waiting[index + 1] : undefined
          return target === undefined ? Option.none() : Option.some(actions.onMove(id, target.id))
        }),
      ], ["⠿"])]),
      annotation === undefined ? h.p([h.Class("chat-queue__text"), h.Title(text)], [text]) : h.div([h.Class("chat-queue__preview")], [
        h.p([h.Class("chat-queue__text"), h.Title(text)], [text]),
        h.small([h.Class("chat-queue__status")], [annotation]),
      ]),
      h.div([h.Class("chat-queue__actions")], [
        ...(locked ? actions.onCancel === undefined ? [] : [h.button([
          h.Type("button"), h.Class("button button--compact"), h.Disabled(disabled), h.OnClick(actions.onCancel(id)),
        ], ["Cancel"])] : [
          delivery === "steer" ? h.span([h.Class("chat-queue__status")], ["Steer requested"]) : h.button([
            h.Type("button"), h.Class("button button--compact"), h.Disabled(disabled), h.AriaLabel(`Steer queued message ${index + 1}`),
            h.OnClick(actions.onChange(id, "steer")),
          ], ["Steer"]),
          h.button([
            h.Type("button"), h.Class("button button--compact"), h.Disabled(disabled || actions.editDisabled === true), h.AriaLabel(`Edit queued message ${index + 1}`),
            h.OnClick(actions.onChange(id, "edit")),
          ], ["Edit"]),
          h.button([
            h.Type("button"), h.Class("button button--compact chat-queue__delete"), h.Disabled(disabled),
            h.AriaLabel(`Delete queued message ${index + 1}`), h.Title("Delete queued message"),
            h.OnClick(actions.onChange(id, "delete")),
          ], [h.svg([
            h.Class("chat-queue__trash"), h.Xmlns("http://www.w3.org/2000/svg"), h.ViewBox("0 0 24 24"), h.AriaHidden(true),
          ], [h.path([h.D("M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6")])])]),
        ]),
      ]),
    ]))),
  ])]
}

export const chatQueueView = (thread: NonNullable<Model["thread"]>, disabled: boolean, h: HtmlBuilder<Message>) =>
  queuedMessageList(thread.messages.filter(({ turnState }) => turnState === "queued"), {
    disabled, dragged: thread.queueDragged, target: thread.queueTarget,
    onTarget: (id) => Message.TargetedChatInput({ id }), onLeave: (id) => Message.LeftChatInput({ id }),
    onDrop: (target) => Message.DroppedChatInput({ target }), onDrag: (id) => Message.DraggedChatInput({ id }),
    onDragEnd: Message.EndedChatInputDrag(), onMove: (id, target) => Message.MovedChatInput({ id, target }),
    onChange: (messageId, action) => Message.ChangedChatQueue({ change: { action, messageId } }),
  }, h)
