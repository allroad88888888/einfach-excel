import type { CellRange } from '../shared'
import type { RustHistoryState } from '../history/rust-history-types'
import { parsePasteTsv, type WorkbookBeforeChangeTarget } from './hooks'

export interface BeforeChangeSheetRef {
  readonly id: string
  readonly index: number
  readonly key?: string
  readonly rowCount?: number
  readonly colCount?: number
}
export interface BeforeChangeCopySource {
  readonly sheetId: string | null
  readonly ranges: readonly CellRange[]
}
export interface BeforeChangeResolutionContext {
  readonly sheets?: readonly BeforeChangeSheetRef[]
  readonly history?: RustHistoryState
  readonly copySource?: BeforeChangeCopySource
}
export interface BeforeChangeSummary {
  readonly kind: string
  readonly targets: readonly WorkbookBeforeChangeTarget[]
  readonly targetsComplete: boolean
}

const DEFAULT_ROW_COUNT = 1_048_576
const DEFAULT_COL_COUNT = 16_384

export const isRec = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object'
export const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
export const asSheetId = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null

export const isRange = (v: unknown): v is CellRange =>
  isRec(v) &&
  isInt(v.rowStart) &&
  isInt(v.rowEnd) &&
  isInt(v.colStart) &&
  isInt(v.colEnd) &&
  v.rowEnd >= v.rowStart &&
  v.colEnd >= v.colStart

const freezeRange = (r: CellRange): CellRange =>
  Object.freeze({
    rowStart: r.rowStart,
    rowEnd: r.rowEnd,
    colStart: r.colStart,
    colEnd: r.colEnd,
  })
export const pointRange = (row: number, col: number): CellRange =>
  Object.freeze({ rowStart: row, rowEnd: row, colStart: col, colEnd: col })
const EMPTY_TARGETS: readonly WorkbookBeforeChangeTarget[] = Object.freeze([])

function freezeTargets(
  list: readonly { readonly sheetId: string; readonly ranges: readonly CellRange[] }[],
): readonly WorkbookBeforeChangeTarget[] {
  if (list.length === 0) return EMPTY_TARGETS
  return Object.freeze(
    list.map((t) =>
      Object.freeze({
        sheetId: t.sheetId,
        ranges: Object.freeze(t.ranges.map(freezeRange)),
      }),
    ),
  )
}

export const summary = (
  kind: string,
  targets: readonly { readonly sheetId: string; readonly ranges: readonly CellRange[] }[],
  targetsComplete: boolean,
): BeforeChangeSummary => ({ kind, targets: freezeTargets(targets), targetsComplete })

export function findSheet(
  sheetId: string,
  context?: BeforeChangeResolutionContext,
): BeforeChangeSheetRef | undefined {
  return context?.sheets?.find((s) => s.id === sheetId)
}

export function expandRangeForScope(
  range: CellRange,
  scope: unknown,
  sheet?: BeforeChangeSheetRef,
): CellRange {
  if (scope === 'row') {
    const colCount = sheet?.colCount && sheet.colCount > 0 ? sheet.colCount : DEFAULT_COL_COUNT
    return { rowStart: range.rowStart, rowEnd: range.rowEnd, colStart: 0, colEnd: colCount - 1 }
  }
  if (scope === 'column') {
    const rowCount = sheet?.rowCount && sheet.rowCount > 0 ? sheet.rowCount : DEFAULT_ROW_COUNT
    return { rowStart: 0, rowEnd: rowCount - 1, colStart: range.colStart, colEnd: range.colEnd }
  }
  return range
}

export function toSheetIds(sheetId: unknown, sheetIds?: unknown): string[] {
  if (Array.isArray(sheetIds) && sheetIds.length > 0) {
    const out: string[] = []
    for (const item of sheetIds) {
      const id = asSheetId(item)
      if (id && !out.includes(id)) out.push(id)
    }
    if (out.length > 0) return out
  }
  const single = asSheetId(sheetId)
  return single ? [single] : []
}

export function extractRanges(req: Record<string, unknown>): CellRange[] {
  if (Array.isArray(req.targets) && req.targets.length > 0) {
    const valid = req.targets.filter(isRange)
    if (valid.length > 0) return valid
  }
  return isRange(req.range) ? [req.range] : []
}

export function extractScopedRanges(
  req: Record<string, unknown>,
  sheet?: BeforeChangeSheetRef,
): CellRange[] {
  if (Array.isArray(req.targets) && req.targets.length > 0) {
    const out: CellRange[] = []
    for (const item of req.targets) {
      if (!isRange(item)) continue
      const itemScope = isRec(item) && typeof item.scope === 'string' ? item.scope : req.scope
      out.push(expandRangeForScope(item, itemScope, sheet))
    }
    if (out.length > 0) return out
  }
  return isRange(req.range) ? [expandRangeForScope(req.range, req.scope, sheet)] : []
}

function compactCellCoords(coords: readonly { row: number; col: number }[]): CellRange[] {
  const sorted = [...coords].sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
  const ranges: { rowStart: number; rowEnd: number; colStart: number; colEnd: number }[] = []
  for (const cell of sorted) {
    const last = ranges[ranges.length - 1]
    if (last && last.rowStart === cell.row && cell.col <= last.colEnd + 1) {
      if (cell.col > last.colEnd) last.colEnd = cell.col
    } else {
      ranges.push({ rowStart: cell.row, rowEnd: cell.row, colStart: cell.col, colEnd: cell.col })
    }
  }
  return ranges
}

