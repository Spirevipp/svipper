import { Effect, Schema } from "effect"
import { Mount } from "foldkit"

import { TaskId } from "../api"
import { Message } from "./model"

const minZoom = 0.25
const maxZoom = 2.5
const zoomStep = 1.25
const fitPadding = 16
const dragThreshold = 4
const touchDragThreshold = 8

type Point = { x: number; y: number }

const FitBounds = Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number })
type FitBounds = typeof FitBounds.Type

const InitialView = Schema.Union([
  Schema.Literals(["reset", "fit"]),
  Schema.Struct({ rootId: TaskId, bounds: FitBounds }),
])
type InitialView = typeof InitialView.Type

const pointerPosition = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY })

const touchFrame = (touches: ReadonlyMap<number, Point>) => {
  const [first, second] = touches.values()
  if (!first) return null
  if (!second) return { ...first, distance: 0 }
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  }
}

const setupNavigation = (viewport: HTMLElement, signal: AbortSignal, initialView: InitialView) => {
  const canvas = viewport.querySelector<HTMLElement>(".graph__canvas")
  const toolbar = viewport.parentElement?.querySelector(".graph__toolbar")
  const zoomOut = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="out"]')
  const reset = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="reset"]')
  const zoomIn = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="in"]')
  const fit = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="fit"]')
  if (!canvas || !zoomOut || !reset || !zoomIn || !fit) return

  // Keep viewport gestures local so pointer moves do not re-render the graph.
  let zoom = 1
  let minimumZoom = minZoom
  const setZoom = (value: number) => {
    zoom = value
    viewport.style.setProperty("--graph-zoom", String(zoom))
    const percent = zoom < 0.01 ? "<1%" : `${Math.round(zoom * 100)}%`
    reset.textContent = percent
    reset.setAttribute("aria-label", `Reset graph view (currently ${percent})`)
    zoomOut.disabled = zoom === minimumZoom
    zoomIn.disabled = zoom === maxZoom
  }

  const zoomAt = (value: number, from: Point, to = from) => {
    const next = Math.max(minimumZoom, Math.min(maxZoom, value))
    if (next === zoom) {
      viewport.scrollBy(from.x - to.x, from.y - to.y)
      return
    }
    const ratio = next / zoom
    const before = canvas.getBoundingClientRect()
    setZoom(next)
    const after = canvas.getBoundingClientRect()
    viewport.scrollBy(
      after.left + (from.x - before.left) * ratio - to.x,
      after.top + (from.y - before.top) * ratio - to.y,
    )
  }

  const viewportCenter = (): Point => {
    const { left, top } = viewport.getBoundingClientRect()
    return { x: left + viewport.clientWidth / 2, y: top + viewport.clientHeight / 2 }
  }

  const resetView = () => {
    minimumZoom = minZoom
    setZoom(1)
    viewport.scrollTo(Math.min(viewport.clientWidth, canvas.offsetWidth) / 2, viewport.clientHeight / 2)
  }

  const fitView = (bounds: FitBounds = { x: 0, y: 0, width: canvas.offsetWidth, height: canvas.offsetHeight }) => {
    const width = Math.max(1, viewport.clientWidth - 2 * fitPadding)
    const height = Math.max(1, viewport.clientHeight - 2 * fitPadding)
    const scale = Math.min(maxZoom, width / bounds.width, height / bounds.height)
    minimumZoom = Math.min(minZoom, scale)
    setZoom(scale)

    const origin = canvas.getBoundingClientRect()
    const center = viewportCenter()
    viewport.scrollBy(
      origin.left + (bounds.x + bounds.width / 2) * scale - center.x,
      origin.top + (bounds.y + bounds.height / 2) * scale - center.y,
    )
  }

  zoomOut.addEventListener("click", () => zoomAt(zoom / zoomStep, viewportCenter()), { signal })
  zoomIn.addEventListener("click", () => zoomAt(zoom * zoomStep, viewportCenter()), { signal })
  reset.addEventListener("click", resetView, { signal })
  fit.addEventListener("click", () => fitView(), { signal })

  const touches = new Map<number, Point>()
  let tapOrigin: Point | null = null
  let drag: { id: number; x: number; y: number; left: number; top: number; active: boolean } | null = null
  let suppressClick = false

  viewport.addEventListener("wheel", (event) => {
    event.preventDefault()
    if (touches.size > 0 || drag !== null) return
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    zoomAt(zoom * Math.exp(-delta * unit / 400), { x: event.clientX, y: event.clientY })
  }, { passive: false, signal })

  const endDrag = (event?: PointerEvent) => {
    if (drag === null || (event && event.pointerId !== drag.id)) return
    const { id } = drag
    drag = null
    viewport.classList.remove("graph__scrollport--panning")
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id)
  }

  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") {
      const point = pointerPosition(event)
      if (touches.size === 0) {
        endDrag()
        tapOrigin = point
        suppressClick = false
      } else {
        tapOrigin = null
        suppressClick = true
      }
      touches.set(event.pointerId, point)
      return
    }
    if (touches.size > 0 || !event.isPrimary || event.button !== 0) return
    suppressClick = false
    drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop, active: false,
    }
  }, { signal })

  const moveTouch = (event: PointerEvent) => {
    if (!touches.has(event.pointerId)) return
    const before = touchFrame(touches)
    const point = pointerPosition(event)
    touches.set(event.pointerId, point)

    if (tapOrigin !== null) {
      if (Math.hypot(point.x - tapOrigin.x, point.y - tapOrigin.y) < touchDragThreshold) return
      zoomAt(zoom, tapOrigin, point)
      tapOrigin = null
      suppressClick = true
      return
    }

    const after = touchFrame(touches)
    if (before === null || after === null) return
    const ratio = before.distance > 0 && after.distance > 0 ? after.distance / before.distance : 1
    zoomAt(zoom * ratio, before, after)
  }

  window.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return moveTouch(event)
    if (drag === null || event.pointerId !== drag.id) return
    if ((event.buttons & 1) === 0) return endDrag(event)
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.active) {
      if (Math.hypot(dx, dy) < dragThreshold) return
      drag.active = true
      suppressClick = true
      viewport.setPointerCapture(drag.id)
      viewport.classList.add("graph__scrollport--panning")
    }
    viewport.scrollTo(drag.left - dx, drag.top - dy)
  }, { signal })

  const endPointer = (event: PointerEvent) => {
    if (event.pointerType === "touch") {
      if (touches.delete(event.pointerId) && touches.size === 0) tapOrigin = null
    } else {
      endDrag(event)
    }
  }

  window.addEventListener("pointerup", endPointer, { signal })
  window.addEventListener("pointercancel", endPointer, { signal })
  window.addEventListener("blur", () => {
    touches.clear()
    tapOrigin = null
    endDrag()
  }, { signal })
  viewport.addEventListener("lostpointercapture", endDrag, { signal })
  viewport.addEventListener("click", (event) => {
    if (!suppressClick || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true, signal })

  if (initialView === "reset") resetView()
  else fitView(initialView === "fit" ? undefined : initialView.bounds)
}

export const EnableGraphNavigation = Mount.define("EnableGraphNavigation", {
  args: { initialView: InitialView },
  messages: [Message.EnabledGraphNavigation],
  execute: ({ element, initialView }) => Effect.acquireRelease(
    Effect.sync(() => {
      const listeners = new AbortController()
      if (element instanceof HTMLElement) setupNavigation(element, listeners.signal, initialView)
      return listeners
    }),
    (listeners) => Effect.sync(() => listeners.abort()),
  ).pipe(Effect.as(Message.EnabledGraphNavigation({ focusedRootId: typeof initialView === "object" ? initialView.rootId : null }))),
})
