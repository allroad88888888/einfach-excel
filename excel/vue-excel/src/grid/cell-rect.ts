import type { AtomState, Store } from '@einfach/core'
import {
  activeWorkbookSheetAtom,
  getViewportRangeRectangle,
  mergeRangeAt,
  projectedFreezeAtom,
  projectionSnapshotAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkbookCellRect } from '../providers/host-events'
import { gridGutterOf } from './grid-gutter'
import { gridZoomOf } from './grid-zoom'

export interface ComputeCellRectParams {
  readonly scrollEl: HTMLElement | null
  readonly sheetId: string
  readonly rowCount: number
  readonly colCount: number
  readonly row: number
  readonly col: number
  readonly range?: CellRange
  readonly metrics: AtomState<typeof viewportMetricsAtom>
  readonly sizeOverrides: AtomState<typeof viewportGeometrySizesAtom>
  readonly frozenRows: number
  readonly frozenCols: number
  readonly gutter: number
  readonly heading: number
}

/** Computes viewport-relative client rectangle for a cell or merged range. */
export function computeCellClientRect(params: ComputeCellRectParams): WorkbookCellRect | null {
  const {
    scrollEl,
    sheetId,
    rowCount,
    colCount,
    row,
    col,
    range,
    metrics,
    sizeOverrides,
    frozenRows,
    frozenCols,
    gutter,
    heading,
  } = params
  const target: CellRange = range ?? {
    rowStart: row,
    rowEnd: row,
    colStart: col,
    colEnd: col,
  }
  if (
    !scrollEl
    || target.rowStart < 0
    || target.colStart < 0
    || target.rowEnd >= rowCount
    || target.colEnd >= colCount
    || target.rowStart > target.rowEnd
    || target.colStart > target.colEnd
  ) {
    return null
  }
  const rect = getViewportRangeRectangle(
    { ...metrics, sheetId, rowCount, colCount },
    sizeOverrides,
    target,
  )
  const bounds = scrollEl.getBoundingClientRect()
  const zoom = gridZoomOf(scrollEl)
  const frozenRow = target.rowStart < frozenRows
  const frozenCol = target.colStart < frozenCols
  const localLeft = gutter + rect.left - (frozenCol ? 0 : scrollEl.scrollLeft)
  const localTop = heading + rect.top - (frozenRow ? 0 : scrollEl.scrollTop)
  return {
    left: bounds.left + localLeft * zoom,
    top: bounds.top + localTop * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  }
}

/** Public helper for hosts to anchor custom Vue overlays (pickers, popovers, tooltips) to any cell. */
export function getWorkbookCellRect(
  scrollEl: HTMLElement | null,
  store: Store,
  row: number,
  col: number,
  gutter?: number,
  heading?: number,
): WorkbookCellRect | null {
  const sheet = store.getter(activeWorkbookSheetAtom)
  if (!sheet) return null
  const metrics = store.getter(viewportMetricsAtom)
  const sizeOverrides = store.getter(viewportGeometrySizesAtom)
  const freeze = store.getter(projectedFreezeAtom)
  const result = store.getter(projectionSnapshotAtom).result
  const mergedRange = result?.kind === 'visible-window' && result.sheetId === sheet.id
    ? mergeRangeAt(result.mergedRanges ?? [], { row, col })
    : undefined
  const frameGutter = gutter === undefined || heading === undefined
    ? gridGutterOf(scrollEl?.querySelector<HTMLElement>('.sheet-grid-frame') ?? null)
    : null
  return computeCellClientRect({
    scrollEl,
    sheetId: sheet.id,
    rowCount: sheet.rowCount,
    colCount: sheet.colCount,
    row: mergedRange?.rowStart ?? row,
    col: mergedRange?.colStart ?? col,
    range: mergedRange,
    metrics,
    sizeOverrides,
    frozenRows: freeze?.sheetId === sheet.id ? freeze.rows : 0,
    frozenCols: freeze?.sheetId === sheet.id ? freeze.cols : 0,
    gutter: gutter ?? frameGutter!.gutter,
    heading: heading ?? frameGutter!.heading,
  })
}
