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
  preview.style.visibility = "visible"
  return true
}
