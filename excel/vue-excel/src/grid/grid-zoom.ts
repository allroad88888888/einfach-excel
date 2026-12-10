/**
 * Computes the effective CSS zoom ratio on the nearest scroll container so screen pointer
 * coordinates can be converted back into logical grid pixels.
 */
export function gridZoomOf(element: Element | null | undefined): number {
  const scroll = element?.closest<HTMLElement>('.sheet-scroll, .split-pane-scroll')
  if (!scroll || scroll.offsetWidth === 0) return 1
  const ratio = scroll.getBoundingClientRect().width / scroll.offsetWidth
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1
}
