import { createStore } from '@einfach/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  executeWorkbookOperationAtom,
  initializeWorkbookDocumentAtom,
  readOnlySheetIdsAtom,
  resolveSpreadsheetRuntimeAtom,
  setRustWorkbookConnectionAtom,
  sheetProtectionAtom,
  workbookChangeAtom,
  type NativeWorkbookOperationResult,
  type RustWorkbookConnection,
  type WorkbookChangeEvent,
} from '../../src'
import type { WorkbookCellDiff } from '../../src/host/types'
import type { NativeProtectionChange } from '../../src/rust-workbook/protection/commands'
import { executeHostOperation } from '../../src/host/operation-worker'
import { createRustWorkbookConnection } from '../../src/rust-workbook/commands'
import type { RuntimeContext } from '../../src/rust-workbook/dispatch/context'
import type { WorkerLike } from '../../src/rust-worker/types'
import { setupRealWorkbookApi } from './wasm-runtime-fixture'

const range = { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 }
const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function createMockEventConnection() {
  let listener: ((event: MessageEvent) => void) | undefined
  const instance: WorkerLike = {
    postMessage() {},
    addEventListener(type, cb) {
      if (type === 'message') listener = cb
    },
    removeEventListener(type) {
      if (type === 'message') listener = undefined
    },
    terminate() {},
  }
  const connection = createRustWorkbookConnection(() => instance)
  return {
    connection,
    emit: (event: unknown) => listener?.({ data: { type: 'event', event } } as MessageEvent),
  }
}

describe('C05 binding changeEvent cell diffs validation and deep freeze', () => {
  test('validates, preserves all value kinds, deeply freezes diffs, and handles omission', () => {
    const store = createStore()
    const { connection, emit } = createMockEventConnection()
    cleanups.push(() => connection.dispose())
    store.setter(resolveSpreadsheetRuntimeAtom, { connection })

    const rawCells: WorkbookCellDiff[] = [
      { row: 0, col: 0, before: null, after: { input: '42', value: { kind: 'number', value: 42 } } },
      { row: 0, col: 1, before: { input: 'old', value: { kind: 'string', value: 'old' } },
        after: { input: '=A1*2', formula: '=A1*2', value: { kind: 'number', value: 84 } } },
      { row: 1, col: 0, before: { input: 'TRUE', value: { kind: 'boolean', value: true } },
        after: { input: '#DIV/0!', formula: '=1/0', value: { kind: 'error', code: '#DIV/0!' } } },
      { row: 2, col: 0, before: { input: '', value: { kind: 'blank' } }, after: null },
    ]
    emit({
      operationId: 'native-1',
      revision: 2,
      source: 'user',
      kind: 'cell.setInput',
      changes: [{ sheetId: 's1', ranges: [range], cells: rawCells }],
      cellsTruncated: true,
    })

    const event = store.getter(workbookChangeAtom)!
    expect(event.revision).toBe(2)
    expect(event.cellsTruncated).toBe(true)
    const change = event.changes[0]!
    expect(change.cells).toEqual(rawCells)
    expect('formula' in change.cells![0]!.after!).toBe(false)
    for (const target of [event, event.changes, change, change.cells])
      expect(Object.isFrozen(target)).toBe(true)
    for (const diff of change.cells!) {
      expect(Object.isFrozen(diff)).toBe(true)
      for (const snap of [diff.before, diff.after]) {
        if (!snap) continue
        expect(Object.isFrozen(snap)).toBe(true)
        expect(Object.isFrozen(snap.value)).toBe(true)
      }
    }

    emit({
      operationId: 'native-2',
      revision: 3,
      source: 'api',
      kind: 'host.writeCells',
      changes: [{ sheetId: 's1', ranges: [range], cells: [] }],
      cellsTruncated: false,
    })
    const omitted = store.getter(workbookChangeAtom)!
    expect(omitted.revision).toBe(3)
    expect('cells' in omitted.changes[0]!).toBe(false)
    expect('cellsTruncated' in omitted).toBe(false)
  })

  test('rejects malformed or over-budget cell diffs without replacing last valid event', () => {
    const store = createStore()
    const { connection, emit } = createMockEventConnection()
    cleanups.push(() => connection.dispose())
    store.setter(resolveSpreadsheetRuntimeAtom, { connection })

    const makeDiff = (row: number) => ({
      row,
      col: 0,
      before: null,
      after: { input: '1', value: { kind: 'number' as const, value: 1 } },
    })
    const base = {
      operationId: 'native-ok',
      revision: 4,
      source: 'api',
      kind: 'host.writeCells',
      changes: [
        {
          sheetId: 's1',
          ranges: [range],
          cells: Array.from({ length: 4096 }, (_, i) => makeDiff(i)),
        },
      ],
    }
    emit(base)
    const accepted = store.getter(workbookChangeAtom)!
    expect(accepted.revision).toBe(4)
    expect(accepted.changes[0]!.cells).toHaveLength(4096)

    const withCells = (cells: unknown) => ({
      ...base,
      revision: 5,
      changes: [{ sheetId: 's1', ranges: [range], cells }],
    })
    for (const bad of [
      withCells(Array.from({ length: 4097 }, (_, i) => makeDiff(i))),
      withCells('bad'),
      withCells([makeDiff(-1)]),
      withCells([{ row: 0, col: 1.5, before: null, after: null }]),
      withCells([{ row: 0, col: 0, before: undefined, after: null }]),
      withCells([{ row: 0, col: 0, before: null, after: { input: 1, value: { kind: 'blank' } } }]),
      withCells([
        { row: 0, col: 0, before: null, after: { input: '1', formula: 1, value: { kind: 'blank' } } },
      ]),
      withCells([
        { row: 0, col: 0, before: null, after: { input: '1', value: { kind: 'number', value: NaN } } },
      ]),
      withCells([{ row: 0, col: 0, before: null, after: { input: '1', value: { kind: 'bogus' } } }]),
      { ...base, revision: 5, cellsTruncated: 'yes' },
    ]) emit(bad)
    expect(store.getter(workbookChangeAtom)).toBe(accepted)
  })
})

