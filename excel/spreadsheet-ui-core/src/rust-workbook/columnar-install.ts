import type { RustImportCell } from './import-commands'

const COLUMNAR_MAGIC = 0x31434545 // 'EEC1' little-endian
const COLUMNAR_VERSION = 1

export type RustColumnarColumn =
  | { readonly col: number; readonly kind: 'empty' }
  | { readonly col: number; readonly kind: 'number'; readonly values: Float64Array }
  | { readonly col: number; readonly kind: 'string'; readonly indices: Uint32Array }
  | {
      readonly col: number
      readonly kind: 'mixed'
      readonly tags: Uint8Array
      readonly numbers: Float64Array
      readonly stringIndices: Uint32Array
    }

export interface RustColumnarBlock {
  readonly startRow: number
  readonly rowCount: number
  readonly columns: readonly RustColumnarColumn[]
}

export type RustColumnarSparsePrimitive =
  | { readonly row: number; readonly col: number; readonly kind: 'number'; readonly value: number }
  | { readonly row: number; readonly col: number; readonly kind: 'text'; readonly value: string }
  | { readonly row: number; readonly col: number; readonly kind: 'boolean'; readonly value: boolean }
  | { readonly row: number; readonly col: number; readonly kind: 'error'; readonly value: string }

export interface RustColumnarSparseFormula {
  readonly row: number
  readonly col: number
  readonly value: string
}

export interface RustColumnarSheetInput {
  readonly sheet: number
  /** Shared string table referenced by `kind: 'string'` and `kind: 'mixed'` column indices. */
  readonly strings?: readonly string[]
  readonly blocks?: readonly RustColumnarBlock[]
  readonly sparsePrimitives?: readonly RustColumnarSparsePrimitive[]
  readonly formulas?: readonly RustColumnarSparseFormula[]
}

export interface RustColumnarImportPayload {
  readonly buffer: Uint8Array
  /** Optional formatted or rich-text cells applied right after columnar install. */
  readonly styledCells?: readonly RustImportCell[]
  /** When true, transfers `buffer.buffer` zero-copy into the Rust Worker. */
  readonly transferBuffer?: boolean
}

export interface RustBulkInstallStats {
  readonly sheet: number
  readonly primitivesInstalled: number
  readonly formulasInstalled: number
  readonly crossSheetParsed: number
}

interface PreparedSheet {
  readonly sheet: number
  readonly encodedStrings: readonly Uint8Array[]
  readonly totalStringBytes: number
  readonly blocks: readonly RustColumnarBlock[]
  readonly sparsePrimitives: readonly {
    readonly row: number
    readonly col: number
    readonly tag: number
    readonly numValue?: number
    readonly strIdx?: number
  }[]
  readonly formulas: readonly {
    readonly row: number
    readonly col: number
    readonly strIdx: number
  }[]
  readonly byteSize: number
}

function copyTypedArrayBytes(
  out: Uint8Array,
  pos: number,
  view: ArrayBufferView,
  expectedBytes: number,
): number {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, expectedBytes)
  out.set(bytes, pos)
  return pos + expectedBytes
}

/**
 * Encodes columnar workbook sheets into the `EEC1` v1 binary wire format
 * consumed by `WasmWorkbook.bulk_install_columnar`.
 */
