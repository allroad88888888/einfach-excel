import { atom, type Getter, type Setter } from '@einfach/core'
import {
  workbookDocumentAtom,
  activeWorkbookSheetAtom,
  type WorkbookDocumentSheet,
} from '../runtime/workbook-document'
import { activateWorkbookSheetAtom } from '../runtime/activate-workbook-sheet'
import { goToReferenceAvailableAtom } from '../go-to/reference-command'
import { applyGoToTargetAtom } from '../go-to'
import { scrollToCellAtom, viewportMetricsAtom } from '../viewport/metrics'
import { initializeViewportMetricsAtom } from '../viewport/metric-commands'
import { zoomBySheetAtom } from '../zoom/state'
import type { CellRange } from '../shared'
import { evaluateSheetSwitchGuard, hasSheetSwitchHooks } from '../sheet-tabs/switch-guard'
import { hostCommandError } from './errors'
import type { WorkbookBeforeSheetSwitch } from './hooks'
import type { WorkbookTarget } from './operation-types'
import type { HostCommandFailure } from './types'

export type WorkbookViewResult = { status: 'ok' } | HostCommandFailure

export type WorkbookViewAction =
  | ({ readonly type: 'select'; readonly scroll?: boolean } & WorkbookTarget)
  | { readonly type: 'activate'; readonly sheetId: string }
  | { readonly type: 'scroll'; readonly row: number; readonly col: number }
  | { readonly type: 'zoom'; readonly percent: number; readonly sheetId?: string }

export type ActivateWorkbookSheetGuardedInput =
  | string
  | {
      readonly sheetId: string
      readonly source?: WorkbookBeforeSheetSwitch['source']
      readonly bypassGuard?: boolean
    }

function cancelledSwitchFailure(): HostCommandFailure {
  return {
    status: 'error',
    error: Object.freeze({
      code: 'HOST_SHEET_SWITCH_CANCELLED',
      message: 'Sheet switch was cancelled.',
    }),
  }
}

function applySheetView(
  get: Getter,
  set: Setter,
  sheet: WorkbookDocumentSheet,
  input: WorkbookViewAction,
  range: CellRange | null,
): void {
  if (get(activeWorkbookSheetAtom)?.id !== sheet.id) set(activateWorkbookSheetAtom, sheet)
  set(initializeViewportMetricsAtom, {
    ...get(viewportMetricsAtom),
    sheetId: sheet.id,
    rowCount: sheet.rowCount,
    colCount: sheet.colCount,
    rowHeight: sheet.defaults?.rowHeight ?? 28,
    colWidth: sheet.defaults?.colWidth ?? 120,
  })
  if (input.type === 'select') set(applyGoToTargetAtom, { sheetId: sheet.id, range: input.range })
  if (range && (input.type === 'scroll' || (input.type === 'select' && input.scroll !== false))) {
    set(scrollToCellAtom, { coord: { row: range.rowStart, col: range.colStart } })
  }
}

function finalizeSheetView(
  get: Getter,
  set: Setter,
  sheetId: string,
  input: WorkbookViewAction,
  range: CellRange | null,
): WorkbookViewResult {
  try {
    if (!get(goToReferenceAvailableAtom)) throw new Error('HOST_VIEW_BUSY')
    const latest = get(workbookDocumentAtom).sheets.find(
      (item) => item.id === sheetId && !item.hidden,
    )
    if (!latest) throw new Error('INVALID_SHEET')
    if (range && (range.rowEnd >= latest.rowCount || range.colEnd >= latest.colCount)) {
      throw new Error('INVALID_RANGE')
    }
    applySheetView(get, set, latest, input, range)
    return { status: 'ok' }
  } catch (error) {
    return { status: 'error', error: hostCommandError(error) }
  }
}

