import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  runSystemClipboardAtom,
  selectCellAtom,
  setSelectionAtom,
  startCellEditingFromProjectionAtom,
  systemClipboardFeedbackAtom,
} from '../../src'
import {
  configurePresentationHooksAtom,
  configureWorkbookHooksAtom,
  parsePasteTsv,
  serializePasteTsv,
  type WorkbookBeforePaste,
} from '../../src/host/hooks'
import { setupClipboardStore as setup } from '../support/system-clipboard-store'
import { setupRealWorkbookApi } from './wasm-runtime-fixture'

describe('C04: beforePaste hook', () => {
  test('parses TSV into frozen 2D cells and cancels without invoking Worker or error banner', async () => {
    const { store, paste } = await setup()
    const events: WorkbookBeforePaste[] = []
    store.setter(configureWorkbookHooksAtom, {
      beforePaste(event) {
        events.push(event)
        expect(Object.isFrozen(event)).toBe(true)
        expect(Object.isFrozen(event.selection)).toBe(true)
        expect(Object.isFrozen(event.cells)).toBe(true)
        expect(Object.isFrozen(event.cells[0])).toBe(true)
        return false
      },
    })

    const ok = await store.setter(runSystemClipboardAtom, {
      operation: 'paste',
      mode: 'values',
      transpose: true,
      skipBlanks: true,
      read: async () => ({ text: '1\t2\r\n3\t4\r\n', token: 'tok-1' }),
    })
    expect(ok).toBe(false)
    expect(paste).not.toHaveBeenCalled()
    expect(store.getter(systemClipboardFeedbackAtom)).toEqual({
      busy: false,
      error: false,
      message: '',
    })
    expect(events).toEqual([
      {
        sheetId: 'sheet-1',
        row: 0,
        col: 0,
        selection: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
        text: '1\t2\r\n3\t4\r\n',
        cells: [
          ['1', '2'],
          ['3', '4'],
        ],
        token: 'tok-1',
        mode: 'values',
        transpose: true,
        skipBlanks: true,
      },
    ])
  })

  test('transforms pasted cells or text, strips token by default, and honors keepToken', async () => {
    const { store, paste } = await setup()
    store.setter(configureWorkbookHooksAtom, {
      beforePaste: ({ cells }) => ({
        cells: cells.map((row) => row.map((cell) => cell.trim().toUpperCase())),
      }),
    })

    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: ' hi \t world ', token: 'snapshot-token' }),
      }),
    ).toBe(true)
    expect(paste).toHaveBeenCalledTimes(1)
    expect(paste.mock.calls[0][0].text).toBe('HI\tWORLD')
    expect(paste.mock.calls[0][0].token).toBeUndefined()

    // keepToken: true preserves the internal snapshot token.
    store.setter(configureWorkbookHooksAtom, {
      beforePaste: () => ({ text: 'kept', keepToken: true }),
    })
    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'orig', token: 'snapshot-token' }),
      }),
    ).toBe(true)
    expect(paste.mock.calls[1][0].text).toBe('kept')
    expect(paste.mock.calls[1][0].token).toBe('snapshot-token')
  })

  test('chains presentationHooksAtom beforePaste into workbookHooksAtom beforePaste', async () => {
    const { store, paste } = await setup()
    store.setter(configurePresentationHooksAtom, {
      beforePaste: async ({ cells }) => ({
        cells: cells.map((row) => row.map((cell) => cell.trim())),
      }),
    })
    store.setter(configureWorkbookHooksAtom, {
      beforePaste: ({ text, token }) => {
        expect(text).toBe('alpha\tbeta')
        expect(token).toBeUndefined()
        return { text: `${text}!` }
      },
    })

    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: ' alpha \t beta ', token: 'tok' }),
      }),
    ).toBe(true)
    expect(paste.mock.calls[0][0].text).toBe('alpha\tbeta!')
  })

  test('rechecks selection and editing witnesses after async beforePaste', async () => {
    const { store, paste } = await setup()
    store.setter(configureWorkbookHooksAtom, {
      beforePaste: async () => {
        store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 2, col: 2 } })
        return { text: 'late' }
      },
    })

    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'orig' }),
      }),
    ).toBe(false)
    expect(paste).not.toHaveBeenCalled()
    expect(store.getter(systemClipboardFeedbackAtom)).toMatchObject({
      error: true,
      message: 'Selection changed. Paste again.',
    })

    // Starting editing while beforePaste awaits also aborts the paste.
    const { store: s2, paste: paste2 } = await setup()
    s2.setter(configureWorkbookHooksAtom, {
      beforePaste: async () => {
        s2.setter(startCellEditingFromProjectionAtom, {
          sheetId: 'sheet-1',
          cell: { row: 0, col: 0 },
        })
        return true
      },
    })
    expect(
      await s2.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'orig' }),
      }),
    ).toBe(false)
    expect(paste2).not.toHaveBeenCalled()
  })

  test('copy and cut operations bypass beforePaste', async () => {
    const { store, capture } = await setup()
    const hook = vi.fn(() => false)
    store.setter(configureWorkbookHooksAtom, { beforePaste: hook })

    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'copy',
        write: async (data) => {
          await data
        },
      }),
    ).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(hook).not.toHaveBeenCalled()
  })

  test('RFC-4180 TSV serialization preserves trailing empty rows and quotes special characters', () => {
    expect(serializePasteTsv([])).toBe('')
    expect(serializePasteTsv([['hello'], ['']])).toBe('hello\n""')
    expect(serializePasteTsv([['hello'], []])).toBe('hello\n""')
    expect(serializePasteTsv([['']])).toBe('""')
    expect(serializePasteTsv([['hello'], [''], ['']])).toBe('hello\n\n""')
    expect(serializePasteTsv([['a\nb', 'c"d'], ['']])).toBe('"a\nb"\t"c""d"\n""')

    expect(parsePasteTsv('hello\n""')).toEqual([['hello'], ['']])
    expect(parsePasteTsv('hello\n\n""')).toEqual([['hello'], [''], ['']])
    expect(parsePasteTsv('""')).toEqual([['']])
    expect(parsePasteTsv('"a\nb"\t"c""d"\r\n""')).toEqual([['a\nb', 'c"d'], ['']])
    expect(parsePasteTsv('hello\n')).toEqual([['hello']])
  })

  test.each([
    { label: 'empty array', cells: [] as string[][] },
    { label: 'single empty row', cells: [[]] as string[][] },
    { label: 'multiple empty rows', cells: [[], []] as string[][] },
  ])('empty transformed cells ($label) cancels paste without invoking Worker', async ({ cells }) => {
    const { store, paste } = await setup()
    const secondHook = vi.fn()
    store.setter(configurePresentationHooksAtom, { beforePaste: () => ({ cells }) })
    store.setter(configureWorkbookHooksAtom, { beforePaste: secondHook })

    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'orig' }),
      }),
    ).toBe(false)
    expect(paste).not.toHaveBeenCalled()
    expect(secondHook).not.toHaveBeenCalled()
    expect(store.getter(systemClipboardFeedbackAtom)).toEqual({
      busy: false,
      error: false,
      message: '',
    })
  })
})

