import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createStore } from '@einfach/core'
import { createCanvas, onPointerLeave } from '@einfach-excel/canvas'
import {
  cellContextMenuAtom, configureHostControlsAtom, hostControlsAtom, openCellContextMenuAtom,
  runSystemClipboardAtom, runWorkbookSheetCommandAtom, selectionSnapshotAtom, setViewportScrollAtom,
  sheetTabsAtom, spreadsheetRuntimeAtom, systemCopySourceAtom, viewportMetricsAtom, workbookDocumentAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import ts from 'typescript'
import { getDomRoot } from '../src/dom/shadow-dom'
import { bindEvents } from '../../../packages/canvas-cells/src/events'
import manifest from '../package.json'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createApp, createSSRApp, h, ref, shallowRef } from 'vue'
import { Spreadsheet, WorkbookView, type SpreadsheetProps } from '../src/index'
import { createMockWorkbookWorker, SAMPLE_DEFINITION, type MockWorkerOptions } from './support/mock-worker'
import { flushAsync } from './support/mount-helper'

afterEach(() => { vi.restoreAllMocks() })
async function book(props: () => Partial<SpreadsheetProps> = () => ({}), mode?: ShadowRootMode,
  workerOptions: MockWorkerOptions = {}) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = mode ? host.attachShadow({ mode }) : host
  const worker = createMockWorkbookWorker(workerOptions)
  const store = createStore()
  const defaults = { definition: SAMPLE_DEFINITION, renderer: 'dom' as const, store, workerFactory: () => worker.worker }
  const app = createApp(() => h(Spreadsheet, { ...defaults, ...props() }))
  app.mount(root.appendChild(document.createElement('div')))
  const unmount = () => { app.unmount(); host.remove() }
  onTestFinished(() => { if (host.isConnected) unmount() })
  await flushAsync()
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  return { root, el, store, worker, unmount }
}

function key(target: Element, value: string, options: KeyboardEventInit = {}) {
  return target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, composed: true, cancelable: true, ...options }))
}
const pointer = (target: Element, type = 'pointerdown', button = 0) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, button, cancelable: true }))
const grid = '[data-workbook-grid]'
const editor = '[data-cell-editor] textarea'
const formula = '[data-formula-input]'
const workerFactory = () => createMockWorkbookWorker().worker

