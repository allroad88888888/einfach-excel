import { useAtomValue } from '@einfach/vue'
import {
  getViewportColumnWidth,
  getViewportRangeRectangle,
  getViewportRowHeight,
  projectionSnapshotAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, type PropType } from 'vue'
import { CellRenderer } from './CellRenderer'
import { useGridGutter } from './grid-gutter'
import { GridHeading } from './GridHeading'
import './frozen-grid.css'

/** Renders sticky frozen panes and their corresponding row/column headers from the active projection. */
export const FrozenGrid = defineComponent({
  name: 'FrozenGrid',
  props: {
    focusGrid: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const gutterState = useGridGutter()
    const snapshot = useAtomValue(projectionSnapshotAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)

    return () => {
      const result = snapshot.value.result
      const m = metrics.value
      const s = sizes.value
      if (result?.kind !== 'visible-window' || result.sheetId !== m.sheetId || !result.frozen) {
        return null
      }
      const { frozen, freeze } = result
      if (!freeze || (!freeze.rows && !freeze.cols)) return null

      const { gutter, heading } = gutterState.value
      const viewportWidth = Math.max(0, m.viewportWidth)
      const viewportHeight = Math.max(0, m.viewportHeight)
      const width = Math.max(0, Math.min(frozen.width, viewportWidth))
      const height = Math.max(0, Math.min(frozen.height, viewportHeight))
      const rect = (range: CellRange) => getViewportRangeRectangle(m, s, range)
      const rowHeight = (row: number) => getViewportRowHeight(s, result.sheetId, row, m.rowHeight)
      const colWidth = (col: number) => getViewportColumnWidth(s, result.sheetId, col, m.colWidth)

      const rowIndices = new Set<number>()
      const colIndices = new Set<number>()
      for (const region of frozen.regions) {
        if (region.pane !== 'left') {
          for (let row = region.window.rowStart; row <= region.window.rowEnd; row++) {
            rowIndices.add(row)
          }
        }
        if (region.pane !== 'top') {
          for (let col = region.window.colStart; col <= region.window.colEnd; col++) {
            colIndices.add(col)
          }
        }
      }

      const panes = {
        corner: { top: heading, left: gutter, width, height },
        top: {
          top: heading,
          left: gutter + width,
          width: Math.max(0, viewportWidth - width),
          height,
        },
        left: {
          top: heading + height,
          left: gutter,
          width,
          height: Math.max(0, viewportHeight - height),
        },
      }

      const paneNodes = (['top', 'left', 'corner'] as const)
        .map((pane) => {
          const bounds = panes[pane]
          if (bounds.width <= 0 || bounds.height <= 0) return null
          const regions = frozen.regions
            .filter((region) => region.pane === pane)
            .map((region) => {
              const range = region.window
              const box = rect(range)
              return h(
                'div',
                {
                  key: `${range.rowStart}:${range.colStart}`,
                  class: 'grid-surface',
                  style: {
                    position: 'absolute',
                    transform: 'none',
                    top: `${box.top - (pane === 'left' ? m.scrollTop + height : 0)}px`,
                    left: `${box.left - (pane === 'top' ? m.scrollLeft + width : 0)}px`,
                    height: `${box.height}px`,
                    '--grid-window-width': `${box.width}px`,
                  },
                },
                h(CellRenderer, {
                  window: range,
                  anchors: region.mergeAnchors,
                  cells: region.cells,
                  mergedRanges: result.mergedRanges,
                  rowHeights: Array.from(
                    { length: range.rowEnd - range.rowStart + 1 },
                    (_, i) => rowHeight(range.rowStart + i),
                  ),
                  columnWidths: Array.from(
                    { length: range.colEnd - range.colStart + 1 },
                    (_, i) => colWidth(range.colStart + i),
                  ),
                }),
              )
            })
          return h(
            'div',
            {
              key: pane,
              class: 'frozen-pane',
              'data-frozen-pane': pane,
              style: {
                top: `${bounds.top}px`,
                left: `${bounds.left}px`,
                width: `${bounds.width}px`,
                height: `${bounds.height}px`,
              },
            },
            regions,
          )
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)

      return h(
        'div',
        {
          class: 'frozen-viewport',
          style: {
            width: `${viewportWidth + gutter}px`,
            height: `${viewportHeight + heading}px`,
          },
        },
        [
          ...paneNodes,
          heading > 0 && width > 0
            ? h(
                'div',
                {
                  class: 'frozen-column-headers',
                  style: { left: `${gutter}px`, width: `${width}px`, height: `${heading}px` },
                },
                [...colIndices].map((col) => {
                  const box = rect({ rowStart: 0, rowEnd: 0, colStart: col, colEnd: col })
                  return h(GridHeading, {
                    key: col,
                    axis: 'column',
                    index: col,
                    focusGrid: props.focusGrid,
                    headingStyle: {
                      position: 'absolute',
                      left: `${box.left}px`,
                      width: `${colWidth(col)}px`,
                      height: `${heading}px`,
                    },
                  })
                }),
              )
            : null,
          gutter > 0 && height > 0
            ? h(
                'div',
                {
                  class: 'frozen-row-headers',
                  style: { top: `${heading}px`, width: `${gutter}px`, height: `${height}px` },
                },
                [...rowIndices].map((row) => {
                  const box = rect({ rowStart: row, rowEnd: row, colStart: 0, colEnd: 0 })
                  return h(GridHeading, {
                    key: row,
                    axis: 'row',
                    index: row,
                    focusGrid: props.focusGrid,
                    headingStyle: {
                      position: 'absolute',
                      top: `${box.top}px`,
                      width: `${gutter}px`,
                      height: `${rowHeight(row)}px`,
                    },
                  })
                }),
              )
            : null,
        ],
      )
    }
  },
})
