import type {
  DisplayCell,
  HostControls,
  RustWorkbookDefinition,
  VisibleProjectionRequest,
  VisibleProjectionResult,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { vi } from 'vitest'

export interface MockWorkerOptions {
  readonly holdInitialize?: boolean
  readonly cells?: Record<string, Record<string, string>>
  readonly freeze?: { readonly rows: number; readonly cols: number }
  readonly aggregatePromise?: () => Promise<{
    count: number
    numericCount: number
    sum: number | null
    average: number | null
    min: number | null
    max: number | null
    revision: number
  }>
  readonly onHostConfigure?: (controls: HostControls) => void
  readonly onCommand?: (command: string, payload: unknown) => void
}

export const SAMPLE_DEFINITION: RustWorkbookDefinition = {
  title: 'Budget Q4',
  sheets: [
    { id: 'sheet-1', name: 'Summary', rowCount: 40, colCount: 10 },
    { id: 'sheet-2', name: 'Details', rowCount: 40, colCount: 10 },
  ],
  createImportChunks: () => [],
}

function buildCellsForRange(
  store: Record<string, string>,
  rowStart: number,
  rowEnd: number,
  colStart: number,
  colEnd: number,
): DisplayCell[] {
  const result: DisplayCell[] = []
  for (const [key, value] of Object.entries(store)) {
    const [r, c] = key.split(':').map(Number)
    if (r >= rowStart && r <= rowEnd && c >= colStart && c <= colEnd) {
      result.push({
        row: r,
        col: c,
        displayValue: value,
        ...(value.startsWith('=') ? { formula: value } : {}),
      })
    }
  }
  return result
}

export function createMockWorkbookWorker(options: MockWorkerOptions = {}) {
  const terminate = vi.fn()
  const cellData: Record<string, Record<string, string>> = {}
  for (const [sheetId, map] of Object.entries(options.cells ?? {})) {
    cellData[sheetId] = { ...map }
  }
  let revision = 1
  let sheets = [
    { id: 'sheet-1', index: 0, name: 'Summary' },
    { id: 'sheet-2', index: 1, name: 'Details' },
  ]
  let onMessage: ((event: MessageEvent) => void) | undefined
  let deliverInitialize: ((error?: string) => void) | undefined
  const configuredControls: HostControls[] = []
  const commands: Array<{ command: string; payload: unknown }> = []

  const buildProjection = (req: VisibleProjectionRequest): VisibleProjectionResult => {
    const map = cellData[req.sheetId] ?? {}
    const freeze = options.freeze
    const cells = buildCellsForRange(
      map,
      req.window.rowStart,
      req.window.rowEnd,
      req.window.colStart,
      req.window.colEnd,
    )
    const frozen = freeze && (freeze.rows > 0 || freeze.cols > 0)
      ? {
          width: freeze.cols * 120,
          height: freeze.rows * 28,
          regions: [
            ...(freeze.rows > 0
              ? [{
                  pane: 'top' as const,
                  window: {
                    rowStart: 0,
                    rowEnd: freeze.rows - 1,
                    colStart: Math.max(req.window.colStart, freeze.cols),
                    colEnd: req.window.colEnd,
                  },
                  cells: buildCellsForRange(
                    map,
                    0,
                    freeze.rows - 1,
                    Math.max(req.window.colStart, freeze.cols),
                    req.window.colEnd,
                  ),
                }]
              : []),
            ...(freeze.cols > 0
              ? [{
                  pane: 'left' as const,
                  window: {
                    rowStart: Math.max(req.window.rowStart, freeze.rows),
                    rowEnd: req.window.rowEnd,
                    colStart: 0,
                    colEnd: freeze.cols - 1,
                  },
                  cells: buildCellsForRange(
                    map,
                    Math.max(req.window.rowStart, freeze.rows),
                    req.window.rowEnd,
                    0,
                    freeze.cols - 1,
                  ),
                }]
              : []),
          ],
        }
      : undefined

    return {
      kind: 'visible-window',
      sheetId: req.sheetId,
      requestId: req.requestId,
      revision,
      window: { ...req.window },
      cells,
      ...(freeze ? { freeze } : {}),
      ...(frozen ? { frozen } : {}),
    }
  }

  const respond = (listener: ((event: MessageEvent) => void) | undefined, id: number, result: unknown) => {
    listener?.({ data: { id, ok: true, result } } as MessageEvent)
  }

  const postMessage = vi.fn((message: unknown) => {
    const req = message as { id: number; command: string; payload?: unknown }
    const listener = onMessage
    commands.push({ command: req.command, payload: req.payload })
    options.onCommand?.(req.command, req.payload)

    if (req.command === 'workbook.initialize') {
      const payload = req.payload as { sheets?: Array<{ id: string; name: string }> } | undefined
      if (payload?.sheets?.length) {
        sheets = payload.sheets.map((s, index) => ({ id: s.id, index, name: s.name }))
      }
      const deliver = (error?: string) => {
        if (error) {
          listener?.({ data: { id: req.id, ok: false, error: { code: 'START_FAILED', message: error } } } as MessageEvent)
        } else {
          respond(listener, req.id, sheets)
        }
      }
      if (options.holdInitialize) deliverInitialize = deliver
      else deliver()
      return
    }
    if (req.command === 'workbook.openFile') {
      respond(listener, req.id, {
        title: 'Restored Snapshot',
        sheets: sheets.map((s) => ({ ...s, rowCount: 40, colCount: 10 })),
      })
      return
    }
    if (req.command === 'formula.awaitAsync') {
      respond(listener, req.id, { settled: false })
      return
    }
    if (req.command === 'formula.catalog') {
      respond(listener, req.id, {
        version: 1,
        functions: [{ name: 'SUM', category: 'Math' }],
      })
      return
    }
    if (req.command === 'host.configure') {
      const controls = req.payload as HostControls
      configuredControls.push(controls)
      options.onHostConfigure?.(controls)
      respond(listener, req.id, undefined)
      return
    }
    if (req.command === 'projection.readVisible') {
      const payload = req.payload as { request: VisibleProjectionRequest }
      respond(listener, req.id, buildProjection(payload.request))
      return
    }
    if (req.command === 'cell.setInput') {
      const payload = req.payload as {
        request: { sheetId: string; row: number; col: number; input: string; requestId: number }
        projection: VisibleProjectionRequest
      }
      const sheetMap = (cellData[payload.request.sheetId] ??= {})
      sheetMap[`${payload.request.row}:${payload.request.col}`] = payload.request.input
      revision += 1
      respond(listener, req.id, {
        acknowledgement: {
          sheetId: payload.request.sheetId,
          requestId: payload.request.requestId,
          revision,
        },
        projection: buildProjection(payload.projection),
      })
      return
    }
    if (req.command === 'selection.aggregate') {
      const promise = options.aggregatePromise
        ? options.aggregatePromise()
        : Promise.resolve({
            count: 2,
            numericCount: 2,
            sum: 30,
            average: 15,
            min: 10,
            max: 20,
            revision,
          })
      void promise
        .then((res) => respond(listener, req.id, res))
        .catch((err: unknown) => {
          listener?.({
            data: {
              id: req.id,
              ok: false,
              error: { code: 'AGG_ERR', message: err instanceof Error ? err.message : String(err) },
            },
          } as MessageEvent)
        })
      return
    }
    if (req.command === 'clipboard.capture') {
      const payload = req.payload as { sheetId: string; range: { rowStart: number; rowEnd: number; colStart: number; colEnd: number } }
      const rows = payload.range.rowEnd - payload.range.rowStart + 1
      const cols = payload.range.colEnd - payload.range.colStart + 1
      respond(listener, req.id, {
        text: '10',
        token: '11111111-1111-1111-1111-111111111111',
        rows,
        cols,
      })
      return
    }
    if (req.command === 'clipboard.finishCapture') {
      respond(listener, req.id, undefined)
      return
    }
    if (req.command === 'workbook.editSheet') {
      const payload = req.payload as { name: string; sheetId?: string; projection?: VisibleProjectionRequest }
      if (payload.sheetId) {
        sheets = sheets.map((s) => (s.id === payload.sheetId ? { ...s, name: payload.name } : s))
        const updated = sheets.find((s) => s.id === payload.sheetId)!
        respond(listener, req.id, {
          sheet: updated,
          ...(payload.projection ? { projection: buildProjection(payload.projection) } : {}),
        })
      } else {
        const created = { id: `sheet-${sheets.length + 1}`, index: sheets.length, name: payload.name }
        sheets = [...sheets, created]
        respond(listener, req.id, { sheet: created })
      }
      return
    }
    respond(listener, req.id, undefined)
  })

  const worker: WorkerLike = {
    postMessage,
    addEventListener(type, listener) {
      if (type === 'message') onMessage = listener
    },
    removeEventListener(type) {
      if (type === 'message') onMessage = undefined
    },
    terminate,
  }

  return {
    worker,
    postMessage,
    terminate,
    commands,
    configuredControls,
    cellData,
    finishInitialize(error?: string) {
      if (!deliverInitialize) throw new Error('Expected pending workbook.initialize')
      deliverInitialize(error)
    },
  }
}