describe('Runtime protection host operation (worker, publication, and real WASM)', () => {
  test('executeHostOperation dispatches protection.change and validates returned state', async () => {
    let sequence = 0
    const context = {
      sheetsById: new Map([['a', { id: 'a', index: 0, name: 'A', rowCount: 100, colCount: 10 }]]),
      revision: 4,
      currentWorkbook: () => ({ host_mutation_state: () => ({ sequence }) }),
    } as unknown as RuntimeContext
    const protectedState = { mode: 'protected' as const, unlockedRanges: [] }
    const dispatch = vi.fn(async () => {
      sequence++
      context.revision++
      return { changed: true, protection: protectedState }
    })

    const result = await executeHostOperation(
      context,
      { type: 'protection', sheetId: 'a', change: { action: 'protect' } },
      dispatch,
    )
    expect(dispatch).toHaveBeenCalledWith(
      'protection.change',
      expect.objectContaining({
        sheetId: 'a',
        change: { action: 'protect' },
        revision: 4,
        projection: expect.objectContaining({ kind: 'visible-window', sheetId: 'a' }),
      }),
    )
    expect(result).toMatchObject({
      changed: true,
      revision: 5,
      protection: { sheetId: 'a', state: protectedState },
    })

    dispatch.mockImplementationOnce(
      async () => ({ changed: false, protection: { mode: 'invalid', unlockedRanges: [] } }) as never,
    )
    const invalid = await executeHostOperation(
      context,
      { type: 'protection', sheetId: 'a', change: { action: 'protect' } },
      dispatch,
    )
    expect('protection' in invalid).toBe(false)
  })

  test('publishWorkbookOperationAtom mirrors returned protection into sheetProtectionAtom', async () => {
    const store = createStore()
    const sheets = [
      { id: 'a', index: 0, name: 'A', rowCount: 100, colCount: 10 },
      { id: 'b', index: 1, name: 'B', rowCount: 100, colCount: 10 },
    ]
    store.setter(initializeWorkbookDocumentAtom, { title: 'Book', sheets })
    const protection = { sheetId: 'b', state: { mode: 'protected' as const, unlockedRanges: [] } }
    const request = vi.fn(
      async (): Promise<NativeWorkbookOperationResult> => ({
        changed: true,
        revision: 2,
        sheets,
        protection,
      }),
    )
    store.setter(setRustWorkbookConnectionAtom, {
      request: request as unknown as RustWorkbookConnection['request'],
      dispose() {},
    })
    const res = await store.setter(executeWorkbookOperationAtom, {
      type: 'protection',
      sheetId: 'b',
      change: { action: 'protect' },
    })
    expect(res).toMatchObject({ status: 'ok', changed: true, protection })
    expect(store.getter(sheetProtectionAtom).b).toEqual(protection.state)
    expect(store.getter(readOnlySheetIdsAtom).has('b')).toBe(true)
  })

  test('end-to-end WASM protection updates UI Core state, enforces locks, and obeys policy', async () => {
    const { store, api, dispose } = await setupRealWorkbookApi()
    cleanups.push(dispose)
    const seen: (WorkbookChangeEvent | null)[] = []
    cleanups.push(api.onChange((event) => seen.push(event)))

    const unlocked = { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 }
    const permissions = {
      sort: true, insertRows: false, insertColumns: false, deleteRows: false, deleteColumns: false,
    }
    const exec = (sheetId: string, change: NativeProtectionChange) =>
      api.execute({ type: 'protection', sheetId, change })

    expect(await exec('orders', { action: 'allow-range', range: unlocked }))
      .toMatchObject({ status: 'ok', changed: true })
    expect(await exec('orders', { action: 'set-permissions', permissions }))
      .toMatchObject({ status: 'ok', changed: true })
    expect(await exec('orders', { action: 'protect' })).toMatchObject({
      status: 'ok', changed: true,
      protection: {
        sheetId: 'orders',
        state: { mode: 'protected', unlockedRanges: [unlocked], permissions },
      },
    })
    expect(store.getter(sheetProtectionAtom).orders).toEqual({
      mode: 'protected', unlockedRanges: [unlocked], permissions,
    })
    expect(store.getter(readOnlySheetIdsAtom).has('orders')).toBe(false)
    expect(seen.at(-1)).toMatchObject({
      source: 'api', kind: 'host.protection', changes: [{ sheetId: 'orders', ranges: [] }],
    })

    // Protecting a non-active sheet immediately mirrors into sheetProtectionAtom.
    await exec('summary', { action: 'protect' })
    expect(store.getter(sheetProtectionAtom).summary).toEqual({
      mode: 'protected', unlockedRanges: [],
    })
    expect(store.getter(readOnlySheetIdsAtom).has('summary')).toBe(true)

    // Policy: busy + allowSheetStructure=false permits protection; readOnly & beforeChange block.
    await api.configure({ busy: true, allowSheetStructure: false })
    expect(await exec('orders', { action: 'unprotect' }))
      .toMatchObject({ status: 'ok', changed: true })
    expect(store.getter(sheetProtectionAtom).orders?.mode).toBe('open')
    await exec('orders', { action: 'remove-range', index: 0 })
    expect(store.getter(sheetProtectionAtom).orders?.unlockedRanges).toEqual([])

    await api.configure({ readOnly: true, busy: false })
    expect(await exec('orders', { action: 'protect' }))
      .toMatchObject({ status: 'error', error: { code: 'HOST_READ_ONLY' } })

    await api.configure({ readOnly: false })
    api.hooks({ beforeChange: () => false })
    expect(await exec('orders', { action: 'protect' })).toMatchObject({ status: 'error' })
    expect(store.getter(sheetProtectionAtom).orders?.mode).toBe('open')
  })

  test('syncs protection state into sheetProtectionAtom even while suspendDraw() is active', async () => {
    const { store, api, dispose } = await setupRealWorkbookApi()
    cleanups.push(dispose)

    expect(api.suspendDraw()).toEqual({ status: 'ok', depth: 1 })
    expect(
      await api.protection({ sheetId: 'orders', change: { action: 'protect' } }),
    ).toMatchObject({
      status: 'ok',
      changed: true,
      protection: { sheetId: 'orders', state: { mode: 'protected', unlockedRanges: [] } },
    })
    // Must mirror immediately before resumeDraw() so UI protection gates stay accurate.
    expect(store.getter(sheetProtectionAtom).orders).toEqual({
      mode: 'protected',
      unlockedRanges: [],
    })
    expect(store.getter(readOnlySheetIdsAtom).has('orders')).toBe(true)

    expect(await api.resumeDraw()).toEqual({ status: 'ok', depth: 0 })
    expect(store.getter(sheetProtectionAtom).orders?.mode).toBe('protected')
  })
})
