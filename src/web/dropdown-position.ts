type DropdownPosition = {
  readonly minWidth: number
  readonly preferredHeight: number
  readonly align?: "start" | "end"
}

export const trackDropdownPosition = (trigger: HTMLElement, popup: HTMLElement, options: DropdownPosition) => {
  const viewport = window.visualViewport
  const position = () => {
    const bounds = trigger.getBoundingClientRect()
    const left = (viewport?.offsetLeft ?? 0) + 8
    const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 16
    const top = (viewport?.offsetTop ?? 0) + 8
    const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - 16
    const width = Math.min(Math.max(bounds.width, options.minWidth), right - left)
    const x = options.align === "end" ? bounds.right - width : bounds.left
    const gap = 4
    const above = bounds.top - top - gap
    const below = bottom - bounds.bottom - gap
    const opensAbove = below < options.preferredHeight && above > below

    popup.style.width = `${width}px`
    popup.style.left = `${Math.max(left, Math.min(x, right - width))}px`
    popup.style.top = opensAbove ? "auto" : `${bounds.bottom + gap}px`
    popup.style.bottom = opensAbove ? `${document.documentElement.clientHeight - bounds.top + gap}px` : "auto"
    popup.style.setProperty("--dropdown-space", `${opensAbove ? above : below}px`)
    popup.toggleAttribute("data-above", opensAbove)
  }
  const listeners = new AbortController()
  const { signal } = listeners
  const reposition = (event: Event) => {
    if (!(event.target instanceof Node) || !popup.contains(event.target)) position()
  }
  position()
  window.addEventListener("scroll", reposition, { signal, capture: true })
  window.addEventListener("resize", reposition, { signal })
  viewport?.addEventListener("resize", reposition, { signal })
  viewport?.addEventListener("scroll", reposition, { signal })
  return () => listeners.abort()
}
