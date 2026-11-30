import { Effect, Queue, Schema, Stream } from "effect"
import { Mount } from "foldkit"

import { TaskId } from "../api"
import { IdeaId } from "../ideas-contract"
import { Message } from "./model"

const reducedMotion = "(prefers-reduced-motion: reduce)"
type PreviewOffset = { x: number; y: number }
const previewMotion = new WeakMap<HTMLElement, { entrance: Animation; offset: PreviewOffset }>()

const previewFrame = ({ x, y }: PreviewOffset, progress: number): Keyframe => ({
  opacity: progress,
  translate: `${x * (1 - progress)}px ${y * (1 - progress)}px`,
  scale: 0.985 + 0.015 * progress,
})

type RectBounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">

export const previewIntersects = (anchor: RectBounds, area: RectBounds) =>
  anchor.bottom > area.top && anchor.top < area.bottom && anchor.right > area.left && anchor.left < area.right

export const positionAnchoredPreview = (preview: HTMLElement, anchor: RectBounds, area: RectBounds, panel: HTMLElement) => {
  if (!previewIntersects(anchor, area)) return false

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
  // Keep the heading and actions usable when there is little space above or below.
  const availableHeight = side === null ? Math.max(above, below, 128) : areaHeight
  preview.style.maxHeight = `${Math.min(areaHeight, availableHeight)}px`
  const height = preview.offsetHeight
  const x = side ?? Math.max(left, Math.min(anchor.left, right - width))
  const y = side !== null ? anchor.top : below >= above ? anchor.bottom + gap : anchor.top - gap - height
  const bounds = panel.getBoundingClientRect()
  preview.style.left = `${x - bounds.left - panel.clientLeft}px`
  preview.style.top = `${Math.max(top, Math.min(y, bottom - height)) - bounds.top - panel.clientTop}px`
  if (preview.style.visibility !== "visible" && !window.matchMedia(reducedMotion).matches) {
    const offset = side === null ? { x: 0, y: below >= above ? -6 : 6 } : { x: side === rightOfCard ? -6 : 6, y: 0 }
    const entrance = preview.animate([previewFrame(offset, 0), previewFrame(offset, 1)], {
      duration: 170, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)", fill: "backwards",
    })
    previewMotion.set(preview, { entrance, offset })
  }
  preview.style.visibility = "visible"
  return true
}

export const retireAnchoredPreview = (preview: HTMLElement, panel: HTMLElement) => {
  const motion = previewMotion.get(preview)
  if (motion === undefined || !panel.isConnected || panel.getClientRects().length === 0
      || window.matchMedia(reducedMotion).matches) return

  const progress = motion.entrance.effect?.getComputedTiming().progress ?? 1
  if (progress === 0) return
  // Keep an inert copy for the exit while the app removes the interactive popup immediately.
  const outgoing = preview.cloneNode(true) as HTMLElement
  outgoing.classList.add("anchored-preview--exiting")
  outgoing.inert = true
  outgoing.setAttribute("aria-hidden", "true")
  outgoing.removeAttribute("id")
  outgoing.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"))
  panel.append(outgoing)
  const exit = outgoing.animate([previewFrame(motion.offset, progress), previewFrame(motion.offset, 0)], {
    duration: 120, easing: "ease-in", fill: "both",
  })
  exit.onfinish = exit.oncancel = () => outgoing.remove()
}

const hoverDelay = 350
const previewAnchor = "[data-preview-anchor]"

const trackPreviewHover = (root: HTMLElement, preview: (id: string) => void) => {
  const listeners = new AbortController()
  const { signal } = listeners
  let anchor: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    anchor = null
  }
  const followPointer = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return
    const target = event.type === "pointerout" ? event.relatedTarget : event.target
    const next = target instanceof Element ? target.closest<HTMLElement>(previewAnchor) : null
    if (next === anchor) return
    cancel()
    if (next === null || !root.contains(next) || event.buttons !== 0) return
    anchor = next
    timer = setTimeout(() => {
      const id = next.dataset.previewAnchor
      if (id !== undefined && root.contains(next) && next.matches(":hover") && !next.matches(":disabled")) preview(id)
    }, hoverDelay)
  }

  root.addEventListener("pointerover", followPointer, { signal })
  root.addEventListener("pointerout", followPointer, { signal })
  root.addEventListener("pointerdown", cancel, { signal, capture: true })
  root.addEventListener("wheel", cancel, { signal, passive: true, capture: true })
  root.addEventListener("dragstart", cancel, { signal, capture: true })
  return () => {
    listeners.abort()
    cancel()
  }
}

const isTaskId = Schema.is(TaskId)
const isIdeaId = Schema.is(IdeaId)

export const TrackPreviewHover = Mount.defineStream("TrackPreviewHover", {
  args: { surface: Schema.Literals(["graph", "ideas"]) },
  messages: [Message.PreviewedHoveredGraphTask, Message.PreviewedHoveredIdea],
  execute: ({ element, surface }) => element instanceof HTMLElement ? Stream.callback<typeof Message.PreviewedHoveredGraphTask.Type | typeof Message.PreviewedHoveredIdea.Type>((queue) =>
    Effect.gen(function*() {
      yield* Effect.acquireRelease(
        Effect.sync(() => trackPreviewHover(element, (id) => {
          if (surface === "graph") {
            if (isTaskId(id)) Queue.offerUnsafe(queue, Message.PreviewedHoveredGraphTask({ id }))
            return
          }
          const ideaId = Number(id)
          if (isIdeaId(ideaId)) Queue.offerUnsafe(queue, Message.PreviewedHoveredIdea({ id: ideaId }))
        })),
        (cleanup) => Effect.sync(cleanup),
      )
      return yield* Effect.never
    })) : Stream.empty,
})

export const dismissUnpinnedPreviewOnLeave = (preview: HTMLElement, anchor: HTMLElement, dismiss: () => void, signal: AbortSignal) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => clearTimeout(timer)
  const leave = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return
    cancel()
    timer = setTimeout(() => {
      if (preview.dataset.pinned !== "true" && !preview.contains(document.activeElement)) dismiss()
    }, 200)
  }
  for (const target of [anchor, preview]) {
    target.addEventListener("pointerenter", cancel, { signal })
    target.addEventListener("pointerleave", leave, { signal })
  }
  signal.addEventListener("abort", cancel, { once: true })
}
