import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  groupedSheetIdsAtom,
  isSheetGroupActiveAtom,
  readOnlySheetIdsAtom,
  runWorkbookSheetCommandAtom,
  sheetTabsAtom,
  switchAdjacentSheetAtom,
  visibleSheets,
  workbookDocumentAtom,
  type SheetTabsState,
  type WorkbookDocument,
  type WorkbookDocumentSheet,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, type ComputedRef, type ShallowRef } from 'vue'

export interface WorkbookSheetTabsComposable {
  readonly document: Readonly<ShallowRef<WorkbookDocument>>
  readonly activeSheet: Readonly<ShallowRef<WorkbookDocumentSheet | null>>
  readonly visible: ComputedRef<readonly WorkbookDocumentSheet[]>
  readonly tabsState: Readonly<ShallowRef<SheetTabsState>>
  readonly groupedSheetIds: Readonly<ShallowRef<readonly string[]>>
  readonly isGroupActive: Readonly<ShallowRef<boolean>>
  readonly readOnlySheetIds: Readonly<ShallowRef<ReadonlySet<string>>>
  readonly runSheetCommand: ReturnType<typeof useSetAtom<typeof runWorkbookSheetCommandAtom>>
  readonly switchAdjacentSheet: ReturnType<typeof useSetAtom<typeof switchAdjacentSheetAtom>>
}

/** Exposes reactive worksheet tab state and workbook sheet commands. */
export function useWorkbookSheetTabs(): WorkbookSheetTabsComposable {
  const document = useAtomValue(workbookDocumentAtom)
  return {
    document,
    activeSheet: useAtomValue(activeWorkbookSheetAtom),
    visible: computed(() => visibleSheets(document.value.sheets)),
    tabsState: useAtomValue(sheetTabsAtom),
    groupedSheetIds: useAtomValue(groupedSheetIdsAtom),
    isGroupActive: useAtomValue(isSheetGroupActiveAtom),
    readOnlySheetIds: useAtomValue(readOnlySheetIdsAtom),
    runSheetCommand: useSetAtom(runWorkbookSheetCommandAtom),
    switchAdjacentSheet: useSetAtom(switchAdjacentSheetAtom),
  }
}
