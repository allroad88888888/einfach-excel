import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeSheetZoomAtom,
  activeWorkbookSheetAtom,
  setViewportSizeAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { watch, type Ref } from 'vue'
import { useGridGutter, type GridGutter } from './grid-gutter'

export function getWorkbookGridViewportHeight(clientHeight: number, { heading }: GridGutter): number {
  return Math.max(0, clientHeight - heading)
}

export function getWorkbookGridViewportWidth(clientWidth: number, { gutter }: GridGutter): number {
  return Math.max(0, clientWidth - gutter)
}

/** Keeps UI Core viewport dimensions synchronized with the scroll element's unobscured area. */
export function useGridViewportMeasurement(scrollRef: Ref<HTMLDivElement | null>): void {
  const setViewportSize = useSetAtom(setViewportSizeAtom)
  const activeSheet = useAtomValue(activeWorkbookSheetAtom)
  const zoom = useAtomValue(activeSheetZoomAtom)
  const gutterState = useGridGutter()

  watch(
    [scrollRef, () => activeSheet.value?.id, zoom, gutterState],
    ([scroll, , , gutter], _prev, onCleanup) => {
      if (!scroll) return
      const publishViewportSize = (preserveEdges = true) => {
        const viewportHeight = getWorkbookGridViewportHeight(scroll.clientHeight, gutter)
        const viewportWidth = getWorkbookGridViewportWidth(scroll.clientWidth, gutter)
        if (viewportHeight <= 0 || viewportWidth <= 0) return
        setViewportSize({ viewportHeight, viewportWidth, preserveEdges })
      }
      publishViewportSize(false)
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(() => publishViewportSize())
      observer.observe(scroll)
      onCleanup(() => observer.disconnect())
    },
    { flush: 'post' },
  )
}
