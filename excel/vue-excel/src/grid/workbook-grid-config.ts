import type { ViewportMetrics } from '@einfach-excel/spreadsheet-ui-core'

export const WORKBOOK_GRID_ROW_HEIGHT = 28
export const WORKBOOK_GRID_WINDOW_ROW_COUNT = 32
export const WORKBOOK_GRID_ROW_HEADER_WIDTH = 46
export const WORKBOOK_GRID_COLUMN_WIDTH = 120
export const WORKBOOK_GRID_WINDOW_COLUMN_COUNT = 8

/** Creates the default viewport metrics for one workbook sheet. */
export function workbookViewportMetrics(
  rowCount: number,
  colCount: number,
  sheetId?: string,
  defaults?: { readonly rowHeight?: number; readonly colWidth?: number },
): ViewportMetrics {
  return {
    ...(sheetId === undefined ? {} : { sheetId }),
    scrollTop: 0,
    scrollLeft: 0,
    viewportHeight: WORKBOOK_GRID_WINDOW_ROW_COUNT * WORKBOOK_GRID_ROW_HEIGHT,
    viewportWidth:
      Math.min(colCount, WORKBOOK_GRID_WINDOW_COLUMN_COUNT) * WORKBOOK_GRID_COLUMN_WIDTH,
    rowHeight: defaults?.rowHeight ?? WORKBOOK_GRID_ROW_HEIGHT,
    colWidth: defaults?.colWidth ?? WORKBOOK_GRID_COLUMN_WIDTH,
    rowCount,
    colCount,
    overscanRows: 0,
    overscanCols: 0,
  }
}