it('starts only the requested worker when definition and factory change in one render', async () => {
  const old = vi.fn(() => createMockWorkbookWorker({ holdInitialize: true }).worker)
  const second = createMockWorkbookWorker()
  const props = shallowRef<Partial<SpreadsheetProps>>({ workerFactory: old })
  const b = await book(() => props.value)
  props.value = { definition: { ...SAMPLE_DEFINITION, title: 'Second' }, workerFactory: () => second.worker, defaults: { rowHeight: 42 } }
  await flushAsync()
  expect(b.store.getter(workbookDocumentAtom).title).toBe('Second')
  expect.soft(second.commands[0].payload).toMatchObject({ sheets: SAMPLE_DEFINITION.sheets.map(() => ({ defaults: { rowHeight: 42 } })) })
  expect(old).toHaveBeenCalledOnce()
})
it('opens a Vue-reactive definition containing an initial drawing', async () => {
  const anchor = { row: 0, col: 0, offsetX: 0, offsetY: 0, width: 80, height: 40 }
  const drawing = { id: 'shape', kind: 'shape', anchor, refs: [], payload: {} }
  const definition = ref({ ...SAMPLE_DEFINITION, drawings: [{ sheetId: 'sheet-1', drawing }] })
  const b = await book(() => ({ definition: definition.value }))
  expect(b.store.getter(spreadsheetRuntimeAtom)).toEqual({ status: 'ready' })
})
it.each(['definition', 'factory'])('consumes the mount snapshot once across %s replacements', async change => {
  const sheets = SAMPLE_DEFINITION.sheets.map(({ name }, idx) => ({ idx, name }))
  const initialSnapshot = JSON.stringify({ format: 'einfach-workbook', version: 1, title: 'Restored Snapshot',
    canvases: sheets.map(() => ({ rowCount: 40, colCount: 10 })), workbook: { version: 1, sheets, cells: [] } })
  const original = { definition: SAMPLE_DEFINITION, workerFactory, initialSnapshot }
  const props = shallowRef(original)
  const b = await book(() => props.value)
  expect(b.store.getter(workbookDocumentAtom).title).toBe('Restored Snapshot')
  if (change === 'definition') {
    props.value = { ...original, definition: { ...SAMPLE_DEFINITION, title: 'B' } }
    await flushAsync()
  }
  props.value = change === 'definition' ? original : { ...original, workerFactory: () => workerFactory() }
  await flushAsync()
  expect(b.store.getter(workbookDocumentAtom).title).toBe(SAMPLE_DEFINITION.title)
})
it('unmounting a superseded owner leaves its replacement ready', async () => {
  const store = createStore()
  const first = await book(() => ({ store }), undefined, { holdInitialize: true })
  const second = await book(() => ({ store }))
  expect(first.worker.terminate).toHaveBeenCalledOnce()
  first.unmount()
  first.worker.finishInitialize()
  await flushAsync()
  expect.soft(second.worker.terminate).not.toHaveBeenCalled()
  expect(store.getter(spreadsheetRuntimeAtom).status).toBe('ready')
})
it.each(['store', 'definition'])('preserves host-owned controls across %s replacement after props are removed', async change => {
  const store = shallowRef(createStore())
  const locked = { readOnly: true, allowSheetStructure: false, dateInputOrder: 'DMY' } as const
  const overrides = shallowRef<Partial<SpreadsheetProps>>(locked)
  await book(() => ({ store: store.value, workerFactory, ...overrides.value }))
  overrides.value = {}
  await flushAsync()
  const target = change === 'store' ? createStore() : store.value
  await target.setter(configureHostControlsAtom, locked)
  if (change === 'store') store.value = target
  else overrides.value = { definition: { ...SAMPLE_DEFINITION, title: 'Next' } }
  await flushAsync()
  expect(target.getter(hostControlsAtom)).toMatchObject(locked)
})
it('hydrates the public WorkbookView from server HTML without replacing status content', async () => {
  const server = "import {createSSRApp} from 'vue'; import {renderToString} from 'vue/server-renderer'; import {WorkbookView} from '@einfach-excel/vue-excel'; process.stdout.write(await renderToString(createSSRApp(WorkbookView)))"
  const container = document.createElement('div')
  container.innerHTML = execFileSync(process.execPath, ['--input-type=module', '-e', server], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' })
  const app = createSSRApp(WorkbookView)
  const warnings = app.config.warnHandler = vi.fn<(message: string) => void>()
  app.mount(container)
  onTestFinished(() => app.unmount())
  expect(warnings.mock.calls.map(([message]) => message).filter(message => /hydration/i.test(message))).toEqual([])
})
it('resolves the local shadow root when the workbook belongs to another window', () => {
  const frame = document.body.appendChild(document.createElement('iframe'))
  onTestFinished(() => frame.remove())
  const doc = frame.contentDocument!
  const root = doc.body.attachShadow({ mode: 'open' })
  expect(getDomRoot(root.appendChild(doc.createElement('canvas'))) === root).toBe(true)
})
it.each(['open', 'closed'] as const)('preserves internal pointer paths in a %s shadow root', async mode => {
  const b = await book(undefined, mode)
  await b.store.setter(runSystemClipboardAtom, { operation: 'copy', write: async () => {} })
  expect(b.store.getter(systemCopySourceAtom).ranges).toHaveLength(1)
  pointer(b.el('[data-cell="0:0"]'))
  expect.soft(b.store.getter(systemCopySourceAtom).ranges, 'inside copied range').toHaveLength(1)
  b.store.setter(openCellContextMenuAtom, { x: 1, y: 1 })
  await flushAsync()
  pointer(b.el('.cell-context-menu button'))
  expect.soft(b.store.getter(cellContextMenuAtom), 'inside menu').not.toBeNull()
  await b.store.setter(runWorkbookSheetCommandAtom, { operation: 'begin-rename', sheetId: 'sheet-1' })
  await flushAsync()
  pointer(b.el('.sheet-tab-rename input'))
  await flushAsync()
  expect(b.store.getter(sheetTabsAtom).rename, 'inside rename input').not.toBeNull()
})
it.each([grid, formula])('respects a subsequent readOnly toggle while editing through %s', async selector => {
  const readOnly = ref(false)
  const b = await book(() => ({ readOnly: readOnly.value }))
  if (selector === grid) key(b.el(grid), 'F2')
  else b.el(formula).focus()
  await flushAsync()
  const field = b.el<HTMLTextAreaElement>(selector === grid ? editor : formula)
  expect(field.readOnly || field.disabled).toBe(false)
  readOnly.value = true
  await flushAsync()
  expect(!field.isConnected || field.readOnly || field.disabled).toBe(true)
})
it('keeps the insertion point after typing in the middle of a cell', async () => {
  const b = await book()
  key(b.el(grid), 'F2')
  await flushAsync()
  const field = b.el<HTMLTextAreaElement>(editor)
  field.value = 'aXbc'
  field.setSelectionRange(2, 2)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushAsync()
  expect([field.selectionStart, field.selectionEnd]).toEqual([2, 2])
})
it('allows focus to leave the shadow workbook during a formula commit', async () => {
  const b = await book(undefined, 'open')
  const outside = document.body.appendChild(document.createElement('button'))
  onTestFinished(() => outside.remove())
  const field = b.el<HTMLTextAreaElement>(formula)
  field.focus()
  await flushAsync()
  field.value = 'new'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  key(field, 'Enter')
  outside.focus()
  await flushAsync()
  expect(b.worker.cellData['sheet-1']?.['0:0']).toBe('new')
  expect(document.activeElement === outside, 'focus stayed outside the workbook').toBe(true)
})
it.each(['.name-box', '.sheet-tab-rename input', grid])('leaves IME keys alone in %s', async selector => {
  const b = await book(undefined, 'closed')
  if (selector.includes('rename')) await b.store.setter(runWorkbookSheetCommandAtom, { operation: 'begin-rename', sheetId: 'sheet-1' })
  await flushAsync()
  const target = b.el(selector)
  target.focus()
  expect(selector === grid ? key(target, 'Enter', { keyCode: 229 }) : key(target, 'Escape', { isComposing: true })).toBe(true)
})
it.each(['a', 'PageDown'])('routes the grid navigation chord for %s', async value => {
  const b = await book()
  key(b.el(grid), value, value === 'a' ? { ctrlKey: true } : { altKey: true })
  const selected = b.store.getter(selectionSnapshotAtom)
  if (value === 'a') expect(selected.selection.kind).toBe('all')
  else expect(selected.activeCell.col).toBeGreaterThan(0)
})
it.each(['f', 'h', 'g'])('only consumes Ctrl+%s when the user can operate the opened control', async value => {
  const b = await book()
  const nativeAllowed = key(b.el(grid), value, { ctrlKey: true })
  await flushAsync()
  expect(nativeAllowed || !!b.root.querySelector('dialog[open], [role="dialog"]')).toBe(true)
})
it('targets the cell under the context click before offering destructive actions', async () => {
  const b = await book()
  const cell = b.el('[data-cell="1:1"]')
  for (const type of ['pointerdown', 'contextmenu']) pointer(cell, type, 2)
  await flushAsync()
  b.el('[data-menu-item="cells.delete"]').click()
  await flushAsync()
  b.el('.shift-cells-actions [type="submit"]').click()
  expect(b.worker.commands.find(c => c.command === 'range.shiftCells')?.payload).toMatchObject({ direction: 'delete-up', range: { rowStart: 1, colStart: 1 } })
})
it('does not resurrect a suppressed context click when the host re-enables menus', async () => {
  const enabled = ref(false)
  const b = await book(() => ({ ui: { contextMenu: enabled.value ? {} : false } }))
  pointer(b.el('[data-cell="0:0"]'), 'contextmenu', 2)
  enabled.value = true
  await flushAsync()
  expect(b.root.querySelector('.cell-context-menu')).toBeNull()
})
it('applies a command returning to an old native scroll position before the next scroll event', async () => {
  const b = await book()
  const scroll = b.el('.sheet-scroll')
  Object.defineProperty(scroll, 'scrollHeight', { value: 1200 })
  scroll.scrollTop = 100
  scroll.dispatchEvent(new Event('scroll'))
  await flushAsync()
  for (const top of [150, 100]) {
    b.store.setter(setViewportScrollAtom, { scrollTop: top, scrollLeft: 0 })
    await flushAsync()
    expect(b.store.getter(viewportMetricsAtom).scrollTop).toBe(top)
    expect(scroll.scrollTop).toBe(top)
  }
})
it('updates a stationary canvas when display density changes without a CSS resize', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200)
  const dpr = window.devicePixelRatio
  onTestFinished(() => { Reflect.set(window, 'devicePixelRatio', dpr) })
  const b = await book(() => ({ renderer: 'canvas' }), undefined, { freeze: { rows: 1, cols: 0 } })
  const canvases = Array.from(b.root.querySelectorAll('canvas'))
  expect(canvases.length).toBeGreaterThan(1)
  const widths = canvases.map(canvas => canvas.width)
  Reflect.set(window, 'devicePixelRatio', 2 * dpr)
  window.dispatchEvent(new Event('resize'))
  await new Promise(resolve => requestAnimationFrame(resolve))
  expect(canvases.map(canvas => canvas.width)).toEqual(widths.map(width => width * 2))
})
it('refreshes pointer hover on non-composed scrolls inside the canvas shadow tree', () => {
  const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' })
  onTestFinished(() => root.host.remove())
  const scroll = root.appendChild(document.createElement('div'))
  const canvas = scroll.appendChild(document.createElement('canvas'))
  Object.defineProperty(root, 'elementFromPoint', { value: () => canvas })
  vi.spyOn(canvas, 'getBoundingClientRect').mockImplementation(() => new DOMRect(-scroll.scrollLeft, 0, 100, 100))
  const surface = createCanvas(canvas, { store: createStore(), width: 100, height: 100 })
  onTestFinished(surface.dispose)
  const leave = vi.fn(), hover = vi.fn()
  surface.createCell({ x: 0, y: 0, width: 50, height: 100 }, () => { onPointerLeave(leave); return () => {} })
  onTestFinished(bindEvents(canvas, createStore(), { model: () => undefined, point: (x, y) => ({ x, y }),
    hit: () => ({ row: 0, col: scroll.scrollLeft / 50 }), hover }))
  pointer(canvas, 'pointermove')
  expect(hover).toHaveBeenLastCalledWith({ row: 0, col: 0 })
  scroll.scrollLeft = 50
  scroll.dispatchEvent(new Event('scroll'))
  expect.soft(leave).toHaveBeenCalledOnce()
  expect(hover).toHaveBeenLastCalledWith({ row: 0, col: 1 })
})
it.each(['copy', 'cut'])('writes the native %s payload when HTTP lacks the async clipboard', async operation => {
  const b = await book(undefined, undefined, { cells: { 'sheet-1': { '0:0': '10' } } })
  expect(navigator.clipboard).toBeUndefined()
  const data = new Map<string, string>()
  const clipboardData = { setData: (type: string, value: string) => data.set(type, value) }
  b.el(grid).dispatchEvent(Object.assign(new Event(operation, { bubbles: true, cancelable: true }), { clipboardData }))
  expect(data.get('text/plain')).toBe('10')
})
it('accepts an internal token from native HTML-only paste', async () => {
  const b = await book()
  const token = '11111111-1111-1111-1111-111111111111'
  const clipboardData = { types: ['text/html'], getData: (type: string) =>
    type === 'text/html' ? `<pre data-einfach-clipboard="${token}">10</pre>` : '' }
  b.el(grid).dispatchEvent(Object.assign(new Event('paste', { bubbles: true }), { clipboardData }))
  await flushAsync()
  expect(b.worker.commands.find(c => c.command === 'clipboard.paste')?.payload).toMatchObject({ request: { token } })
})

