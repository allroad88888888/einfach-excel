import { createStore } from '@einfach/core'
import {
  activeWorkbookSheetAtom,
  createWorkbookApi,
  editingSessionAtom,
  selectionSnapshotAtom,
  setSelectionAtom,
  type CellRange,
  type RustWorkbookCommands,
  type VisibleProjectionResult,
  type WorkbookBeforePaste,
  type WorkbookBeforePasteResult,
  type WorkbookBeforeSheetSwitch,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import {
  getWorkbookCellRect,
  Spreadsheet,
  type WorkbookBeforeBeginEditContext,
  type WorkbookCellHoverEvent,
  type WorkbookCellPointerEvent,
  type WorkbookContextMenuContext,
  type WorkbookHeaderPointerEvent,
  type WorkbookUiOptions,
} from '../src/index'
import {
  createMockWorkbookWorker,
  SAMPLE_DEFINITION,
  type MockWorkerOptions,
} from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => {
  cleanupMounted()
  vi.restoreAllMocks()
})

interface ExtendedWorkerOptions extends MockWorkerOptions {
  readonly mergedRanges?: Record<string, readonly CellRange[]>
}

type PastePayload = RustWorkbookCommands['clipboard.paste']['payload']

function createExtendedMockWorker(options: ExtendedWorkerOptions = {}) {
  const base = createMockWorkbookWorker(options)
  let onMessage: ((event: MessageEvent) => void) | undefined
  let revision = 10
  const pastePayloads: PastePayload[] = []

  const attachMerges = (result: unknown): unknown => {
    if (!result || typeof result !== 'object') return result
    const record = result as Record<string, unknown>
    if (record.kind === 'visible-window' && typeof record.sheetId === 'string') {
      const merged = options.mergedRanges?.[record.sheetId]
      if (merged?.length) return { ...record, mergedRanges: merged }
    }
    if (record.projection && typeof record.projection === 'object') {
      return { ...record, projection: attachMerges(record.projection) }
    }
    return result
  }

  base.worker.addEventListener('message', (event) => {
    const data = event.data as { id: number; ok: boolean; result?: unknown; error?: unknown }
    if (data.ok) {
      onMessage?.({ data: { ...data, result: attachMerges(data.result) } } as MessageEvent)
      return
    }
    onMessage?.(event)
  })

  const worker: WorkerLike = {
    postMessage(message: unknown) {
      const req = message as { id: number; command: string; payload?: unknown }
      if (req.command === 'clipboard.paste') {
        const payload = req.payload as PastePayload
        pastePayloads.push(payload)
        const { request, projection } = payload
        const sheetMap = (base.cellData[request.sheetId] ??= {})
        const rows = request.text.length > 0
          ? request.text.split('\n').map((line) => line.split('\t'))
          : []
        rows.forEach((cols: string[], rOffset: number) => {
          cols.forEach((value: string, cOffset: number) => {
            sheetMap[`${request.row + rOffset}:${request.col + cOffset}`] = value
          })
        })
        revision += 1
        const cells = Object.entries(sheetMap).map(([key, displayValue]) => {
          const [row, col] = key.split(':').map(Number)
          return { row, col, displayValue }
        })
        const merged = options.mergedRanges?.[projection.sheetId]
        const proj: VisibleProjectionResult = {
          kind: 'visible-window',
          sheetId: projection.sheetId,
          requestId: projection.requestId,
          revision,
          window: { ...projection.window },
          cells,
          ...(merged ? { mergedRanges: [...merged] } : {}),
        }
        onMessage?.({
          data: {
            id: req.id,
            ok: true,
            result: {
              acknowledgement: {
                sheetId: request.sheetId,
                requestId: request.requestId,
                revision,
              },
              projection: proj,
            },
          },
        } as MessageEvent)
        return
      }
      base.worker.postMessage(message)
    },
    addEventListener(type, listener) {
      if (type === 'message') onMessage = listener
    },
    removeEventListener(type) {
      if (type === 'message') onMessage = undefined
    },
    terminate() {
      base.worker.terminate()
    },
  }
  return { ...base, worker, pastePayloads }
}

function mockScrollRect(scroll: HTMLElement, left = 0, top = 0, width = 800, height = 500) {
  scroll.getBoundingClientRect = () => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {},
  })
}

