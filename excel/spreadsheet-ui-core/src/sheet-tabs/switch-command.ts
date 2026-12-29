import type { Getter, Setter } from '@einfach/core'
import { editingDraftAtom, editingSessionAtom } from '../editing/session-atoms'
import { activeEditingCommitTicketAtom } from '../editing/commit-state'
import { formulaReferenceSessionBackingAtom } from '../formula-reference/state'
import type { FormulaReferenceSession } from '../formula-reference/types'
import type { RustWorkbookConnection } from '../rust-workbook/commands'
import { rustWorkbookConnectionAtom } from '../runtime/workbook-connection'
import {
  activeWorkbookSheetAtom,
  workbookDocumentAtom,
  type WorkbookDocumentSheet,
} from '../runtime/workbook-document'
import { activateWorkbookSheetAtom } from '../runtime/activate-workbook-sheet'
import { selectionSnapshotAtom } from '../selection'
import { applySheetTabSwitch, type SheetTabSelectMode } from '../sheet-management/grouping'
import { sheetTabsAtom } from './state'
import { evaluateSheetSwitchGuard, resolveNextActiveSheetId } from './switch-guard'

export interface SheetSwitchCommandOptions {
  readonly mode?: SheetTabSelectMode
  readonly switchSource?: 'tab' | 'keyboard'
}

/** Guarded cross-sheet switch during formula reference picking. */
export async function switchFormulaReferenceSheet(
  get: Getter,
  set: Setter,
  connection: RustWorkbookConnection,
  active: WorkbookDocumentSheet,
  target: WorkbookDocumentSheet,
  reference: FormulaReferenceSession,
  options: SheetSwitchCommandOptions,
): Promise<boolean> {
  if (target.id === active.id) return true
  if (target.hidden || !get(editingSessionAtom).source) return false
  const decision = evaluateSheetSwitchGuard(get, set, {
    fromSheetId: active.id,
    toSheetId: target.id,
    source: options.switchSource ?? 'tab',
    mode: options.mode ?? 'single',
    reference: true,
  })
  if (decision.status === 'cancel') return false
  if (decision.status === 'pending' && !(await decision.completion)) return false
  const latestEditing = get(editingSessionAtom)
  if (
    get(rustWorkbookConnectionAtom) !== connection ||
    get(activeWorkbookSheetAtom)?.id !== active.id ||
    get(formulaReferenceSessionBackingAtom) !== reference ||
    !latestEditing.source ||
    get(activeEditingCommitTicketAtom) !== null ||
    get(sheetTabsAtom).mutation !== null
  )
    return false
  const latestTarget = get(workbookDocumentAtom).sheets.find(
    (sheet) => sheet.id === target.id && !sheet.hidden,
  )
  if (!latestTarget) return false
  // 格内输入在另一张表上没有对应位置；共用公式栏继续编辑同一份草稿。
  set(editingDraftAtom, { draft: latestEditing.draft, source: 'formula-bar' })
  set(activateWorkbookSheetAtom, latestTarget, { reference: true })
  set(formulaReferenceSessionBackingAtom, {
    ...reference,
    sheetId: latestTarget.id,
    anchorCell: get(selectionSnapshotAtom).activeCell,
    pickAnchor: null,
    pickFocus: null,
    dragging: false,
  })
  set(sheetTabsAtom, {
    ...get(sheetTabsAtom),
    rename: null,
    error: null,
    deleteConfirmation: null,
  })
  return true
}

/** Guarded standard sheet-tab switch with synchronous fast path. */
export async function switchWorkbookTabSheet(
  get: Getter,
  set: Setter,
  connection: RustWorkbookConnection,
  active: WorkbookDocumentSheet,
  target: WorkbookDocumentSheet,
  options: SheetSwitchCommandOptions,
): Promise<boolean> {
  if (target.hidden) return false
  const mode = options.mode ?? 'single'
  const toSheetId = resolveNextActiveSheetId(get, active.id, target.id, mode)
  if (toSheetId !== null) {
    const decision = evaluateSheetSwitchGuard(get, set, {
      fromSheetId: active.id,
      toSheetId,
      source: options.switchSource ?? 'tab',
      mode,
    })
    if (decision.status === 'cancel') return false
    if (decision.status === 'pending' && !(await decision.completion)) return false
    if (
      get(rustWorkbookConnectionAtom) !== connection ||
      get(activeWorkbookSheetAtom)?.id !== active.id ||
      get(editingSessionAtom).source !== null ||
      get(activeEditingCommitTicketAtom) !== null ||
      get(sheetTabsAtom).mutation !== null
    )
      return false
    const latest = get(workbookDocumentAtom).sheets.find(
      (sheet) => sheet.id === target.id && !sheet.hidden,
    )
    return latest ? applySheetTabSwitch(get, set, latest, mode) : false
  }
  // 同表的临时引用浏览也需回到普通视图；支持普通切换、Ctrl/Cmd 切换分组与 Shift 连续分组。
  return applySheetTabSwitch(get, set, target, mode)
}