/** Session-only navigation goes through the same selection/viewport commands as the grid. */
export const controlWorkbookViewAtom = atom(
  null,
  (get, set, input: WorkbookViewAction): WorkbookViewResult | Promise<WorkbookViewResult> => {
    try {
      if (!get(goToReferenceAvailableAtom)) throw new Error('HOST_VIEW_BUSY')
      const active = get(activeWorkbookSheetAtom)
      const id = 'sheetId' in input ? input.sheetId ?? active?.id : active?.id
      const sheet = get(workbookDocumentAtom).sheets.find((item) => item.id === id && !item.hidden)
      if (!sheet) throw new Error('INVALID_SHEET')
      const range =
        input.type === 'select'
          ? input.range
          : input.type === 'scroll'
            ? { rowStart: input.row, rowEnd: input.row, colStart: input.col, colEnd: input.col }
            : null
      if (
        range &&
        (![range.rowStart, range.rowEnd, range.colStart, range.colEnd].every(
          Number.isSafeInteger,
        ) ||
          range.rowStart < 0 ||
          range.colStart < 0 ||
          range.rowEnd < range.rowStart ||
          range.colEnd < range.colStart ||
          range.rowEnd >= sheet.rowCount ||
          range.colEnd >= sheet.colCount)
      ) {
        throw new Error('INVALID_RANGE')
      }
      if (input.type === 'zoom') {
        if (!Number.isInteger(input.percent) || input.percent < 10 || input.percent > 400) {
          throw new Error('INVALID_ZOOM')
        }
        set(zoomBySheetAtom, { ...get(zoomBySheetAtom), [sheet.id]: input.percent })
        return { status: 'ok' }
      }
      if (active && active.id !== sheet.id && hasSheetSwitchHooks(get)) {
        const decision = evaluateSheetSwitchGuard(get, set, {
          fromSheetId: active.id,
          toSheetId: sheet.id,
          source: 'api',
        })
        if (decision.status === 'cancel') return cancelledSwitchFailure()
        if (decision.status === 'pending') {
          return decision.completion.then((ok): WorkbookViewResult =>
            ok ? finalizeSheetView(get, set, sheet.id, input, range) : cancelledSwitchFailure(),
          )
        }
        return finalizeSheetView(get, set, sheet.id, input, range)
      }
      applySheetView(get, set, sheet, input, range)
      return { status: 'ok' }
    } catch (error) {
      return { status: 'error', error: hostCommandError(error) }
    }
  },
)
controlWorkbookViewAtom.debugLabel = 'spreadsheet.host.controlView'

/** Guarded sheet activation that resolves synchronously unless beforeSheetSwitch returns a Promise. */
export const activateWorkbookSheetGuardedAtom = atom(
  null,
  (
    get,
    set,
    input: ActivateWorkbookSheetGuardedInput,
  ): WorkbookViewResult | Promise<WorkbookViewResult> => {
    const sheetId = typeof input === 'string' ? input : input.sheetId
    const source = typeof input === 'string' ? 'api' : (input.source ?? 'api')
    const bypassGuard = typeof input === 'string' ? false : (input.bypassGuard ?? false)
    try {
      if (!get(goToReferenceAvailableAtom)) throw new Error('HOST_VIEW_BUSY')
      const active = get(activeWorkbookSheetAtom)
      const sheet = get(workbookDocumentAtom).sheets.find(
        (item) => item.id === sheetId && !item.hidden,
      )
      if (!sheet) throw new Error('INVALID_SHEET')
      const action: WorkbookViewAction = { type: 'activate', sheetId: sheet.id }
      if (active && active.id !== sheet.id && !bypassGuard) {
        const decision = evaluateSheetSwitchGuard(get, set, {
          fromSheetId: active.id,
          toSheetId: sheet.id,
          source,
        })
        if (decision.status === 'cancel') return cancelledSwitchFailure()
        if (decision.status === 'pending') {
          return decision.completion.then((allowed): WorkbookViewResult =>
            allowed
              ? finalizeSheetView(get, set, sheetId, action, null)
              : cancelledSwitchFailure(),
          )
        }
        return finalizeSheetView(get, set, sheetId, action, null)
      }
      applySheetView(get, set, sheet, action, null)
      return { status: 'ok' }
    } catch (error) {
      return { status: 'error', error: hostCommandError(error) }
    }
  },
)
activateWorkbookSheetGuardedAtom.debugLabel = 'spreadsheet.host.activateSheetGuarded'
