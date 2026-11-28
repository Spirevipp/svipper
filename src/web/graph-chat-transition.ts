import { Effect, Schema } from "effect"
import { Command, Mount } from "foldkit"
import type { HtmlBuilder } from "foldkit/html"

import { TaskId, type Task } from "../api"
import { graphTaskCardContents, graphTaskCardId } from "./graph-card"
import { GraphChatOrigin, Message } from "./model"

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

export const MeasureGraphChatOrigin = Command.define("MeasureGraphChatOrigin", {
  args: { id: TaskId },
  messages: [Message.MeasuredGraphChatOrigin],
  execute: ({ id }) => Effect.sync(() => {
    const card = document.getElementById(graphTaskCardId(id))
    const viewport = card?.closest(".graph__scrollport")
    if (!card || !viewport || card.offsetWidth === 0 || prefersReducedMotion()) {
      return Message.MeasuredGraphChatOrigin({ id, origin: null })
    }

    const bounds = card.getBoundingClientRect()
    const visible = viewport.getBoundingClientRect()
    const left = Math.max(bounds.left, visible.left)
    const top = Math.max(bounds.top, visible.top)
    const width = Math.min(bounds.right, visible.right) - left
    const height = Math.min(bounds.bottom, visible.bottom) - top
    const origin = width > 0 && height > 0 ? { left, top, width, height, zoom: bounds.width / card.offsetWidth } : null
    return Message.MeasuredGraphChatOrigin({ id, origin })
  }),
})

const frameStyle = ({ left, top, width, height }: Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">) => ({
  left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
})

const animateExpansion = (element: Element) => {
  const conversation = element.parentElement
  const panel = conversation?.querySelector<HTMLElement>(".thread")
  const label = element.firstElementChild
  if (!panel || !label || typeof element.animate !== "function" || prefersReducedMotion()) return []

  const destination = panel.getBoundingClientRect()
  if (destination.width === 0 || destination.height === 0) return []
  const { backgroundColor, borderColor, borderRadius } = getComputedStyle(panel)
  const timing = { duration: 390, fill: "both" as const }
  return [
    element.animate([{}, { ...frameStyle(destination), backgroundColor, borderColor, borderRadius }],
      { ...timing, easing: "cubic-bezier(0.25, 0.72, 0.22, 1)" }),
    element.animate([{ opacity: 1 }, { opacity: 1, offset: 0.66 }, { opacity: 0 }], timing),
    label.animate([{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }], timing),
    panel.animate([{ opacity: 0 }, { opacity: 0, offset: 0.54 }, { opacity: 1, offset: 0.93 }, { opacity: 1 }], timing),
  ]
}

const ExpandGraphCard = Mount.define("ExpandGraphCard", {
  args: { version: Schema.Int },
  messages: [Message.FinishedGraphChatEntrance],
  execute: ({ element, version }) => Effect.gen(function*() {
    const animations = yield* Effect.acquireRelease(
      Effect.sync(() => animateExpansion(element)),
      (animations) => Effect.sync(() => animations.forEach((animation) => animation.cancel())),
    )
    yield* Effect.promise(() => Promise.allSettled(animations.map((animation) => animation.finished)))
    return Message.FinishedGraphChatEntrance({ version })
  }),
})

export const graphChatExpansion = (
  origin: typeof GraphChatOrigin.Type, task: Task, status: Task["status"], version: number, h: HtmlBuilder<Message>,
) =>
  h.div([
    h.Key(`graph-chat-entrance:${version}`), h.Class("chat-expansion"), h.AriaHidden(true),
    h.Style(frameStyle(origin)), h.OnMount(ExpandGraphCard({ version })),
  ], [
    h.div([
      h.Class("chat-expansion__label"),
      h.Style({ transform: `scale(${origin.zoom})`, width: `${origin.width / origin.zoom}px` }),
    ], graphTaskCardContents(task, status, h)),
  ])
