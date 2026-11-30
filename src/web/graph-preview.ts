import { Effect, Queue, Schema, Stream } from "effect"
import { Dom, Mount, Subscription } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { TaskId, type Task } from "../api"
import { graphTaskCardId } from "./graph-card"
import { Message, type Model } from "./model"
import { taskStatusTag } from "./status-tag"
import { priorityLabels } from "./task-status"

export const graphTaskPreviewId = "graph-task-preview"

const restoreCardFocus = (preview: Element, card: HTMLElement | null) => {
  if (preview.contains(document.activeElement)) card?.focus({ preventScroll: true })
}

export const graphSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  graphEscape: entry({ id: Schema.NullOr(TaskId) }, {
    modelToDependencies: (model) => ({ id: model.page === "graph" ? model.graphTaskId : null }),
    dependenciesToStream: ({ id }) => id === null ? Stream.empty : Dom.streamFromKeyBindings({
      bindings: [{
        keys: "Escape",
        mapEvent: () => {
          const preview = document.getElementById(graphTaskPreviewId)
          if (preview !== null) restoreCardFocus(preview, document.getElementById(graphTaskCardId(id)))
          return Message.DeselectedGraphTask()
        },
      }],
    }),
  }),
}))

const positionPreview = (preview: HTMLElement, card: HTMLElement, viewport: HTMLElement, panel: HTMLElement) => {
  const area = viewport.getBoundingClientRect()
  const anchor = card.getBoundingClientRect()
  if (anchor.bottom <= area.top || anchor.top >= area.bottom || anchor.right <= area.left || anchor.left >= area.right) {
    return false
  }

  const inset = 8
  const gap = 10
  const left = area.left + inset
  const right = area.right - inset
  const top = area.top + inset
  const bottom = area.bottom - inset
  const width = preview.offsetWidth
  const rightOfCard = anchor.right + gap
  const leftOfCard = anchor.left - gap - width
  const side = rightOfCard + width <= right ? rightOfCard : leftOfCard >= left ? leftOfCard : null
  const above = anchor.top - gap - top
  const below = bottom - anchor.bottom - gap
  const areaHeight = Math.max(0, bottom - top)
  // Leave room for the heading and actions even when the card is heavily zoomed.
  const availableHeight = side === null ? Math.max(above, below, 128) : areaHeight
  preview.style.maxHeight = `${Math.min(areaHeight, availableHeight)}px`
  const height = preview.offsetHeight
  const x = side ?? Math.max(left, Math.min(anchor.left, right - width))
  const y = side !== null ? anchor.top : below >= above ? anchor.bottom + gap : anchor.top - gap - height
  const bounds = panel.getBoundingClientRect()
  preview.style.left = `${x - bounds.left - panel.clientLeft}px`
  preview.style.top = `${Math.max(top, Math.min(y, bottom - height)) - bounds.top - panel.clientTop}px`
  preview.style.visibility = "visible"
  return true
}

const mountPreview = (element: Element, id: string, dismiss: () => void) => {
  const panel = element.parentElement
  const viewport = panel?.querySelector<HTMLElement>(".graph__scrollport")
  const card = document.getElementById(graphTaskCardId(id))
  if (!(element instanceof HTMLElement) || !panel || !viewport || !card) {
    dismiss()
    return () => {}
  }

  const listeners = new AbortController()
  const { signal } = listeners
  const close = () => {
    restoreCardFocus(element, card)
    dismiss()
  }
  let frame = 0
  const place = () => {
    frame = 0
    if (!positionPreview(element, card, viewport, panel)) close()
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(place)
  }

  const resize = new ResizeObserver(schedule)
  resize.observe(viewport)
  const zoom = new MutationObserver(schedule)
  zoom.observe(viewport, { attributes: true, attributeFilter: ["style"] })
  viewport.addEventListener("scroll", schedule, { signal })
  window.addEventListener("resize", schedule, { signal })
  document.addEventListener("click", (event) => {
    const target = event.target
    if (target instanceof Element && !element.contains(target) && !viewport.contains(target)) {
      dismiss()
    }
  }, { capture: true, signal })
  element.querySelector(".graph-preview__close")?.addEventListener("click", close, { signal })
  place()
  if (document.activeElement === card && element.style.visibility === "visible") {
    element.querySelector<HTMLElement>(".graph-preview__open")?.focus({ preventScroll: true })
  }

  return () => {
    listeners.abort()
    resize.disconnect()
    zoom.disconnect()
    cancelAnimationFrame(frame)
  }
}

const MountGraphPreview = Mount.defineStream("MountGraphPreview", {
  args: { id: TaskId },
  messages: [Message.DismissedGraphTaskPreview],
  execute: ({ element, id }) => Stream.callback<typeof Message.DismissedGraphTaskPreview.Type>((queue) =>
    Effect.gen(function*() {
      yield* Effect.acquireRelease(
        Effect.sync(() => mountPreview(element, id, () => {
          Queue.offerUnsafe(queue, Message.DismissedGraphTaskPreview({ id }))
        })),
        (cleanup) => Effect.sync(cleanup),
      )
      return yield* Effect.never
    })),
})

export const graphTaskPreview = (
  task: Task, status: Task["status"], tasks: readonly Task[], h: HtmlBuilder<Message>,
): Html => {
  const source = tasks.find(({ id }) => id === task.sourceTaskId)
  const waitingFor = tasks.filter(({ id, status }) => status !== "done" && task.prerequisiteIds.includes(id))
  const description = task.previewDescription || task.description
  return h.section([
    h.Key(task.id), h.Id(graphTaskPreviewId), h.Class("panel graph-preview"), h.Role("dialog"),
    h.AriaLabelledBy("graph-task-preview-title"), h.OnMount(MountGraphPreview({ id: task.id })),
  ], [
    h.div([h.Class("graph-preview__heading")], [
      h.h2([h.Id("graph-task-preview-title"), h.Class("graph-preview__title"), h.Title(task.title)], [task.title]),
      h.button([
        h.Class("button button--compact graph-preview__close"), h.Type("button"), h.AriaLabel("Close task preview"),
      ], ["×"]),
    ]),
    h.div([h.Class("graph-preview__summary"), h.Tabindex(0)], [
      h.div([h.Class("graph-preview__summary-content")], [
        h.div([h.Class("graph-preview__meta")], [
          taskStatusTag(status, h),
          h.span([], [`${priorityLabels[task.priority]} priority`]),
        ]),
        ...(description ? [h.p([h.Class("graph-preview__description")], [description])] : []),
        ...(task.project == null ? [] : [h.p([h.Title(task.project.directory)], [h.strong([], ["Project "]), task.project.name])]),
        ...(source === undefined ? [] : [h.p([], [h.strong([], ["Source "]), source.title])]),
        ...(status === "blocked" && waitingFor.length > 0 ? [
          h.p([], [h.strong([], ["Waiting for "]), waitingFor.map(({ title }) => title).join(", ")]),
        ] : []),
        ...(task.tags.length === 0 ? [] : [h.p([], [h.strong([], ["Tags "]), task.tags.join(", ")])]),
      ]),
    ]),
    h.div([h.Class("graph-preview__footer")], [
      h.button([
        h.Class("button button--primary button--compact graph-preview__open"), h.Type("button"),
        h.OnClick(Message.SelectedTask({ id: task.id })),
      ], ["Open task"]),
    ]),
  ])
}
