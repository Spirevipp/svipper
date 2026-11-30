import { Effect, Queue, Schema, Stream } from "effect"
import { Command, Mount, Render } from "foldkit"

import { IdeaId } from "../ideas-contract"
import { positionAnchoredPreview, previewIntersects, retireAnchoredPreview } from "./anchored-preview"
import { Message } from "./model"

export const ideaAnchorId = (id: number) => `idea-card-${id}`
export const ideaPreviewId = "idea-preview"
export const ideaBackId = "idea-detail-back"
export const ideaOpenId = "idea-preview-open"

export const FocusIdeaControl = Command.define("FocusIdeaControl", {
  args: { id: Schema.String, keyboardSource: Schema.optionalKey(Schema.String) },
  messages: [Message.FocusedIdeaControl],
  execute: ({ id, keyboardSource }) => Render.afterCommit.pipe(Effect.andThen(Effect.sync(() => {
    if (keyboardSource === undefined || document.getElementById(keyboardSource)?.matches(":focus-visible")) {
      document.getElementById(id)?.focus({ preventScroll: true })
    }
    return Message.FocusedIdeaControl()
  }))),
})

export const PreviewHoveredIdea = Command.define("PreviewHoveredIdea", {
  args: { id: IdeaId },
  messages: [Message.PreviewedHoveredIdea],
  execute: ({ id }) => Effect.sleep("140 millis").pipe(Effect.andThen(Effect.sync(() =>
    Message.PreviewedHoveredIdea({ id: document.getElementById(ideaAnchorId(id))?.matches(":hover") ? id : null }),
  ))),
})

const mountPreview = (element: Element, id: number, dismiss: () => void) => {
  const panel = element.parentElement
  const card = document.getElementById(ideaAnchorId(id))
  const scrollport = card?.closest(".ideas-kanban__scrollport, .ideas__list")
  if (!(element instanceof HTMLElement) || panel === null || card === null || scrollport == null) {
    dismiss()
    return () => {}
  }

  const listeners = new AbortController()
  const { signal } = listeners
  let frame = 0
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  const close = () => {
    if (element.contains(document.activeElement)) card.focus({ preventScroll: true })
    dismiss()
  }
  const place = () => {
    frame = 0
    const bounds = panel.getBoundingClientRect()
    const anchor = card.getBoundingClientRect()
    const area = {
      top: Math.max(0, bounds.top), left: Math.max(0, bounds.left),
      bottom: Math.min(document.documentElement.clientHeight, bounds.bottom),
      right: Math.min(document.documentElement.clientWidth, bounds.right),
    }
    if (!previewIntersects(anchor, scrollport.getBoundingClientRect())
        || !positionAnchoredPreview(element, anchor, area, panel)) close()
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(place)
  }
  const delayClose = () => {
    clearTimeout(closeTimer)
    closeTimer = setTimeout(() => {
      if (element.dataset.pinned !== "true" && !element.contains(document.activeElement)) close()
    }, 200)
  }

  for (const target of [card, element]) {
    target.addEventListener("pointerenter", () => clearTimeout(closeTimer), { signal })
    target.addEventListener("pointerleave", delayClose, { signal })
  }
  document.addEventListener("scroll", schedule, { capture: true, signal })
  window.addEventListener("resize", schedule, { signal })
  document.addEventListener("click", (event) => {
    const target = event.target
    if (target instanceof Element && !element.contains(target) && !target.closest("[data-idea-anchor]")) close()
  }, { capture: true, signal })
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    event.preventDefault()
    close()
  }, { signal })
  element.querySelector(".anchored-preview__close")?.addEventListener("click", close, { signal })
  const resize = new ResizeObserver(schedule)
  resize.observe(panel)
  resize.observe(card)
  place()

  return () => {
    listeners.abort()
    resize.disconnect()
    cancelAnimationFrame(frame)
    retireAnchoredPreview(element, panel)
    clearTimeout(closeTimer)
  }
}

export const MountIdeaPreview = Mount.defineStream("MountIdeaPreview", {
  args: { id: IdeaId },
  messages: [Message.DismissedIdeaPreview],
  execute: ({ element, id }) => Stream.callback<typeof Message.DismissedIdeaPreview.Type>((queue) =>
    Effect.gen(function*() {
      yield* Effect.acquireRelease(
        Effect.sync(() => mountPreview(element, id, () => Queue.offerUnsafe(queue, Message.DismissedIdeaPreview({ id })))),
        (cleanup) => Effect.sync(cleanup),
      )
      return yield* Effect.never
    })),
})
