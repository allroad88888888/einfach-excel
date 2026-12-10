import { createStore } from '@einfach/core'
import {
  runSystemClipboardAtom,
  type VisibleProjectionResult,
} from '@einfach-excel/spreadsheet-ui-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import {
  renderSpreadsheetRangeAsPng,
  Spreadsheet,
  translateWorkbookFeedback,
  useWorkbookClipboard,
  useWorkbookEditing,
  useWorkbookRuntime,
  useWorkbookSelection,
  useWorkbookSheetTabs,
  WorkbookRuntimeProvider,
  type UiLocale,
} from '../src/index'
import { createMockWorkbookWorker, SAMPLE_DEFINITION } from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => {
  cleanupMounted()
  vi.unstubAllGlobals()
})

describe('Clipboard highlight, SelectionStatus loadable, i18n feedback, and utilities', () => {
  it('renders copied-range highlight and dismisses on outside pointerdown', async () => {
    const store = createStore()
    const runtime = createMockWorkbookWorker({ cells: { 'sheet-1': { '0:0': '10' } } })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        store,
        renderer: 'dom',
        workerFactory: () => runtime.worker,
      }),
    }))
    await flushAsync()

    await store.setter(runSystemClipboardAtom, { operation: 'copy', write: async () => {} })
    await flushAsync()
    expect(view.container.querySelector('.copied-range-highlight')).not.toBeNull()

    // Clicking outside the copied cell dismisses the highlight.
    const cellB2 = view.container.querySelector<HTMLElement>('[data-cell="1:1"]')!
    cellB2.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
    await flushAsync()
    expect(view.container.querySelector('.copied-range-highlight')).toBeNull()
  })

  it('tracks SelectionStatus via @einfach/vue loadable() and supports en/zh locale switching', async () => {
    let resolveAggregate: ((value: {
      count: number
      numericCount: number
      sum: number
      average: number
      min: number
      max: number
      revision: number
    }) => void) | undefined

    const runtime = createMockWorkbookWorker({
      cells: { 'sheet-1': { '0:0': '10', '0:1': '20' } },
      aggregatePromise: () => new Promise((resolve) => { resolveAggregate = resolve }),
    })

    const locale = ref<UiLocale>('en')
    const onUpdateLocale = vi.fn((next: UiLocale) => { locale.value = next })
    const workerFactory = () => runtime.worker

    vi.stubGlobal('ClipboardItem', class MockClipboardItem {
      readonly payload: Record<string, Promise<Blob>>
      constructor(payload: Record<string, Promise<Blob>>) {
        this.payload = payload
      }
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: vi.fn(() => Promise.resolve()) },
    })

    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory,
        locale: locale.value,
        'onUpdate:locale': onUpdateLocale,
      }),
    }))
    await flushAsync()

    const stats = view.container.querySelector('.selection-statistics')!
    expect(stats).toHaveTextContent('Calculating selection…')

    resolveAggregate?.({
      count: 2,
      numericCount: 2,
      sum: 30,
      average: 15,
      min: 10,
      max: 20,
      revision: 1,
    })
    await flushAsync()

    expect(stats).toHaveTextContent('Sum: 30')
    expect(stats).toHaveTextContent('Average: 15')

    // Click statistic to copy and verify status feedback.
    const sumButton = view.container.querySelector<HTMLButtonElement>('button[aria-label="Copy Sum"]')!
    sumButton.click()
    await flushAsync()
    expect(view.container.querySelector('.statistic-copy-feedback')).toHaveTextContent('Copied Sum.')

    // Switch locale via header select -> emits update:locale & translates labels + feedback to zh.
    const select = view.container.querySelector<HTMLSelectElement>('.language-select')!
    select.value = 'zh'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await flushAsync()
    expect(onUpdateLocale).toHaveBeenCalledWith('zh')
    expect(stats).toHaveTextContent('求和: 30')
    expect(view.container.querySelector('.statistic-copy-feedback')).toHaveTextContent('已复制求和。')
  })

  it('translates English & Chinese feedback messages and preserves unknown errors', () => {
    expect(translateWorkbookFeedback('en', 'HOST_READ_ONLY')).toBe('This workbook is read-only.')
    expect(translateWorkbookFeedback('zh', 'HOST_READ_ONLY')).toBe('当前工作簿为只读状态。')
    expect(translateWorkbookFeedback('zh', 'Copied 2 × 3 cells.')).toBe('已复制 2 × 3 个单元格。')
    expect(translateWorkbookFeedback('zh', 'Copied 2 × 3 cells as markdown.')).toBe('已将 2 × 3 个单元格复制为 Markdown。')
    expect(translateWorkbookFeedback('zh', 'Copied Sum.')).toBe('已复制求和。')
    expect(translateWorkbookFeedback('zh', 'Custom unknown diagnostic')).toBe('Custom unknown diagnostic')
  })

  it('exposes composables and exports a PNG Blob via renderSpreadsheetRangeAsPng', async () => {
    const runtime = createMockWorkbookWorker()
    let summary = ''

    const Inspector = defineComponent({
      setup() {
        const rt = useWorkbookRuntime()
        const sel = useWorkbookSelection()
        const ed = useWorkbookEditing()
        const tabs = useWorkbookSheetTabs()
        const clip = useWorkbookClipboard()
        return () => {
          summary = `${rt.isReady.value}:${sel.cellCount.value}:${ed.isEditing.value}:${tabs.visible.value.length}:${clip.copySource.value.ranges.length}`
          return h('div', summary)
        }
      },
    })

    mountVue(defineComponent({
      setup: () => () => h(WorkbookRuntimeProvider, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => runtime.worker,
      }, { default: () => h(Inspector) }),
    }))
    await flushAsync()
    expect(summary).toBe('true:1:false:2:0')

    const snapshot: VisibleProjectionResult = {
      kind: 'visible-window',
      sheetId: 'sheet-1',
      requestId: 1,
      window: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 },
      cells: [{ row: 0, col: 0, displayValue: 'PNG' }],
    }
    const blob = await renderSpreadsheetRangeAsPng(snapshot)
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/png')
    expect(blob.size).toBeGreaterThan(0)
  })
})
