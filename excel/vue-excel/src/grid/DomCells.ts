import { useAtomValue } from '@einfach/vue'
import {
  formulaReferenceSessionAtom,
  formulaViewText,
  selectionRangesAtom,
  showFormulasAtom,
  type CellRange,
  type DisplayCell,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, type CSSProperties, type PropType } from 'vue'
import { WORKBOOK_GRID_COLUMN_WIDTH, WORKBOOK_GRID_ROW_HEIGHT } from './workbook-grid-config'
import './cells.css'

function isSelectedCell(range: CellRange, row: number, col: number): boolean {
  return row >= range.rowStart && row <= range.rowEnd && col >= range.colStart && col <= range.colEnd
}

function sumSizes(
  sizes: readonly number[] | undefined,
  start: number,
  end: number,
  fallback: number,
): number {
  let total = 0
  for (let index = start; index < end; index++) total += sizes?.[index] ?? fallback
  return total
}

function basicCellStyle(format: DisplayCell['format']): CSSProperties {
  if (!format) return {}
  const style: CSSProperties = {}
  if (format.bgColor) style.backgroundColor = format.bgColor
  if (format.fgColor) style.color = format.fgColor
  if (format.bold) style.fontWeight = '700'
  if (format.italic) style.fontStyle = 'italic'
  if (format.fontSize) style.fontSize = `${format.fontSize}px`
  if (format.fontFamily) style.fontFamily = format.fontFamily
  if (format.align === 'left' || format.align === 'center' || format.align === 'right' || format.align === 'justify') {
    style.textAlign = format.align
  } else if (format.align === 'centerAcross') {
    style.textAlign = 'center'
  }
  if (format.verticalAlign === 'top' || format.verticalAlign === 'bottom') {
    style.verticalAlign = format.verticalAlign
  } else if (format.verticalAlign === 'center') {
    style.verticalAlign = 'middle'
  }
  if (format.wrap) style.whiteSpace = 'pre-wrap'
  const decorations: string[] = []
  if (format.underline) decorations.push('underline')
  if (format.strikethrough) decorations.push('line-through')
  if (decorations.length) style.textDecoration = decorations.join(' ')
  return style
}

