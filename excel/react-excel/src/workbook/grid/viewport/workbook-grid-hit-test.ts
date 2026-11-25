import { canvasCellAt } from '@einfach-excel/canvas-cells'
import {
  getAxisStartIndexAtOffset,
  type CellCoord,
} from '@einfach-excel/spreadsheet-ui-core'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'

interface WorkbookViewportPoint {
  readonly clientX: number
  readonly clientY: number
  readonly bounds: Pick<DOMRect, 'top' | 'left'>
  readonly scrollTop: number
  readonly scrollLeft: number
  readonly rowHeight: number
  readonly colWidth: number
  readonly colWidths?: Record<string, number>
  readonly rowHeaderWidth: number
  /** 列标栏高；缺省与默认行高相同。隐藏行列标题时为 0。 */
  readonly columnHeaderHeight?: number
  readonly rowCount: number
  readonly colCount: number
  readonly rowHeights?: Record<string, number>
  readonly frozenHeight?: number
  readonly frozenWidth?: number
  /** 网格缩放比例；指针坐标是屏幕像素，要先换回网格内的逻辑像素。 */
  readonly zoom?: number
}

/** Resolves a pointer location to the workbook cell rendered beneath it. */
export function workbookCellAt(
  event: ReactPointerEvent<HTMLElement> | ReactMouseEvent<HTMLElement>,
): CellCoord | null {
  const target = event.target instanceof Element ? event.target : null
  return workbookCellAtElement(target, event.clientX, event.clientY) ??
    workbookCellAtPoint(event.clientX, event.clientY)
}

export function workbookCellAtElement(target: Element | null, clientX: number, clientY: number) {
  return cellCoordinate(target?.closest<HTMLElement>('[data-cell]')) ??
    canvasCellAt(target, clientX, clientY)
}

/** Resolves viewport coordinates after the grid has moved beneath a captured pointer. */
export function workbookCellAtPoint(clientX: number, clientY: number): CellCoord | null {
  const target = document.elementFromPoint?.(clientX, clientY)
  return canvasCellAt(target, clientX, clientY) ??
    cellCoordinate(target?.closest<HTMLElement>('[data-cell]'))
}

/** Captured drags clamp headings to the nearest cell while projection DOM is non-interactive. */
export function workbookCellAtViewportPoint(input: WorkbookViewportPoint): CellCoord | null {
  // 指针可以停在表头内；仍按当前滚动位置扩选，不能把负值误判为冻结区而丢弃。
  const zoom = input.zoom ?? 1
  const x = Math.max(0, (input.clientX - input.bounds.left) / zoom - input.rowHeaderWidth)
  const y = Math.max(0,
    (input.clientY - input.bounds.top) / zoom - (input.columnHeaderHeight ?? input.rowHeight))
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

function cellCoordinate(cell: HTMLElement | null | undefined): CellCoord | null {
  const [row, col] = cell?.dataset.cell?.split(':').map(Number) ?? []

  return Number.isInteger(row) && Number.isInteger(col) ? { row, col } : null
}
