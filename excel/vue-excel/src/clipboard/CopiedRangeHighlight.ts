import { useAtomValue } from '@einfach/vue'
import {
  getViewportRangeRectangle,
  systemCopySourceAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, type PropType } from 'vue'
import './copied-range-highlight.css'

/** Shades the portion of the copied range intersecting this grid surface. */
export const CopiedRangeHighlight = defineComponent({
  name: 'CopiedRangeHighlight',
  props: {
    window: {
      type: Object as PropType<CellRange>,
      required: true,
    },
  },
  setup(props) {
    const copySource = useAtomValue(systemCopySourceAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)

    return () => {
      const { sheetId, ranges } = copySource.value
      if (sheetId !== metrics.value.sheetId || ranges.length === 0) return null
      const origin = getViewportRangeRectangle(metrics.value, sizes.value, props.window)
      const nodes = ranges
        .map((range, index) => {
          const clipped: CellRange = {
            rowStart: Math.max(props.window.rowStart, range.rowStart),
            rowEnd: Math.min(props.window.rowEnd, range.rowEnd),
            colStart: Math.max(props.window.colStart, range.colStart),
            colEnd: Math.min(props.window.colEnd, range.colEnd),
          }
          if (clipped.rowStart > clipped.rowEnd || clipped.colStart > clipped.colEnd) return null
          const { top, left, width, height } = getViewportRangeRectangle(
            metrics.value,
            sizes.value,
            clipped,
          )
          if (width <= 0 || height <= 0) return null
          return h('div', {
            key: index,
            'aria-hidden': 'true',
            class: 'copied-range-highlight',
            style: {
              top: `${top - origin.top}px`,
              left: `${left - origin.left}px`,
              width: `${width}px`,
              height: `${height}px`,
            },
          })
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)
      return nodes.length > 0 ? h(Fragment, null, nodes) : null
    }
  },
})
