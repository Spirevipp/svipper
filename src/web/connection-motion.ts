import { Effect, Queue, Stream } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"
import { SettingsMessage } from "./settings-model"

const mounted = () => Message.SettingsEvent({ event: SettingsMessage.MountedConnections() })

export const ShowConnectionPicker = Mount.define("ShowConnectionPicker", {
  messages: [Message.SettingsEvent],
  execute: ({ element }) => Effect.gen(function*() {
    if (element instanceof HTMLDialogElement) {
      yield* Effect.acquireRelease(
        Effect.sync(() => element.showModal()),
        () => Effect.sync(() => element.close()),
      )
    }
    return mounted()
  }),
})

const animateCards = (canvas: HTMLElement, collapse: () => void) => {
  const listeners = new AbortController()
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  const animations = new Set<Animation>()
  let before: { card: HTMLElement; surface: HTMLElement; bounds: DOMRect; shape: DOMRect }[] = []
  let clickedRow: { card: HTMLElement; row: number } | null = null
  let placement: { card: HTMLElement; index: number; count: number; columns: number } | null = null

  const placeExpandedCard = () => {
    const grid = canvas.querySelector<HTMLElement>(".connections__cards")
    const card = grid?.querySelector<HTMLElement>(".connection-card--expanded")
    if (!grid || !card) {
      placement = null
      return
    }
    const cards = [...grid.children]
    const index = cards.indexOf(card)
    const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length
    if (placement?.card === card && placement.index === index && placement.count === cards.length && placement.columns === columns) return
    const row = clickedRow?.card === card ? clickedRow.row : Math.floor(index / columns) + 1
    grid.style.setProperty("--expanded-connection-row", String(row))
    placement = { card, index, count: cards.length, columns }
  }

  canvas.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return
    const card = event.target.closest<HTMLElement>(".connection-card")
    if (card ? !event.target.closest(".connection-card__toggle") : !canvas.querySelector(".connection-card--expanded")) return
    const cards = [...canvas.querySelectorAll<HTMLElement>(".connection-card")]
    if (card) {
      const top = card.offsetTop
      const rowsAbove = new Set(cards.filter((entry) => entry.offsetTop < top).map((entry) => entry.offsetTop))
      clickedRow = { card, row: rowsAbove.size + 1 }
    }
    if (!reducedMotion.matches && typeof canvas.animate === "function") {
      const viewport = canvas.getBoundingClientRect()
      const visibleTop = Math.max(0, viewport.top)
      const bottom = Math.min(window.innerHeight, viewport.bottom)
      before = cards.flatMap((card) => {
        const bounds = card.getBoundingClientRect()
        const surface = card.querySelector<HTMLElement>(".connection-card__surface")
        return surface && bounds.bottom > visibleTop && bounds.top < bottom
          ? [{ card, surface, bounds, shape: surface.getBoundingClientRect() }]
          : []
      })
    }
    if (card === null) collapse()
  }, { capture: true, signal: listeners.signal })

  const cancelAnimations = () => {
    for (const animation of animations) animation.cancel()
    animations.clear()
  }
  const animationOptions = { duration: 300, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)" }
  const play = (element: HTMLElement, frames: Keyframe[]) => {
    const animation = element.animate(frames, animationOptions)
    animations.add(animation)
    void animation.finished.then(() => animations.delete(animation), () => animations.delete(animation))
  }

  // The capture listener measures each visible card before the view changes its grid placement.
  const layout = new MutationObserver(() => {
    placeExpandedCard()
    clickedRow = null
    if (before.length === 0) return
    const previous = before
    before = []
    cancelAnimations()
    if (reducedMotion.matches) return
    const changes = previous.filter(({ card }) => card.isConnected)
      .map((entry) => ({ ...entry, next: entry.card.getBoundingClientRect() }))
    for (const { card, surface, bounds, shape, next } of changes) {
      if (next.width === 0 || next.height === 0) continue
      const x = bounds.left - next.left
      const y = bounds.top - next.top
      if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) {
        play(card, [{ translate: `${x}px ${y}px` }, { translate: "0 0" }])
      }
      if (Math.abs(shape.width - next.width) > 0.5 || Math.abs(shape.height - next.height) > 0.5) {
        play(surface, [{ scale: `${shape.width / next.width} ${shape.height / next.height}` }, { scale: "1" }])
      }
    }
  })
  layout.observe(canvas, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-expanded"] })
  const resize = new ResizeObserver(placeExpandedCard)
  resize.observe(canvas)
  placeExpandedCard()
  reducedMotion.addEventListener("change", cancelAnimations, { signal: listeners.signal })

  return () => {
    listeners.abort()
    layout.disconnect()
    resize.disconnect()
    cancelAnimations()
  }
}

export const AnimateConnectionCards = Mount.defineStream("AnimateConnectionCards", {
  messages: [Message.SettingsEvent],
  execute: ({ element }) => element instanceof HTMLElement ? Stream.callback<typeof Message.SettingsEvent.Type>((queue) =>
    Effect.gen(function*() {
      yield* Effect.acquireRelease(
        Effect.sync(() => animateCards(element, () => {
          Queue.offerUnsafe(queue, Message.SettingsEvent({ event: SettingsMessage.CollapsedConnection() }))
        })),
        (cleanup) => Effect.sync(cleanup),
      )
      return yield* Effect.never
    })) : Stream.empty,
})
