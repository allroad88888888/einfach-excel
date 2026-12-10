import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  getBufferedProjectionWindow,
  initializeViewportMetricsAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, watch, type ComputedRef } from 'vue'
import { workbookViewportMetrics } from './workbook-grid-config'

/** Initializes viewport metrics from the active workbook sheet and returns the buffered window. */
export function useGridWindow(): ComputedRef<CellRange> {
  const activeSheet = useAtomValue(activeWorkbookSheetAtom)
  const metrics = useAtomValue(viewportMetricsAtom)
  const sizes = useAtomValue(viewportGeometrySizesAtom)
  const setViewportMetrics = useSetAtom(initializeViewportMetricsAtom)

  watch(
    () => {
      const sheet = activeSheet.value
      return [sheet?.id, sheet?.rowCount, sheet?.colCount, sheet?.defaults] as const
    },
    ([sheetId, rowCount, colCount, defaults]) => {
      if (sheetId === undefined || rowCount === undefined || colCount === undefined) return
      setViewportMetrics(workbookViewportMetrics(rowCount, colCount, sheetId, defaults))
    },
    { immediate: true, flush: 'sync' },
  )

  return computed<CellRange>(() => {
    const sheetId = activeSheet.value?.id
    return getBufferedProjectionWindow(
      metrics.value,
      sheetId ? sizes.value.rowHeightsBySheet[sheetId] : undefined,
      sheetId ? sizes.value.colWidthsBySheet[sheetId] : undefined,
    )
  })
}