/** Lightweight DOM table renderer fallback (`renderer="dom"`). */
export const DomCells = defineComponent({
  name: 'DomCells',
  props: {
    window: { type: Object as PropType<CellRange>, required: true },
    cells: { type: Array as PropType<readonly DisplayCell[]>, required: true },
    mergedRanges: { type: Array as PropType<readonly CellRange[] | undefined>, default: undefined },
    mergeAnchors: { type: Array as PropType<readonly DisplayCell[] | undefined>, default: undefined },
    selected: { type: Object as PropType<CellRange | undefined>, default: undefined },
    rowHeights: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
    columnWidths: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
  },
  setup(props) {
    const reference = useAtomValue(formulaReferenceSessionAtom)
    const showFormulas = useAtomValue(showFormulasAtom)
    const ranges = useAtomValue(selectionRangesAtom)

    return () => {
      const win = props.window
      const refState = reference.value
      const picked = refState?.pickAnchor && refState.pickFocus
        ? {
            rowStart: Math.min(refState.pickAnchor.row, refState.pickFocus.row),
            rowEnd: Math.max(refState.pickAnchor.row, refState.pickFocus.row),
            colStart: Math.min(refState.pickAnchor.col, refState.pickFocus.col),
            colEnd: Math.max(refState.pickAnchor.col, refState.pickFocus.col),
          }
        : undefined
      const activeRanges = picked ? [picked] : props.selected ? [props.selected] : ranges.value
      const byCoord = new Map(props.cells.map((cell) => [`${cell.row}:${cell.col}`, cell]))
      const anchorByCoord = new Map(
        (props.mergeAnchors ?? []).map((cell) => [`${cell.row}:${cell.col}`, cell]),
      )

      const cols = []
      for (let col = win.colStart; col <= win.colEnd; col++) {
        const width = props.columnWidths?.[col - win.colStart] ?? WORKBOOK_GRID_COLUMN_WIDTH
        if (width === 0) continue
        cols.push(h('col', { key: col, style: { width: `${width}px` } }))
      }

      const rows = []
      for (let row = win.rowStart; row <= win.rowEnd; row++) {
        const height = props.rowHeights?.[row - win.rowStart] ?? WORKBOOK_GRID_ROW_HEIGHT
        if (height === 0) continue
        const rowMerges = props.mergedRanges?.filter((r) => r.rowStart <= row && row <= r.rowEnd) ?? []
        const tds = []
        for (let col = win.colStart; col <= win.colEnd; col++) {
          if (props.columnWidths?.[col - win.colStart] === 0) continue
          const cell = byCoord.get(`${row}:${col}`)
          const merged = rowMerges.some((r) => r.colStart <= col && col <= r.colEnd)
          const selected = activeRanges.some((r) => isSelectedCell(r, row, col))
          const text = merged ? '' : formulaViewText(cell, showFormulas.value)
          tds.push(
            h(
              'td',
              {
                key: col,
                class: `cell${selected ? ' cell-selected' : ''}`,
                'data-cell': `${row}:${col}`,
                'data-selected': selected ? 'true' : undefined,
                'aria-hidden': merged || undefined,
                style: basicCellStyle(cell?.format),
              },
              text ? h('span', { class: 'cell-content' }, text) : undefined,
            ),
          )
        }
        rows.push(h('tr', { key: row, style: { height: `${height}px` } }, tds))
      }

      const mergedNodes = (props.mergedRanges ?? [])
        .map((merge, idx) => {
          const clipped: CellRange = {
            rowStart: Math.max(win.rowStart, merge.rowStart),
            rowEnd: Math.min(win.rowEnd, merge.rowEnd),
            colStart: Math.max(win.colStart, merge.colStart),
            colEnd: Math.min(win.colEnd, merge.colEnd),
          }
          if (clipped.rowStart > clipped.rowEnd || clipped.colStart > clipped.colEnd) return null
          const width = sumSizes(
            props.columnWidths,
            clipped.colStart - win.colStart,
            clipped.colEnd - win.colStart + 1,
            WORKBOOK_GRID_COLUMN_WIDTH,
          )
          const height = sumSizes(
            props.rowHeights,
            clipped.rowStart - win.rowStart,
            clipped.rowEnd - win.rowStart + 1,
            WORKBOOK_GRID_ROW_HEIGHT,
          )
          if (width <= 0 || height <= 0) return null
          const left = sumSizes(
            props.columnWidths,
            0,
            clipped.colStart - win.colStart,
            WORKBOOK_GRID_COLUMN_WIDTH,
          )
          const top = sumSizes(
            props.rowHeights,
            0,
            clipped.rowStart - win.rowStart,
            WORKBOOK_GRID_ROW_HEIGHT,
          )
          const anchor = anchorByCoord.get(`${merge.rowStart}:${merge.colStart}`)
            ?? byCoord.get(`${merge.rowStart}:${merge.colStart}`)
          return h(
            'div',
            {
              key: `merge-${idx}`,
              class: 'merged-cell',
              'data-cell': `${merge.rowStart}:${merge.colStart}`,
              'data-merged-cell': 'true',
              style: {
                ...basicCellStyle(anchor?.format),
                top: `${top}px`,
                left: `${left}px`,
                width: `${width}px`,
                height: `${height}px`,
              },
            },
            formulaViewText(anchor, showFormulas.value),
          )
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)

      const outlines = activeRanges
        .map((range, index) => {
          const clipped: CellRange = {
            rowStart: Math.max(win.rowStart, range.rowStart),
            rowEnd: Math.min(win.rowEnd, range.rowEnd),
            colStart: Math.max(win.colStart, range.colStart),
            colEnd: Math.min(win.colEnd, range.colEnd),
          }
          if (clipped.rowStart > clipped.rowEnd || clipped.colStart > clipped.colEnd) return null
          const width = sumSizes(
            props.columnWidths,
            clipped.colStart - win.colStart,
            clipped.colEnd - win.colStart + 1,
            WORKBOOK_GRID_COLUMN_WIDTH,
          )
          const height = sumSizes(
            props.rowHeights,
            clipped.rowStart - win.rowStart,
            clipped.rowEnd - win.rowStart + 1,
            WORKBOOK_GRID_ROW_HEIGHT,
          )
          if (width <= 0 || height <= 0) return null
          const left = sumSizes(
            props.columnWidths,
            0,
            clipped.colStart - win.colStart,
            WORKBOOK_GRID_COLUMN_WIDTH,
          )
          const top = sumSizes(
            props.rowHeights,
            0,
            clipped.rowStart - win.rowStart,
            WORKBOOK_GRID_ROW_HEIGHT,
          )
          const cls = [
            'selection-outline',
            Boolean(picked) && 'formula-reference-outline',
            clipped.rowStart === range.rowStart && 'selection-outline-top',
            clipped.rowEnd === range.rowEnd && 'selection-outline-bottom',
            clipped.colStart === range.colStart && 'selection-outline-left',
            clipped.colEnd === range.colEnd && 'selection-outline-right',
          ].filter(Boolean).join(' ')
          return h('div', {
            key: `sel-${index}`,
            'aria-hidden': 'true',
            class: cls,
            style: {
              '--selection-left': `${left}px`,
              '--selection-top': `${top}px`,
              '--selection-width': `${width}px`,
              '--selection-height': `${height}px`,
            },
          })
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)

      return h(Fragment, null, [
        h('table', { class: 'spreadsheet-grid' }, [
          h('colgroup', null, cols),
          h('tbody', null, rows),
        ]),
        ...mergedNodes,
        ...outlines,
      ])
    }
  },
})
