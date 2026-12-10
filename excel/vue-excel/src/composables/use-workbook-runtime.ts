import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  configureHostControlsAtom,
  hostControlsAtom,
  spreadsheetRuntimeAtom,
  workbookDocumentAtom,
  workbookReplacementErrorAtom,
  type ConfigureHostControlsResult,
  type HostControls,
  type HostCommandError,
  type SpreadsheetRuntimeState,
  type WorkbookDocument,
  type WorkbookDocumentSheet,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, type ComputedRef, type ShallowRef } from 'vue'

export interface WorkbookRuntimeComposable {
  readonly state: Readonly<ShallowRef<SpreadsheetRuntimeState>>
  readonly isReady: ComputedRef<boolean>
  readonly isLoading: ComputedRef<boolean>
  readonly isError: ComputedRef<boolean>
  readonly document: Readonly<ShallowRef<WorkbookDocument>>
  readonly activeSheet: Readonly<ShallowRef<WorkbookDocumentSheet | null>>
  readonly hostControls: Readonly<ShallowRef<HostControls>>
  readonly replacementError: Readonly<ShallowRef<HostCommandError | null>>
  configureHostControls(input: Partial<HostControls>): Promise<ConfigureHostControlsResult>
}

/** Exposes reactive runtime lifecycle, document metadata, and host controls for the active store. */
export function useWorkbookRuntime(): WorkbookRuntimeComposable {
  const state = useAtomValue(spreadsheetRuntimeAtom)
  const document = useAtomValue(workbookDocumentAtom)
  const activeSheet = useAtomValue(activeWorkbookSheetAtom)
  const hostControls = useAtomValue(hostControlsAtom)
  const replacementError = useAtomValue(workbookReplacementErrorAtom)
  const configureHostControls = useSetAtom(configureHostControlsAtom)

  return {
    state,
    isReady: computed(() => state.value.status === 'ready'),
    isLoading: computed(() => state.value.status === 'loading'),
    isError: computed(() => state.value.status === 'error'),
    document,
    activeSheet,
    hostControls,
    replacementError,
    configureHostControls,
  }
}
