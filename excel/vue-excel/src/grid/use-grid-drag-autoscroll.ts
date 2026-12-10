import { onUnmounted, watch, type ComputedRef, type Ref } from 'vue'

const EDGE_ZONE_PX = 48
const MAX_STEP_PX = 18

export interface GridDragAutoscrollStep {
  readonly clientX: number
  readonly clientY: number
}

interface GridDragAutoscrollOptions {
  readonly enabled: ComputedRef<boolean>
  readonly scrollRef: Ref<HTMLElement | null>
  readonly onStep: (point: GridDragAutoscrollStep) => void
}

interface ActiveDragPoint {
  readonly pointerId: number
  readonly clientX: number
  readonly clientY: number
}

function edgeSpeed(distance: number): number {
  const ratio = Math.min(1, Math.max(0, distance / EDGE_ZONE_PX))
  return Math.ceil(MAX_STEP_PX * ratio * ratio)
}

function axisAutoscrollDelta(position: number, start: number, end: number): number {
  if (position < start + EDGE_ZONE_PX) return -edgeSpeed(start + EDGE_ZONE_PX - position)
  if (position > end - EDGE_ZONE_PX) return edgeSpeed(position - (end - EDGE_ZONE_PX))
  return 0
}

/** Keeps a captured grid drag scrolling smoothly when the pointer approaches any viewport edge. */
export function useGridDragAutoscroll(options: GridDragAutoscrollOptions) {
  let activePoint: ActiveDragPoint | null = null
  let frameId: number | null = null

  const stop = (pointerId?: number) => {
    if (pointerId !== undefined && activePoint?.pointerId !== pointerId) return
    activePoint = null
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
    }
  }

  const tick = () => {
    frameId = null
    const point = activePoint
    const scroll = options.scrollRef.value
    if (!options.enabled.value || point === null || scroll === null) return

    const bounds = scroll.getBoundingClientRect()
    const dx = axisAutoscrollDelta(point.clientX, bounds.left, bounds.right)
    const dy = axisAutoscrollDelta(point.clientY, bounds.top, bounds.bottom)
    if (dx === 0 && dy === 0) return

    const prevLeft = scroll.scrollLeft
    const prevTop = scroll.scrollTop
    const maxLeft = Math.max(0, scroll.scrollWidth - scroll.clientWidth)
    const maxTop = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
    scroll.scrollLeft = Math.max(0, Math.min(maxLeft, prevLeft + dx))
    scroll.scrollTop = Math.max(0, Math.min(maxTop, prevTop + dy))
    options.onStep({
      clientX: Math.max(bounds.left + 1, Math.min(bounds.right - 1, point.clientX)),
      clientY: Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, point.clientY)),
    })
    if (scroll.scrollLeft !== prevLeft || scroll.scrollTop !== prevTop) {
      frameId = requestAnimationFrame(tick)
    }
  }

  const schedule = () => {
    if (frameId === null) frameId = requestAnimationFrame(tick)
  }

  watch(options.enabled, (enabled) => {
    if (!enabled) stop()
  })
  onUnmounted(() => stop())

  return {
    start(event: PointerEvent) {
      activePoint = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY }
      schedule()
    },
    track(event: PointerEvent) {
      if (activePoint?.pointerId !== event.pointerId) return
      activePoint = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY }
      schedule()
    },
    stop,
  }
}
