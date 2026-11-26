import { Effect, Schema } from "effect"
import { Mount } from "foldkit"

import { graphMargin } from "./graph"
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

const Scene = Schema.Struct({
  version: Schema.Int,
  fitOnMount: Schema.Boolean,
  transition: Schema.NullOr(Schema.Struct({ from: Schema.NullOr(FitBounds), to: Schema.NullOr(FitBounds) })),
})
type Scene = typeof Scene.Type
type Camera = Point & { zoom: number }

// Hand off the camera in overview coordinates when a keyed viewport is replaced.
const cameras = new WeakMap<HTMLElement, { version: number; transitioning: boolean; camera: Camera }>()
const ease = (progress: number) => progress * progress * (3 - 2 * progress)

const animate = (signal: AbortSignal, duration: number, render: (progress: number) => void) =>
  new Promise<boolean>((resolve) => {
    if (signal.aborted) return resolve(false)
    let started: number | undefined
    let frame = requestAnimationFrame(tick)
    const cancel = () => {
      cancelAnimationFrame(frame)
      resolve(false)
    }
    signal.addEventListener("abort", cancel, { once: true })

    function tick(now: number) {
      started ??= now
      const progress = Math.min(1, (now - started) / duration)
      render(progress)
      if (progress < 1) {
        frame = requestAnimationFrame(tick)
      } else {
        signal.removeEventListener("abort", cancel)
        resolve(true)
      }
    }
  })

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