describe('Spreadsheet host extension points', () => {
  it('fires cell-click on repeat clicks with updated selection, merged anchor, and rect', async () => {
    const store = createStore()
    const merged: CellRange = { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 2 }
    const runtime = createExtendedMockWorker({
      cells: { 'sheet-1': { '0:0': 'Merged', '2:1': 'Target' } },
      mergedRanges: { 'sheet-1': [merged] },
    })
    const clicked: WorkbookCellPointerEvent[] = []
    const hovered: (WorkbookCellHoverEvent | null)[] = []

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        ui: { rowHeaderWidth: 60, columnHeaderHeight: 36 },
        workerFactory: () => runtime.worker,
        onCellClick: (e: WorkbookCellPointerEvent) => clicked.push(e),
        onCellHover: (e: WorkbookCellHoverEvent | null) => hovered.push(e),
      }),
    }))
    await flushAsync()

    const scroll = view.container.querySelector<HTMLElement>('.sheet-scroll')!
    mockScrollRect(scroll, 10, 20, 800, 500)

    // Clicking B3 (2:1) updates selection BEFORE firing cell-click.
    const cellB3 = view.container.querySelector<HTMLElement>('[data-cell="2:1"]')!
    cellB3.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: 200,
      clientY: 120,
    }))
    expect(clicked).toHaveLength(1)
    expect(clicked[0]).toMatchObject({
      sheetId: 'sheet-1',
      row: 2,
      col: 1,
      anchor: { row: 2, col: 1 },
      mergedRange: null,
    })
    expect(clicked[0].selection.activeCell).toMatchObject({ row: 2, col: 1 })

    // Repeat click on the exact same cell still fires cell-click.
    cellB3.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: 200,
      clientY: 120,
    }))
    expect(clicked).toHaveLength(2)
    expect(clicked[1].selection.activeCell).toMatchObject({ row: 2, col: 1 })

    // Clicking non-anchor subcell (B1 = row 0, col 1) inside merged A1:C2 preserves raw (0, 1),
    // reports anchor (0, 0), full mergedRange, and expanded 3x2 rect!
    // Scroll left=10, gutter=60 -> col0=[70,190), col1=[190,310); top=20, heading=36 -> row0=[56,84)
    const cellA1 = view.container.querySelector<HTMLElement>('[data-cell="0:0"]')!
    cellA1.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: 220,
      clientY: 70,
    }))
    expect(clicked).toHaveLength(3)
    expect(clicked[2]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 1,
      anchor: { row: 0, col: 0 },
      mergedRange: merged,
      rect: { left: 70, top: 56, width: 360, height: 56 },
    })

    // Hover on merged cell reports anchor & mergedRange, and pointerleave emits null.
    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    cellA1.dispatchEvent(new MouseEvent('pointermove', {
      bubbles: true,
      clientX: 220,
      clientY: 70,
    }))
    frame.dispatchEvent(new MouseEvent('pointerleave', { bubbles: true }))
    expect(hovered[0]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 1,
      anchor: { row: 0, col: 0 },
      mergedRange: merged,
      rect: { left: 70, top: 56, width: 360, height: 56 },
    })
    expect(hovered.at(-1)).toBeNull()

    // Public getWorkbookCellRect reads dynamic gutter/heading & expands merged range.
    expect(getWorkbookCellRect(scroll, store, 0, 1)).toEqual({
      left: 70,
      top: 56,
      width: 360,
      height: 56,
    })
  })

  it('passes right-clicked cell (not activeCell) to CellContextMenu on multi-cell selection', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker({ cells: { 'sheet-1': { '0:0': '10', '1:1': '20' } } })
    const seenContexts: WorkbookContextMenuContext[] = []
    const ctxEvents: WorkbookCellPointerEvent[] = []
    const onSubAction = vi.fn()
    const onDrill = vi.fn()

    const ui: WorkbookUiOptions = {
      contextMenu: {
        items: (ctx) => {
          seenContexts.push(ctx)
          return [
            { id: 'deep.drill', label: '数据钻取', testId: 'ctx-drill', onClick: onDrill },
            { id: 'deep.sep', label: '', divider: true },
            {
              id: 'deep.float',
              label: '浮动行操作',
              testId: 'ctx-float',
              children: [
                {
                  id: 'deep.float.add',
                  label: '插入浮动行',
                  testId: 'ctx-float-add',
                  onClick: onSubAction,
                },
              ],
            },
          ]
        },
      },
    }

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        ui,
        onCellContextmenu: (e: WorkbookCellPointerEvent) => ctxEvents.push(e),
      }),
    }))
    await flushAsync()

    // Select A1:B2 with activeCell (focus) at B2 (row: 1, col: 1).
    store.setter(setSelectionAtom, {
      kind: 'range',
      sheetId: 'sheet-1',
      anchor: { row: 0, col: 0 },
      focus: { row: 1, col: 1 },
    })
    await flushAsync()
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 1, col: 1 })

    // Right-click A1 (0:0) inside A1:B2 -> menu ctx MUST target A1 (0, 0), NOT B2 (1, 1)!
    const cellA1 = view.container.querySelector<HTMLElement>('[data-cell="0:0"]')!
    cellA1.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 60,
      clientY: 50,
    }))
    await flushAsync()

    expect(ctxEvents).toHaveLength(1)
    expect(ctxEvents[0]).toMatchObject({ sheetId: 'sheet-1', row: 0, col: 0 })
    expect(ctxEvents[0].selection.range).toEqual({
      rowStart: 0,
      rowEnd: 1,
      colStart: 0,
      colEnd: 1,
    })
    expect(seenContexts.at(-1)).toMatchObject({ sheetId: 'sheet-1', row: 0, col: 0 })
    expect(seenContexts.at(-1)?.selection.activeCell).toMatchObject({ row: 1, col: 1 })

    const drillBtn = view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-drill"]')!
    expect(drillBtn.textContent).toBe('数据钻取')
    expect(view.container.querySelectorAll('[role="separator"]').length).toBeGreaterThanOrEqual(1)

    const floatTrigger = view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-float"]')!
    floatTrigger.click()
    await flushAsync()
    view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-float-add"]')!.click()
    await flushAsync()
    expect(onSubAction).toHaveBeenCalledTimes(1)
    expect(onSubAction.mock.calls[0]?.[0]).toMatchObject({ sheetId: 'sheet-1', row: 0, col: 0 })

    // Reopen on A1 and click primary custom item.
    cellA1.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 60,
      clientY: 50,
    }))
    await flushAsync()
    view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-drill"]')!.click()
    await flushAsync()
    expect(onDrill).toHaveBeenCalledTimes(1)
    expect(onDrill.mock.calls[0]?.[0]).toMatchObject({ sheetId: 'sheet-1', row: 0, col: 0 })
  })

  it('intercepts all 5 edit triggers via beforeBeginEdit with rect without clobbering api.hooks', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker({
      cells: { 'sheet-1': { '0:0': 'Locked', '0:1': 'Editable' } },
    })
    const intercepted: WorkbookBeforeBeginEditContext[] = []
    const dblClicked: WorkbookCellPointerEvent[] = []
    const beforeChanges: string[] = []

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        beforeBeginEdit: (ctx: WorkbookBeforeBeginEditContext) => {
          intercepted.push(ctx)
          return ctx.col === 0 ? false : true
        },
        onCellDblclick: (e: WorkbookCellPointerEvent) => dblClicked.push(e),
      }),
    }))
    await flushAsync()

    const api = createWorkbookApi(store)
    api.hooks({
      beforeChange: (event) => {
        beforeChanges.push(event.command)
      },
    })

    const cellA1 = view.container.querySelector<HTMLElement>('[data-cell="0:0"]')!
    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    const formula = view.container.querySelector<HTMLTextAreaElement>('[data-formula-input="true"]')!

    // 1. Double-click on A1 -> rejected once with trigger: 'dblclick' & rect + range.
    cellA1.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await flushAsync()
    expect(dblClicked).toHaveLength(1)
    expect(intercepted).toHaveLength(1)
    expect(intercepted[0]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 0,
      range: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      trigger: 'dblclick',
    })
    expect(intercepted[0].rect).not.toBeNull()
    expect(store.getter(editingSessionAtom).source).toBeNull()

    // 2. F2 on A1 -> rejected once with trigger: 'keyboard'.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
    await flushAsync()
    expect(intercepted).toHaveLength(2)
    expect(intercepted[1]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 0,
      trigger: 'keyboard',
    })
    expect(intercepted[1].initialDraft).toBeUndefined()
    expect(intercepted[1].rect).not.toBeNull()
    expect(store.getter(editingSessionAtom).source).toBeNull()

    // 3. Direct typing 'x' on A1 -> rejected once with trigger: 'keyboard' & initialDraft: 'x'.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }))
    await flushAsync()
    expect(intercepted).toHaveLength(3)
    expect(intercepted[2]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 0,
      trigger: 'keyboard',
      initialDraft: 'x',
    })
    expect(intercepted[2].rect).not.toBeNull()
    expect(store.getter(editingSessionAtom).source).toBeNull()

    // 4. FormulaBar focus on A1 -> rejected once with trigger: 'formula-bar' & blurs textarea!
    formula.focus()
    await flushAsync()
    expect(intercepted).toHaveLength(4)
    expect(intercepted[3]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 0,
      trigger: 'formula-bar',
    })
    expect(intercepted[3].rect).not.toBeNull()
    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(document.activeElement).not.toBe(formula)

    // 5. api.beginEditing() on A1 -> rejected once with trigger: 'api' & rect!
    expect(api.beginEditing()).toBe(false)
    expect(intercepted).toHaveLength(5)
    expect(intercepted[4]).toMatchObject({
      sheetId: 'sheet-1',
      row: 0,
      col: 0,
      trigger: 'api',
    })
    expect(intercepted[4].rect).not.toBeNull()
    expect(store.getter(editingSessionAtom).source).toBeNull()

    // Verify editing B1 succeeds AND api.hooks({ beforeChange }) was NOT clobbered!
    store.setter(setSelectionAtom, {
      kind: 'cell',
      sheetId: 'sheet-1',
      anchor: { row: 0, col: 1 },
      focus: { row: 0, col: 1 },
    })
    await flushAsync()
    expect(api.beginEditing()).toBe(true)
    api.setDraft('Updated')
    await api.commitEditing()
    await flushAsync()
    expect(runtime.cellData['sheet-1']['0:1']).toBe('Updated')
    expect(beforeChanges).toContain('cell.setInput')
  })

  it('guards sheet switching via async beforeSheetSwitch on tabs, nav buttons, and Ctrl+PageDown', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker()
    const seen: WorkbookBeforeSheetSwitch[] = []
    let nextDecision: () => Promise<boolean> = () => Promise.resolve(false)

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        beforeSheetSwitch: (ctx: WorkbookBeforeSheetSwitch) => {
          seen.push(ctx)
          return nextDecision()
        },
      }),
    }))
    await flushAsync()

    const sheet2Tab = view.container.querySelector<HTMLButtonElement>('[data-sheet-id="sheet-2"]')!
    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!

    // 1. Async cancel keeps sheet-1 active, and rapid double-click prompts only once.
    let resolveFirst: ((ok: boolean) => void) | undefined
    nextDecision = () => new Promise<boolean>((resolve) => { resolveFirst = resolve })
    sheet2Tab.click()
    sheet2Tab.click()
    await flushAsync()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      fromSheetId: 'sheet-1',
      toSheetId: 'sheet-2',
      source: 'tab',
    })
    resolveFirst?.(false)
    await flushAsync()
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('sheet-1')

    // 2. Ctrl+PageDown invokes guard with source: 'keyboard'; resolving true switches to sheet-2.
    nextDecision = () => Promise.resolve(true)
    frame.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'PageDown',
      ctrlKey: true,
      bubbles: true,
    }))
    await flushAsync()
    expect(seen).toHaveLength(2)
    expect(seen[1]).toMatchObject({
      fromSheetId: 'sheet-1',
      toSheetId: 'sheet-2',
      source: 'keyboard',
    })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('sheet-2')

    // 3. Prev nav button invokes guard with source: 'tab' and switches back to sheet-1.
    const prevNav = view.container.querySelector<HTMLButtonElement>(
      '.sheet-nav[data-direction="previous"]',
    )!
    prevNav.click()
    await flushAsync()
    expect(seen).toHaveLength(3)
    expect(seen[2]).toMatchObject({
      fromSheetId: 'sheet-2',
      toSheetId: 'sheet-1',
      source: 'tab',
    })
    expect(store.getter(activeWorkbookSheetAtom)?.id).toBe('sheet-1')
  })

  it('intercepts paste via beforePaste to cancel or transform pasted cells in one commit', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker({ cells: { 'sheet-1': { '0:0': 'Orig' } } })
    const seen: WorkbookBeforePaste[] = []
    let mode: 'cancel' | 'transform' = 'cancel'

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        beforePaste: (ctx: WorkbookBeforePaste): WorkbookBeforePasteResult => {
          seen.push(ctx)
          if (mode === 'cancel') return false
          return {
            cells: ctx.cells.map((row) => row.map((cell) => cell.trim().toUpperCase())),
          }
        },
      }),
    }))
    await flushAsync()

    const grid = view.container.querySelector<HTMLElement>('[data-workbook-grid="true"]')!
    const dispatchPaste = (plain: string) => {
      const clipboardData = {
        types: ['text/plain'],
        getData: (type: string) => (type === 'text/plain' ? plain : ''),
      }
      grid.dispatchEvent(
        Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData }),
      )
    }

    // 1. Cancelled paste does NOT invoke clipboard.paste RPC.
    dispatchPaste(' hello \tworld ')
    await flushAsync()
    expect(seen).toHaveLength(1)
    expect(seen[0].cells).toEqual([[' hello ', 'world ']])
    expect(runtime.pastePayloads).toHaveLength(0)
    expect(runtime.cellData['sheet-1']['0:0']).toBe('Orig')

    // 2. Transformed paste sends trimmed uppercase values in one commit.
    mode = 'transform'
    dispatchPaste(' hello \tworld ')
    await flushAsync()
    expect(seen).toHaveLength(2)
    expect(runtime.pastePayloads).toHaveLength(1)
    expect(runtime.pastePayloads[0].request.text).toBe('HELLO\tWORLD')
    expect(runtime.cellData['sheet-1']['0:0']).toBe('HELLO')
    expect(runtime.cellData['sheet-1']['0:1']).toBe('WORLD')
  })

  it('emits header-click and header-contextmenu for column and row headers', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker()
    const headerClicks: WorkbookHeaderPointerEvent[] = []
    const headerCtx: WorkbookHeaderPointerEvent[] = []
    const selectionKindsOnClick: string[] = []

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        onHeaderClick: (e: WorkbookHeaderPointerEvent) => {
          headerClicks.push(e)
          selectionKindsOnClick.push(store.getter(selectionSnapshotAtom).selection.kind)
        },
        onHeaderContextmenu: (e: WorkbookHeaderPointerEvent) => headerCtx.push(e),
      }),
    }))
    await flushAsync()

    const colB = view.container.querySelectorAll<HTMLButtonElement>(
      '.column-headers .sheet-heading-button',
    )[1]!
    const row3 = view.container.querySelectorAll<HTMLButtonElement>(
      '.row-headers .sheet-heading-button',
    )[2]!

    // Pointerdown + click on column B emits header-click ONCE after selection updates to column.
    colB.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: 180,
      clientY: 14,
    }))
    colB.click()
    await flushAsync()
    expect(headerClicks).toHaveLength(1)
    expect(headerClicks[0]).toMatchObject({
      sheetId: 'sheet-1',
      axis: 'column',
      index: 1,
      clientX: 180,
      clientY: 14,
    })
    expect(headerClicks[0].rect).not.toBeNull()
    expect(selectionKindsOnClick[0]).toBe('column')

    // Contextmenu on row 3 emits header-contextmenu.
    row3.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 20,
      clientY: 96,
    }))
    expect(headerCtx).toHaveLength(1)
    expect(headerCtx[0]).toMatchObject({
      sheetId: 'sheet-1',
      axis: 'row',
      index: 2,
      clientX: 20,
      clientY: 96,
    })
    expect(headerCtx[0].rect).not.toBeNull()
  })

  it('hides .add-sheet when ui.sheetAdd is false and preserves readOnly disabled default', async () => {
    const runtime = createExtendedMockWorker()
    const ui = ref<WorkbookUiOptions>({ sheetAdd: false })
    const readOnly = ref(false)

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => runtime.worker,
        ui: ui.value,
        readOnly: readOnly.value,
      }),
    }))
    await flushAsync()

    expect(view.container.querySelector('.add-sheet')).toBeNull()

    ui.value = {}
    readOnly.value = true
    await flushAsync()
    const addBtn = view.container.querySelector<HTMLButtonElement>('.add-sheet')
    expect(addBtn).not.toBeNull()
    expect(addBtn).toBeDisabled()
  })

  it('preserves ancestor submenu path across 3-level nested custom context menus', async () => {
    const store = createStore()
    const runtime = createExtendedMockWorker({ cells: { 'sheet-1': { '0:0': 'Root' } } })
    const onLevel3Click = vi.fn()
    const onSiblingClick = vi.fn()

    const ui: WorkbookUiOptions = {
      contextMenu: {
        items: () => [
          {
            id: 'level-1',
            label: 'Level 1',
            testId: 'ctx-level-1',
            children: [
              {
                id: 'level-2',
                label: 'Level 2',
                testId: 'ctx-level-2',
                children: [
                  {
                    id: 'level-3',
                    label: 'Level 3',
                    testId: 'ctx-level-3',
                    onClick: onLevel3Click,
                  },
                ],
              },
              {
                id: 'level-2-sibling',
                label: 'Level 2 Sibling',
                testId: 'ctx-level-2-sibling',
                onClick: onSiblingClick,
              },
            ],
          },
        ],
      },
    }

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
        ui,
      }),
    }))
    await flushAsync()

    const cellA1 = view.container.querySelector<HTMLElement>('[data-cell="0:0"]')!
    const openMenu = async () => {
      cellA1.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 60,
        clientY: 50,
      }))
      await flushAsync()
    }

    // 1. Click path: level-1 -> level-2 keeps level-1 expanded and exposes clickable level-3.
    await openMenu()
    const l1Trigger = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-level-1"]',
    )!
    l1Trigger.click()
    await flushAsync()
    expect(l1Trigger).toHaveAttribute('aria-expanded', 'true')

    const l2Trigger = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-level-2"]',
    )!
    l2Trigger.click()
    await flushAsync()
    expect(l1Trigger).toHaveAttribute('aria-expanded', 'true')
    expect(l2Trigger).toHaveAttribute('aria-expanded', 'true')

    const l3Item = view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-level-3"]')!
    expect(l3Item).not.toBeNull()
    l3Item.click()
    await flushAsync()
    expect(onLevel3Click).toHaveBeenCalledTimes(1)
    expect(onLevel3Click.mock.calls[0]?.[0]).toMatchObject({ sheetId: 'sheet-1', row: 0, col: 0 })

    // 2. Hover path: mouseenter level-1 -> level-2 stays open; hovering sibling leaf closes only level-2.
    await openMenu()
    const l1Hover = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-level-1"]',
    )!
    l1Hover.parentElement!.dispatchEvent(new MouseEvent('mouseenter'))
    await flushAsync()
    expect(l1Hover).toHaveAttribute('aria-expanded', 'true')

    const l2Hover = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-level-2"]',
    )!
    l2Hover.parentElement!.dispatchEvent(new MouseEvent('mouseenter'))
    await flushAsync()
    expect(l1Hover).toHaveAttribute('aria-expanded', 'true')
    expect(l2Hover).toHaveAttribute('aria-expanded', 'true')
    expect(view.container.querySelector('[data-testid="ctx-level-3"]')).not.toBeNull()

    const l2Sibling = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-level-2-sibling"]',
    )!
    l2Sibling.dispatchEvent(new MouseEvent('mouseenter'))
    await flushAsync()
    expect(l1Hover).toHaveAttribute('aria-expanded', 'true')
    expect(l2Hover).toHaveAttribute('aria-expanded', 'false')
    expect(view.container.querySelector('[data-testid="ctx-level-3"]')).toBeNull()

    l2Hover.parentElement!.dispatchEvent(new MouseEvent('mouseenter'))
    await flushAsync()
    view.container.querySelector<HTMLButtonElement>('[data-testid="ctx-level-3"]')!.click()
    await flushAsync()
    expect(onLevel3Click).toHaveBeenCalledTimes(2)
  })
})
