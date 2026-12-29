import type { CellRange } from '../shared'
import {
  asSheetId,
  expandRangeForScope,
  extractRanges,
  extractScopedRanges,
  findSheet,
  isInt,
  isRange,
  isRec,
  pointRange,
  resolveClipboardPaste,
  resolveHistoryTargets,
  resolveReplace,
  resolveWriteCells,
  summary,
  toSheetIds,
  type BeforeChangeCopySource,
  type BeforeChangeResolutionContext,
  type BeforeChangeSheetRef,
  type BeforeChangeSummary,
} from './before-change-helpers'

export type {
  BeforeChangeCopySource,
  BeforeChangeResolutionContext,
  BeforeChangeSheetRef,
  BeforeChangeSummary,
}

const SHEET_METADATA_COMMANDS = new Set([
  'sheet.freeze',
  'workbook.setSheetHidden',
  'workbook.setSheetTabColor',
  'drawings.set',
  'drawings.remove',
  'drawings.reorder',
])

const HOST_EXPLICIT_RANGE_OPS = new Set([
  'merge',
  'resize',
  'visibility',
  'validation',
  'sort',
])

const HOST_SHEET_METADATA_OPS = new Set([
  'freeze',
  'sheet-hidden',
  'sheet-color',
  'drawing-set',
  'drawing-remove',
  'drawing-order',
])

const HOST_INCOMPLETE_OPS = new Set([
  'structure',
  'shift',
  'filter',
  'sheet-delete',
  'sheet-rename',
  'sheet-move',
  'sheet-copy',
])

function resolveConditionalFormat(
  kind: string,
  rec: Record<string, unknown>,
): BeforeChangeSummary {
  const sheetId = asSheetId(rec.sheetId)
  if (!sheetId) return summary(kind, [], false)
  if (isRec(rec.scope) && isRange(rec.scope.range)) {
    const extra = Array.isArray(rec.scope.additionalRanges)
      ? rec.scope.additionalRanges.filter(isRange)
      : []
    return summary(kind, [{ sheetId, ranges: [rec.scope.range, ...extra] }], true)
  }
  return summary(kind, [{ sheetId, ranges: [] }], false)
}

function resolveProtectionTargets(
  kind: string,
  sheetId: string | null,
  change: unknown,
): BeforeChangeSummary {
  if (!sheetId) return summary(kind, [], false)
  if (isRec(change)) {
    const action = change.action
    if (action === 'allow-range') {
      const range = isRange(change.range) ? change.range : null
      return summary(kind, [{ sheetId, ranges: range ? [range] : [] }], range !== null)
    }
    if (action === 'protect' || action === 'unprotect' || action === 'set-permissions') {
      return summary(kind, [{ sheetId, ranges: [] }], true)
    }
    if (action === 'remove-range') {
      return summary(kind, [{ sheetId, ranges: [] }], false)
    }
  }
  return summary(kind, [{ sheetId, ranges: [] }], false)
}

function resolveDragTransfer(req: Record<string, unknown>): BeforeChangeSummary {
  const sheetId = asSheetId(req.sheetId)
  const { source, target } = req
  if (!sheetId || !isRange(source) || !isRec(target) || !isInt(target.row) || !isInt(target.col)) {
    return summary('range.dragTransfer', [], false)
  }
  const dest: CellRange = {
    rowStart: target.row,
    rowEnd: target.row + (source.rowEnd - source.rowStart),
    colStart: target.col,
    colEnd: target.col + (source.colEnd - source.colStart),
  }
  const ranges = req.copy === true ? [dest] : [source, dest]
  return summary('range.dragTransfer', [{ sheetId, ranges }], true)
}

