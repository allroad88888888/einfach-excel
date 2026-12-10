import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  DEFAULT_MAX_PROJECTION_CELLS,
  projectionSnapshotAtom,
  publishedGeometryCurrentAtom,
  resetProjectionAtom,
  runVisibleProjectionAtom,
  viewVisibleProjection,
  viewportMetricsAtom,
  type CellRange,
  type DisplayCell,
  type ProjectionStatus,
  type SpreadsheetError,
  type VisibleProjectionResult,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue'

export interface UseWorkbookViewportOptions {
  readonly sheetId: string
  readonly window: CellRange
  readonly rowCount: number
  readonly colCount: number
  readonly maxCells?: number
}

export interface WorkbookViewport {
  readonly window: CellRange
  readonly cells: ReadonlyArray<VisibleProjectionResult['cells'][number]>
  readonly mergedRanges?: readonly CellRange[]
  readonly mergeAnchors?: readonly DisplayCell[]
  readonly hasResult: boolean
  readonly retained: boolean
  readonly status: ProjectionStatus
  readonly error: SpreadsheetError | undefined
  readonly truncated: boolean | undefined
  refresh(): Promise<void>
}

export interface WorkbookViewportComposable {
  readonly state: ComputedRef<WorkbookViewport>
  readonly window: ComputedRef<CellRange>
  readonly cells: ComputedRef<ReadonlyArray<VisibleProjectionResult['cells'][number]>>
  readonly mergedRanges: ComputedRef<readonly CellRange[] | undefined>
  readonly mergeAnchors: ComputedRef<readonly DisplayCell[] | undefined>
  readonly hasResult: ComputedRef<boolean>
  readonly retained: ComputedRef<boolean>
  readonly status: ComputedRef<ProjectionStatus>
  readonly error: ComputedRef<SpreadsheetError | undefined>
  readonly truncated: ComputedRef<boolean | undefined>
  refresh(): Promise<void>
}

function normalizeCount(value: number): number {
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function normalizeIndex(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function normalizeMaxCells(value: number | undefined): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) {
    return DEFAULT_MAX_PROJECTION_CELLS
  }
  return Math.min(value, DEFAULT_MAX_PROJECTION_CELLS)
}

function clampWindow(
  input: CellRange,
  rowCount: number,
  colCount: number,
  maxCells: number,
): CellRange {
  if (rowCount === 0 || colCount === 0 || input.rowEnd < input.rowStart || input.colEnd < input.colStart) {
    return { rowStart: 0, rowEnd: -1, colStart: 0, colEnd: -1 }
  }
  const requestedRows = Math.max(1, normalizeIndex(input.rowEnd) - normalizeIndex(input.rowStart) + 1)
  const requestedCols = Math.max(1, normalizeIndex(input.colEnd) - normalizeIndex(input.colStart) + 1)
  const rowSpan = Math.min(rowCount, requestedRows, maxCells)
  const colSpan = Math.min(colCount, requestedCols, Math.max(1, Math.floor(maxCells / rowSpan)))
  const rowStart = clamp(normalizeIndex(input.rowStart), 0, rowCount - rowSpan)
  const colStart = clamp(normalizeIndex(input.colStart), 0, colCount - colSpan)
  return {
    rowStart,
    rowEnd: rowStart + rowSpan - 1,
    colStart,
    colEnd: colStart + colSpan - 1,
  }
}

/** Projects a reactive visible window from the nearest UI-core workbook store. */
export function useWorkbookViewport(
  optionsSource: MaybeRefOrGetter<UseWorkbookViewportOptions>,
): WorkbookViewportComposable {
  const snapshot = useAtomValue(projectionSnapshotAtom)
  const geometryCurrent = useAtomValue(publishedGeometryCurrentAtom)
  const metrics = useAtomValue(viewportMetricsAtom)
  const resetProjection = useSetAtom(resetProjectionAtom)
  const runVisibleProjection = useSetAtom(runVisibleProjectionAtom)

  const projectionViewport = computed(() => ({
    height: metrics.value.viewportHeight,
    width: metrics.value.viewportWidth,
    rowHeight: metrics.value.rowHeight,
    colWidth: metrics.value.colWidth,
  }))

  const normalized = computed(() => {
    const options = toValue(optionsSource)
    const rowCount = normalizeCount(options.rowCount)
    const colCount = normalizeCount(options.colCount)
    const maxCells = normalizeMaxCells(options.maxCells)
    const requestedWindow = clampWindow(options.window, rowCount, colCount, maxCells)
    return { sheetId: options.sheetId, maxCells, requestedWindow }
  })

  watch(
    () => {
      const { sheetId, maxCells, requestedWindow } = normalized.value
      const vp = projectionViewport.value
      return [
        sheetId,
        requestedWindow.rowStart,
        requestedWindow.rowEnd,
        requestedWindow.colStart,
        requestedWindow.colEnd,
        maxCells,
        vp.height,
        vp.width,
        vp.rowHeight,
        vp.colWidth,
      ] as const
    },
    ([sheetId, rowStart, rowEnd, colStart, colEnd, maxCells, height, width, rowHeight, colWidth]) => {
      if (rowEnd < rowStart || colEnd < colStart) {
        resetProjection()
        return
      }
      void runVisibleProjection({
        sheetId,
        window: { rowStart, rowEnd, colStart, colEnd },
        viewport: { height, width, rowHeight, colWidth },
        reason: 'viewport',
        retainResult: true,
        maxCells,
        browsing: true,
      })
    },
    { immediate: true },
  )

  const refresh = async (): Promise<void> => {
    const { sheetId, maxCells, requestedWindow } = normalized.value
    const { rowStart, rowEnd, colStart, colEnd } = requestedWindow
    if (rowEnd < rowStart || colEnd < colStart) return
    const outcome = await runVisibleProjection({
      sheetId,
      window: { rowStart, rowEnd, colStart, colEnd },
      viewport: projectionViewport.value,
      reason: 'viewport',
      retainResult: true,
      maxCells,
    })
    if (outcome.status === 'failed') throw new Error(outcome.error)
    if (outcome.status === 'superseded') throw new Error('Projection refresh was superseded.')
  }

  const state = computed<WorkbookViewport>(() => {
    const { sheetId, maxCells, requestedWindow } = normalized.value
    const { result, current, retained } = viewVisibleProjection(snapshot.value, {
      sheetId,
      window: requestedWindow,
      viewport: projectionViewport.value,
      maxCells,
      geometryCurrent: geometryCurrent.value,
    })
    return {
      window: result?.window ?? requestedWindow,
      cells: result?.cells ?? [],
      mergedRanges: result?.mergedRanges,
      mergeAnchors: result?.mergeAnchors,
      hasResult: result !== undefined,
      retained,
      status: current ? snapshot.value.status : 'idle',
      error: current ? snapshot.value.error : undefined,
      truncated: result?.truncated,
      refresh,
    }
  })

  return {
    state,
    window: computed(() => state.value.window),
    cells: computed(() => state.value.cells),
    mergedRanges: computed(() => state.value.mergedRanges),
    mergeAnchors: computed(() => state.value.mergeAnchors),
    hasResult: computed(() => state.value.hasResult),
    retained: computed(() => state.value.retained),
    status: computed(() => state.value.status),
    error: computed(() => state.value.error),
    truncated: computed(() => state.value.truncated),
    refresh,
  }
}