describe('beforePaste real WASM trailing blank row & empty matrix semantics', () => {
  const cleanups: (() => void)[] = []
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!()
  })

  test('trailing empty row clears A2 instead of tiling A1, and empty matrix leaves selection intact', async () => {
    const { store, api, dispose } = await setupRealWorkbookApi()
    cleanups.push(dispose)

    expect(
      await api.write({
        cells: [
          { sheetId: 'orders', row: 0, col: 0, input: { kind: 'literal', value: { kind: 'string', value: 'old1' } } },
          { sheetId: 'orders', row: 1, col: 0, input: { kind: 'literal', value: { kind: 'string', value: 'old2' } } },
        ],
      }),
    ).toMatchObject({ status: 'ok' })

    // Select A1:A2; returning [['hello'], ['']] must write 'hello' to A1 and clear A2 (NOT tile 'hello' into A2).
    store.setter(setSelectionAtom, {
      kind: 'range',
      sheetId: 'orders',
      anchor: { row: 0, col: 0 },
      focus: { row: 1, col: 0 },
    })
    api.hooks({ beforePaste: () => ({ cells: [['hello'], ['']] }) })
    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'ignored' }),
      }),
    ).toBe(true)

    const afterTrailingBlank = await api.read({
      targets: [{ sheetId: 'orders', range: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 0 } }],
    })
    expect(afterTrailingBlank.status).toBe('ok')
    if (afterTrailingBlank.status === 'ok') {
      // Sparse raw read returns only non-blank cells: A1 is 'hello' and A2 was cleared (absent).
      expect(afterTrailingBlank.ranges[0]?.cells).toEqual([
        { row: 0, col: 0, input: 'hello', value: { kind: 'string', value: 'hello' } },
      ])
    }

    // Returning { cells: [] } must cancel and leave A1 ('hello') intact.
    api.hooks({ beforePaste: () => ({ cells: [] }) })
    expect(
      await store.setter(runSystemClipboardAtom, {
        operation: 'paste',
        read: async () => ({ text: 'other' }),
      }),
    ).toBe(false)

    const afterEmpty = await api.read({
      targets: [{ sheetId: 'orders', range: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 0 } }],
    })
    expect(afterEmpty.status).toBe('ok')
    if (afterEmpty.status === 'ok') {
      expect(afterEmpty.ranges[0]?.cells).toEqual([
        { row: 0, col: 0, input: 'hello', value: { kind: 'string', value: 'hello' } },
      ])
    }
  })
})
