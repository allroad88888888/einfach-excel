import type { AtomState } from '@einfach/core'
import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeCellInputTextAtom,
  activeCellLockedAtom,
  cancelEditingAtom,
  commitCellEditingAtom,
  editingCommitLifecycleAtom,
  editingDraftAtom,
  editingSessionAtom,
  insertEditingLineBreakAtom,
  reconcileCellEditingAtom,
  startCellEditingFromProjectionAtom,
  updateFormulaDraftAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, type ComputedRef, type ShallowRef } from 'vue'

export interface WorkbookEditingComposable {
  readonly session: Readonly<ShallowRef<AtomState<typeof editingSessionAtom>>>
  readonly draft: Readonly<ShallowRef<string>>
  readonly lifecycle: Readonly<ShallowRef<AtomState<typeof editingCommitLifecycleAtom>>>
  readonly activeCellText: Readonly<ShallowRef<string | undefined>>
  readonly activeCellLocked: Readonly<ShallowRef<boolean>>
  readonly isEditing: ComputedRef<boolean>
  readonly startEditing: ReturnType<typeof useSetAtom<typeof startCellEditingFromProjectionAtom>>
  readonly updateDraft: ReturnType<typeof useSetAtom<typeof updateFormulaDraftAtom>>
  readonly commitEditing: ReturnType<typeof useSetAtom<typeof commitCellEditingAtom>>
  readonly cancelEditing: ReturnType<typeof useSetAtom<typeof cancelEditingAtom>>
  readonly reconcileEditing: ReturnType<typeof useSetAtom<typeof reconcileCellEditingAtom>>
  readonly insertLineBreak: ReturnType<typeof useSetAtom<typeof insertEditingLineBreakAtom>>
}

/** Exposes reactive editing session state and commands backed by UI Core atoms. */
export function useWorkbookEditing(): WorkbookEditingComposable {
  const session = useAtomValue(editingSessionAtom)
  return {
    session,
    draft: useAtomValue(editingDraftAtom),
    lifecycle: useAtomValue(editingCommitLifecycleAtom),
    activeCellText: useAtomValue(activeCellInputTextAtom),
    activeCellLocked: useAtomValue(activeCellLockedAtom),
    isEditing: computed(() => session.value.source !== null),
    startEditing: useSetAtom(startCellEditingFromProjectionAtom),
    updateDraft: useSetAtom(updateFormulaDraftAtom),
    commitEditing: useSetAtom(commitCellEditingAtom),
    cancelEditing: useSetAtom(cancelEditingAtom),
    reconcileEditing: useSetAtom(reconcileCellEditingAtom),
    insertLineBreak: useSetAtom(insertEditingLineBreakAtom),
  }
}
