import { createStore } from '@einfach/core'
import {
  editingSessionAtom,
  offerNativeValidationConfirmationAtom,
  selectCellAtom,
  setViewportMetricsAtom,
  startEditingAtom,
  viewportMetricsAtom,
  type NativeDataValidationRule,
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
})

type SetInputPayload = RustWorkbookCommands['cell.setInput']['payload']
interface ValidationWorkerOptions extends MockWorkerOptions {
  readonly rules?: Record<string, NativeDataValidationRule | null>
  readonly onSetInput?: (
    payload: SetInputPayload,
  ) => { code: string; message: string; detail?: { title?: string; message?: string } } | null
}

function createValidationWorker(options: ValidationWorkerOptions = {}) {
  const base = createMockWorkbookWorker(options)
  let onMessage: ((event: MessageEvent) => void) | undefined
  const readCalls: Array<{ sheetId: string; row: number; col: number }> = []
  const setInputPayloads: SetInputPayload[] = []

  base.worker.addEventListener('message', (event) => onMessage?.(event))

  const worker: WorkerLike = {
    postMessage(message: unknown) {
      const req = message as { id: number; command: string; payload?: unknown }
      if (req.command === 'workbook.initialize') {
        const payload = req.payload as {
          sheets?: Array<{ id: string; name: string; defaults?: Record<string, unknown> }>
        } | undefined
        const initialized = (payload?.sheets ?? []).map((sheet, index) => ({
          id: sheet.id,
          index,
          name: sheet.name,
          ...(sheet.defaults ? { defaults: sheet.defaults } : {}),
        }))
        onMessage?.({ data: { id: req.id, ok: true, result: initialized } } as MessageEvent)
        return
      }
      if (req.command === 'validation.read') {
        const target = req.payload as { sheetId: string; row: number; col: number }
        readCalls.push(target)
        const rule = options.rules?.[`${target.row}:${target.col}`] ?? null
        onMessage?.({ data: { id: req.id, ok: true, result: rule } } as MessageEvent)
        return
      }
      if (req.command === 'cell.setInput') {
        const payload = req.payload as SetInputPayload
        setInputPayloads.push(payload)
        const rejected = options.onSetInput?.(payload) ?? null
        if (rejected) {
          onMessage?.({ data: { id: req.id, ok: false, error: rejected } } as MessageEvent)
          return
        }
      }
      base.worker.postMessage(message)
    },
    addEventListener(type, listener) { if (type === 'message') onMessage = listener },
    removeEventListener(type) { if (type === 'message') onMessage = undefined },
    terminate() { base.worker.terminate() },
  }
  return { ...base, worker, readCalls, setInputPayloads }
}

