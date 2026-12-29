import { atom, type Getter, type Setter } from '@einfach/core'
import {
  presentationHooksAtom,
  workbookHooksAtom,
  type WorkbookBeforeSheetSwitch,
  type WorkbookHooks,
} from '../host/hooks'
import type { RustWorkbookConnection } from '../rust-workbook/commands'
import { rustWorkbookConnectionAtom } from '../runtime/workbook-connection'
import { activeWorkbookSheetAtom, workbookDocumentAtom } from '../runtime/workbook-document'
import { groupedSheetIdsBackingAtom } from '../runtime/sheet-view-state'
import { activateWorkbookSheetAtom } from '../runtime/activate-workbook-sheet'
import { editingSessionAtom } from '../editing/session-atoms'
import { activeEditingCommitTicketAtom } from '../editing/commit-state'
import { rustHistoryPanelAtom } from '../history/rust-history-command'
import { systemClipboardFeedbackAtom } from '../clipboard/system-clipboard-command'
import { selectionStructureFeedbackAtom } from '../toolbar/selection-structure-state'
import { selectionMergeFeedbackAtom } from '../toolbar/selection-merge-state'
import { groupedSheetIdsAtom, type SheetTabSelectMode } from '../sheet-management/grouping'
import { visibleSheets } from '../sheet-management/visible-sheets'
import { sheetTabsAtom } from './state'

interface SheetSwitchLock {
  readonly connection: RustWorkbookConnection | null
  readonly token: symbol
}

const sheetSwitchLockBackingAtom = atom<SheetSwitchLock | null>(null)
sheetSwitchLockBackingAtom.debugLabel = 'spreadsheet.sheetTabs.switchLockBacking'

/** Per-connection in-flight guard so rapid sheet switch requests run at most once at a time. */
export const sheetSwitchPendingAtom = atom((get): boolean => {
  const lock = get(sheetSwitchLockBackingAtom)
  return lock !== null && lock.connection === get(rustWorkbookConnectionAtom)
})
sheetSwitchPendingAtom.debugLabel = 'spreadsheet.sheetTabs.switchPending'

export function hasSheetSwitchHooks(get: Getter): boolean {
  return Boolean(
    get(presentationHooksAtom).beforeSheetSwitch || get(workbookHooksAtom).beforeSheetSwitch,
  )
}

export type SheetSwitchGuardDecision =
  | { readonly status: 'allow' }
  | { readonly status: 'cancel' }
  | { readonly status: 'pending'; readonly completion: Promise<boolean> }

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function freezeSheetSwitchEvent(event: WorkbookBeforeSheetSwitch): WorkbookBeforeSheetSwitch {
  return Object.freeze({
    fromSheetId: event.fromSheetId,
    toSheetId: event.toSheetId,
    source: event.source,
    ...(event.mode !== undefined ? { mode: event.mode } : {}),
    ...(event.reference !== undefined ? { reference: event.reference } : {}),
  })
}

/** Evaluates beforeSheetSwitch synchronously when possible, deferring only on Promise returns. */
export function evaluateSheetSwitchGuard(
  get: Getter,
  set: Setter,
  event: WorkbookBeforeSheetSwitch,
): SheetSwitchGuardDecision {
  if (event.fromSheetId === event.toSheetId) return { status: 'allow' }
  const presHook = get(presentationHooksAtom).beforeSheetSwitch
  const hostHook = get(workbookHooksAtom).beforeSheetSwitch
  if (!presHook && !hostHook) return { status: 'allow' }
  if (get(sheetSwitchPendingAtom)) return { status: 'cancel' }

  const connection = get(rustWorkbookConnectionAtom)
  const fromSheetId = get(activeWorkbookSheetAtom)?.id
  const frozen = freezeSheetSwitchEvent(event)
  const token = Symbol('sheet-switch')
  const releaseLock = (): void => {
    if (get(sheetSwitchLockBackingAtom)?.token === token) {
      set(sheetSwitchLockBackingAtom, null)
    }
  }
  const isStillValid = (): boolean =>
    get(rustWorkbookConnectionAtom) === connection &&
    get(activeWorkbookSheetAtom)?.id === fromSheetId &&
    get(workbookDocumentAtom).sheets.some(
      (sheet) => sheet.id === event.toSheetId && !sheet.hidden,
    )

  const finishAsync = (
    firstResult: PromiseLike<boolean | void>,
    nextHook?: WorkbookHooks['beforeSheetSwitch'],
  ): SheetSwitchGuardDecision => {
    const completion = (async (): Promise<boolean> => {
      try {
        if ((await firstResult) === false) return false
        if (nextHook && (await nextHook(frozen)) === false) return false
        return isStillValid()
      } catch {
        return false
      } finally {
        releaseLock()
      }
    })()
    return { status: 'pending', completion }
  }

  let handedOff = false
  set(sheetSwitchLockBackingAtom, { connection, token })
  try {
    if (presHook) {
      const presResult = presHook(frozen)
      if (isPromiseLike<boolean | void>(presResult)) {
        handedOff = true
        return finishAsync(presResult, hostHook)
      }
      if (presResult === false) return { status: 'cancel' }
    }
    if (hostHook) {
      const hostResult = hostHook(frozen)
      if (isPromiseLike<boolean | void>(hostResult)) {
        handedOff = true
        return finishAsync(hostResult)
      }
      if (hostResult === false) return { status: 'cancel' }
    }
    return isStillValid() ? { status: 'allow' } : { status: 'cancel' }
  } catch {
    return { status: 'cancel' }
  } finally {
    if (!handedOff) releaseLock()
  }
}

