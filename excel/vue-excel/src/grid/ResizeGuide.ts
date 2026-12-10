import { useAtomValue } from '@einfach/vue'
import {
  getViewportRangeRectangle,
  projectedFreezeAtom,
  resizeDragAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { useGridGutter } from './grid-gutter'

/** Renders the live dashed resize indicator spanning the entire visible grid frame. */
export const ResizeGuide = defineComponent({
  name: 'ResizeGuide',
  setup() {
    const gutterState = useGridGutter()
    const drag = useAtomValue(resizeDragAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)
    const freeze = useAtomValue(projectedFreezeAtom)

    return () => {
      const current = drag.value
      const m = metrics.value
      if (!current || current.sheetId !== m.sheetId) return null
      const { gutter, heading } = gutterState.value
      const row = current.axis === 'row' ? current.index : 0
      const col = current.axis === 'column' ? current.index : 0
      const rect = getViewportRangeRectangle(m, sizes.value, {
        rowStart: row,
        rowEnd: row,
        colStart: col,
        colEnd: col,
      })
      const f = freeze.value
      const frozen = f?.sheetId === current.sheetId
        && current.index < (current.axis === 'row' ? f.rows : f.cols)
      const style = current.axis === 'row'
        ? {
            top: `${heading + rect.top + current.pixels + (frozen ? m.scrollTop : 0)}px`,
            left: `${m.scrollLeft}px`,
            width: `${m.viewportWidth + gutter}px`,
          }
        : {
            left: `${gutter + rect.left + current.pixels + (frozen ? m.scrollLeft : 0)}px`,
            top: `${m.scrollTop}px`,
            height: `${m.viewportHeight + heading}px`,
          }
      return h(
        'div',
        { class: `resize-guide resize-guide-${current.axis}`, style },
        h('output', { 'aria-live': 'polite' }, `${current.pixels} px`),
      )
    }
  },
})
