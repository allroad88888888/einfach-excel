import { createStore } from '@einfach/core'
import {
  spreadsheetRuntimeAtom,
  workbookDocumentAtom,
  type RustWorkbookDefinition,
} from '@einfach-excel/spreadsheet-ui-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { Spreadsheet, WorkbookRuntimeProvider } from '../src/index'
import { createMockWorkbookWorker, SAMPLE_DEFINITION } from './support/mock-worker'
import { cleanupMounted, flushAsync, mountVue } from './support/mount-helper'

afterEach(() => cleanupMounted())

describe('WorkbookRuntimeProvider and Spreadsheet lifecycle', () => {
  it('transitions loading -> ready, emits ready, and disposes worker on unmount', async () => {
    const runtime = createMockWorkbookWorker({ holdInitialize: true })
    const onReady = vi.fn()
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => runtime.worker,
        onReady,
      }),
    }))

    expect(view.container.querySelector('[role="status"]')).toHaveTextContent('Loading Rust/WASM workbook')
    expect(onReady).not.toHaveBeenCalled()

    runtime.finishInitialize()
    await flushAsync()

    expect(view.container.querySelector('[data-runtime-state="ready"]')).not.toBeNull()
    expect(onReady).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(runtime.terminate).toHaveBeenCalledTimes(1)
  })

  it('renders error alert, emits error, and recovers when definition changes', async () => {
    const first = createMockWorkbookWorker({ holdInitialize: true })
    const second = createMockWorkbookWorker()
    const def = ref<RustWorkbookDefinition>(SAMPLE_DEFINITION)
    const factory = vi.fn(() => (factory.mock.calls.length === 1 ? first.worker : second.worker))
    const onError = vi.fn()
    const onReady = vi.fn()

    const view = mountVue(defineComponent({
      setup: () => () => h(WorkbookRuntimeProvider, {
        definition: def.value,
        workerFactory: factory,
        onError,
        onReady,
      }, { default: () => h('div', { 'data-testid': 'ready-child' }, 'Ready') }),
    }))

    first.finishInitialize('Rust import failed')
    await flushAsync()

    expect(view.container.querySelector('[role="alert"]')).toHaveTextContent('Rust import failed')
    expect(view.container.querySelector('[data-testid="ready-child"]')).toBeNull()
    expect(onError).toHaveBeenCalledWith('Rust import failed')
    expect(first.terminate).toHaveBeenCalledTimes(1)

    def.value = { ...SAMPLE_DEFINITION, title: 'Recovered' }
    await flushAsync()

    expect(view.container.querySelector('[data-testid="ready-child"]')).toHaveTextContent('Ready')
    expect(view.container.querySelector('[role="alert"]')).toBeNull()
    expect(onReady).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(first.terminate).toHaveBeenCalledTimes(1)
    expect(second.terminate).toHaveBeenCalledTimes(1)
  })

  it('supports custom loading and error slots on Spreadsheet', async () => {
    const first = createMockWorkbookWorker({ holdInitialize: true })
    const view = mountVue(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: () => first.worker,
      }, {
        loading: () => h('div', { 'data-testid': 'custom-loading' }, 'Booting…'),
        error: ({ message }: { message: string }) => h('div', { 'data-testid': 'custom-error' }, `ERR: ${message}`),
      }),
    }))

    expect(view.container.querySelector('[data-testid="custom-loading"]')).toHaveTextContent('Booting…')
    first.finishInitialize('Broken file')
    await flushAsync()
    expect(view.container.querySelector('[data-testid="custom-error"]')).toHaveTextContent('ERR: Broken file')
  })

  it('replaces workerFactory cleanly with single disposal', async () => {
    const w1 = createMockWorkbookWorker()
    const w2 = createMockWorkbookWorker()
    const store = createStore()
    const f1 = vi.fn(() => w1.worker)
    const f2 = vi.fn(() => w2.worker)
    const currentFactory = ref(f1)

    const view = mountVue(defineComponent({
      setup: () => () => h(WorkbookRuntimeProvider, {
        definition: SAMPLE_DEFINITION,
        store,
        workerFactory: currentFactory.value,
      }, { default: () => h('span', 'OK') }),
    }))
    await flushAsync()
    expect(store.getter(spreadsheetRuntimeAtom)).toEqual({ status: 'ready' })
    expect(store.getter(workbookDocumentAtom).title).toBe('Budget Q4')

    currentFactory.value = f2
    await flushAsync()
    expect(f1).toHaveBeenCalledTimes(1)
    expect(f2).toHaveBeenCalledTimes(1)
    expect(w1.terminate).toHaveBeenCalledTimes(1)
    expect(w2.terminate).not.toHaveBeenCalled()

    view.unmount()
    expect(w1.terminate).toHaveBeenCalledTimes(1)
    expect(w2.terminate).toHaveBeenCalledTimes(1)
  })

  it('unmounting during in-flight init disposes once and ignores late completion', async () => {
    const runtime = createMockWorkbookWorker({ holdInitialize: true })
    const store = createStore()
    const view = mountVue(defineComponent({
      setup: () => () => h(WorkbookRuntimeProvider, {
        definition: SAMPLE_DEFINITION,
        store,
        workerFactory: () => runtime.worker,
      }, { default: () => h('span', 'Ready') }),
    }))

    view.unmount()
    runtime.finishInitialize()
    await flushAsync()

    expect(runtime.terminate).toHaveBeenCalledTimes(1)
    expect(store.getter(spreadsheetRuntimeAtom)).toEqual({ status: 'loading' })
    expect(store.getter(workbookDocumentAtom).sheets).toEqual([])
  })

  it('captures initialSnapshot at mount only and ignores defaults-only updates', async () => {
    const w1 = createMockWorkbookWorker()
    const w2 = createMockWorkbookWorker()
    const store = createStore()
    const def = ref<RustWorkbookDefinition>(SAMPLE_DEFINITION)
    const defaults = ref({ rowHeight: 36 })
    let calls = 0
    const factory = vi.fn(() => (++calls === 1 ? w1.worker : w2.worker))

    mountVue(defineComponent({
      setup: () => () => h(WorkbookRuntimeProvider, {
        definition: def.value,
        initialSnapshot: '{"snapshot":1}',
        defaults: defaults.value,
        store,
        workerFactory: factory,
      }, { default: () => h('span', 'Ready') }),
    }))
    await flushAsync()

    expect(w1.commands.some((c) => c.command === 'workbook.openFile')).toBe(true)
    expect(store.getter(workbookDocumentAtom).title).toBe('Restored Snapshot')

    // Changing defaults alone must NOT restart the worker.
    defaults.value = { rowHeight: 44 }
    await flushAsync()
    expect(factory).toHaveBeenCalledTimes(1)
    expect(w1.terminate).not.toHaveBeenCalled()

    // Changing definition boots fresh without reusing the mount-only initialSnapshot.
    def.value = { ...SAMPLE_DEFINITION, title: 'Fresh Workbook' }
    await flushAsync()
    expect(factory).toHaveBeenCalledTimes(2)
    expect(w2.commands.some((c) => c.command === 'workbook.openFile')).toBe(false)
    expect(w2.commands.some((c) => c.command === 'workbook.initialize')).toBe(true)
  })

  it('renders loading safely during SSR without creating any worker', async () => {
    const factory = vi.fn(() => createMockWorkbookWorker().worker)
    const app = createSSRApp(defineComponent({
      setup: () => () => h(Spreadsheet, {
        definition: SAMPLE_DEFINITION,
        workerFactory: factory,
      }),
    }))
    const html = await renderToString(app)
    expect(html).toContain('einfach-spreadsheet')
    expect(html).toContain('Loading Rust/WASM workbook')
    expect(factory).not.toHaveBeenCalled()
  })

  it('bootstraps cross-origin Wujie module workers via a revocable same-origin Blob URL', async () => {
    const { createDefaultWorkbookWorker } = await import('../src/worker/create-workbook-worker')
    const createdUrls: Array<{ url: string; options: WorkerOptions | undefined }> = []
    const terminateSpy = vi.fn()
    const origWorker = globalThis.Worker
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const createObjectUrlSpy = vi.fn(() => 'blob:http://127.0.0.1:4100/wujie-worker-1')
    const revokeObjectUrlSpy = vi.fn()
    class FakeWorker {
      terminate = terminateSpy
      constructor(url: string | URL, options?: WorkerOptions) {
        const href = String(url)
        if (!href.startsWith('blob:')) {
          throw new DOMException('Cross-origin worker blocked', 'SecurityError')
        }
        createdUrls.push({ url: href, options })
      }
    }
    vi.stubGlobal('Worker', FakeWorker)
    URL.createObjectURL = createObjectUrlSpy
    URL.revokeObjectURL = revokeObjectUrlSpy
    try {
      const worker = createDefaultWorkbookWorker()
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
      expect(createdUrls).toEqual([
        { url: 'blob:http://127.0.0.1:4100/wujie-worker-1', options: { type: 'module' } },
      ])
      worker.terminate()
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:http://127.0.0.1:4100/wujie-worker-1')
      expect(terminateSpy).toHaveBeenCalledTimes(1)
    } finally {
      vi.stubGlobal('Worker', origWorker)
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
    }
  })
})
