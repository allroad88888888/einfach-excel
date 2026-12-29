import { createStore } from '@einfach/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createHostWorkbookConnection } from '../../src/host/connection'
import { setupRealWorkbookApi } from './wasm-runtime-fixture'
import {
  configurePresentationHooksAtom,
  configureWorkbookHooksAtom,
  presentationHooksAtom,
  workbookHooksAtom,
  type WorkbookBeforeChange,
  type WorkbookHooks,
} from '../../src/host/hooks'
import {
  resolveBeforeChangeSummary,
  type BeforeChangeResolutionContext,
} from '../../src/host/before-change-targets'
import { openCellContextMenuAtom } from '../../src/shift-cells/dialog-commands'
import { cellContextMenuAtom } from '../../src/shift-cells/state'
import type { WorkerLike } from '../../src/rust-worker/types'

function setup(
  beforeChange: WorkbookHooks['beforeChange'],
  resolveContext?: () => BeforeChangeResolutionContext,
) {
  const postMessage = vi.fn()
  const connection = createHostWorkbookConnection(
    () =>
      ({
        postMessage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        terminate: vi.fn(),
      }) as WorkerLike,
    beforeChange,
    resolveContext,
  )
  return { connection, postMessage }
}

const input = {
  type: 'clear' as const,
  sheetId: 'other',
  mode: 'all' as const,
  range: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
}

test('cancel receives an immutable snapshot and never enters the worker queue', async () => {
  const hook = vi.fn((event: WorkbookBeforeChange) => {
    const payload = event.payload as typeof input
    expect(Object.isFrozen(payload.range)).toBe(true)
    expect(event.payload).not.toBe(input)
    expect(Object.isFrozen(event.targets)).toBe(true)
    expect(Object.isFrozen(event.targets[0])).toBe(true)
    expect(Object.isFrozen(event.targets[0]?.ranges)).toBe(true)
    expect(Object.isFrozen(event.targets[0]?.ranges[0])).toBe(true)
    return false
  })
  const r = setup(hook)
  await expect(r.connection.request('host.execute', input)).rejects.toThrow(
    'HOST_COMMAND_CANCELLED',
  )
  expect(hook).toHaveBeenCalledWith(
    expect.objectContaining({
      source: 'api',
      command: 'host.execute',
      kind: 'host.clear',
      targets: [{ sheetId: 'other', ranges: [input.range] }],
      targetsComplete: true,
    }),
  )
  expect(r.postMessage).not.toHaveBeenCalled()
  expect(Object.isFrozen(input)).toBe(false)
  r.connection.dispose()
})

test('throwing and asynchronous hooks cannot submit a mutation', async () => {
  for (const hook of [
    () => {
      throw new Error('veto')
    },
    () => Promise.resolve(true),
  ]) {
    const r = setup(hook as WorkbookHooks['beforeChange'])
    await expect(r.connection.request('host.execute', input)).rejects.toThrow()
    expect(r.postMessage).not.toHaveBeenCalled()
    r.connection.dispose()
  }
})

test('read queries bypass before-change hooks and disposal rejects their pending transport', async () => {
  const hook = vi.fn(() => false)
  const r = setup(hook)
  const request = r.connection.request('host.readRanges', { targets: [] })
  expect(hook).not.toHaveBeenCalled()
  expect(r.postMessage).toHaveBeenCalledOnce()
  r.connection.dispose()
  await expect(request).rejects.toThrow()
})