it('only admits pre-3.5 Vue peers if the ESM entry can link without useId', () => {
  const require = createRequire(resolve(import.meta.dirname, '../package.json'))
  const semver: { satisfies(version: string, range: string): boolean } = require(require.resolve('semver', { paths: [require.resolve('vite')] }))
  const bundle = readFileSync(resolve(import.meta.dirname, '../dist/index.js'), 'utf8')
  if (semver.satisfies('3.4.38', manifest.peerDependencies.vue)) expect(/import\s*\{[^}]*\buseId\b[^}]*\}\s*from\s*["']vue["']/.test(bundle)).toBe(false)
})
it('resolves public declarations for a strict NodeNext ESM consumer', () => {
  const entry = resolve(import.meta.dirname, 'consumer.mts')
  const options: ts.CompilerOptions = { module: ts.ModuleKind.NodeNext, types: [], target: ts.ScriptTarget.ESNext,
    strict: true, noEmit: true, skipLibCheck: false, noUncheckedSideEffectImports: true }
  const host = ts.createCompilerHost(options)
  const read = host.readFile
  host.readFile = file => file === entry ? "import { Spreadsheet } from '@einfach-excel/vue-excel'; import '@einfach-excel/vue-excel/style.css'; void Spreadsheet" : read(file)
  const program = ts.createProgram([entry], options, host)
  const errors = ts.getPreEmitDiagnostics(program)
  expect([...new Set(errors.map(d => `TS${d.code} ${d.file?.fileName.split('/').slice(-2).join('/')}`))]).toEqual([])
})
