import { canvasCellAt } from '@einfach-excel/canvas-cells'
import {
  getAxisStartIndexAtOffset,
  type CellCoord,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import { elementFromRootPoint, eventTargetElement } from '../dom/shadow-dom'

export interface WorkbookViewportPoint {
  readonly clientX: number
  readonly clientY: number
  readonly bounds: Pick<DOMRect, 'top' | 'left'>
  readonly scrollTop: number
  readonly scrollLeft: number
  readonly rowHeight: number
  readonly colWidth: number
  readonly colWidths?: Record<string, number>
  readonly rowHeaderWidth: number
  readonly columnHeaderHeight?: number
  readonly rowCount: number
  readonly colCount: number
  readonly rowHeights?: Record<string, number>
  readonly frozenHeight?: number
  readonly frozenWidth?: number
  readonly zoom?: number
}

/** Resolves a pointer or mouse event to the workbook cell rendered beneath it (Shadow-DOM-safe). */
export function workbookCellAt(
  event: PointerEvent | MouseEvent,
  rootNode?: Node | null,
): CellCoord | null {
  const target = eventTargetElement(event)
  const anchor = rootNode ?? (event.currentTarget instanceof Node ? event.currentTarget : target)
  return workbookCellAtElement(target, event.clientX, event.clientY)
    ?? workbookCellAtPoint(event.clientX, event.clientY, anchor)
}

export function workbookCellAtElement(
  target: Element | null,
  clientX: number,
  clientY: number,
): CellCoord | null {
  return cellCoordinate(target?.closest<HTMLElement>('[data-cell]'))
    ?? canvasCellAt(target, clientX, clientY)
}

/** Resolves viewport coordinates via the node's own ShadowRoot or Document. */
export function workbookCellAtPoint(
  clientX: number,
  clientY: number,
  rootNode?: Node | null,
): CellCoord | null {
  const target = elementFromRootPoint(rootNode, clientX, clientY)
  return canvasCellAt(target, clientX, clientY)
    ?? cellCoordinate(target?.closest<HTMLElement>('[data-cell]'))
}

/** Resolves coordinates mathematically during captured drags even over headings or outside cells. */
export function workbookCellAtViewportPoint(input: WorkbookViewportPoint): CellCoord | null {
  const zoom = input.zoom ?? 1
  const x = Math.max(0, (input.clientX - input.bounds.left) / zoom - input.rowHeaderWidth)
  const y = Math.max(
    0,
    (input.clientY - input.bounds.top) / zoom - (input.columnHeaderHeight ?? input.rowHeight),
  )
  const contentX = x + (x < (input.frozenWidth ?? 0) ? 0 : input.scrollLeft)
  const contentY = y + (y < (input.frozenHeight ?? 0) ? 0 : input.scrollTop)
  if (contentX < 0 || contentY < 0) return null

  const row = getAxisStartIndexAtOffset(
    contentY,
    input.rowCount,
    input.rowHeight,
    input.rowHeights,
  )
  const col = getAxisStartIndexAtOffset(contentX, input.colCount, input.colWidth, input.colWidths)
  return row < input.rowCount && col < input.colCount ? { row, col } : null
}

/** True when coord lies inside at least one of the given cell ranges. */
export function isCoordInRanges(coord: CellCoord, ranges: readonly CellRange[]): boolean {
  return ranges.some((range) =>
    coord.row >= range.rowStart
    && coord.row <= range.rowEnd
    && coord.col >= range.colStart
    && coord.col <= range.colEnd,
  )
}

function cellCoordinate(cell: HTMLElement | null | undefined): CellCoord | null {
  const [row, col] = cell?.dataset.cell?.split(':').map(Number) ?? []
  return Number.isInteger(row) && Number.isInteger(col) ? { row, col } : null
}
