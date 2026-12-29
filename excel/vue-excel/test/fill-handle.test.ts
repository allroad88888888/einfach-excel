import { createStore } from '@einfach/core'
import {
  directionalFillFeedbackAtom,
  fillHandleDragAtom,
  selectAllAtom,
  selectCellAtom,
  selectionSnapshotAtom,
  setViewportMetricsAtom,
  viewportMetricsAtom,
  type RustWorkbookCommands,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { Spreadsheet } from '../src/index'
import {
  createMockWorkbookWorker,
  SAMPLE_DEFINITION,
  type MockWorkerOptions,
} from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => {
  cleanupMounted()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type FillPayload = RustWorkbookCommands['range.fill']['payload']

interface FillWorkerOptions extends MockWorkerOptions {
  readonly fillError?: string
}

function createFillWorker(options: FillWorkerOptions = {}) {
  const base = createMockWorkbookWorker(options)
  let onMessage: ((event: MessageEvent) => void) | undefined
  let revision = 10
  const fillRequests: FillPayload[] = []

  base.worker.addEventListener('message', (event) => onMessage?.(event))

  const worker: WorkerLike = {
    postMessage(message: unknown) {
      const req = message as { id: number; command: string; payload?: unknown }
      if (req.command === 'range.fill') {
        const payload = req.payload as FillPayload
        fillRequests.push(payload)
        if (options.fillError) {
          onMessage?.({
            data: {
              id: req.id,
              ok: false,
              error: { code: 'FILL_FAILED', message: options.fillError },
            },
          } as MessageEvent)
          return
        }
        revision += 1
        const range = payload.request.range
        const affectedRange = payload.request.adjacent
          ? {
              rowStart: range.rowEnd + 1,
              rowEnd: Math.min(range.rowEnd + 3, payload.request.adjacent.rowLimit - 1),
              colStart: range.colStart,
              colEnd: range.colEnd,
            }
          : range
        const sheetMap = (base.cellData[payload.request.sheetId] ??= {})
        for (let r = affectedRange.rowStart; r <= affectedRange.rowEnd; r += 1) {
          for (let c = affectedRange.colStart; c <= affectedRange.colEnd; c += 1) {
            sheetMap[`${r}:${c}`] ??= 'Filled'
          }
        }
        onMessage?.({
          data: {
            id: req.id,
            ok: true,
            result: {
              acknowledgement: {
                sheetId: payload.request.sheetId,
                requestId: payload.request.requestId,
                revision,
                affectedRange,
              },
              projection: {
                ...payload.projection,
                revision,
                cells: Object.entries(sheetMap).map(([key, displayValue]) => {
                  const [row, col] = key.split(':').map(Number)
                  return { row, col, displayValue }
                }),
              },
              sizes: { rowHeights: [], colWidths: [] },
            },
          },
        } as MessageEvent)
        return
      }
      base.worker.postMessage(message)
    },
    addEventListener(type, listener) { if (type === 'message') onMessage = listener },
    removeEventListener(type) { if (type === 'message') onMessage = undefined },
    terminate() { base.worker.terminate() },
  }
  return { ...base, worker, fillRequests }
}

function stubPointerEvent() {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number
    readonly isPrimary: boolean
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.isPrimary = init.isPrimary ?? true
    }
  })
}

function configureScrollBox(scroll: HTMLDivElement) {
  Object.defineProperties(scroll, {
    clientWidth: { value: 646, configurable: true },
    clientHeight: { value: 428, configurable: true },
    offsetWidth: { value: 646, configurable: true },
  })
  scroll.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 646, bottom: 428, width: 646, height: 428, x: 0, y: 0, toJSON() {},
  })
}

