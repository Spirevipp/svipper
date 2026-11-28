import { Effect, Schema } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"

const maximumStretch = 56
const returnSpeed = 3
const Mode = Schema.Literals(["vertical", "horizontal", "history", "page"])
const claimedGestures = new WeakSet<Event>()

const followNewMessages = (viewport: HTMLElement, content: HTMLElement, signal: AbortSignal) => {
  let atBottom = viewport.scrollTop >= -1
  viewport.addEventListener("scroll", () => { atBottom = viewport.scrollTop >= -1 }, { signal })
  const observer = new MutationObserver(() => {
    if (atBottom) viewport.scrollTop = 0
  })
  observer.observe(content, { childList: true, subtree: true })
  return observer
}

const enableBounce = (viewport: HTMLElement, content: HTMLElement, mode: typeof Mode.Type) => {
  const listeners = new AbortController()
  const { signal } = listeners
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  const horizontal = mode === "horizontal"
  const messageObserver = mode === "history" ? followNewMessages(viewport, content, signal) : undefined
  const overscrollProperty = horizontal ? "overscroll-behavior-x" : "overscroll-behavior-y"
  const originalOverscroll = viewport.style.getPropertyValue(overscrollProperty)
  const viewportSize = () => horizontal ? viewport.clientWidth : viewport.clientHeight
  const scrollDistance = () => {
    const size = horizontal ? Math.max(content.offsetWidth, content.scrollWidth)
      : Math.max(content.offsetHeight, content.scrollHeight)
    return size - viewportSize()
  }
  let enabled = false
  let target = 0
  let position = 0
  let velocity = 0
  let frame = 0
  let previousFrame: number | null = null
  let touch: { x: number; y: number } | null = null

  const animate = (time: number) => {
    const elapsed = previousFrame === null ? 0.016 : Math.min(0.024, (time - previousFrame) / 1000)
    previousFrame = time
    const returning = target === 0
    const stiffness = returning ? 1050 : 260
    const damping = returning ? 42 : 23
    // Advance the return faster while keeping each integration step small.
    const steps = returning ? returnSpeed : 1
    for (let step = 0; step < steps; step++) {
      velocity += ((target - position) * stiffness - velocity * damping) * elapsed
      position += velocity * elapsed
    }
    if (Math.abs(target - position) < (returning ? 0.5 : 0.15) && Math.abs(velocity) < (returning ? 6 : 1)) {
      position = target
      velocity = 0
      frame = 0
      previousFrame = null
    } else {
      frame = requestAnimationFrame(animate)
    }
    content.style.translate = position === 0 ? "" : horizontal ? `${position}px 0` : `0 ${position}px`
  }

  const stretchTo = (offset: number) => {
    target = offset
    if (frame === 0 && (position !== target || velocity !== 0)) frame = requestAnimationFrame(animate)
  }

  const resetStretch = () => {
    cancelAnimationFrame(frame)
    frame = 0
    previousFrame = null
    target = position = velocity = 0
    content.style.translate = ""
  }

  const pullAtEdge = (delta: number, input: "wheel" | "touch") => {
    if (reducedMotion.matches) return false
    const distance = scrollDistance()
    // A reversed flex scrollport starts at the bottom and scrolls upward with negative offsets.
    const scrollOffset = horizontal ? viewport.scrollLeft : viewport.scrollTop + (mode === "history" ? distance : 0)
    const atEdge = delta < 0 ? scrollOffset <= 1 : scrollOffset >= distance - 1
    if (!atEdge) return false
    const current = input === "touch" ? target : position
    const stretch = current * delta < 0 ? current : 0
    const resistance = 0.38 * (1 - Math.abs(stretch) / maximumStretch)
    const next = Math.max(-maximumStretch, Math.min(maximumStretch, stretch - delta * resistance))
    if (input === "touch") {
      stretchTo(next)
    } else {
      // Each wheel event gives the spring a kick while it is already returning to rest.
      velocity = (next - position) * 40
      stretchTo(0)
    }
    return true
  }

  const refreshOverflow = () => {
    const style = getComputedStyle(viewport)
    const overflow = horizontal ? style.overflowX : style.overflowY
    const next = (mode === "page" || overflow === "auto" || overflow === "scroll") && scrollDistance() > 1
    if (enabled === next) return
    enabled = next
    viewport.style.setProperty(overscrollProperty, enabled ? "none" : originalOverscroll)
    if (!enabled) resetStretch()
  }
  const resize = new ResizeObserver(refreshOverflow)
  resize.observe(viewport)
  resize.observe(content)
  refreshOverflow()

  const movement = (x: number, y: number) => {
    if (horizontal) return Math.abs(x) > Math.abs(y) ? x : 0
    return Math.abs(y) > Math.abs(x) ? y : 0
  }

  // The nearest scrollable region owns the gesture even while it can still scroll normally.
  const claim = (event: Event, delta: number) => {
    if (delta === 0 || event.defaultPrevented || claimedGestures.has(event)) return false
    if (event.target instanceof HTMLTextAreaElement && event.target.scrollHeight > event.target.clientHeight) return false
    refreshOverflow()
    if (!enabled) return false
    claimedGestures.add(event)
    return true
  }

  viewport.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey || touch !== null) return
    const delta = event.shiftKey ? movement(event.deltaX || event.deltaY, 0) : movement(event.deltaX, event.deltaY)
    if (!claim(event, delta)) return
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewportSize() : 1
    if (pullAtEdge(delta * unit, "wheel")) {
      event.preventDefault()
    } else {
      stretchTo(0)
    }
  }, { passive: false, signal })

  viewport.addEventListener("touchstart", (event) => {
    const first = event.touches.length === 1 ? event.touches[0] : undefined
    touch = first === undefined ? null : { x: first.clientX, y: first.clientY }
    stretchTo(0)
  }, { passive: true, signal })
  viewport.addEventListener("touchmove", (event) => {
    const first = event.touches.length === 1 ? event.touches[0] : undefined
    if (touch === null || first === undefined) return
    const delta = movement(touch.x - first.clientX, touch.y - first.clientY)
    touch = { x: first.clientX, y: first.clientY }
    if (!claim(event, delta) || !pullAtEdge(delta, "touch")) stretchTo(0)
  }, { passive: true, signal })
  const releaseTouch = () => {
    touch = null
    stretchTo(0)
  }
  viewport.addEventListener("touchend", releaseTouch, { passive: true, signal })
  viewport.addEventListener("touchcancel", releaseTouch, { passive: true, signal })
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) resetStretch()
  }, { signal })

  return () => {
    listeners.abort()
    messageObserver?.disconnect()
    resize.disconnect()
    resetStretch()
    viewport.style.setProperty(overscrollProperty, originalOverscroll)
  }
}

export const EnableScrollBounce = Mount.define("EnableScrollBounce", {
  args: { mode: Mode },
  messages: [Message.EnabledScrollBounce],
  execute: ({ element, mode }) => Effect.gen(function*() {
    const viewport = mode === "page" ? document.scrollingElement : element
    const content = mode === "page" ? element : element.firstElementChild
    if (viewport instanceof HTMLElement && content instanceof HTMLElement) {
      yield* Effect.acquireRelease(
        Effect.sync(() => enableBounce(viewport, content, mode)),
        (cleanup) => Effect.sync(cleanup),
      )
    }
    return Message.EnabledScrollBounce()
  }),
})
