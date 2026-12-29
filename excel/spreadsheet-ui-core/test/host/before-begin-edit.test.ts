import { describe, expect, test, vi } from 'vitest'
import {
  createSpreadsheetUi,
  dispatchGridCellKeyboardInputAtom,
  editingSessionAtom,
  initializeWorkbookDocumentAtom,
  runVisibleProjectionAtom,
  selectCellAtom,
  startCellEditingFromProjectionAtom,
  type VisibleProjectionRequest,
  type VisibleProjectionResult,
} from '../../src'
import {
  configurePresentationHooksAtom,
  configureWorkbookHooksAtom,
  type WorkbookBeforeBeginEdit,
} from '../../src/host/hooks'
import { hostControlsBackingAtom } from '../../src/host/state'
import {
  chooseNativeValidationItemAtom,
  refreshNativeValidationListAtom,
} from '../../src/data-validation/native-list'
import { createTestRustWorkbookConnection } from '../support/rust-workbook-connection'

function makeProjection(request: VisibleProjectionRequest): VisibleProjectionResult {
  return {
    kind: 'visible-window',
    sheetId: request.sheetId,
    requestId: request.requestId,
    revision: 1,
    window: request.window,
    mergedRanges: [{ rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 2 }],
    cells: [
      { row: 0, col: 0, displayValue: 'A1' },
      { row: 2, col: 1, displayValue: 'Merged' },
    ],
  }
}

async function setup() {
  const setCellInput = vi.fn(async (req: { sheetId: string; requestId?: number }) => ({
    sheetId: req.sheetId,
    requestId: req.requestId ?? 0,
    revision: 2,
  }))
  const baseConnection = createTestRustWorkbookConnection({
    readVisibleProjection: async (request) => makeProjection(request),
    setCellInput,
    setCellProjection: async (request) => ({ ...makeProjection(request), revision: 2 }),
  })
  const connection = {
    ...baseConnection,
    request: (async (command: string, payload: unknown) => {
      if (command === 'validation.read') {
        return { kind: 'list', items: ['Open', 'Closed'] }
      }
      return baseConnection.request(command as never, payload as never)
    }) as typeof baseConnection.request,
  }
  const { store } = createSpreadsheetUi({ connection })
  store.setter(initializeWorkbookDocumentAtom, {
    title: 'Book',
    sheets: [{ id: 's1', index: 0, name: 'Sheet1', rowCount: 50, colCount: 20 }],
  })
  store.setter(selectCellAtom, { sheetId: 's1', coord: { row: 0, col: 0 } })
  await store.setter(runVisibleProjectionAtom, {
    sheetId: 's1',
    window: { rowStart: 0, rowEnd: 10, colStart: 0, colEnd: 10 },
    reason: 'viewport',
  })
  return { store, setCellInput }
}

