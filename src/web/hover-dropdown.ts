import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { trackDropdownPosition } from "./dropdown-position"
import { Message } from "./model"

type HoverDropdown = {
  readonly id: string
  readonly label: string
  readonly className?: string
  readonly trigger?: Html
  readonly disclosureContent?: readonly Html[]
  readonly content: readonly Html[]
}

const mountHoverDropdown = (root: Element) => {
  if (!(root instanceof HTMLElement)) return
  const disclosure = root.querySelector<HTMLButtonElement>(":scope > .hover-dropdown__disclosure")
  const panel = root.querySelector<HTMLElement>(":scope > .hover-dropdown__panel")
  if (disclosure === null || panel === null) return

  const listeners = new AbortController()
  const { signal } = listeners
  let stopPositioning: (() => void) | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let pinned = false
  const isOpen = () => panel.matches(":popover-open")
  const show = () => {
    if (!isOpen()) panel.showPopover({ source: disclosure })
  }

  panel.addEventListener("beforetoggle", (event) => {
    const open = event.newState === "open"
    disclosure.setAttribute("aria-expanded", String(open))
    if (open) {
      stopPositioning = trackDropdownPosition(root, panel, { minWidth: 192, preferredHeight: 160, align: "end" })
    } else {
      pinned = false
      clearTimeout(closeTimer)
      stopPositioning?.()
    }
  }, { signal })

  root.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse") return
    clearTimeout(closeTimer)
    show()
  }, { signal })

  root.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return
    // Allow the pointer to cross the gap between the trigger and the panel.
    closeTimer = setTimeout(() => {
      if (isOpen() && !pinned && !panel.contains(document.activeElement)) panel.hidePopover()
    }, 160)
  }, { signal })

  disclosure.addEventListener("click", (event) => {
    event.preventDefault()
    if (isOpen() && pinned) {
      panel.hidePopover()
      return
    }
    pinned = true
    show()
  }, { signal })

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !isOpen()) return
    event.preventDefault()
    event.stopPropagation()
    const restoreFocus = panel.contains(document.activeElement)
    panel.hidePopover()
    if (restoreFocus) disclosure.focus({ preventScroll: true })
  }, { signal })

  root.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget instanceof Node) || root.contains(event.relatedTarget)) return
    queueMicrotask(() => {
      if (isOpen() && !root.contains(document.activeElement)) panel.hidePopover()
    })
  }, { signal })

  return () => {
    listeners.abort()
    clearTimeout(closeTimer)
    stopPositioning?.()
  }
}

const MountHoverDropdown = Mount.define("MountHoverDropdown", {
  messages: [Message.MountedHoverDropdown],
  execute: ({ element }) => Effect.acquireRelease(
    Effect.sync(() => mountHoverDropdown(element)),
    (cleanup) => Effect.sync(() => cleanup?.()),
  ).pipe(Effect.as(Message.MountedHoverDropdown())),
})

export const hoverDropdown = ({ id, label, className, trigger, disclosureContent, content }: HoverDropdown, h: HtmlBuilder<Message>): Html =>
  h.div([h.Key(id), h.Class(className === undefined ? "hover-dropdown" : `hover-dropdown ${className}`), h.OnMount(MountHoverDropdown())], [
    ...(trigger === undefined ? [] : [trigger]),
    h.button([
      h.Class("button hover-dropdown__disclosure"), h.Type("button"), h.Popovertarget(id),
      h.AriaLabel(label), h.Title(label), h.AriaControls(id), h.AriaExpanded(false),
    ], [...(disclosureContent ?? []), h.span([h.Class("hover-dropdown__chevron"), h.AriaHidden(true)], [])]),
    h.div([h.Class("hover-dropdown__panel"), h.Id(id), h.Popover("auto"), h.Role("group"), h.AriaLabel(label)], content),
  ])
