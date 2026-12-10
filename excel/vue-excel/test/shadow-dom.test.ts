import { createStore } from '@einfach/core'
import { createCanvas, onPointerDown } from '@einfach-excel/canvas'
import { createCanvasCells } from '@einfach-excel/canvas-cells'
import {
  cellContextMenuAtom,
  openCellContextMenuAtom,
  runSystemClipboardAtom,
  runWorkbookSheetCommandAtom,
  sheetTabsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { Spreadsheet } from '../src/index'
import { workbookCellAtPoint } from '../src/grid/workbook-grid-hit-test'
import { createMockWorkbookWorker, SAMPLE_DEFINITION } from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => cleanupMounted())

describe('Shadow DOM (Wujie) isolation and root-aware DOM APIs', () => {
  it('routes packages/canvas and packages/canvas-cells hit-tests through shadowRoot.elementFromPoint', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const canvas = document.createElement('canvas')
    shadow.appendChild(canvas)
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 240,
      height: 56,
      right: 240,
      bottom: 56,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    // Simulate real browser Shadow DOM: document.elementFromPoint returns host, shadowRoot returns canvas.
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => host,
    })
    Object.defineProperty(shadow, 'elementFromPoint', {
      configurable: true,
      value: () => canvas,
    })

    const down = vi.fn()
    const surface = createCanvas(canvas, { store: createStore(), width: 240, height: 56 })
    surface.createCell({ x: 0, y: 0, width: 120, height: 28 }, () => {
      onPointerDown(down)
      return () => {}
    })
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), {
      clientX: 20,
      clientY: 10,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    }))
    expect(down).toHaveBeenCalledTimes(1)
    surface.dispose()

    const renderer = createCanvasCells(
      canvas,
      { window: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, cells: [{ row: 0, col: 0, displayValue: 'Hi' }] },
      { store: createStore() },
    )
    renderer.flush()
    expect(workbookCellAtPoint(20, 10, canvas)).toEqual({ row: 0, col: 0 })
    renderer.dispose()
    host.remove()
  })

  it('handles CellEditor focus, SheetTabRenameInput, CellContextMenu, and copy highlight inside open ShadowRoot', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': 'Shadow' } } })

    const view = mountVue(
      defineComponent({
        setup: () => () => h(Spreadsheet, {
          definition: SAMPLE_DEFINITION,
          store,
          renderer: 'dom',
          workerFactory: () => runtime.worker,
        }),
      }),
      { shadow: true },
    )
    await flushAsync()

    const shadow = view.root as ShadowRoot
    const cellA1 = shadow.querySelector<HTMLElement>('[data-cell="0:0"]')!
    Object.defineProperty(shadow, 'elementFromPoint', {
      configurable: true,
      value: () => cellA1,
    })
    Object.defineProperty(shadow, 'elementsFromPoint', {
      configurable: true,
      value: () => [cellA1],
    })
    expect(workbookCellAtPoint(10, 10, shadow)).toEqual({ row: 0, col: 0 })

    // 1) CellEditor focus & restore inside ShadowRoot.
    const frame = shadow.querySelector<HTMLElement>('.sheet-grid-frame')!
    const grid = shadow.querySelector<HTMLElement>('[data-workbook-grid="true"]')!
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, composed: true }))
    await flushAsync()
    const editor = shadow.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    expect(shadow.activeElement).toBe(editor)
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))
    await flushAsync()
    expect(shadow.activeElement).toBe(grid)

    // 2) Copy highlight dismissal via ShadowRoot Escape.
    await store.setter(runSystemClipboardAtom, { operation: 'copy', write: async () => {} })
    await flushAsync()
    expect(shadow.querySelector('.copied-range-highlight')).not.toBeNull()
    grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))
    await flushAsync()
    expect(shadow.querySelector('.copied-range-highlight')).toBeNull()

    // 3) CellContextMenu arrow navigation via shadowRoot.activeElement & outside pointerdown dismiss.
    store.setter(openCellContextMenuAtom, { x: 40, y: 40 })
    await flushAsync()
    const menu = shadow.querySelector<HTMLElement>('.cell-context-menu')!
    const items = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    expect(shadow.activeElement).toBe(items[0])
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }))
    expect(shadow.activeElement).toBe(items[1])
    grid.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
    await flushAsync()
    expect(store.getter(cellContextMenuAtom)).toBeNull()

    // 4) SheetTabRenameInput commits when clicking outside controls inside ShadowRoot.
    await store.setter(runWorkbookSheetCommandAtom, { operation: 'begin-rename', sheetId: 'sheet-1' })
    await flushAsync()
    const renameInput = shadow.querySelector<HTMLInputElement>('.sheet-tab-rename input')!
    expect(renameInput).not.toBeNull()
    renameInput.value = 'Renamed'
    renameInput.dispatchEvent(new Event('input', { bubbles: true }))
    grid.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
    await flushAsync()
    expect(store.getter(sheetTabsAtom).rename).toBeNull()
    expect(shadow.querySelector('[data-sheet-id="sheet-1"]')).toHaveTextContent('Renamed')
  })
})
