import { Effect, Queue, Schema, Stream } from "effect"
import { Dom, Mount, Subscription } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { TaskId, type Task } from "../api"
import { dismissUnpinnedPreviewOnLeave, positionAnchoredPreview, retireAnchoredPreview } from "./anchored-preview"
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
    modelToDependencies: (model) => ({ id: model.page === "graph" ? model.graphPreview?.id ?? model.graphTaskId : null }),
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
    if (!positionAnchoredPreview(element, card.getBoundingClientRect(), viewport.getBoundingClientRect(), panel)) close()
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
  dismissUnpinnedPreviewOnLeave(element, card, close, signal)
  element.querySelector(".anchored-preview__close")?.addEventListener("click", close, { signal })
  place()
  if (element.dataset.pinned === "true" && document.activeElement === card && element.style.visibility === "visible") {
    element.querySelector<HTMLElement>(".anchored-preview__open")?.focus({ preventScroll: true })
  }

  return () => {
    listeners.abort()
    resize.disconnect()
    zoom.disconnect()
    cancelAnimationFrame(frame)
    retireAnchoredPreview(element, panel)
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
  task: Task, status: Task["status"], tasks: readonly Task[], pinned: boolean, h: HtmlBuilder<Message>,
): Html => {
  const source = tasks.find(({ id }) => id === task.sourceTaskId)
  const waitingFor = tasks.filter(({ id, status }) => status !== "done" && task.prerequisiteIds.includes(id))
  const description = task.previewDescription || task.description
  return h.section([
    h.Key(task.id), h.Id(graphTaskPreviewId), h.Class("panel anchored-preview"), h.Role("dialog"),
    h.AriaLabelledBy("graph-task-preview-title"), h.DataAttribute("pinned", String(pinned)), h.OnMount(MountGraphPreview({ id: task.id })),
  ], [
    h.div([h.Class("anchored-preview__heading")], [
      h.h2([h.Id("graph-task-preview-title"), h.Class("anchored-preview__title"), h.Title(task.title)], [task.title]),
      h.button([
        h.Class("button button--compact anchored-preview__close"), h.Type("button"), h.AriaLabel("Close task preview"),
      ], ["×"]),
    ]),
    h.div([h.Class("anchored-preview__summary"), h.Tabindex(0)], [
      h.div([h.Class("anchored-preview__summary-content")], [
        h.div([h.Class("anchored-preview__meta")], [
          taskStatusTag(status, h),
          h.span([], [`${priorityLabels[task.priority]} priority`]),
        ]),
        ...(description ? [h.p([h.Class("anchored-preview__description")], [description])] : []),
        ...(task.project == null ? [] : [h.p([h.Title(task.project.directory)], [h.strong([], ["Project "]), task.project.name])]),
        ...(source === undefined ? [] : [h.p([], [h.strong([], ["Source "]), source.title])]),
        ...(status === "blocked" && waitingFor.length > 0 ? [
          h.p([], [h.strong([], ["Waiting for "]), waitingFor.map(({ title }) => title).join(", ")]),
        ] : []),
        ...(task.tags.length === 0 ? [] : [h.p([], [h.strong([], ["Tags "]), task.tags.join(", ")])]),
      ]),
    ]),
    h.div([h.Class("anchored-preview__footer")], [
      h.button([
        h.Class("button button--primary button--compact anchored-preview__open"), h.Type("button"),
        h.OnClick(Message.SelectedTask({ id: task.id })),
      ], ["Open task"]),
    ]),
  ])
}