describe('C01: beforeBeginEdit hook', () => {
  test('cancels editing before startEditingAtom and provides frozen merge anchor/range and trigger', async () => {
    const { store } = await setup()
    const events: WorkbookBeforeBeginEdit[] = []
    store.setter(configureWorkbookHooksAtom, {
      beforeBeginEdit(event) {
        events.push(event)
        expect(Object.isFrozen(event)).toBe(true)
        expect(Object.isFrozen(event.range)).toBe(true)
        return false
      },
    })

    const started = store.setter(startCellEditingFromProjectionAtom, {
      sheetId: 's1',
      cell: { row: 3, col: 2 },
      trigger: 'dblclick',
    })
    expect(started).toBe(false)
    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(events).toEqual([
      {
        sheetId: 's1',
        row: 2,
        col: 1,
        range: { rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 2 },
        trigger: 'dblclick',
      },
    ])
  })

  test('forwards keyboard trigger and initialDraft through dispatchGridCellKeyboardInputAtom', async () => {
    const { store } = await setup()
    const events: WorkbookBeforeBeginEdit[] = []
    store.setter(configureWorkbookHooksAtom, {
      beforeBeginEdit(event) {
        events.push(event)
        return false
      },
    })

    store.setter(dispatchGridCellKeyboardInputAtom, {
      sheetId: 's1',
      cell: { row: 0, col: 0 },
      keyboard: { key: 'a', code: 'KeyA' },
      allowEditing: true,
    })
    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(events).toEqual([
      {
        sheetId: 's1',
        row: 0,
        col: 0,
        range: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
        trigger: 'keyboard',
        initialDraft: 'a',
      },
    ])
  })

  test('runs presentationHooksAtom before workbookHooksAtom and fails closed on throw or async', async () => {
    const { store } = await setup()
    const order: string[] = []
    store.setter(configurePresentationHooksAtom, {
      beforeBeginEdit: () => {
        order.push('presentation')
        return true
      },
    })
    store.setter(configureWorkbookHooksAtom, {
      beforeBeginEdit: () => {
        order.push('workbook')
        return true
      },
    })
    expect(
      store.setter(startCellEditingFromProjectionAtom, {
        sheetId: 's1',
        cell: { row: 0, col: 0 },
        trigger: 'api',
      }),
    ).toBe(true)
    expect(order).toEqual(['presentation', 'workbook'])

    // Throwing or returning Promise fails closed without starting an edit.
    const { store: s2 } = await setup()
    s2.setter(configureWorkbookHooksAtom, {
      beforeBeginEdit: () => {
        throw new Error('boom')
      },
    })
    expect(
      s2.setter(startCellEditingFromProjectionAtom, { sheetId: 's1', cell: { row: 0, col: 0 } }),
    ).toBe(false)
    expect(s2.getter(editingSessionAtom).source).toBeNull()

    s2.setter(configureWorkbookHooksAtom, {
      beforeBeginEdit: (() => Promise.resolve(true)) as unknown as () => boolean,
    })
    expect(
      s2.setter(startCellEditingFromProjectionAtom, { sheetId: 's1', cell: { row: 0, col: 0 } }),
    ).toBe(false)
    expect(s2.getter(editingSessionAtom).source).toBeNull()
  })

  test('allows starting an edit session under readOnly unless beforeBeginEdit vetoes', async () => {
    const { store } = await setup()
    const allow = vi.fn(() => true)
    store.setter(configureWorkbookHooksAtom, { beforeBeginEdit: allow })
    store.setter(hostControlsBackingAtom, {
      readOnly: true,
      busy: false,
      allowSheetStructure: true,
    })

    // React keeps cell/formula editors open under host readOnly to show commit feedback.
    expect(
      store.setter(startCellEditingFromProjectionAtom, {
        sheetId: 's1',
        cell: { row: 0, col: 0 },
        trigger: 'dblclick',
      }),
    ).toBe(true)
    expect(allow).toHaveBeenCalledTimes(1)
    expect(store.getter(editingSessionAtom).source).not.toBeNull()

    const { store: vetoStore } = await setup()
    const veto = vi.fn(() => false)
    vetoStore.setter(configureWorkbookHooksAtom, { beforeBeginEdit: veto })
    vetoStore.setter(hostControlsBackingAtom, {
      readOnly: true,
      busy: false,
      allowSheetStructure: true,
    })
    expect(
      vetoStore.setter(startCellEditingFromProjectionAtom, {
        sheetId: 's1',
        cell: { row: 0, col: 0 },
        trigger: 'dblclick',
      }),
    ).toBe(false)
    expect(veto).toHaveBeenCalledTimes(1)
    expect(vetoStore.getter(editingSessionAtom).source).toBeNull()
  })

  test('bypasses beforeBeginEdit for native validation dropdown selection', async () => {
    const { store, setCellInput } = await setup()
    const hook = vi.fn(() => false)
    store.setter(configureWorkbookHooksAtom, { beforeBeginEdit: hook })

    await store.setter(refreshNativeValidationListAtom)
    const outcome = await store.setter(chooseNativeValidationItemAtom, 1)
    expect(outcome).toBe('completed')
    expect(hook).not.toHaveBeenCalled()
    expect(setCellInput).toHaveBeenCalledTimes(1)
  })
})
