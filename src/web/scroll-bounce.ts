import { Effect, Schema } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"

const maximumStretch = 56
const wheelIdleDelay = 24
const wheelMomentumGap = 120
const reboundDuration = 100
const reboundOvershoot = 1.3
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
  let position = 0
  let reboundFrame = 0
  let wheelRelease = 0
  let lastWheelTime = -Infinity
  let wheelDirection = 0
  let wheelPeak = 0
  let touch: { x: number; y: number } | null = null

  const moveContent = (offset: number) => {
    position = offset
    content.style.translate = position === 0 ? "" : horizontal ? `${position}px 0` : `0 ${position}px`
  }

  const releaseStretch = (startedAt = performance.now()) => {
    window.clearTimeout(wheelRelease)
    wheelRelease = 0
    if (position === 0 || reboundFrame !== 0) return

    const start = position
    const animate = (time: number) => {
      const progress = Math.max(0, (time - startedAt) / reboundDuration)
      if (progress >= 1) {
        reboundFrame = 0
        moveContent(0)
        return
      }
      // Cross the edge early, overshoot slightly, and settle exactly at rest.
      const remaining = 1 - progress
      moveContent(start * remaining ** 2 * ((1 + reboundOvershoot) * remaining - reboundOvershoot))
      reboundFrame = requestAnimationFrame(animate)
    }
    animate(performance.now())
  }

  const resetStretch = () => {
    window.clearTimeout(wheelRelease)
    cancelAnimationFrame(reboundFrame)
    wheelRelease = reboundFrame = 0
    moveContent(0)
  }

  const atScrollEdge = (delta: number) => {
    const distance = scrollDistance()
    // A reversed flex scrollport starts at the bottom and scrolls upward with negative offsets.
    const scrollOffset = horizontal ? viewport.scrollLeft : viewport.scrollTop + (mode === "history" ? distance : 0)
    return delta < 0 ? scrollOffset <= 1 : scrollOffset >= distance - 1
  }

  const pullStretch = (delta: number, sensitivity: number) => {
    cancelAnimationFrame(reboundFrame)
    reboundFrame = 0
    const stretch = position * delta < 0 ? Math.abs(position) : 0
    const pull = (maximumStretch - stretch) * (1 - Math.exp(-Math.abs(delta) * sensitivity / maximumStretch))
    moveContent(-Math.sign(delta) * (stretch + pull))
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
    if (event.ctrlKey || event.metaKey || touch !== null || reducedMotion.matches) return
    const deltaMode = event.deltaMode
    const movementOnAxis = event.shiftKey ? movement(event.deltaX || event.deltaY, 0) : movement(event.deltaX, event.deltaY)
    if (!claim(event, movementOnAxis)) return
    const unit = deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewportSize() : 1
    const delta = movementOnAxis * unit
    const direction = Math.sign(delta)
    const magnitude = Math.abs(delta)
    const now = performance.now()
    if (direction !== wheelDirection || now - lastWheelTime > wheelMomentumGap) wheelPeak = 0
    wheelDirection = direction
    lastWheelTime = now
    wheelPeak = Math.max(wheelPeak, magnitude)

    if (!atScrollEdge(delta)) {
      if (position !== 0 || reboundFrame !== 0) resetStretch()
      return
    }
    // Cancel only at an edge and keep native scrolling available on the other axis.
    const acrossAxis = horizontal ? event.deltaY : event.deltaX
    if (event.shiftKey || acrossAxis === 0) event.preventDefault()
    // A fading trackpad flick can emit tiny wheel deltas well after the fingers lift.
    if (magnitude < 0.75 || (magnitude <= 8 && magnitude <= wheelPeak / 4)) {
      releaseStretch()
      return
    }
    pullStretch(delta, 0.18)
    window.clearTimeout(wheelRelease)
    wheelRelease = window.setTimeout(() => releaseStretch(now + wheelIdleDelay), wheelIdleDelay)
  }, { passive: false, signal })

  viewport.addEventListener("touchstart", (event) => {
    const first = event.touches.length === 1 ? event.touches[0] : undefined
    touch = first === undefined ? null : { x: first.clientX, y: first.clientY }
    releaseStretch()
  }, { passive: true, signal })
  viewport.addEventListener("touchmove", (event) => {
    const first = event.touches.length === 1 ? event.touches[0] : undefined
    if (touch === null || first === undefined) return
    const delta = movement(touch.x - first.clientX, touch.y - first.clientY)
    touch = { x: first.clientX, y: first.clientY }
    if (reducedMotion.matches || !claim(event, delta) || !atScrollEdge(delta)) {
      releaseStretch()
      return
    }
    pullStretch(delta, 0.38)
  }, { passive: true, signal })
  const releaseTouch = () => {
    touch = null
    releaseStretch()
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
