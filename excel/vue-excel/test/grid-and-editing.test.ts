import { createStore } from '@einfach/core'
import {
  editingDraftAtom,
  editingSessionAtom,
  selectionSnapshotAtom,
  setViewportScrollAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { Spreadsheet } from '../src/index'
import { createMockWorkbookWorker, SAMPLE_DEFINITION } from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => cleanupMounted())

describe('Grid rendering, frozen panes, scroll echo guard, and editing', () => {
  it('mounts canvas renderer with cellPaintHooks and frozen panes', async () => {
    const after = vi.fn()
    const runtime = createMockWorkbookWorker({
      cells: { 'sheet-1': { '0:0': 'Header', '1:0': 'Row 1' } },
      freeze: { rows: 1, cols: 0 },
    })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => runtime.worker,
        cellPaintHooks: { after },
      }),
    }))
    await flushAsync()

    const canvases = view.container.querySelectorAll('canvas[role="img"]')
    expect(canvases.length).toBeGreaterThanOrEqual(2)
    expect(view.container.querySelector('.frozen-viewport')).not.toBeNull()
    expect(view.container.querySelector('[data-frozen-pane="top"]')).not.toBeNull()
    expect(view.container.querySelector('.frozen-row-headers')).not.toBeNull()
    expect(after).toHaveBeenCalled()
  })

  it('supports DOM fallback renderer and scroll echo guard', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': 'Alpha', '0:1': 'Beta' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    expect(view.container.querySelector('table.spreadsheet-grid')).not.toBeNull()
    expect(view.container.querySelector('[data-cell="0:0"]')).toHaveTextContent('Alpha')

    const scroll = view.container.querySelector<HTMLDivElement>('.sheet-scroll')!
    Object.defineProperty(scroll, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(scroll, 'clientHeight', { value: 300, configurable: true })
    Object.defineProperty(scroll, 'scrollWidth', { value: 1200, configurable: true })
    Object.defineProperty(scroll, 'clientWidth', { value: 400, configurable: true })

    // Native scroll updates store without echoing back and rewinding compositor scroll.
    scroll.scrollTop = 140
    scroll.dispatchEvent(new Event('scroll'))
    scroll.scrollTop = 180
    await flushAsync()
    expect(store.getter(viewportMetricsAtom).scrollTop).toBe(140)
    expect(scroll.scrollTop).toBe(180)

    // Commanded scroll from store updates DOM scrollTop (clamped to sheetHeight - viewportHeight = 224).
    store.setter(setViewportScrollAtom, { scrollTop: 200, scrollLeft: 60 })
    await flushAsync()
    expect(scroll.scrollTop).toBe(200)
    expect(scroll.scrollLeft).toBe(60)
  })

  it('handles keyboard navigation, cell editor Enter/Tab/Escape/Alt+Enter, FormulaBar, and NameBox', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': 'Init' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!

    // Start editing with F2 -> Alt+Enter line break -> Enter commits & moves down.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
    await flushAsync()
    const editor = view.container.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    expect(editor).not.toBeNull()
    expect(editor.value).toBe('Init')

    editor.setSelectionRange(4, 4)
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }))
    await flushAsync()
    expect(store.getter(editingDraftAtom)).toBe('Init\n')

    editor.value = 'Line1\nLine2'
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()

    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(runtime.cellData['sheet-1']['0:0']).toBe('Line1\nLine2')
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 1, col: 0 })

    // Printable character starts edit -> Tab commits & moves right.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'X', bubbles: true }))
    await flushAsync()
    const editor2 = view.container.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    editor2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    await flushAsync()
    expect(runtime.cellData['sheet-1']['1:0']).toBe('X')
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 1, col: 1 })

    // Escape cancels editing without committing.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', bubbles: true }))
    await flushAsync()
    const editor3 = view.container.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    editor3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushAsync()
    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(runtime.cellData['sheet-1']['1:1']).toBeUndefined()

    // NameBox jumps to C3 (row 2, col 2).
    const nameBox = view.container.querySelector<HTMLInputElement>('.name-box')!
    nameBox.focus()
    nameBox.value = 'C3'
    nameBox.dispatchEvent(new Event('input', { bubbles: true }))
    nameBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 2, col: 2 })

    // FormulaBar edits C3 and commits on Enter.
    const formula = view.container.querySelector<HTMLTextAreaElement>('[data-formula-input="true"]')!
    formula.focus()
    formula.value = '=1+2'
    formula.dispatchEvent(new Event('input', { bubbles: true }))
    formula.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()
    expect(runtime.cellData['sheet-1']['2:2']).toBe('=1+2')
  })
})
