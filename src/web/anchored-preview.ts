const reducedMotion = "(prefers-reduced-motion: reduce)"
type PreviewOffset = { x: number; y: number }
const previewMotion = new WeakMap<HTMLElement, { entrance: Animation; offset: PreviewOffset }>()

const previewFrame = ({ x, y }: PreviewOffset, progress: number): Keyframe => ({
  opacity: progress,
  translate: `${x * (1 - progress)}px ${y * (1 - progress)}px`,
  scale: 0.985 + 0.015 * progress,
})

type RectBounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">

export const previewIntersects = (anchor: RectBounds, area: RectBounds) =>
  anchor.bottom > area.top && anchor.top < area.bottom && anchor.right > area.left && anchor.left < area.right

export const positionAnchoredPreview = (preview: HTMLElement, anchor: RectBounds, area: RectBounds, panel: HTMLElement) => {
  if (!previewIntersects(anchor, area)) return false

  const inset = 8
  const gap = 10
  const left = area.left + inset
  const right = area.right - inset
  const top = area.top + inset
  const bottom = area.bottom - inset
  const width = preview.offsetWidth
  const rightOfCard = anchor.right + gap
  const leftOfCard = anchor.left - gap - width
  const side = rightOfCard + width <= right ? rightOfCard : leftOfCard >= left ? leftOfCard : null
  const above = anchor.top - gap - top
  const below = bottom - anchor.bottom - gap
  const areaHeight = Math.max(0, bottom - top)
  // Keep the heading and actions usable when there is little space above or below.
  const availableHeight = side === null ? Math.max(above, below, 128) : areaHeight
  preview.style.maxHeight = `${Math.min(areaHeight, availableHeight)}px`
  const height = preview.offsetHeight
  const x = side ?? Math.max(left, Math.min(anchor.left, right - width))
  const y = side !== null ? anchor.top : below >= above ? anchor.bottom + gap : anchor.top - gap - height
  const bounds = panel.getBoundingClientRect()
  preview.style.left = `${x - bounds.left - panel.clientLeft}px`
  preview.style.top = `${Math.max(top, Math.min(y, bottom - height)) - bounds.top - panel.clientTop}px`
  if (preview.style.visibility !== "visible" && !window.matchMedia(reducedMotion).matches) {
    const offset = side === null ? { x: 0, y: below >= above ? -6 : 6 } : { x: side === rightOfCard ? -6 : 6, y: 0 }
    const entrance = preview.animate([previewFrame(offset, 0), previewFrame(offset, 1)], {
      duration: 170, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)", fill: "backwards",
    })
    previewMotion.set(preview, { entrance, offset })
  }
  preview.style.visibility = "visible"
  return true
}

export const retireAnchoredPreview = (preview: HTMLElement, panel: HTMLElement) => {
  const motion = previewMotion.get(preview)
  if (motion === undefined || !panel.isConnected || panel.getClientRects().length === 0
      || window.matchMedia(reducedMotion).matches) return

  const progress = motion.entrance.effect?.getComputedTiming().progress ?? 1
  if (progress === 0) return
  // Keep an inert copy for the exit while the app removes the interactive popup immediately.
  const outgoing = preview.cloneNode(true) as HTMLElement
  outgoing.classList.add("anchored-preview--exiting")
  outgoing.inert = true
  outgoing.setAttribute("aria-hidden", "true")
  outgoing.removeAttribute("id")
  outgoing.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"))
  panel.append(outgoing)
  const exit = outgoing.animate([previewFrame(motion.offset, progress), previewFrame(motion.offset, 0)], {
    duration: 120, easing: "ease-in", fill: "both",
  })
  exit.onfinish = exit.oncancel = () => outgoing.remove()
}