export function resolveWriteCells(record: Record<string, unknown>): BeforeChangeSummary {
  if (!Array.isArray(record.cells)) return summary('host.writeCells', [], false)
  const bySheet = new Map<string, { row: number; col: number }[]>()
  for (const item of record.cells) {
    if (!isRec(item)) continue
    const sheetId = asSheetId(item.sheetId)
    if (!sheetId || !isInt(item.row) || !isInt(item.col)) continue
    const list = bySheet.get(sheetId) ?? []
    list.push({ row: item.row, col: item.col })
    bySheet.set(sheetId, list)
  }
  const targets = Array.from(bySheet, ([sheetId, coords]) => ({
    sheetId,
    ranges: compactCellCoords(coords),
  }))
  return summary('host.writeCells', targets, true)
}

export function resolveClipboardPaste(
  req: Record<string, unknown>,
  context?: BeforeChangeResolutionContext,
): BeforeChangeSummary {
  const sheetId = asSheetId(req.sheetId)
  if (!sheetId || !isInt(req.row) || !isInt(req.col)) return summary('clipboard.paste', [], false)
  const hasToken = typeof req.token === 'string' && req.token.length > 0
  let srcRows = 1
  let srcCols = 1
  if (hasToken && context?.copySource && context.copySource.ranges.length === 1) {
    const src = context.copySource.ranges[0]!
    srcRows = src.rowEnd - src.rowStart + 1
    srcCols = src.colEnd - src.colStart + 1
  } else if (typeof req.text === 'string' && req.text.length > 0) {
    const parsed = parsePasteTsv(req.text)
    if (parsed.length > 0) {
      srcRows = parsed.length
      let cols = 1
      for (const line of parsed) {
        if (line.length > cols) cols = line.length
      }
      srcCols = cols
    }
  }
  const rows = req.mode === 'column-widths' ? 1 : req.transpose === true ? srcCols : srcRows
  const cols = req.mode === 'column-widths' ? srcCols : req.transpose === true ? srcRows : srcCols
  const sel = isRange(req.selection) ? req.selection : pointRange(req.row, req.col)
  const single = sel.rowEnd === sel.rowStart && sel.colEnd === sel.colStart
  const range: CellRange = single
    ? {
        rowStart: req.row,
        rowEnd: req.row + rows - 1,
        colStart: req.col,
        colEnd: req.col + cols - 1,
      }
    : sel
  return summary('clipboard.paste', [{ sheetId, ranges: [range] }], !hasToken)
}

export function resolveHistoryTargets(
  direction: unknown,
  context?: BeforeChangeResolutionContext,
  fallback?: string | null,
): readonly WorkbookBeforeChangeTarget[] {
  const { history, sheets } = context ?? {}
  if (history && sheets && (direction === 'undo' || direction === 'redo')) {
    const idx = direction === 'undo' ? history.undoCount - 1 : history.undoCount
    const entry = idx >= 0 && idx < history.entries.length ? history.entries[idx] : undefined
    if (entry) {
      const sheetIds: string[] = []
      const push = (id: string | undefined) => {
        if (id && !sheetIds.includes(id)) sheetIds.push(id)
      }
      if (entry.affectedSheetKeys?.length) {
        for (const key of entry.affectedSheetKeys) push(sheets.find((s) => s.key === key)?.id)
      } else if (entry.affectedSheets?.length) {
        for (const si of entry.affectedSheets) push(sheets.find((s) => s.index === si)?.id)
      } else if (entry.sheetKey) {
        push(sheets.find((s) => s.key === entry.sheetKey)?.id)
      } else {
        push(sheets.find((s) => s.index === entry.sheetIndex)?.id)
      }
      const ranges = isRange(entry.range) ? [entry.range] : []
      if (sheetIds.length > 0) return freezeTargets(sheetIds.map((id) => ({ sheetId: id, ranges })))
    }
  }
  return fallback ? freezeTargets([{ sheetId: fallback, ranges: [] }]) : EMPTY_TARGETS
}

export function resolveReplace(kind: string, rec: Record<string, unknown>): BeforeChangeSummary {
  if (isRec(rec.current)) {
    const sheetId = asSheetId(rec.current.sheetId)
    if (sheetId && isInt(rec.current.row) && isInt(rec.current.col)) {
      const range = pointRange(rec.current.row, rec.current.col)
      return summary(kind, [{ sheetId, ranges: [range] }], false)
    }
  }
  if (!Array.isArray(rec.targets)) return summary(kind, [], false)
  const bySheet = new Map<string, CellRange[]>()
  for (const item of rec.targets) {
    if (!isRec(item)) continue
    const sheetId = asSheetId(item.sheetId)
    if (!sheetId || !isRange(item.range)) continue
    const list = bySheet.get(sheetId) ?? []
    list.push(item.range)
    bySheet.set(sheetId, list)
  }
  const targets = Array.from(bySheet, ([sheetId, ranges]) => ({ sheetId, ranges }))
  return summary(kind, targets, false)
}