function resolveHostExecute(
  record: Record<string, unknown>,
  context?: BeforeChangeResolutionContext,
): BeforeChangeSummary {
  const opType = typeof record.type === 'string' ? record.type : ''
  const kind = opType ? `host.${opType}` : 'host.execute'
  if (opType === 'history') {
    const targets = resolveHistoryTargets(record.direction, context, asSheetId(record.sheetId))
    return { kind, targets, targetsComplete: false }
  }
  if (opType === 'rich-text') {
    const sheetId = asSheetId(record.sheetId)
    const ok = Boolean(sheetId && isInt(record.row) && isInt(record.col))
    const list = ok
      ? [{ sheetId: sheetId!, ranges: [pointRange(record.row as number, record.col as number)] }]
      : []
    return summary(kind, list, ok)
  }
  if (opType === 'replace') return resolveReplace(kind, record)
  if (opType === 'conditional-format') return resolveConditionalFormat(kind, record)
  if (opType === 'protection') {
    return resolveProtectionTargets(kind, asSheetId(record.sheetId), record.change)
  }
  if (opType === 'sheet-add') return summary(kind, [], false)
  const sheetId = asSheetId(record.sheetId)
  if (!sheetId) return summary(kind, [], false)
  const range = isRange(record.range) ? record.range : null
  if (opType === 'format' || opType === 'clear') {
    const expanded = range
      ? [expandRangeForScope(range, record.scope, findSheet(sheetId, context))]
      : []
    return summary(kind, [{ sheetId, ranges: expanded }], expanded.length > 0)
  }
  if (HOST_EXPLICIT_RANGE_OPS.has(opType)) {
    return summary(kind, [{ sheetId, ranges: range ? [range] : [] }], range !== null)
  }
  if (HOST_SHEET_METADATA_OPS.has(opType)) {
    return summary(kind, [{ sheetId, ranges: [] }], true)
  }
  if (HOST_INCOMPLETE_OPS.has(opType)) {
    return summary(kind, [{ sheetId, ranges: range ? [range] : [] }], false)
  }
  return summary(kind, [{ sheetId, ranges: range ? [range] : [] }], false)
}

/** Statically resolves normalized kind and target ranges before Worker dispatch. */
export function resolveBeforeChangeSummary(
  command: string,
  payload: unknown,
  context?: BeforeChangeResolutionContext,
): BeforeChangeSummary {
  const record = isRec(payload) ? payload : {}
  const req = isRec(record.request) ? record.request : record
  if (command === 'host.execute') return resolveHostExecute(record, context)
  if (command === 'host.writeCells') return resolveWriteCells(record)
  if (command === 'history.apply') {
    const dir = record.direction === 'undo' || record.direction === 'redo' ? record.direction : null
    const kind = dir ? `history.${dir}` : command
    return { kind, targets: resolveHistoryTargets(dir, context), targetsComplete: false }
  }
  if (command === 'clipboard.paste') return resolveClipboardPaste(req, context)
  if (command === 'cell.setInput') {
    const sheetIds = toSheetIds(req.sheetId, req.sheetIds)
    const ok = sheetIds.length > 0 && isInt(req.row) && isInt(req.col)
    const ranges = ok ? [pointRange(req.row as number, req.col as number)] : []
    return summary(
      command,
      sheetIds.map((sheetId) => ({ sheetId, ranges })),
      ok,
    )
  }
  if (command === 'range.clear' || command === 'format.setRange') {
    const sheetIds = toSheetIds(req.sheetId, req.sheetIds)
    const targets = sheetIds.map((sheetId) => ({
      sheetId,
      ranges: extractScopedRanges(req, findSheet(sheetId, context)),
    }))
    const ok = targets.length > 0 && targets.every((t) => t.ranges.length > 0)
    return summary(command, targets, ok)
  }
  if (command === 'range.fill') {
    const sheetId = asSheetId(req.sheetId)
    const r = isRange(req.targetRange) ? req.targetRange : isRange(req.range) ? req.range : null
    const explicit = req.adjacent === undefined
    return summary(
      command,
      sheetId && r ? [{ sheetId, ranges: [r] }] : [],
      Boolean(sheetId && r) && explicit,
    )
  }
  if (command === 'range.shiftCells' || command === 'sheet.filter') {
    const sheetId = asSheetId(req.sheetId)
    const range = isRange(req.range) ? req.range : null
    return summary(command, sheetId ? [{ sheetId, ranges: range ? [range] : [] }] : [], false)
  }
  if (command === 'range.dragTransfer') return resolveDragTransfer(req)
  if (command === 'workbook.replace') return resolveReplace(command, record)
  if (command === 'conditionalFormat.change') return resolveConditionalFormat(command, record)
  if (command === 'protection.change') {
    return resolveProtectionTargets(command, asSheetId(record.sheetId), record.change)
  }
  const sheetIds = toSheetIds(req.sheetId, req.sheetIds)
  const extracted = extractRanges(req)
  const ranges =
    extracted.length > 0
      ? extracted
      : isInt(req.row) && isInt(req.col)
        ? [pointRange(req.row, req.col)]
        : []
  const ok = sheetIds.length > 0 && (ranges.length > 0 || SHEET_METADATA_COMMANDS.has(command))
  return summary(
    command,
    sheetIds.map((sheetId) => ({ sheetId, ranges })),
    ok,
  )
}
