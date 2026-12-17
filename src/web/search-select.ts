import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"
import { defineMessageUnion } from "foldkit/message"

import { trackDropdownPosition } from "./dropdown-position"

const Message = defineMessageUnion({ MountedSearchSelect: {} })
export type SearchSelectMessage = typeof Message.Type

type SearchOption = {
  readonly value: string
  readonly label: string
  readonly keywords?: string
  readonly disabled?: boolean
}

type SearchSelect<M> = {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly options: readonly SearchOption[]
  readonly disabled?: boolean
  readonly compact?: boolean
  readonly className?: string
  readonly onChange: (value: string) => M
}

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase()

const mountSearchSelect = (root: Element) => {
  const trigger = root.querySelector<HTMLButtonElement>(".search-select__trigger")
  const popup = root.querySelector<HTMLElement>(".search-select__popup")
  const input = root.querySelector<HTMLInputElement>(".search-select__input")
  const list = root.querySelector<HTMLElement>(".search-select__list")
  const empty = root.querySelector<HTMLElement>(".search-select__empty")
  if (!trigger || !popup || !input || !list || !empty) return

  const listeners = new AbortController()
  const { signal } = listeners
  let stopPositioning: (() => void) | undefined
  let active: HTMLElement | undefined
  let selectable: HTMLElement[] = []

  const activate = (option: HTMLElement | undefined) => {
    active?.removeAttribute("data-active")
    active = option
    if (option === undefined) {
      input.removeAttribute("aria-activedescendant")
      return
    }
    option.setAttribute("data-active", "")
    input.setAttribute("aria-activedescendant", option.id)
    option.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  const filter = (preferSelected = false) => {
    const terms = normalize(input.value).trim().split(/\s+/u).filter(Boolean)
    const options = [...list.querySelectorAll<HTMLElement>("[role=option]")]
    for (const option of options) {
      const searchText = option.dataset.search ?? ""
      option.hidden = !terms.every((term) => searchText.includes(term))
    }
    empty.hidden = options.some((option) => !option.hidden)
    selectable = options.filter((option) => !option.hidden && option.getAttribute("aria-disabled") !== "true")
    activate(
      (preferSelected ? selectable.find((option) => option.getAttribute("aria-selected") === "true") : undefined)
      ?? selectable[0],
    )
  }

  const close = () => {
    popup.hidePopover()
    trigger.focus({ preventScroll: true })
  }

  popup.addEventListener("beforetoggle", (event) => {
    const open = event.newState === "open"
    trigger.setAttribute("aria-expanded", String(open))
    if (!open) {
      stopPositioning?.()
      return
    }

    input.value = ""
    const minWidth = trigger.classList.contains("search-select__trigger--compact") ? 360 : 176
    stopPositioning = trackDropdownPosition(trigger, popup, { minWidth, preferredHeight: 280 })
    filter(true)
  }, { signal })

  popup.addEventListener("toggle", () => {
    if (!popup.matches(":popover-open")) return
    input.focus({ preventScroll: true })
    active?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, { signal })

  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    event.preventDefault()
    if (!popup.matches(":popover-open")) popup.showPopover({ source: trigger })
    input.focus({ preventScroll: true })
  }, { signal })

  input.addEventListener("input", () => filter(), { signal })
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return
    switch (event.key) {
      case "Escape":
        event.preventDefault()
        event.stopPropagation()
        close()
        break
      case "Enter":
        event.preventDefault()
        event.stopPropagation()
        active?.click()
        break
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault()
        if (selectable.length === 0) break
        const index = active === undefined ? -1 : selectable.indexOf(active)
        const down = event.key === "ArrowDown"
        const next = down ? index + 1 : index <= 0 ? selectable.length - 1 : index - 1
        activate(selectable[next % selectable.length])
        break
      }
    }
  }, { signal })

  list.addEventListener("click", (event) => {
    const option = event.target instanceof Element && event.target.closest("[role=option]")
    if (option && option.getAttribute("aria-disabled") !== "true") close()
  }, { capture: true, signal })

  popup.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) {
      queueMicrotask(() => {
        if (popup.matches(":popover-open") && !root.contains(document.activeElement)) popup.hidePopover()
      })
    }
  }, { signal })

  const updates = new MutationObserver(() => {
    if (!popup.matches(":popover-open")) return
    if (trigger.disabled) popup.hidePopover()
    else filter(input.value === "")
  })
  updates.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-disabled", "aria-selected", "data-search"] })
  updates.observe(trigger, { attributes: true, attributeFilter: ["disabled"] })

  return () => {
    listeners.abort()
    stopPositioning?.()
    updates.disconnect()
  }
}

export const MountSearchSelect = Mount.define("MountSearchSelect", {
  messages: [Message.MountedSearchSelect],
  execute: ({ element }) => Effect.acquireRelease(
    Effect.sync(() => mountSearchSelect(element)),
    (cleanup) => Effect.sync(() => cleanup?.()),
  ).pipe(Effect.as(Message.MountedSearchSelect())),
})

export const searchSelect = <M>(select: SearchSelect<M>, h: HtmlBuilder<M | SearchSelectMessage>): Html => {
  const { id, label, value, options, disabled = false, compact = false } = select
  const popupId = `${id}-popup`
  const listId = `${id}-options`
  const valueId = `${id}-value`
  const selected = options.find((option) => option.value === value)
  const triggerLabel = compact ? `Search ${label.toLocaleLowerCase()}` : label
  return h.div([h.Key(id), h.Class("search-select"), h.OnMount(MountSearchSelect())], [
    h.button([
      h.Class(["task-field__control", "search-select__trigger", compact && "search-select__trigger--compact", select.className].filter(Boolean).join(" ")),
      h.Type("button"), h.Disabled(disabled), h.Popovertarget(popupId),
      h.AriaLabel(triggerLabel), ...(compact ? [h.Title(triggerLabel)] : []),
      h.AriaDescribedBy(valueId), h.AriaHasPopup("listbox"), h.AriaExpanded(false), h.AriaControls(listId),
    ], [
      h.span([h.Class("search-select__value"), h.Id(valueId), h.Hidden(compact)], [selected?.label ?? "Choose an option"]),
      h.span([h.Class("search-select__chevron"), h.AriaHidden(true)], []),
    ]),
    h.div([h.Class("search-select__popup"), h.Id(popupId), h.Popover("auto")], [
      h.input([
        h.Class("task-field__control search-select__input"), h.Type("text"), h.Autofocus(true),
        h.Role("combobox"), h.AriaLabel(`Filter ${label.toLocaleLowerCase()}`), h.AriaAutocomplete("list"),
        h.AriaControls(listId), h.AriaExpanded(true), h.Autocomplete("off"), h.Placeholder("Type to filter…"),
      ]),
      h.ul([h.Class("search-select__list"), h.Id(listId), h.Role("listbox"), h.AriaLabel(label)], options.map((option, index) =>
        h.li([
          h.Key(option.value), h.Id(`${listId}-${index}`), h.Class("search-select__option"), h.Role("option"),
          h.AriaSelected(option.value === value), h.AriaDisabled(option.disabled === true),
          h.DataAttribute("search", normalize(`${option.label} ${option.keywords ?? ""}`)),
          ...(option.disabled ? [] : [h.OnClick(select.onChange(option.value))]),
        ], [
          h.span([], [option.label]),
          ...(option.value === value ? [h.span([h.Class("search-select__check"), h.AriaHidden(true)], ["✓"])] : []),
        ]),
      )),
      h.p([h.Class("search-select__empty"), h.Role("status"), h.Hidden(true)], ["No matches"]),
    ]),
  ])
}