describe('C03: resolveBeforeChangeSummary and enriched beforeChange events', () => {
  test('resolves cell.setInput, range.clear, range.fill, format.setRange, and host.writeCells', () => {
    const setInput = resolveBeforeChangeSummary('cell.setInput', {
      request: { kind: 'set-cell-input', sheetId: 's1', sheetIds: ['s1', 's2'], row: 3, col: 4, input: '42' },
    })
    expect(setInput).toEqual({
      kind: 'cell.setInput',
      targets: [
        { sheetId: 's1', ranges: [{ rowStart: 3, rowEnd: 3, colStart: 4, colEnd: 4 }] },
        { sheetId: 's2', ranges: [{ rowStart: 3, rowEnd: 3, colStart: 4, colEnd: 4 }] },
      ],
      targetsComplete: true,
    })

    const clear = resolveBeforeChangeSummary('range.clear', {
      request: {
        sheetId: 's1',
        sheetIds: ['s1', 's2'],
        range: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
        targets: [
          { rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 1, scope: 'cell' },
          { rowStart: 4, rowEnd: 4, colStart: 2, colEnd: 3, scope: 'cell' },
        ],
      },
    })
    expect(clear.targetsComplete).toBe(true)
    expect(clear.targets).toHaveLength(2)
    expect(clear.targets[0]?.ranges).toEqual([
      { rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 1 },
      { rowStart: 4, rowEnd: 4, colStart: 2, colEnd: 3 },
    ])

    const fill = resolveBeforeChangeSummary('range.fill', {
      request: {
        sheetId: 's1',
        range: { rowStart: 0, rowEnd: 5, colStart: 1, colEnd: 2 },
        direction: 'down',
      },
    })
    expect(fill).toEqual({
      kind: 'range.fill',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 0, rowEnd: 5, colStart: 1, colEnd: 2 }] }],
      targetsComplete: true,
    })

    const format = resolveBeforeChangeSummary('format.setRange', {
      request: {
        sheetId: 's1',
        range: { rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 4 },
      },
    })
    expect(format).toEqual({
      kind: 'format.setRange',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 4 }] }],
      targetsComplete: true,
    })

    const write = resolveBeforeChangeSummary('host.writeCells', {
      cells: [
        { sheetId: 's1', row: 0, col: 0, input: { kind: 'literal', value: { kind: 'number', value: 1 } } },
        { sheetId: 's1', row: 0, col: 1, input: { kind: 'literal', value: { kind: 'number', value: 2 } } },
        { sheetId: 's2', row: 5, col: 2, input: { kind: 'literal', value: { kind: 'string', value: 'x' } } },
      ],
    })
    expect(write).toEqual({
      kind: 'host.writeCells',
      targets: [
        { sheetId: 's1', ranges: [{ rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 1 }] },
        { sheetId: 's2', ranges: [{ rowStart: 5, rowEnd: 5, colStart: 2, colEnd: 2 }] },
      ],
      targetsComplete: true,
    })
  })

  test('resolves clipboard.paste plain TSV, transpose, tiling, and internal token copySource', () => {
    const plain = resolveBeforeChangeSummary('clipboard.paste', {
      request: { sheetId: 's1', row: 2, col: 3, text: 'a\tb\tc\n1\t2\t3' },
    })
    expect(plain).toEqual({
      kind: 'clipboard.paste',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 2, rowEnd: 3, colStart: 3, colEnd: 5 }] }],
      targetsComplete: true,
    })

    const transposed = resolveBeforeChangeSummary('clipboard.paste', {
      request: { sheetId: 's1', row: 2, col: 3, text: 'a\tb\tc\n1\t2\t3', transpose: true },
    })
    expect(transposed).toEqual({
      kind: 'clipboard.paste',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 2, rowEnd: 4, colStart: 3, colEnd: 4 }] }],
      targetsComplete: true,
    })

    const tiled = resolveBeforeChangeSummary('clipboard.paste', {
      request: {
        sheetId: 's1',
        row: 0,
        col: 0,
        text: 'a\tb',
        selection: { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 },
      },
    })
    expect(tiled).toEqual({
      kind: 'clipboard.paste',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 }] }],
      targetsComplete: true,
    })

    const tokenPaste = resolveBeforeChangeSummary(
      'clipboard.paste',
      { request: { sheetId: 's2', row: 1, col: 1, text: '', token: 'tok-1', transpose: true } },
      {
        copySource: {
          sheetId: 's1',
          ranges: [{ rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 3 }],
        },
      },
    )
    expect(tokenPaste).toEqual({
      kind: 'clipboard.paste',
      targets: [{ sheetId: 's2', ranges: [{ rowStart: 1, rowEnd: 4, colStart: 1, colEnd: 2 }] }],
      targetsComplete: false,
    })
  })

  test('resolves history.apply and host.execute history, rich-text, replace, and top-level range commands', async () => {
    const context: BeforeChangeResolutionContext = {
      sheets: [
        { id: 'orders', index: 0, key: 'k-orders' },
        { id: 'summary', index: 1, key: 'k-summary' },
      ],
      history: {
        undoCount: 1,
        redoCount: 1,
        notice: null,
        entries: [
          {
            label: 'Edit',
            sheetIndex: 0,
            affectedSheetKeys: ['k-orders', 'k-summary'],
            range: { rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 0 },
          },
          {
            label: 'Redo edit',
            sheetIndex: 1,
            sheetKey: 'k-summary',
            range: { rowStart: 4, rowEnd: 4, colStart: 2, colEnd: 2 },
          },
        ],
      },
    }

    const events: WorkbookBeforeChange[] = []
    const r = setup(
      (event) => {
        events.push(event)
        return false
      },
      () => context,
    )
    await expect(
      r.connection.request('history.apply', {
        direction: 'undo',
        projection: {
          kind: 'visible-window',
          sheetId: 'orders',
          requestId: 1,
          window: { rowStart: 0, rowEnd: 5, colStart: 0, colEnd: 5 },
          reason: 'toolbar',
        },
      }),
    ).rejects.toThrow('HOST_COMMAND_CANCELLED')
    expect(events[0]).toMatchObject({
      command: 'history.apply',
      kind: 'history.undo',
      source: 'history',
      targetsComplete: false,
      targets: [
        { sheetId: 'orders', ranges: [{ rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 0 }] },
        { sheetId: 'summary', ranges: [{ rowStart: 1, rowEnd: 2, colStart: 0, colEnd: 0 }] },
      ],
    })
    r.connection.dispose()

    expect(
      resolveBeforeChangeSummary(
        'host.execute',
        { type: 'history', direction: 'redo', sheetId: 'orders' },
        context,
      ),
    ).toEqual({
      kind: 'host.history',
      targets: [{ sheetId: 'summary', ranges: [{ rowStart: 4, rowEnd: 4, colStart: 2, colEnd: 2 }] }],
      targetsComplete: false,
    })

    expect(
      resolveBeforeChangeSummary('host.execute', {
        type: 'rich-text',
        sheetId: 'orders',
        row: 2,
        col: 5,
        runs: [],
      }),
    ).toEqual({
      kind: 'host.rich-text',
      targets: [{ sheetId: 'orders', ranges: [{ rowStart: 2, rowEnd: 2, colStart: 5, colEnd: 5 }] }],
      targetsComplete: true,
    })

    expect(
      resolveBeforeChangeSummary('host.execute', {
        type: 'replace',
        targets: [
          { sheetId: 'orders', range: { rowStart: 0, rowEnd: 9, colStart: 0, colEnd: 3 } },
          { sheetId: 'summary', range: { rowStart: 0, rowEnd: 5, colStart: 0, colEnd: 1 } },
        ],
      }),
    ).toEqual({
      kind: 'host.replace',
      targets: [
        { sheetId: 'orders', ranges: [{ rowStart: 0, rowEnd: 9, colStart: 0, colEnd: 3 }] },
        { sheetId: 'summary', ranges: [{ rowStart: 0, rowEnd: 5, colStart: 0, colEnd: 1 }] },
      ],
      targetsComplete: false,
    })

    expect(
      resolveBeforeChangeSummary('range.merge', {
        sheetId: 'orders',
        range: { rowStart: 1, rowEnd: 2, colStart: 1, colEnd: 3 },
        action: 'merge',
      }),
    ).toEqual({
      kind: 'range.merge',
      targets: [{ sheetId: 'orders', ranges: [{ rowStart: 1, rowEnd: 2, colStart: 1, colEnd: 3 }] }],
      targetsComplete: true,
    })
  })

  test('handles 200,000-row clipboard paste without stack overflow and skips work when no beforeChange hook is active', async () => {
    const bigText = `${'a\tb\n'.repeat(199_999)}a\tb`
    const summary = resolveBeforeChangeSummary('clipboard.paste', {
      request: { sheetId: 'orders', row: 0, col: 0, text: bigText },
    })
    expect(summary).toEqual({
      kind: 'clipboard.paste',
      targets: [
        { sheetId: 'orders', ranges: [{ rowStart: 0, rowEnd: 199_999, colStart: 0, colEnd: 1 }] },
      ],
      targetsComplete: true,
    })

    // When hasBeforeChange returns false, connection.request skips resolveContext and structuredClone.
    const hook = vi.fn(() => false)
    const resolveContext = vi.fn(() => ({}))
    let active = false
    const postMessage = vi.fn()
    const connection = createHostWorkbookConnection(
      () =>
        ({
          postMessage,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          terminate: vi.fn(),
        }) as WorkerLike,
      hook,
      resolveContext,
      () => active,
    )
    const pending = connection.request('host.execute', {
      ...input,
      nonCloneableProbe: () => undefined,
    } as never)
    expect(hook).not.toHaveBeenCalled()
    expect(resolveContext).not.toHaveBeenCalled()
    expect(postMessage).toHaveBeenCalledTimes(1)

    // Once active becomes true, beforeChange runs and cancels before reaching postMessage.
    active = true
    await expect(connection.request('host.execute', input)).rejects.toThrow(
      'HOST_COMMAND_CANCELLED',
    )
    expect(hook).toHaveBeenCalledTimes(1)
    expect(resolveContext).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledTimes(1)
    connection.dispose()
    await expect(pending).rejects.toThrow()
  })

  test('marks dynamic adjacent range.fill as targetsComplete: false', () => {
    const adjacent = resolveBeforeChangeSummary('range.fill', {
      request: {
        sheetId: 's1',
        range: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 0 },
        direction: 'down',
        adjacent: { rowLimit: 200 },
      },
    })
    expect(adjacent).toEqual({
      kind: 'range.fill',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 0 }] }],
      targetsComplete: false,
    })
  })

  test('expands row/column scopes, marks shift and dynamic host ops incomplete, and resolves protection targets', () => {
    const ctx: BeforeChangeResolutionContext = {
      sheets: [{ id: 's1', index: 0, rowCount: 200, colCount: 26 }],
    }

    // format.setRange with row scope (using sheet dims) & column scope (fallback dims) & per-target scopes.
    expect(
      resolveBeforeChangeSummary(
        'format.setRange',
        {
          request: {
            sheetId: 's1',
            range: { rowStart: 2, rowEnd: 4, colStart: 1, colEnd: 1 },
            scope: 'row',
          },
        },
        ctx,
      ),
    ).toEqual({
      kind: 'format.setRange',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 2, rowEnd: 4, colStart: 0, colEnd: 25 }] }],
      targetsComplete: true,
    })

    expect(
      resolveBeforeChangeSummary('range.clear', {
        request: {
          sheetId: 's2',
          range: { rowStart: 0, rowEnd: 0, colStart: 3, colEnd: 4 },
          targets: [
            { rowStart: 0, rowEnd: 0, colStart: 3, colEnd: 4, scope: 'column' },
            { rowStart: 5, rowEnd: 5, colStart: 0, colEnd: 0, scope: 'row' },
          ],
        },
      }),
    ).toEqual({
      kind: 'range.clear',
      targets: [
        {
          sheetId: 's2',
          ranges: [
            { rowStart: 0, rowEnd: 1_048_575, colStart: 3, colEnd: 4 },
            { rowStart: 5, rowEnd: 5, colStart: 0, colEnd: 16_383 },
          ],
        },
      ],
      targetsComplete: true,
    })

    expect(
      resolveBeforeChangeSummary(
        'host.execute',
        {
          type: 'format',
          sheetId: 's1',
          range: { rowStart: 0, rowEnd: 0, colStart: 2, colEnd: 2 },
          scope: 'column',
          format: { bold: true },
        },
        ctx,
      ),
    ).toEqual({
      kind: 'host.format',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 0, rowEnd: 199, colStart: 2, colEnd: 2 }] }],
      targetsComplete: true,
    })

    expect(
      resolveBeforeChangeSummary(
        'host.execute',
        {
          type: 'clear',
          sheetId: 's1',
          range: { rowStart: 3, rowEnd: 3, colStart: 0, colEnd: 0 },
          scope: 'row',
          mode: 'all',
        },
        ctx,
      ),
    ).toEqual({
      kind: 'host.clear',
      targets: [{ sheetId: 's1', ranges: [{ rowStart: 3, rowEnd: 3, colStart: 0, colEnd: 25 }] }],
      targetsComplete: true,
    })

    // Shift cells moves cells beyond range to sheet edge -> targetsComplete: false.
    const r = { rowStart: 1, rowEnd: 2, colStart: 1, colEnd: 2 }
    expect(
      resolveBeforeChangeSummary('range.shiftCells', { sheetId: 's1', range: r, direction: 'insert-down' }),
    ).toEqual({ kind: 'range.shiftCells', targets: [{ sheetId: 's1', ranges: [r] }], targetsComplete: false })
    expect(
      resolveBeforeChangeSummary('host.execute', { type: 'shift', sheetId: 's1', range: r, direction: 'delete-up' }),
    ).toEqual({ kind: 'host.shift', targets: [{ sheetId: 's1', ranges: [r] }], targetsComplete: false })

    // Dynamic / cross-sheet host.execute ops must NOT report targetsComplete: true.
    for (const op of [
      { type: 'structure', sheetId: 's1' },
      { type: 'filter', sheetId: 's1', action: 'apply', range: r },
      { type: 'sheet-delete', sheetId: 's1' },
      { type: 'sheet-rename', sheetId: 's1', name: 'Renamed' },
      { type: 'sheet-move', sheetId: 's1', targetIndex: 1 },
      { type: 'sheet-copy', sheetId: 's1' },
      { type: 'sheet-add', name: 'New' },
    ]) {
      expect(resolveBeforeChangeSummary('host.execute', op).targetsComplete).toBe(false)
    }

    // Explicit-range and explicit-sheet host ops report targetsComplete: true.
    for (const op of [
      { type: 'merge', sheetId: 's1', range: r, action: 'merge' },
      { type: 'resize', sheetId: 's1', range: r, axis: 'row', pixels: 30 },
      { type: 'visibility', sheetId: 's1', range: r, action: 'hide-rows' },
      { type: 'validation', sheetId: 's1', range: r, rule: null },
      { type: 'sort', sheetId: 's1', range: r },
      { type: 'freeze', sheetId: 's1', rows: 1, cols: 0 },
      { type: 'sheet-hidden', sheetId: 's1', hidden: true },
      { type: 'sheet-color', sheetId: 's1', color: '#FF0000' },
      { type: 'drawing-remove', sheetId: 's1', id: 'd1' },
    ]) {
      expect(resolveBeforeChangeSummary('host.execute', op).targetsComplete).toBe(true)
    }

    // Protection targets for both host.execute and protection.change (Finding #7).
    const allowRange = { rowStart: 1, rowEnd: 3, colStart: 0, colEnd: 2 }
    for (const [cmd, payload, kind] of [
      ['host.execute', { type: 'protection', sheetId: 's1', change: { action: 'allow-range', range: allowRange } }, 'host.protection'],
      ['protection.change', { sheetId: 's1', change: { action: 'allow-range', range: allowRange } }, 'protection.change'],
    ] as const) {
      const res = resolveBeforeChangeSummary(cmd, payload)
      expect(res).toEqual({
        kind,
        targets: [{ sheetId: 's1', ranges: [allowRange] }],
        targetsComplete: true,
      })
      expect(res.targets[0]?.ranges[0]).not.toBe(allowRange)
      expect(Object.isFrozen(res.targets[0]?.ranges[0])).toBe(true)
    }

    for (const [cmd, payload] of [
      ['host.execute', { type: 'protection', sheetId: 's1', change: { action: 'remove-range', index: 0 } }],
      ['protection.change', { sheetId: 's1', change: { action: 'remove-range', index: 0 } }],
    ] as const) {
      expect(resolveBeforeChangeSummary(cmd, payload)).toMatchObject({
        targets: [{ sheetId: 's1', ranges: [] }],
        targetsComplete: false,
      })
    }

    for (const action of ['protect', 'unprotect', 'set-permissions'] as const) {
      expect(
        resolveBeforeChangeSummary('host.execute', { type: 'protection', sheetId: 's1', change: { action } }),
      ).toEqual({
        kind: 'host.protection',
        targets: [{ sheetId: 's1', ranges: [] }],
        targetsComplete: true,
      })
    }
  })
})

