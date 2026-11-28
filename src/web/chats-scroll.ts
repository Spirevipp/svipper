import { Effect } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"

const maximumStretch = 56
const wheelReleaseDelay = 75

const enableBounce = (viewport: HTMLElement, content: HTMLElement) => {
  const listeners = new AbortController()
  const { signal } = listeners
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  let target = 0
  let position = 0
  let velocity = 0
  let frame = 0
  let previousFrame: number | null = null
  let wheelTimeout: ReturnType<typeof setTimeout> | undefined
  let touchY: number | null = null

  const animate = (time: number) => {
    const elapsed = previousFrame === null ? 0.016 : Math.min(0.032, (time - previousFrame) / 1000)
    previousFrame = time
    // A spring pulls the list back to rest with a small, damped overshoot.
    velocity += ((target - position) * 260 - velocity * 23) * elapsed
    position += velocity * elapsed
    if (Math.abs(target - position) < 0.15 && Math.abs(velocity) < 1) {
      position = target
      velocity = 0
      frame = 0
      previousFrame = null
    } else {
      frame = requestAnimationFrame(animate)
    }
    content.style.transform = position === 0 ? "" : `translateY(${position}px)`
  }

  const stretchTo = (offset: number) => {
    target = offset
    if (frame === 0 && position !== target) frame = requestAnimationFrame(animate)
  }

  const pullAtEdge = (delta: number) => {
    const bottom = content.offsetHeight - viewport.clientHeight
    if (reducedMotion.matches || bottom <= 1 || delta === 0) return false
    const atEdge = delta < 0 ? viewport.scrollTop <= 1 : viewport.scrollTop >= bottom - 1
    if (!atEdge) return false
    const stretch = target * delta < 0 ? target : 0
    const resistance = 0.38 * (1 - Math.abs(stretch) / maximumStretch)
    stretchTo(Math.max(-maximumStretch, Math.min(maximumStretch, stretch - delta * resistance)))
    return true
  }

  viewport.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
    clearTimeout(wheelTimeout)
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1
    if (touchY === null && pullAtEdge(event.deltaY * unit)) {
      event.preventDefault()
      wheelTimeout = setTimeout(() => stretchTo(0), wheelReleaseDelay)
    } else {
      stretchTo(0)
    }
  }, { passive: false, signal })

  viewport.addEventListener("touchstart", (event) => {
    clearTimeout(wheelTimeout)
    touchY = event.touches.length === 1 ? event.touches[0]?.clientY ?? null : null
    stretchTo(0)
  }, { passive: true, signal })
  viewport.addEventListener("touchmove", (event) => {
    if (touchY === null || event.touches.length !== 1) return
    const next = event.touches[0]?.clientY ?? touchY
    const delta = touchY - next
    touchY = next
    if (!pullAtEdge(delta)) stretchTo(0)
  }, { passive: true, signal })
  const releaseTouch = () => {
    touchY = null
    stretchTo(0)
  }
  viewport.addEventListener("touchend", releaseTouch, { passive: true, signal })
  viewport.addEventListener("touchcancel", releaseTouch, { passive: true, signal })
  reducedMotion.addEventListener("change", () => {
    if (!reducedMotion.matches) return
    clearTimeout(wheelTimeout)
    cancelAnimationFrame(frame)
    frame = 0
    previousFrame = null
    target = position = velocity = 0
    content.style.transform = ""
  }, { signal })

  return () => {
    listeners.abort()
    clearTimeout(wheelTimeout)
    cancelAnimationFrame(frame)
    content.style.transform = ""
  }
}

export const EnableChatsBounce = Mount.define("EnableChatsBounce", {
  messages: [Message.EnabledChatsBounce],
  execute: ({ element }) => Effect.gen(function*() {
    const content = element.firstElementChild
    if (element instanceof HTMLElement && content instanceof HTMLElement) {
      yield* Effect.acquireRelease(
        Effect.sync(() => enableBounce(element, content)),
        (cleanup) => Effect.sync(cleanup),
      )
    }
    return Message.EnabledChatsBounce()
  }),
})
