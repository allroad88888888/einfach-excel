import { createStore } from '@einfach/core'
import {
  activeSheetZoomAtom,
  configureHostControlsAtom,
  editingSessionAtom,
  hostControlsAtom,
  selectionSnapshotAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { Spreadsheet, type WorkbookUiOptions } from '../src/index'
import { createMockWorkbookWorker, SAMPLE_DEFINITION } from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => cleanupMounted())

describe('Host controls and element-preview compatibility', () => {
  it('preserves pre-configured readOnly & allowSheetStructure on injected store when props are omitted', async () => {
    const store = createStore()
    await store.setter(configureHostControlsAtom, { readOnly: true, allowSheetStructure: false })
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': '42' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        workerFactory: () => runtime.worker,
        class: 'preview-workbook',
        style: { height: '500px' },
      }),
    }))
    await flushAsync()

    expect(store.getter(hostControlsAtom)).toMatchObject({
      readOnly: true,
      allowSheetStructure: false,
    })
    expect(runtime.configuredControls.at(-1)).toMatchObject({
      readOnly: true,
      allowSheetStructure: false,
    })

    // Verify class & style merging on .einfach-spreadsheet + required DOM selectors.
    const root = view.container.firstElementChild as HTMLElement
    expect(root).toHaveClass('einfach-spreadsheet', 'preview-workbook')
    expect(root.style.height).toBe('500px')
    expect(view.container.querySelector('[data-runtime-state="ready"]')).not.toBeNull()
    expect(view.container.querySelector('.rust-runtime-status')).not.toBeNull()
    expect(view.container.querySelector('[data-workbook-grid="true"]')).toHaveAttribute('tabindex', '0')
    expect(view.container.querySelector('.sheet-scroll')).not.toBeNull()
    expect(view.container.querySelector('.sheet-corner')).not.toBeNull()
    expect(view.container.querySelector('.workbook-footer')).not.toBeNull()
    expect(view.container.querySelector('.workbook-sheet-controls')).not.toBeNull()
    expect(view.container.querySelector('.status-items')).not.toBeNull()
    expect(view.container.querySelector('.selection-status')).not.toBeNull()
    expect(view.container.querySelector('.selection-statistics')).not.toBeNull()
    expect(view.container.querySelector('.zoom-control')).not.toBeNull()
  })

  it('explicit readOnly blocks editing and sheet-add while keeping navigation, zoom, copy, and stats', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': '10', '0:1': '20' } } })
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        readOnly: true,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    // Add-sheet is disabled and formula bar is readonly.
    const addSheet = view.container.querySelector<HTMLButtonElement>('.add-sheet')!
    expect(addSheet).toBeDisabled()
    const formulaInput = view.container.querySelector<HTMLTextAreaElement>('[data-formula-input="true"]')!
    expect(formulaInput).toHaveAttribute('readonly')

    // Double-click and typing do not enter editing mode.
    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    const cellA1 = view.container.querySelector<HTMLElement>('[data-cell="0:0"]')!
    cellA1.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    await flushAsync()
    expect(store.getter(editingSessionAtom).source).toBeNull()
    expect(view.container.querySelector('[data-cell-editor="true"]')).toBeNull()

    // Keyboard navigation still works.
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushAsync()
    expect(store.getter(selectionSnapshotAtom).activeCell).toMatchObject({ row: 0, col: 1 })

    // Zoom still works.
    const zoomIn = view.container.querySelector<HTMLButtonElement>('.zoom-control button[aria-label="Zoom in"]')!
    zoomIn.click()
    await flushAsync()
    expect(store.getter(activeSheetZoomAtom)).toBe(110)

    // Selection statistics still render.
    expect(view.container.querySelector('.selection-statistics')).toHaveTextContent('Sum: 30')
  })

  it('applies ui visibility toggles and header dimensions dynamically', async () => {
    const runtime = createMockWorkbookWorker()
    const ui = ref<WorkbookUiOptions>({
      header: false,
      formulaBar: false,
      sheetBar: false,
      statusBar: false,
      rowHeaderWidth: 0,
      columnHeaderHeight: 0,
    })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => runtime.worker,
        ui: ui.value,
      }),
    }))
    await flushAsync()

    expect(view.container.querySelector('.workbook-header')).toBeNull()
    expect(view.container.querySelector('.formula-bar')).toBeNull()
    expect(view.container.querySelector('.workbook-sheet-controls')).toBeNull()
    expect(view.container.querySelector('.zoom-control')).toBeNull()
    expect(view.container.querySelector('.sheet-corner')).toBeNull()

    ui.value = { header: true, formulaBar: true, sheetBar: true, statusBar: true }
    await flushAsync()

    expect(view.container.querySelector('.workbook-header')).not.toBeNull()
    expect(view.container.querySelector('.formula-bar')).not.toBeNull()
    expect(view.container.querySelector('.workbook-sheet-controls')).not.toBeNull()
    expect(view.container.querySelector('.zoom-control')).not.toBeNull()
    expect(view.container.querySelector('.sheet-corner')).not.toBeNull()
  })
})
