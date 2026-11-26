import { Effect } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"

const minZoom = 0.25
const maxZoom = 2.5
const zoomStep = 1.25
const dragThreshold = 4

const setupNavigation = (viewport: HTMLElement, signal: AbortSignal) => {
  const canvas = viewport.querySelector<HTMLElement>(".graph__canvas")
  const toolbar = viewport.parentElement?.querySelector(".graph__toolbar")
  const zoomOut = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="out"]')
  const reset = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="reset"]')
  const zoomIn = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="in"]')
  if (!canvas || !zoomOut || !reset || !zoomIn) return

  // Keep viewport gestures local so pointer moves do not re-render the graph.
  let zoom = 1
  const setZoom = (value: number) => {
    zoom = value
    viewport.style.setProperty("--graph-zoom", String(zoom))
    const percent = `${Math.round(zoom * 100)}%`
    reset.textContent = percent
    reset.setAttribute("aria-label", `Reset graph view (currently ${percent})`)
    zoomOut.disabled = zoom === minZoom
    zoomIn.disabled = zoom === maxZoom
  }

  const zoomAt = (value: number, clientX: number, clientY: number) => {
    const next = Math.max(minZoom, Math.min(maxZoom, value))
    if (next === zoom) return
    const ratio = next / zoom
    const before = canvas.getBoundingClientRect()
    setZoom(next)
    const after = canvas.getBoundingClientRect()
    viewport.scrollBy(after.left + (clientX - before.left) * ratio - clientX,
      after.top + (clientY - before.top) * ratio - clientY)
  }

  const zoomFromCenter = (value: number) => {
    const bounds = viewport.getBoundingClientRect()
    zoomAt(value, bounds.left + viewport.clientWidth / 2, bounds.top + viewport.clientHeight / 2)
  }

  const resetView = () => {
    setZoom(1)
    viewport.scrollTo(Math.min(viewport.clientWidth, canvas.offsetWidth) / 2, viewport.clientHeight / 2)
  }

  zoomOut.addEventListener("click", () => zoomFromCenter(zoom / zoomStep), { signal })
  zoomIn.addEventListener("click", () => zoomFromCenter(zoom * zoomStep), { signal })
  reset.addEventListener("click", resetView, { signal })
  viewport.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1
    zoomAt(zoom * Math.exp(-event.deltaY * unit / 400), event.clientX, event.clientY)
  }, { passive: false, signal })

  let drag: { id: number; x: number; y: number; left: number; top: number; active: boolean } | null = null
  let suppressClick = false

  const endDrag = (event?: PointerEvent) => {
    if (drag === null || (event && event.pointerId !== drag.id)) return
    const { id } = drag
    drag = null
    viewport.classList.remove("graph__scrollport--panning")
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id)
  }

  viewport.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return
    suppressClick = false
    // Touch already pans the native scrollport. Leave scrollbar drags to the browser too.
    if (event.pointerType === "touch" || event.target === viewport) return
    drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop, active: false,
    }
  }, { signal })

  window.addEventListener("pointermove", (event) => {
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

  window.addEventListener("pointerup", endDrag, { signal })
  window.addEventListener("pointercancel", endDrag, { signal })
  window.addEventListener("blur", () => endDrag(), { signal })
  viewport.addEventListener("lostpointercapture", endDrag, { signal })
  viewport.addEventListener("click", (event) => {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true, signal })

  resetView()
}

export const EnableGraphNavigation = Mount.define("EnableGraphNavigation", {
  messages: [Message.EnabledGraphNavigation],
  execute: ({ element }) => Effect.acquireRelease(
    Effect.sync(() => {
      const listeners = new AbortController()
      if (element instanceof HTMLElement) setupNavigation(element, listeners.signal)
      return listeners
    }),
    (listeners) => Effect.sync(() => listeners.abort()),
  ).pipe(Effect.as(Message.EnabledGraphNavigation())),
})
