import { useSetAtom } from '@einfach/vue'
import { setSheetZoomAtom } from '@einfach-excel/spreadsheet-ui-core'
import { watch, type Ref } from 'vue'

const WHEEL_STEP_DELTA = 50

/** Captures Ctrl/Meta + wheel (including trackpad pinch) to zoom the worksheet in 10% steps. */
export function useGridZoomWheel(scrollRef: Ref<HTMLDivElement | null>): void {
  const setZoom = useSetAtom(setSheetZoomAtom)

  watch(
    scrollRef,
    (scroll, _prev, onCleanup) => {
      if (!scroll) return
      let pending = 0
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) return
        event.preventDefault()
        pending += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
          ? event.deltaY
          : event.deltaY * 40
        if (Math.abs(pending) < WHEEL_STEP_DELTA) return
        setZoom({ kind: 'step', direction: pending < 0 ? 1 : -1 })
        pending = 0
      }
      scroll.addEventListener('wheel', onWheel, { passive: false })
      onCleanup(() => scroll.removeEventListener('wheel', onWheel))
    },
    { flush: 'post' },
  )
}
