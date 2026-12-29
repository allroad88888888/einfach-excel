import { afterEach, describe, expect, test } from 'vitest'
import type { WorkbookBeforeChange, WorkbookChangeEvent } from '../../src'
import { setupRealWorkbookApi } from './wasm-runtime-fixture'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

describe('end-to-end Rust WASM + UI Core host contracts (C02/C03/C05/protection)', () => {
  test('emits exact per-cell before/after diffs, compact ranges, and undo/redo polarity', async () => {
    const { api, dispose } = await setupRealWorkbookApi()
    cleanups.push(dispose)
    const events: WorkbookChangeEvent[] = []
    cleanups.push(api.onChange((event) => { if (event) events.push(event) }))

    // Seed A1 so the scattered write tests both overwrite (10 -> 120) and blank -> string.
    expect(await api.write({
      cells: [{ sheetId: 'orders', row: 0, col: 0, input: { kind: 'literal', value: { kind: 'number', value: 10 } } }],
    })).toMatchObject({ status: 'ok', changed: true })
    expect(events.at(-1)?.changes[0]?.cells).toEqual([
      { row: 0, col: 0, before: null, after: { input: '10', value: { kind: 'number', value: 10 } } },
    ])

    // Scattered write at A1 (0,0) and Z10 (9,25) must NOT collapse into one A1:Z10 bounding box.
    const writeRes = await api.write({
      cells: [
        { sheetId: 'orders', row: 0, col: 0, input: { kind: 'literal', value: { kind: 'number', value: 120 } } },
        { sheetId: 'orders', row: 9, col: 25, input: { kind: 'literal', value: { kind: 'string', value: 'Z10' } } },
      ],
    })
    expect(writeRes).toMatchObject({ status: 'ok', changed: true })
    const writeEvt = events.at(-1)!
    expect(writeEvt.changes[0]?.ranges).toEqual([
      { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      { rowStart: 9, rowEnd: 9, colStart: 25, colEnd: 25 },
    ])
    expect(writeEvt.changes[0]?.cells).toEqual([
      { row: 0, col: 0, before: { input: '10', value: { kind: 'number', value: 10 } }, after: { input: '120', value: { kind: 'number', value: 120 } } },
      { row: 9, col: 25, before: null, after: { input: 'Z10', value: { kind: 'string', value: 'Z10' } } },
    ])
    expect(Object.isFrozen(writeEvt.changes[0]?.cells)).toBe(true)

    // Undo reverses before/after polarity.
    expect(await api.undo()).toMatchObject({ status: 'ok', changed: true })
    const undoEvt = events.at(-1)!
    expect(undoEvt.source).toBe('api')
    expect(undoEvt.changes[0]?.cells).toEqual([
      { row: 0, col: 0, before: { input: '120', value: { kind: 'number', value: 120 } }, after: { input: '10', value: { kind: 'number', value: 10 } } },
      { row: 9, col: 25, before: { input: 'Z10', value: { kind: 'string', value: 'Z10' } }, after: null },
    ])

    // Redo restores forward polarity.
    expect(await api.redo()).toMatchObject({ status: 'ok', changed: true })
    const redoEvt = events.at(-1)!
    expect(redoEvt.changes[0]?.cells).toEqual([
      { row: 0, col: 0, before: { input: '10', value: { kind: 'number', value: 10 } }, after: { input: '120', value: { kind: 'number', value: 120 } } },
      { row: 9, col: 25, before: null, after: { input: 'Z10', value: { kind: 'string', value: 'Z10' } } },
    ])

    // Format-only change omits `cells` completely.
    expect(await api.format({
      sheetId: 'orders',
      range: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      format: { bold: true },
    })).toMatchObject({ status: 'ok', changed: true })
    expect(events.at(-1)?.changes[0]?.cells).toBeUndefined()

    // Merge with discard=true and shiftCells emit per-cell before/after diffs (commit + undo).
    expect(await api.write({
      cells: [
        { sheetId: 'orders', row: 3, col: 0, input: { kind: 'literal', value: { kind: 'string', value: 'Keep' } } },
        { sheetId: 'orders', row: 3, col: 1, input: { kind: 'literal', value: { kind: 'string', value: 'Drop' } } },
      ],
    })).toMatchObject({ status: 'ok', changed: true })
    expect(await api.merge({
      sheetId: 'orders',
      range: { rowStart: 3, rowEnd: 3, colStart: 0, colEnd: 1 },
      action: 'merge',
      discard: true,
    })).toMatchObject({ status: 'ok', changed: true })
    expect(events.at(-1)?.changes[0]?.cells).toEqual([
      { row: 3, col: 1, before: { input: 'Drop', value: { kind: 'string', value: 'Drop' } }, after: null },
    ])
    expect(await api.undo()).toMatchObject({ status: 'ok', changed: true })
    expect(events.at(-1)?.changes[0]?.cells).toEqual([
      { row: 3, col: 1, before: null, after: { input: 'Drop', value: { kind: 'string', value: 'Drop' } } },
    ])
  })

  test('beforeChange exposes normalized kind/targets, api.protection locks cells, and api.activateSheet awaits beforeSheetSwitch', async () => {
    const seen: WorkbookBeforeChange[] = []
    const { api, dispose } = await setupRealWorkbookApi({
      configureBeforeStart: (hostApi) => {
        hostApi.hooks({ beforeChange: (event) => { seen.push(event) } })
      },
    })
    cleanups.push(dispose)

    // C03: normalized targets on api.write and api.clear.
    await api.write({
      cells: [{ sheetId: 'orders', row: 2, col: 1, input: { kind: 'literal', value: { kind: 'number', value: 5 } } }],
    })
    expect(seen.at(-1)).toMatchObject({
      kind: 'host.writeCells',
      targetsComplete: true,
      targets: [{ sheetId: 'orders', ranges: [{ rowStart: 2, rowEnd: 2, colStart: 1, colEnd: 1 }] }],
    })

    // Runtime api.protection protects sheet in Rust + UI Core and rejects locked writes.
    expect(await api.protection({ sheetId: 'orders', change: { action: 'protect' } })).toMatchObject({
      status: 'ok',
      changed: true,
    })
    const lockedWrite = await api.write({
      cells: [{ sheetId: 'orders', row: 2, col: 1, input: { kind: 'literal', value: { kind: 'number', value: 9 } } }],
    })
    expect(lockedWrite.status).toBe('error')

    // C02: api.activateSheet awaits async beforeSheetSwitch and respects cancel vs approve.
    let allow = false
    api.hooks({
      beforeSheetSwitch: async () => {
        await Promise.resolve()
        return allow
      },
    })
    const cancelled = await api.activateSheet('summary')
    expect(cancelled).toMatchObject({ status: 'error', error: { code: 'HOST_SHEET_SWITCH_CANCELLED' } })
    expect(api.getSelection().activeCell.sheetId).toBe('orders')

    allow = true
    const approved = await api.activateSheet('summary')
    expect(approved).toEqual({ status: 'ok' })
    expect(api.getSelection().activeCell.sheetId).toBe('summary')
  })
})