const setupNavigation = (viewport: HTMLElement, signal: AbortSignal, scene: Scene) => {
  const canvas = viewport.querySelector<HTMLElement>(".graph__canvas")
  const panel = viewport.parentElement
  const toolbar = panel?.querySelector(".graph__toolbar")
  const rootSelect = toolbar?.querySelector(".graph__root-select")
  const zoomOut = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="out"]')
  const reset = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="reset"]')
  const zoomIn = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="in"]')
  const fit = toolbar?.querySelector<HTMLButtonElement>('[data-graph-zoom="fit"]')
  if (!canvas || !panel || !toolbar || !rootSelect || !zoomOut || !reset || !zoomIn || !fit) return

  const { version, transition } = scene
  const transitioning = transition !== null
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  let motion: AbortController | null = null
  const stopMotion = () => motion?.abort()
  const startMotion = () => {
    stopMotion()
    motion = new AbortController()
    return motion.signal
  }
  signal.addEventListener("abort", stopMotion, { once: true })
  fit.disabled = transitioning
  reset.disabled = transitioning

  // Keep viewport gestures local so pointer moves do not re-render the graph.
  let zoom = 1
  let minimumZoom = minZoom
  const setZoom = (value: number) => {
    zoom = value
    viewport.style.setProperty("--graph-zoom", String(zoom))
    const percent = zoom < 0.01 ? "<1%" : `${Math.round(zoom * 100)}%`
    if (reset.textContent !== percent) {
      reset.textContent = percent
      reset.setAttribute("aria-label", `Reset graph view (currently ${percent})`)
    }
    zoomOut.disabled = transitioning || zoom === minimumZoom
    zoomIn.disabled = transitioning || zoom === maxZoom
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
    stopMotion()
    minimumZoom = minZoom
    setZoom(1)
    viewport.scrollTo(Math.min(viewport.clientWidth, canvas.offsetWidth) / 2, viewport.clientHeight / 2)
  }

  const canvasOrigin = (): Point => ({ x: Number(canvas.dataset.graphX), y: Number(canvas.dataset.graphY) })
  const readCamera = (): Camera => {
    const origin = canvasOrigin()
    const bounds = canvas.getBoundingClientRect()
    const center = viewportCenter()
    return { x: origin.x + (center.x - bounds.left) / zoom, y: origin.y + (center.y - bounds.top) / zoom, zoom }
  }

  const placeCamera = (camera: Camera) => {
    setZoom(camera.zoom)
    const origin = canvasOrigin()
    const bounds = canvas.getBoundingClientRect()
    const center = viewportCenter()
    viewport.scrollBy(
      bounds.left + (camera.x - origin.x) * zoom - center.x,
      bounds.top + (camera.y - origin.y) * zoom - center.y,
    )
  }

  const fitCamera = (bounds: FitBounds = { ...canvasOrigin(), width: canvas.offsetWidth, height: canvas.offsetHeight }): Camera => {
    const width = Math.max(1, viewport.clientWidth - 2 * fitPadding)
    const height = Math.max(1, viewport.clientHeight - 2 * fitPadding)
    const scale = Math.min(maxZoom, width / bounds.width, height / bounds.height)
    return {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + graphMargin + (viewport.clientHeight / 2 - fitPadding) / scale,
      zoom: scale,
    }
  }

  const frameCamera = (camera: Camera) => {
    minimumZoom = Math.min(minZoom, camera.zoom)
    placeCamera(camera)
  }

  const travel = (camera: Camera, duration: number, animationSignal: AbortSignal, fade?: (progress: number) => void) => {
    const from = readCamera()
    minimumZoom = Math.min(minZoom, from.zoom, camera.zoom)
    return animate(animationSignal, duration, (progress) => {
      const weight = ease(progress)
      placeCamera(progress === 1 ? camera : {
        x: from.x + (camera.x - from.x) * weight,
        y: from.y + (camera.y - from.y) * weight,
        zoom: from.zoom * (camera.zoom / from.zoom) ** weight,
      })
      fade?.(progress)
    })
  }

  zoomOut.addEventListener("click", () => { stopMotion(); zoomAt(zoom / zoomStep, viewportCenter()) }, { signal })
  zoomIn.addEventListener("click", () => { stopMotion(); zoomAt(zoom * zoomStep, viewportCenter()) }, { signal })
  reset.addEventListener("click", resetView, { signal })
  fit.addEventListener("click", () => {
    const target = fitCamera()
    if (reducedMotion.matches) frameCamera(target)
    else void travel(target, 460, startMotion())
  }, { signal })

  toolbar.addEventListener("change", (event) => {
    if (event.target === rootSelect) cameras.set(panel, { version: version + 1, transitioning: true, camera: readCamera() })
  }, { capture: true, signal })

  const touches = new Map<number, Point>()
  let tapOrigin: Point | null = null
  let drag: { id: number; x: number; y: number; left: number; top: number; active: boolean } | null = null
  let suppressClick = false

  viewport.addEventListener("wheel", (event) => {
    event.preventDefault()
    if (transitioning || touches.size > 0 || drag !== null) return
    stopMotion()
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
    if (transitioning) return
    stopMotion()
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

  const saved = cameras.get(panel)
  if (saved?.version === version && saved.transitioning === transitioning) {
    cameras.delete(panel)
    frameCamera(saved.camera)
  } else if (transition?.from) {
    frameCamera(fitCamera(transition.from))
  } else if (!transitioning && scene.fitOnMount) {
    frameCamera(fitCamera())
  } else {
    resetView()
  }

  if (transition === null) return

  const { from, to } = transition
  const reveal = (progress: number) => viewport.style.setProperty("--graph-enter", String(ease(progress)))
  const fade = (progress: number) => viewport.style.setProperty("--graph-exit", String(1 - ease(progress)))
  const overview = fitCamera()
  let target = to === null ? overview : fitCamera(to)
  if (to === null && from !== null) {
    const treeFit = fitCamera(from)
    target = {
      x: treeFit.x,
      y: from.y + from.height / 2,
      // The geometric mean is halfway on the same zoom scale as the animation.
      zoom: Math.sqrt(treeFit.zoom * overview.zoom),
    }
  }
  const complete = () => {
    if ((cameras.get(panel)?.version ?? version) > version) return
    cameras.set(panel, { version, transitioning: false, camera: readCamera() })
  }

  if (reducedMotion.matches) {
    reveal(1)
    fade(1)
    frameCamera(target)
    complete()
    return
  }

  return (async () => {
    const animationSignal = startMotion()
    if (from !== null && to !== null) {
      if (!(await travel(overview, 340, animationSignal, reveal))) return
      if (!(await animate(animationSignal, 90, () => {}))) return
    }
    const opacity = to === null ? reveal : fade
    if (await travel(target, 490, animationSignal, opacity)) complete()
  })()
}

export const EnableGraphNavigation = Mount.define("EnableGraphNavigation", {
  args: Scene.fields,
  messages: [Message.FinishedGraphTransition],
  execute: ({ element, ...scene }) => Effect.gen(function*() {
    const navigation = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const listeners = new AbortController()
        const animation = element instanceof HTMLElement ? setupNavigation(element, listeners.signal, scene) : undefined
        return { listeners, animation }
      }),
      ({ listeners }) => Effect.sync(() => listeners.abort()),
    )
    const { animation } = navigation
    if (animation) yield* Effect.promise(() => animation)
    return Message.FinishedGraphTransition({ version: scene.version })
  }),
})