describe('configureWorkbookHooksAtom & presentationHooksAtom', () => {
  test('validates all four hook fields and keeps presentation hooks independent from host hooks', () => {
    const store = createStore()
    const beforeChange = vi.fn()
    const beforeBeginEdit = vi.fn()
    const beforeSheetSwitch = vi.fn()
    const beforePaste = vi.fn()

    store.setter(configureWorkbookHooksAtom, { beforeChange })
    store.setter(configurePresentationHooksAtom, {
      beforeBeginEdit,
      beforeSheetSwitch,
      beforePaste,
    })

    expect(store.getter(workbookHooksAtom).beforeChange).toBe(beforeChange)
    expect(store.getter(presentationHooksAtom)).toMatchObject({
      beforeBeginEdit,
      beforeSheetSwitch,
      beforePaste,
    })

    // Clearing presentation hooks does not clobber api.hooks({ beforeChange }).
    store.setter(configurePresentationHooksAtom, {})
    expect(store.getter(workbookHooksAtom).beforeChange).toBe(beforeChange)

    for (const key of ['beforeChange', 'beforeBeginEdit', 'beforeSheetSwitch', 'beforePaste'] as const) {
      expect(() =>
        store.setter(configureWorkbookHooksAtom, { [key]: 'bad' as unknown as () => void }),
      ).toThrow('Invalid workbook hooks.')
      expect(() =>
        store.setter(configurePresentationHooksAtom, { [key]: 123 as unknown as () => void }),
      ).toThrow('Invalid workbook hooks.')
    }
  })
})