export async function guardSheetSwitch(
  get: Getter,
  set: Setter,
  event: WorkbookBeforeSheetSwitch,
): Promise<boolean> {
  const decision = evaluateSheetSwitchGuard(get, set, event)
  if (decision.status === 'allow') return true
  if (decision.status === 'cancel') return false
  return decision.completion
}

/** Resolves the next active sheet id for a sheet-tab switch, or null if active stays unchanged. */
export function resolveNextActiveSheetId(
  get: Getter,
  activeId: string,
  targetId: string,
  mode: SheetTabSelectMode,
): string | null {
  if (mode === 'single') return targetId !== activeId ? targetId : null
  if (mode === 'toggle' && targetId === activeId) {
    const grouped = get(groupedSheetIdsAtom)
    if (grouped.includes(targetId) && grouped.length > 1) {
      const next = grouped.filter((id) => id !== targetId)
      const promoted = visibleSheets(get(workbookDocumentAtom).sheets).find(
        (sheet) => sheet.id === next[0],
      )
      if (promoted && promoted.id !== activeId) return promoted.id
    }
  }
  return null
}

export interface SwitchWorkbookSheetInput {
  readonly sheetId: string
  readonly source?: WorkbookBeforeSheetSwitch['source']
  readonly bypassGuard?: boolean
}

function canSwitchWorkbookSheet(get: Getter): boolean {
  return Boolean(
    get(rustWorkbookConnectionAtom) &&
      get(activeWorkbookSheetAtom) &&
      !get(editingSessionAtom).source &&
      !get(activeEditingCommitTicketAtom) &&
      !get(sheetTabsAtom).mutation &&
      !get(systemClipboardFeedbackAtom).busy &&
      !get(rustHistoryPanelAtom).busy &&
      !get(selectionStructureFeedbackAtom).busy &&
      !get(selectionMergeFeedbackAtom).busy,
  )
}

/** Guarded workbook sheet switch command for programmatic/host sheet switching. */
export const switchWorkbookSheetAtom = atom(
  null,
  (get, set, input: SwitchWorkbookSheetInput): boolean | Promise<boolean> => {
    if (!canSwitchWorkbookSheet(get)) return false
    const active = get(activeWorkbookSheetAtom)
    const target = get(workbookDocumentAtom).sheets.find(
      (sheet) => sheet.id === input.sheetId && !sheet.hidden,
    )
    if (!active || !target) return false
    const apply = (): boolean => {
      if (!canSwitchWorkbookSheet(get)) return false
      const latest = get(workbookDocumentAtom).sheets.find(
        (sheet) => sheet.id === input.sheetId && !sheet.hidden,
      )
      if (!latest) return false
      set(groupedSheetIdsBackingAtom, [latest.id])
      set(activateWorkbookSheetAtom, latest)
      return true
    }
    if (active.id !== target.id && input.bypassGuard !== true) {
      const decision = evaluateSheetSwitchGuard(get, set, {
        fromSheetId: active.id,
        toSheetId: target.id,
        source: input.source ?? 'api',
      })
      if (decision.status === 'cancel') return false
      if (decision.status === 'pending') {
        return decision.completion.then((allowed) => (allowed ? apply() : false))
      }
    }
    return apply()
  },
)
switchWorkbookSheetAtom.debugLabel = 'spreadsheet.sheetTabs.switchWorkbookSheet'
