import { describe, expect, test, vi } from 'vitest'
import {
  activeWorkbookSheetAtom,
  cancelEditingAtom,
  createSpreadsheetUi,
  createWorkbookApi,
  editingSessionAtom,
  formulaReferenceSessionAtom,
  initializeWorkbookDocumentAtom,
  runWorkbookSheetCommandAtom,
  selectionSnapshotAtom,
  setRustWorkbookConnectionAtom,
  startEditingAtom,
  switchAdjacentSheetAtom,
  syncFormulaReferenceCaretAtom,
} from '../../src'
import { activeEditingCommitTicketAtom } from '../../src/editing/commit-state'
import {
  configurePresentationHooksAtom,
  configureWorkbookHooksAtom,
  type WorkbookBeforeSheetSwitch,
} from '../../src/host/hooks'
import {
  activateWorkbookSheetGuardedAtom,
  controlWorkbookViewAtom,
} from '../../src/host/view'
import {
  sheetSwitchPendingAtom,
  switchWorkbookSheetAtom,
} from '../../src/sheet-tabs/switch-guard'
import { createTestRustWorkbookConnection } from '../support/rust-workbook-connection'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup() {
  const connection = createTestRustWorkbookConnection()
  const { store } = createSpreadsheetUi({ connection })
  store.setter(initializeWorkbookDocumentAtom, {
    title: 'Book',
    sheets: [
      { id: 's1', index: 0, name: 'Sheet1', rowCount: 50, colCount: 20 },
      { id: 's2', index: 1, name: 'Sheet2', rowCount: 50, colCount: 20 },
      { id: 's3', index: 2, name: 'Sheet3', rowCount: 50, colCount: 20 },
    ],
  })
  return { store, connection }
}