describe('openCellContextMenuAtom target coordinates', () => {
  test('stores optional sheetId, row, and col while preserving legacy { x, y } shape', () => {
    const store = createStore()
    expect(store.setter(openCellContextMenuAtom, { x: 10, y: 20 })).toBe(true)
    expect(store.getter(cellContextMenuAtom)).toEqual({ x: 10, y: 20 })

    expect(
      store.setter(openCellContextMenuAtom, { x: 15, y: 25, sheetId: 'orders', row: 3, col: 2 }),
    ).toBe(true)
    expect(store.getter(cellContextMenuAtom)).toEqual({
      x: 15,
      y: 25,
      sheetId: 'orders',
      row: 3,
      col: 2,
    })
  })
})

describe('C03: real runtime beforeChange context integration', () => {
  const cleanups: (() => void)[] = []
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  test('passes live workbook sheets & history context through rust-workbook-runtime', async () => {
    const events: WorkbookBeforeChange[] = []
    const ctx = await setupRealWorkbookApi({
      configureBeforeStart: (api) => {
        api.hooks({
          beforeChange(event) {
            events.push(event)
            return true
          },
        })
      },
    })
    cleanups.push(ctx.dispose)

    const written = await ctx.api.write({
      cells: [
        {
          sheetId: 'orders',
          row: 1,
          col: 2,
          input: { kind: 'literal', value: { kind: 'number', value: 42 } },
        },
      ],
    })
    expect(written).toMatchObject({ status: 'ok', changed: true })
    expect(events[0]).toMatchObject({
      command: 'host.writeCells',
      kind: 'host.writeCells',
      source: 'api',
      targets: [{ sheetId: 'orders', ranges: [{ rowStart: 1, rowEnd: 1, colStart: 2, colEnd: 2 }] }],
      targetsComplete: true,
    })

    const undone = await ctx.api.undo()
    expect(undone).toMatchObject({ status: 'ok' })
    expect(events[1]).toMatchObject({
      command: 'host.execute',
      kind: 'host.history',
      source: 'api',
      targetsComplete: false,
    })
    expect(events[1]?.targets[0]?.sheetId).toBe('orders')
  })
})
