import { Effect } from "effect"
import { Mount } from "foldkit"

import { Message } from "./model"

const trackTabIndicator = (nav: HTMLElement) => {
  const align = () => {
    const selected = nav.querySelector('.app__tab[aria-pressed="true"]')
    if (selected === null) {
      nav.removeAttribute("data-tab-indicator")
      return
    }

    const tab = selected.getBoundingClientRect()
    const bounds = nav.getBoundingClientRect()
    nav.style.setProperty("--tab-indicator-x", `${tab.left - bounds.left}px`)
    nav.style.setProperty("--tab-indicator-bottom", `${tab.bottom - bounds.top}px`)
    nav.style.setProperty("--tab-indicator-width", `${tab.width}px`)
    nav.style.setProperty("--tab-indicator-height", `${tab.height}px`)
    nav.setAttribute("data-tab-indicator", "")
  }

  align()

  const selection = new MutationObserver(align)
  selection.observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] })
  const size = new ResizeObserver(align)
  size.observe(nav)
  nav.querySelectorAll(".app__tab").forEach((tab) => size.observe(tab))

  return () => {
    selection.disconnect()
    size.disconnect()
  }
}

export const TrackTabIndicator = Mount.define("TrackTabIndicator", {
  messages: [Message.TrackedTabIndicator],
  execute: ({ element }) => Effect.gen(function*() {
    if (element instanceof HTMLElement) {
      yield* Effect.acquireRelease(
        Effect.sync(() => trackTabIndicator(element)),
        (cleanup) => Effect.sync(cleanup),
      )
    }
    return Message.TrackedTabIndicator()
  }),
})
