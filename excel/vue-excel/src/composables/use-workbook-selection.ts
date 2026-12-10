import type { AtomState } from '@einfach/core'
import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  clearSelectionAtom,
  selectCellAtom,
  selectGridHeaderAtom,
  selectionCellCountAtom,
  selectionRangesAtom,
  selectionRegionsAtom,
  selectionSnapshotAtom,
  setSelectionAtom,
  type CellRange,
  type SelectionSnapshot,
} from '@einfach-excel/spreadsheet-ui-core'
import type { ShallowRef } from 'vue'

export interface WorkbookSelectionComposable {
  readonly selection: Readonly<ShallowRef<SelectionSnapshot>>
  readonly ranges: Readonly<ShallowRef<readonly CellRange[]>>
  readonly regions: Readonly<ShallowRef<AtomState<typeof selectionRegionsAtom>>>
  readonly cellCount: Readonly<ShallowRef<number>>
  readonly selectCell: ReturnType<typeof useSetAtom<typeof selectCellAtom>>
  readonly setSelection: ReturnType<typeof useSetAtom<typeof setSelectionAtom>>
  readonly selectHeader: ReturnType<typeof useSetAtom<typeof selectGridHeaderAtom>>
  readonly clearSelection: ReturnType<typeof useSetAtom<typeof clearSelectionAtom>>
}

/** Subscribes to active workbook selection state and selection command atoms. */
export function useWorkbookSelection(): WorkbookSelectionComposable {
  return {
    selection: useAtomValue(selectionSnapshotAtom),
    ranges: useAtomValue(selectionRangesAtom),
    regions: useAtomValue(selectionRegionsAtom),
    cellCount: useAtomValue(selectionCellCountAtom),
    selectCell: useSetAtom(selectCellAtom),
    setSelection: useSetAtom(setSelectionAtom),
    selectHeader: useSetAtom(selectGridHeaderAtom),
    clearSelection: useSetAtom(clearSelectionAtom),
  }
}
