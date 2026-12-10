import type { createCanvasCells } from '@einfach-excel/canvas-cells'
import { gridGutterOf } from './grid-gutter'
import { gridZoomOf } from './grid-zoom'

/** Keeps a bounded painted margin for native scrolling ahead of projection updates. */
export function bindCanvasViewport(
  canvas: HTMLCanvasElement,
  view: ReturnType<typeof createCanvasCells>,
) {
  const owner = canvas.parentElement
  const scroll = canvas.closest<HTMLElement>('.sheet-scroll, .split-pane-scroll')
  const pane = canvas.closest<HTMLElement>('.frozen-pane')
  const frame = canvas.closest<HTMLElement>('.sheet-grid-frame')
  const container = pane ?? scroll
  const win = canvas.ownerDocument.defaultView

  const sync = () => {
    if (!container || !owner) {
      view.flush()
      return
    }
    const bounds = container.getBoundingClientRect()
    const origin = owner.getBoundingClientRect()
    const zoom = gridZoomOf(canvas)
    const headers = gridGutterOf(frame)
    const gutter = pane ? 0 : headers.gutter
    const heading = pane ? 0 : headers.heading
    const width = Math.max(1, container.clientWidth - gutter)
    const height = Math.max(1, container.clientHeight - heading)
    const padX = pane ? 0 : Math.min(128, Math.floor(width / 4))
    const padY = pane ? 0 : Math.min(128, Math.floor(height / 4))
    let x = (bounds.left - origin.left) / zoom + container.clientLeft + gutter - padX
    let y = (bounds.top - origin.top) / zoom + container.clientTop + heading - padY
    if (!pane && frame) {
      const end = frame.getBoundingClientRect()
      x = Math.min(x, (end.right - origin.left) / zoom - width - 2 * padX)
      y = Math.min(y, (end.bottom - origin.top) / zoom - height - 2 * padY)
    }
    canvas.style.position = 'relative'
    canvas.style.left = `${x}px`
    canvas.style.top = `${y}px`
    view.setViewport({ x, y, width: width + 2 * padX, height: height + 2 * padY })
    view.flush()
  }

  let mediaQuery: MediaQueryList | null = null
  let onDprChange: (() => void) | null = null

  const clearDprWatch = () => {
    if (mediaQuery && onDprChange) {
      mediaQuery.removeEventListener?.('change', onDprChange)
    }
    mediaQuery = null
    onDprChange = null
  }

  const watchDpr = () => {
    clearDprWatch()
    if (!win || typeof win.matchMedia !== 'function') return
    const dpr = win.devicePixelRatio || 1
    const query = win.matchMedia(`(resolution: ${dpr}dppx)`)
    if (!query || typeof query.addEventListener !== 'function') return
    mediaQuery = query
    onDprChange = () => {
      sync()
      watchDpr()
    }
    mediaQuery.addEventListener('change', onDprChange)
  }

  const onWindowResize = () => {
    sync()
    watchDpr()
  }

  scroll?.addEventListener('scroll', sync, { passive: true })
  win?.addEventListener('resize', onWindowResize)
  watchDpr()
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null
  if (container && observer) observer.observe(container)
  sync()

  return {
    sync,
    dispose() {
      clearDprWatch()
      win?.removeEventListener('resize', onWindowResize)
      observer?.disconnect()
      scroll?.removeEventListener('scroll', sync)
    },
  }
}
