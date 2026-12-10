import { useAtomValue } from '@einfach/vue'
import { viewportShowHeadingsAtom } from '@einfach-excel/spreadsheet-ui-core'
import { computed, type ComputedRef } from 'vue'
import { headerDimension, useWorkbookUiOptions } from '../providers/ui-options'
import { WORKBOOK_GRID_ROW_HEADER_WIDTH, WORKBOOK_GRID_ROW_HEIGHT } from './workbook-grid-config'

export interface GridGutter {
  readonly gutter: number
  readonly heading: number
}

const SHOWN: GridGutter = {
  gutter: WORKBOOK_GRID_ROW_HEADER_WIDTH,
  heading: WORKBOOK_GRID_ROW_HEIGHT,
}
const HIDDEN: GridGutter = { gutter: 0, heading: 0 }

/** Resolves row-header width (gutter) and column-header height (heading) for the active mount. */
export function useGridGutter(): ComputedRef<GridGutter> {
  const shown = useAtomValue(viewportShowHeadingsAtom)
  const ui = useWorkbookUiOptions()
  return computed<GridGutter>(() => (
    shown.value
      ? {
          gutter: headerDimension(ui.value.rowHeaderWidth, SHOWN.gutter),
          heading: headerDimension(ui.value.columnHeaderHeight, SHOWN.heading),
        }
      : HIDDEN
  ))
}

/** Reads the active gutter dimensions from the grid frame dataset for non-Vue canvas viewport math. */
export function gridGutterOf(frame: HTMLElement | null): GridGutter {
  if (!frame?.dataset.gutter) return SHOWN
  return { gutter: Number(frame.dataset.gutter), heading: Number(frame.dataset.heading) }
}
