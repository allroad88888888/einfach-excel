import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import initWasm, { WasmWorkbook } from '@einfach-excel/excel-wasm'
import {
  createRustWorkbookConnection,
  encodeColumnarWorkbookPayload,
  type RustWorkbookDefinition,
} from '../src'
import { loadWorkbookDefinition } from '../src/runtime/load-workbook-definition'
import type { WorkerLike } from '../src/rust-worker'
import { repositoryPath } from './support/repository-path'

let wasmReady: Promise<void> | undefined
function ensureLiteWasm(): Promise<void> {
  if (!wasmReady) {
    const bytes = readFileSync(repositoryPath('excel/excel-wasm/lite/einfach_wasm_bg.wasm'))
    wasmReady = initWasm({ module_or_path: bytes }).then(() => undefined)
  }
  return wasmReady
}

describe('columnar binary bulk install', () => {
  test('encodes EEC1 payload and round-trips through WasmWorkbook.bulk_install_columnar', async () => {
    await ensureLiteWasm()
    const wb = new WasmWorkbook()
    try {
      const buffer = encodeColumnarWorkbookPayload([
        {
          sheet: 0,
          strings: ['ACT', 'ORG1', '#DIV/0!'],
          blocks: [
            {
              startRow: 1,
              rowCount: 3,
              columns: [
                { col: 0, kind: 'number', values: new Float64Array([10, Number.NaN, 30]) },
                { col: 1, kind: 'string', indices: new Uint32Array([0, 0xffffffff, 1]) },
                { col: 2, kind: 'empty' },
                {
                  col: 3,
                  kind: 'mixed',
                  tags: new Uint8Array([4, 5, 1]),
                  numbers: new Float64Array([42.5]),
                  stringIndices: new Uint32Array([2]),
                },
              ],
            },
          ],
          sparsePrimitives: [
            { row: 0, col: 0, kind: 'text', value: '主键' },
            { row: 0, col: 1, kind: 'boolean', value: false },
          ],
          formulas: [{ row: 4, col: 0, value: '=SUM(A2:A4)' }],
        },
      ])

      const stats = wb.bulk_install_columnar(buffer) as {
        sheet: number
        primitivesInstalled: number
        formulasInstalled: number
      }[]
      expect(stats).toEqual([
        { sheet: 0, primitivesInstalled: 9, formulasInstalled: 1, crossSheetParsed: 0 },
      ])
      expect(wb.snapshotCell(0, 'A1')).toMatchObject({ display: '主键', type: 'text' })
      expect(wb.snapshotCell(0, 'B1')).toMatchObject({ display: 'FALSE', type: 'boolean' })
      expect(wb.snapshotCell(0, 'A2')).toMatchObject({ display: '10', type: 'number' })
      expect(wb.snapshotCell(0, 'A3')).toMatchObject({ display: '', type: 'null' })
      expect(wb.snapshotCell(0, 'A4')).toMatchObject({ display: '30', type: 'number' })
      expect(wb.snapshotCell(0, 'B2')).toMatchObject({ display: 'ACT', type: 'text' })
      expect(wb.snapshotCell(0, 'B4')).toMatchObject({ display: 'ORG1', type: 'text' })
      expect(wb.snapshotCell(0, 'D2')).toMatchObject({ display: 'TRUE', type: 'boolean' })
      expect(wb.snapshotCell(0, 'D3')).toMatchObject({ display: '#DIV/0!', isError: true })
      expect(wb.snapshotCell(0, 'D4')).toMatchObject({ display: '42.5', type: 'number' })
      expect(wb.snapshotCell(0, 'A5')).toMatchObject({ display: '40', type: 'number' })
    } finally {
      wb.free()
    }
  })

  test('loadWorkbookDefinition uses workbook.installColumnar with zero-copy transfer and guards lifecycle', async () => {
    const posted: { command: string; payload: unknown; transfer?: Transferable[] }[] = []
    let onMessage: ((event: MessageEvent) => void) | undefined
    const worker: WorkerLike = {
      postMessage(message, transfer) {
        const req = message as { id: number; command: string; payload: unknown }
        posted.push({ command: req.command, payload: req.payload, transfer })
        const result =
          req.command === 'workbook.initialize'
            ? [{ id: 'sheet-1', index: 0, name: 'Sheet1' }]
            : req.command === 'workbook.installColumnar'
              ? [{ sheet: 0, primitivesInstalled: 2, formulasInstalled: 0, crossSheetParsed: 0 }]
              : undefined
        onMessage?.({ data: { id: req.id, ok: true, result } } as MessageEvent)
      },
      addEventListener(type, listener) {
        if (type === 'message') onMessage = listener
      },
      removeEventListener() {},
      terminate() {},
    }

    const connection = createRustWorkbookConnection(() => worker)
    const buffer = encodeColumnarWorkbookPayload([
      {
        sheet: 0,
        sparsePrimitives: [{ row: 0, col: 0, kind: 'number', value: 1 }],
      },
    ])
    const rawArrayBuffer = buffer.buffer
    const definition: RustWorkbookDefinition = {
      title: 'ColumnarTest',
      sheets: [{ id: 'sheet-1', name: 'Sheet1', rowCount: 10, colCount: 5 }],
      createImportChunks() {
        throw new Error('should not call createImportChunks when createColumnarImport returns data')
      },
      createColumnarImport() {
        return {
          buffer,
          styledCells: [{ sheet: 0, row: 0, col: 0, kind: 'text', value: 'Header' }],
          transferBuffer: true,
        }
      },
    }

    const loaded = await loadWorkbookDefinition(connection, definition, () => true)
    expect(loaded?.sheets).toHaveLength(1)
    expect(posted.map((p) => p.command)).toEqual(['workbook.initialize', 'workbook.installColumnar'])
    expect(posted[1]?.transfer).toEqual([rawArrayBuffer])

    // Once host.configure closes startup lifecycle, installColumnar must be rejected.
    await connection.request('host.configure', {
      readOnly: false,
      busy: false,
      allowSheetStructure: true,
    })
    await expect(
      connection.request('workbook.installColumnar', { buffer }),
    ).rejects.toThrow('HOST_LIFECYCLE_CLOSED')
    connection.dispose()
  })
})