describe('FillHandle drag-fill', () => {
  it('renders on editable single-region selection and hides when readOnly, editing, or select-all', async () => {
    const store = createStore()
    const readOnly = ref(false)
    const runtime = createFillWorker({ cells: { 'sheet-1': { '0:0': '1' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        readOnly: readOnly.value,
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    const handle = view.container.querySelector<HTMLButtonElement>('button.fill-handle')
    expect(handle).toHaveAttribute('aria-label', 'Drag to fill')

    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
    await flushAsync()
    expect(view.container.querySelector('button.fill-handle')).toBeNull()

    const editor = view.container.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushAsync()
    expect(view.container.querySelector('button.fill-handle')).not.toBeNull()

    store.setter(selectAllAtom, 'sheet-1')
    await flushAsync()
    expect(view.container.querySelector('button.fill-handle')).toBeNull()

    store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 0, col: 0 } })
    await flushAsync()
    expect(view.container.querySelector('button.fill-handle')).not.toBeNull()

    readOnly.value = true
    await flushAsync()
    expect(view.container.querySelector('button.fill-handle')).toBeNull()
  })

  it('previews pointer drag, supports Ctrl copy, commits on pointerup, and cancels on Escape', async () => {
    stubPointerEvent()
    const store = createStore()
    const runtime = createFillWorker({ cells: { 'sheet-1': { '1:0': '10' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION, store, renderer: 'dom', workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()
    store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 1, col: 0 } })
    await flushAsync()

    configureScrollBox(view.container.querySelector<HTMLDivElement>('.sheet-scroll')!)
    const button = view.container.querySelector<HTMLButtonElement>('button.fill-handle')!
    button.setPointerCapture = vi.fn()
    button.hasPointerCapture = vi.fn(() => true)
    button.releasePointerCapture = vi.fn()

    button.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, pointerId: 1, clientX: 100, clientY: 80,
    }))
    await flushAsync()
    button.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, button: 0, pointerId: 1, clientX: 100, clientY: 160,
    }))
    await flushAsync()
    expect(view.container.querySelector('[data-testid="fill-preview"]')).not.toBeNull()
    expect(store.getter(fillHandleDragAtom)?.direction).toBe('down')

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await flushAsync()
    expect(view.container.querySelector('[data-testid="fill-preview"]')).toBeNull()
    expect(runtime.fillRequests).toHaveLength(0)

    button.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, pointerId: 2, clientX: 100, clientY: 80,
    }))
    await flushAsync()
    button.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, button: 0, pointerId: 2, clientX: 100, clientY: 160,
    }))
    await flushAsync()
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true, bubbles: true }),
    )
    await flushAsync()
    expect(button).toHaveAttribute('data-mode', 'copy')

    button.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, button: 0, pointerId: 2, clientX: 100, clientY: 160, ctrlKey: true,
    }))
    await flushAsync()

    expect(runtime.fillRequests).toHaveLength(1)
    expect(runtime.fillRequests[0].request).toMatchObject({
      sheetId: 'sheet-1',
      direction: 'down',
      auto: false,
      sourceRange: { rowStart: 1, rowEnd: 1, colStart: 0, colEnd: 0 },
    })
    expect(runtime.fillRequests[0].request.range.rowEnd).toBeGreaterThan(1)
    expect(store.getter(selectionSnapshotAtom).range.rowEnd)
      .toBe(runtime.fillRequests[0].request.range.rowEnd)
    expect(document.activeElement).toBe(view.container.querySelector('[data-workbook-grid="true"]'))
  })

  it('commits adjacent fill-down on double-click', async () => {
    const store = createStore()
    const runtime = createFillWorker({ cells: { 'sheet-1': { '0:0': '1', '0:1': 'A', '1:1': 'B' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION, store, renderer: 'dom', workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    const button = view.container.querySelector<HTMLButtonElement>('button.fill-handle')!
    button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    await flushAsync()

    expect(runtime.fillRequests).toHaveLength(1)
    expect(runtime.fillRequests[0].request).toMatchObject({
      sheetId: 'sheet-1', direction: 'down', auto: true, adjacent: { rowLimit: 40 },
    })
    expect(document.activeElement).toBe(view.container.querySelector('[data-workbook-grid="true"]'))
  })

  it('displays directionalFillFeedbackAtom error in WorkbookFooter with role="alert"', async () => {
    const store = createStore()
    const errorMessage = 'No adjacent column has data below the selection.'
    const runtime = createFillWorker({
      cells: { 'sheet-1': { '0:0': '1' } },
      fillError: errorMessage,
    })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION, store, renderer: 'dom', workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    const button = view.container.querySelector<HTMLButtonElement>('button.fill-handle')!
    button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    await flushAsync()

    expect(store.getter(directionalFillFeedbackAtom).error).toBe(errorMessage)
    const alert = view.container.querySelector<HTMLElement>(
      'footer.workbook-footer [role="alert"][aria-label="Fill error"]',
    )
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toBe(errorMessage)
  })
})

describe('FrozenGrid zero-width resize resilience', () => {
  it('avoids negative widths at zero or narrow viewport and recovers cleanly when resized > 0', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({
      cells: { 'sheet-1': { '0:0': 'Corner', '0:1': 'Top', '1:0': 'Left', '1:1': 'Body' } },
      freeze: { rows: 1, cols: 1 },
    })
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION, store, renderer: 'canvas', workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()
    const initial = store.getter(viewportMetricsAtom)

    store.setter(setViewportMetricsAtom, { ...initial, viewportWidth: 0, viewportHeight: 0 })
    await flushAsync()
    expect(view.container.querySelectorAll('.frozen-pane')).toHaveLength(0)
    expect(view.container.querySelector('.frozen-column-headers')).toBeNull()
    expect(view.container.querySelector('.frozen-row-headers')).toBeNull()

    store.setter(setViewportMetricsAtom, { ...initial, viewportWidth: 80, viewportHeight: 200 })
    await flushAsync()
    expect(view.container.querySelector('[data-frozen-pane="top"]')).toBeNull()
    const narrowLeft = view.container.querySelector<HTMLElement>('[data-frozen-pane="left"]')!
    expect(narrowLeft.style.width).toBe('80px')
    expect(narrowLeft.style.height).toBe('172px')

    store.setter(setViewportMetricsAtom, { ...initial, viewportWidth: 600, viewportHeight: 400 })
    await flushAsync()
    const topPane = view.container.querySelector<HTMLElement>('[data-frozen-pane="top"]')!
    const leftPane = view.container.querySelector<HTMLElement>('[data-frozen-pane="left"]')!
    expect(topPane.style.width).toBe('480px')
    expect(topPane.style.height).toBe('28px')
    expect(leftPane.style.width).toBe('120px')
    expect(leftPane.style.height).toBe('372px')
    expect(view.container.querySelector('.frozen-column-headers')).not.toBeNull()
    expect(view.container.querySelector('.frozen-row-headers')).not.toBeNull()
  })
})