describe('C02: beforeSheetSwitch guard', () => {
  test('intercepts tab click and keyboard adjacent switch with correct source and mode', async () => {
    const { store } = setup()
    const events: WorkbookBeforeSheetSwitch[] = []
    store.setter(configureWorkbookHooksAtom, {
      beforeSheetSwitch(event) {
        events.push(event)
        expect(Object.isFrozen(event)).toBe(true)
        return false
      },
    })

    expect(
      await store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's2' }),
    ).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    expect(await store.setter(switchAdjacentSheetAtom, 'next')).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    expect(events).toEqual([
      { fromSheetId: 's1', toSheetId: 's2', source: 'tab', mode: 'single' },
      { fromSheetId: 's1', toSheetId: 's2', source: 'keyboard', mode: 'single' },
    ])
  })

  test('awaits async confirmation, never switches early, and ignores rapid duplicate clicks', async () => {
    const { store } = setup()
    const gate = deferred<boolean>()
    const hook = vi.fn(() => gate.promise)
    store.setter(configurePresentationHooksAtom, { beforeSheetSwitch: hook })

    const first = store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's2' })
    const second = store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's3' })
    const third = store.setter(activateWorkbookSheetGuardedAtom, 's3')

    expect(store.getter(sheetSwitchPendingAtom)).toBe(true)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    expect(hook).toHaveBeenCalledTimes(1)
    expect(await second).toBe(false)
    expect(await third).toMatchObject({
      status: 'error',
      error: { code: 'HOST_SHEET_SWITCH_CANCELLED' },
    })

    gate.resolve(true)
    expect(await first).toBe(true)
    expect(store.getter(sheetSwitchPendingAtom)).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
  })

  test('rejecting or throwing hook fails closed and releases pending lock', async () => {
    const { store } = setup()
    store.setter(configureWorkbookHooksAtom, {
      beforeSheetSwitch: async () => {
        throw new Error('dialog crashed')
      },
    })

    expect(
      await store.setter(activateWorkbookSheetGuardedAtom, 's2'),
    ).toMatchObject({ status: 'error', error: { code: 'HOST_SHEET_SWITCH_CANCELLED' } })
    expect(store.getter(sheetSwitchPendingAtom)).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    // Subsequent switch succeeds once hook allows it.
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => true })
    expect(await store.setter(activateWorkbookSheetGuardedAtom, 's2')).toEqual({ status: 'ok' })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
  })

  test('cancels stale switch if workbook connection changes while confirmation is pending', async () => {
    const { store } = setup()
    const gate = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate.promise })

    const pending = store.setter(switchWorkbookSheetAtom, { sheetId: 's2' })
    store.setter(setRustWorkbookConnectionAtom, createTestRustWorkbookConnection())
    gate.resolve(true)

    expect(await pending).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    expect(store.getter(sheetSwitchPendingAtom)).toBe(false)
  })

  test('guards toggle-ungroup active promotion but does not block range grouping', async () => {
    const { store } = setup()
    const events: WorkbookBeforeSheetSwitch[] = []
    store.setter(configureWorkbookHooksAtom, {
      beforeSheetSwitch(event) {
        events.push(event)
        return false
      },
    })

    // Shift-click range grouping does not change active sheet, so hook is not triggered.
    expect(
      await store.setter(runWorkbookSheetCommandAtom, {
        operation: 'switch',
        sheetId: 's2',
        mode: 'range',
      }),
    ).toBe(true)
    expect(events).toHaveLength(0)

    // Ctrl-click on active sheet s1 in group [s1, s2] would promote s2 -> guarded!
    expect(
      await store.setter(runWorkbookSheetCommandAtom, {
        operation: 'switch',
        sheetId: 's1',
        mode: 'toggle',
      }),
    ).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    expect(events).toEqual([{ fromSheetId: 's1', toSheetId: 's2', source: 'tab', mode: 'toggle' }])
  })

  test('controlWorkbookViewAtom and api.select return Promise on async cross-sheet switch and sync result on same-sheet', async () => {
    const { store } = setup()
    const api = createWorkbookApi(store)
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => false })
    expect(store.setter(controlWorkbookViewAtom, { type: 'activate', sheetId: 's2' })).toMatchObject(
      { status: 'error', error: { code: 'HOST_SHEET_SWITCH_CANCELLED' } },
    )
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    // Same-sheet api.select stays 100% synchronous even when an async beforeSheetSwitch hook exists.
    const gate = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate.promise })
    const sameSheetResult = api.select({
      sheetId: 's1',
      range: { rowStart: 2, rowEnd: 2, colStart: 1, colEnd: 1 },
    })
    expect(sameSheetResult).toEqual({ status: 'ok' })
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 2, col: 1 })

    // Cross-sheet api.select returns a Promise, waits for confirmation, and reports cancellation accurately.
    const cancelledSelect = api.select({
      sheetId: 's2',
      range: { rowStart: 3, rowEnd: 3, colStart: 4, colEnd: 4 },
    })
    expect(cancelledSelect).toBeInstanceOf(Promise)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    gate.resolve(false)
    expect(await cancelledSelect).toMatchObject({
      status: 'error',
      error: { code: 'HOST_SHEET_SWITCH_CANCELLED' },
    })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    // Cross-sheet api.select approved resolves to { status: 'ok' } and moves sheet + selection.
    const gate2 = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate2.promise })
    const approvedSelect = api.select({
      sheetId: 's2',
      range: { rowStart: 4, rowEnd: 4, colStart: 2, colEnd: 2 },
    })
    expect(approvedSelect).toBeInstanceOf(Promise)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    gate2.resolve(true)
    expect(await approvedSelect).toEqual({ status: 'ok' })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({
      sheetId: 's2',
      row: 4,
      col: 2,
    })
  })

  test('consecutive hookless api.activateSheet calls apply synchronously without ordering inversion', async () => {
    const { store } = setup()
    const api = createWorkbookApi(store)

    const p1 = api.activateSheet('s2')
    const p2 = api.activateSheet('s1')
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    expect(await Promise.all([p1, p2])).toEqual([{ status: 'ok' }, { status: 'ok' }])
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    // Also deterministic with a synchronous beforeSheetSwitch hook.
    api.hooks({ beforeSheetSwitch: () => true })
    const p3 = api.activateSheet('s3')
    const p4 = api.activateSheet('s2')
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
    expect(await Promise.all([p3, p4])).toEqual([{ status: 'ok' }, { status: 'ok' }])
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
  })

  test('switchWorkbookSheetAtom enforces editing and commit guards even with bypassGuard: true', async () => {
    const { store } = setup()
    const hook = vi.fn(() => true)
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: hook })

    store.setter(startEditingAtom, {
      sheetId: 's1',
      cell: { row: 0, col: 0 },
      source: 'cell',
      draft: 'abc',
    })
    expect(await store.setter(switchWorkbookSheetAtom, { sheetId: 's2' })).toBe(false)
    expect(
      await store.setter(switchWorkbookSheetAtom, { sheetId: 's2', bypassGuard: true }),
    ).toBe(false)
    expect(hook).not.toHaveBeenCalled()
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    store.setter(cancelEditingAtom)

    // Active commit ticket also blocks even when bypassGuard is true.
    store.setter(activeEditingCommitTicketAtom, 1 as never)
    expect(
      await store.setter(switchWorkbookSheetAtom, { sheetId: 's2', bypassGuard: true }),
    ).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    store.setter(activeEditingCommitTicketAtom, null)

    // Editing starting while async confirmation is pending prevents switching on approval.
    const gate = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate.promise })
    const pending = store.setter(switchWorkbookSheetAtom, { sheetId: 's2' })
    store.setter(startEditingAtom, {
      sheetId: 's1',
      cell: { row: 0, col: 0 },
      source: 'cell',
      draft: 'late',
    })
    gate.resolve(true)
    expect(await pending).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
  })

  test('sheetSwitchPendingAtom is bound to connection so replacement releases orphaned locks', async () => {
    const { store } = setup()
    const orphaned = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => orphaned.promise })

    const oldSwitch = store.setter(switchWorkbookSheetAtom, { sheetId: 's2' })
    expect(store.getter(sheetSwitchPendingAtom)).toBe(true)

    // Replacing connection immediately clears sheetSwitchPendingAtom for the new connection even before orphaned settles.
    const conn2 = createTestRustWorkbookConnection()
    store.setter(setRustWorkbookConnectionAtom, conn2)
    expect(store.getter(sheetSwitchPendingAtom)).toBe(false)

    // New connection can start its own async confirmation immediately.
    const gate2 = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate2.promise })
    const newSwitch = store.setter(switchWorkbookSheetAtom, { sheetId: 's2' })
    expect(store.getter(sheetSwitchPendingAtom)).toBe(true)

    // When the orphaned old Promise eventually resolves, it must NOT clear conn2's active lock!
    orphaned.resolve(true)
    expect(await oldSwitch).toBe(false)
    expect(store.getter(sheetSwitchPendingAtom)).toBe(true)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')

    gate2.resolve(true)
    expect(await newSwitch).toBe(true)
    expect(store.getter(sheetSwitchPendingAtom)).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
  })

  test('guards formula reference picking sheet switches with reference: true and re-verifies session after await', async () => {
    const { store } = setup()
    const events: WorkbookBeforeSheetSwitch[] = []
    store.setter(startEditingAtom, {
      sheetId: 's1',
      cell: { row: 0, col: 0 },
      source: 'cell',
      draft: '=',
    })
    store.setter(syncFormulaReferenceCaretAtom, 1)
    expect(store.getter(formulaReferenceSessionAtom)).not.toBeNull()

    // Sync cancel blocks reference picking switch and keeps active sheet & editing session intact.
    store.setter(configureWorkbookHooksAtom, {
      beforeSheetSwitch(event) {
        events.push(event)
        return false
      },
    })
    expect(
      await store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's2' }),
    ).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    expect(events).toEqual([
      { fromSheetId: 's1', toSheetId: 's2', source: 'tab', mode: 'single', reference: true },
    ])

    // Async approve switches with reference: true and promotes editing source to formula-bar.
    const gate = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate.promise })
    const pending = store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's2' })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
    gate.resolve(true)
    expect(await pending).toBe(true)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s2')
    expect(store.getter(editingSessionAtom).source?.source).toBe('formula-bar')
    expect(store.getter(formulaReferenceSessionAtom)?.sheetId).toBe('s2')

    // Cancelling editing while async confirmation is pending aborts the reference switch.
    const gate2 = deferred<boolean>()
    store.setter(configureWorkbookHooksAtom, { beforeSheetSwitch: () => gate2.promise })
    const stale = store.setter(runWorkbookSheetCommandAtom, { operation: 'switch', sheetId: 's3' })
    store.setter(cancelEditingAtom)
    gate2.resolve(true)
    expect(await stale).toBe(false)
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('s1')
  })
})