export function encodeColumnarWorkbookPayload(
  sheets: readonly RustColumnarSheetInput[],
): Uint8Array {
  const encoder = new TextEncoder()
  const prepared: PreparedSheet[] = []
  let totalBytes = 12 // magic + version + sheet_count

  for (const sheet of sheets) {
    const encodedStrings: Uint8Array[] = []
    const extraStringMap = new Map<string, number>()
    let totalStringBytes = 0

    for (const text of sheet.strings ?? []) {
      const utf8 = encoder.encode(text)
      encodedStrings.push(utf8)
      totalStringBytes += utf8.byteLength
    }

    const internString = (text: string): number => {
      const existing = extraStringMap.get(text)
      if (existing !== undefined) return existing
      const idx = encodedStrings.length
      const utf8 = encoder.encode(text)
      encodedStrings.push(utf8)
      totalStringBytes += utf8.byteLength
      extraStringMap.set(text, idx)
      return idx
    }

    const sparsePrimitives = (sheet.sparsePrimitives ?? []).map((cell) => {
      if (cell.kind === 'number') {
        return { row: cell.row, col: cell.col, tag: 1, numValue: cell.value }
      }
      if (cell.kind === 'boolean') {
        return { row: cell.row, col: cell.col, tag: cell.value ? 4 : 3 }
      }
      if (cell.kind === 'error') {
        return { row: cell.row, col: cell.col, tag: 5, strIdx: internString(cell.value) }
      }
      return { row: cell.row, col: cell.col, tag: 2, strIdx: internString(cell.value) }
    })

    const formulas = (sheet.formulas ?? []).map((formula) => ({
      row: formula.row,
      col: formula.col,
      strIdx: internString(formula.value),
    }))

    const blocks = sheet.blocks ?? []
    let byteSize = 12 + encodedStrings.length * 4 + totalStringBytes + 4 // header + strLens + utf8 + blockCount
    for (const block of blocks) {
      byteSize += 12 + block.columns.length * 4
      for (const col of block.columns) {
        byteSize += 1
        if (col.kind === 'number') {
          byteSize += block.rowCount * 8
        } else if (col.kind === 'string') {
          byteSize += block.rowCount * 4
        } else if (col.kind === 'mixed') {
          byteSize += block.rowCount + 4 + col.numbers.length * 8 + 4 + col.stringIndices.length * 4
        }
      }
    }

    byteSize += 4 // sparse_count
    for (const cell of sparsePrimitives) {
      byteSize += 9 + (cell.tag === 1 ? 8 : cell.tag === 2 || cell.tag === 5 ? 4 : 0)
    }

    byteSize += 4 + formulas.length * 12
    totalBytes += byteSize
    prepared.push({
      sheet: sheet.sheet,
      encodedStrings,
      totalStringBytes,
      blocks,
      sparsePrimitives,
      formulas,
      byteSize,
    })
  }

  const out = new Uint8Array(totalBytes)
  const view = new DataView(out.buffer)
  let pos = 0

  const writeU8 = (v: number): void => {
    out[pos] = v
    pos += 1
  }
  const writeU32 = (v: number): void => {
    view.setUint32(pos, v, true)
    pos += 4
  }
  const writeF64 = (v: number): void => {
    view.setFloat64(pos, v, true)
    pos += 8
  }

  writeU32(COLUMNAR_MAGIC)
  writeU32(COLUMNAR_VERSION)
  writeU32(prepared.length)

  for (const sheet of prepared) {
    writeU32(sheet.sheet)
    writeU32(sheet.encodedStrings.length)
    writeU32(sheet.totalStringBytes)
    for (const utf8 of sheet.encodedStrings) writeU32(utf8.byteLength)
    for (const utf8 of sheet.encodedStrings) {
      out.set(utf8, pos)
      pos += utf8.byteLength
    }

    writeU32(sheet.blocks.length)
    for (const block of sheet.blocks) {
      writeU32(block.startRow)
      writeU32(block.rowCount)
      writeU32(block.columns.length)
      for (const col of block.columns) writeU32(col.col)
      for (const col of block.columns) {
        if (col.kind === 'empty') {
          writeU8(0)
        } else if (col.kind === 'number') {
          writeU8(1)
          pos = copyTypedArrayBytes(out, pos, col.values, block.rowCount * 8)
        } else if (col.kind === 'string') {
          writeU8(2)
          pos = copyTypedArrayBytes(out, pos, col.indices, block.rowCount * 4)
        } else {
          writeU8(3)
          pos = copyTypedArrayBytes(out, pos, col.tags, block.rowCount)
          writeU32(col.numbers.length)
          pos = copyTypedArrayBytes(out, pos, col.numbers, col.numbers.length * 8)
          writeU32(col.stringIndices.length)
          pos = copyTypedArrayBytes(out, pos, col.stringIndices, col.stringIndices.length * 4)
        }
      }
    }

    writeU32(sheet.sparsePrimitives.length)
    for (const cell of sheet.sparsePrimitives) {
      writeU32(cell.row)
      writeU32(cell.col)
      writeU8(cell.tag)
      if (cell.tag === 1) writeF64(cell.numValue!)
      else if (cell.tag === 2 || cell.tag === 5) writeU32(cell.strIdx!)
    }

    writeU32(sheet.formulas.length)
    for (const formula of sheet.formulas) {
      writeU32(formula.row)
      writeU32(formula.col)
      writeU32(formula.strIdx)
    }
  }

  return out
}