describe('Native data validation UI (V03)', () => {
  it('renders ValidationInputMessage for active cell and keeps it visible in readOnly mode', async () => {
    const store = createStore()
    const readOnly = ref(false)
    const runtime = createValidationWorker({
      rules: {
        '0:0': {
          kind: 'whole-number',
          min: 1,
          max: 10,
          ignoreBlank: true,
          inputMessage: { title: 'Quantity', message: 'Enter a number from 1 to 10.' },
        },
        '1:0': null,
      },
    })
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

    const note = view.container.querySelector<HTMLElement>('.validation-input-message')
    expect(note).toHaveAttribute('role', 'note')
    expect(note).toHaveAttribute('aria-label', 'Validation input message')
    expect(note?.querySelector('strong')).toHaveTextContent('Quantity')
    expect(note?.querySelector('p')).toHaveTextContent('Enter a number from 1 to 10.')

    readOnly.value = true
    await flushAsync()
    expect(view.container.querySelector('.validation-input-message')).not.toBeNull()

    store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 1, col: 0 } })
    await flushAsync()
    expect(view.container.querySelector('.validation-input-message')).toBeNull()
  })

  it('renders CellValidationList, chooses literal item, handles Escape, readOnly, and scroll clip', async () => {
    const store = createStore()
    const readOnly = ref(false)
    const runtime = createValidationWorker({
      rules: { '1:0': { kind: 'list', items: ['001', '=1+2', 'Approved'], ignoreBlank: true } },
    })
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

    store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 1, col: 0 } })
    await flushAsync()

    const select = view.container.querySelector<HTMLSelectElement>('select.cell-validation-list')!
    expect(select).toHaveAttribute('aria-label', 'Choose cell value')
    expect(select.style.top).toBe('56px')
    expect(select.style.left).toBe('144px')
    expect(Array.from(select.options).slice(1).map((o) => o.textContent))
      .toEqual(['001', '=1+2', 'Approved'])

    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    const bubble = vi.fn()
    frame.addEventListener('pointerdown', bubble)
    frame.addEventListener('dblclick', bubble)
    frame.addEventListener('keydown', bubble)

    select.focus()
    select.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    select.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    select.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await flushAsync()
    expect(bubble).not.toHaveBeenCalled()
    expect(runtime.setInputPayloads).toHaveLength(0)
    expect(document.activeElement).toBe(view.container.querySelector('[data-workbook-grid="true"]'))

    const readsBeforeScroll = runtime.readCalls.length
    const baseMetrics = store.getter(viewportMetricsAtom)
    store.setter(setViewportMetricsAtom, { ...baseMetrics, scrollTop: 120 })
    await flushAsync()
    expect(view.container.querySelector('select.cell-validation-list')).toBeNull()
    expect(runtime.readCalls.length).toBe(readsBeforeScroll)

    store.setter(setViewportMetricsAtom, { ...baseMetrics, scrollTop: 0 })
    await flushAsync()
    const restored = view.container.querySelector<HTMLSelectElement>('select.cell-validation-list')!
    expect(runtime.readCalls.length).toBe(readsBeforeScroll)

    restored.focus()
    restored.value = '1'
    restored.dispatchEvent(new Event('change', { bubbles: true }))
    await flushAsync()
    expect(runtime.setInputPayloads).toHaveLength(1)
    expect(runtime.setInputPayloads[0].request).toMatchObject({
      sheetId: 'sheet-1', row: 1, col: 0, input: "'=1+2",
    })
    expect(document.activeElement).toBe(view.container.querySelector('[data-workbook-grid="true"]'))

    readOnly.value = true
    await flushAsync()
    expect(view.container.querySelector('select.cell-validation-list')).toBeNull()
  })

  it('positions CellValidationList using custom sheet defaults and frozen panes', async () => {
    const store = createStore()
    const runtime = createValidationWorker({
      freeze: { rows: 2, cols: 1 },
      rules: { '1:0': { kind: 'list', items: ['A', 'B'], ignoreBlank: true } },
    })
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        defaults: { rowHeight: 40, colWidth: 160 },
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    store.setter(selectCellAtom, { sheetId: 'sheet-1', coord: { row: 1, col: 0 } })
    await flushAsync()
    const metrics = store.getter(viewportMetricsAtom)
    expect(metrics.rowHeight).toBe(40)
    expect(metrics.colWidth).toBe(160)

    store.setter(setViewportMetricsAtom, { ...metrics, scrollTop: 100, scrollLeft: 80 })
    await flushAsync()
    const select = view.container.querySelector<HTMLSelectElement>('select.cell-validation-list')!
    expect(select.style.top).toBe('168px')
    expect(select.style.left).toBe('264px')
  })

  it('renders ValidationErrorAlert for stop banner and warning dialog (Cancel & Continue)', async () => {
    const store = createStore()
    let mode: 'stop' | 'warning' = 'stop'
    const runtime = createValidationWorker({
      onSetInput(payload) {
        if (payload.request.validationConfirmation === 'continue') return null
        return mode === 'stop'
          ? {
              code: 'DATA_VALIDATION_FAILED',
              message: 'DATA_VALIDATION_FAILED',
              detail: { title: 'Blocked', message: 'Must be positive.' },
            }
          : {
              code: 'DATA_VALIDATION_WARNING',
              message: 'DATA_VALIDATION_WARNING',
              detail: { title: 'Check value', message: 'Outside recommended range.' },
            }
      },
    })
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION, store, renderer: 'dom', workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    const frame = view.container.querySelector<HTMLElement>('.sheet-grid-frame')!
    frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
    await flushAsync()
    const editor = view.container.querySelector<HTMLTextAreaElement>('[data-cell-editor] textarea')!
    editor.value = '-5'
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()

    const stopBanner = view.container.querySelector<HTMLElement>('aside.validation-stop-message')!
    expect(stopBanner).toHaveAttribute('role', 'status')
    expect(stopBanner).toHaveTextContent('Blocked')
    expect(stopBanner).toHaveTextContent('Must be positive.')
    expect(view.container.querySelector('dialog.validation-error-alert')).toBeNull()

    stopBanner.querySelector<HTMLButtonElement>('button')!.click()
    await flushAsync()
    expect(view.container.querySelector('aside.validation-stop-message')).toBeNull()
    expect(store.getter(editingSessionAtom).draft).toBe('-5')

    mode = 'warning'
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()
    const dialog = view.container.querySelector<HTMLDialogElement>('dialog.validation-error-alert')!
    expect(dialog).toHaveAttribute('open')
    expect(dialog).toHaveTextContent('Check value')
    Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!.click()
    await flushAsync()
    expect(view.container.querySelector('dialog.validation-error-alert')).toBeNull()
    expect(store.getter(editingSessionAtom).draft).toBe('-5')
    expect(runtime.cellData['sheet-1']?.['0:0']).toBeUndefined()

    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAsync()
    const dialog2 = view.container.querySelector<HTMLDialogElement>('dialog.validation-error-alert')!
    Array.from(dialog2.querySelectorAll('button')).find((b) => b.textContent === 'Continue')!.click()
    await flushAsync()
    expect(view.container.querySelector('dialog.validation-error-alert')).toBeNull()
    expect(runtime.setInputPayloads.at(-1)?.request.validationConfirmation).toBe('continue')
    expect(runtime.cellData['sheet-1']?.['0:0']).toBe('-5')
  })

  it('opens ValidationErrorAlert safely in Shadow DOM when showModal is absent', async () => {
    const store = createStore()
    const origShowModal = HTMLDialogElement.prototype.showModal
    const origClose = HTMLDialogElement.prototype.close
    Reflect.set(HTMLDialogElement.prototype, 'showModal', undefined)
    Reflect.set(HTMLDialogElement.prototype, 'close', undefined)
    try {
      const runtime = createValidationWorker()
      const view = mountVue(
        defineComponent({
          setup: () => () => h(Spreadsheet, {
            definition: SAMPLE_DEFINITION,
            store,
            renderer: 'dom',
            locale: 'zh',
            workerFactory: () => runtime.worker,
          }),
        }),
        { shadow: true },
      )
      await flushAsync()
      store.setter(startEditingAtom, {
        sheetId: 'sheet-1', cell: { row: 0, col: 0 }, source: 'cell', draft: 'abc',
      })
      store.setter(offerNativeValidationConfirmationAtom, {
        error: new Error('DATA_VALIDATION_INFORMATION'),
        operation: { command: 'cell.setInput' },
      })
      await flushAsync()

      const dialog = view.container.querySelector<HTMLDialogElement>('dialog.validation-error-alert')!
      expect(dialog).toHaveAttribute('open')
      expect(dialog).toHaveTextContent('数据验证信息')
      expect(dialog).toHaveTextContent('是否继续使用此输入？')

      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      await flushAsync()
      expect(view.container.querySelector('dialog.validation-error-alert')).toBeNull()
    } finally {
      Reflect.set(HTMLDialogElement.prototype, 'showModal', origShowModal)
      Reflect.set(HTMLDialogElement.prototype, 'close', origClose)
    }
  })
})
