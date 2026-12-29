import type { Getter, Setter } from '@einfach/core'
import type { RustWorkbookConnection } from '../rust-workbook/commands'
import { workbookConnectionId } from './connection'
import { hostControlsBackingAtom, hostSubscriptionAtom, workbookChangeBackingAtom } from './state'
import type {
  RawCellSnapshot,
  RawCellValue,
  WorkbookCellDiff,
  WorkbookChangeEvent,
} from './types'

const MAX_CHANGE_ITEMS = 4096

function freezeRawCellValue(value: unknown): RawCellValue | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (raw.kind === 'number') {
    return typeof raw.value === 'number' && Number.isFinite(raw.value)
      ? Object.freeze({ kind: 'number' as const, value: raw.value })
      : undefined
  }
  if (raw.kind === 'string') {
    return typeof raw.value === 'string'
      ? Object.freeze({ kind: 'string' as const, value: raw.value })
      : undefined
  }
  if (raw.kind === 'boolean') {
    return typeof raw.value === 'boolean'
      ? Object.freeze({ kind: 'boolean' as const, value: raw.value })
      : undefined
  }
  if (raw.kind === 'blank') return Object.freeze({ kind: 'blank' as const })
  if (raw.kind === 'error') {
    return typeof raw.code === 'string'
      ? Object.freeze({ kind: 'error' as const, code: raw.code })
      : undefined
  }
  return undefined
}

function freezeCellSnapshot(value: unknown): RawCellSnapshot | null | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.input !== 'string') return undefined
  if (raw.formula !== undefined && typeof raw.formula !== 'string') return undefined
  const frozenValue = freezeRawCellValue(raw.value)
  if (!frozenValue) return undefined
  return Object.freeze({
    input: raw.input,
    ...(raw.formula !== undefined ? { formula: raw.formula } : {}),
    value: frozenValue,
  })
}

function freezeCellDiff(value: unknown): WorkbookCellDiff | undefined {
  if (!value || typeof value !== 'object') return undefined
  const diff = value as Record<string, unknown>
  if (
    typeof diff.row !== 'number' ||
    typeof diff.col !== 'number' ||
    !Number.isSafeInteger(diff.row) ||
    !Number.isSafeInteger(diff.col) ||
    diff.row < 0 ||
    diff.col < 0
  )
    return undefined
  const before = freezeCellSnapshot(diff.before)
  if (before === undefined) return undefined
  const after = freezeCellSnapshot(diff.after)
  if (after === undefined) return undefined
  return Object.freeze({ row: diff.row, col: diff.col, before, after })
}

function freezeChange(value: unknown): WorkbookChangeEvent['changes'][number] | undefined {
  if (!value || typeof value !== 'object') return undefined
  const change = value as WorkbookChangeEvent['changes'][number]
  if (typeof change.sheetId !== 'string' || !Array.isArray(change.ranges)) return undefined
  const ranges = Object.freeze(change.ranges.map((range) => Object.freeze({ ...range })))
  if (change.cells === undefined) {
    return Object.freeze({ sheetId: change.sheetId, ranges })
  }
  if (!Array.isArray(change.cells) || change.cells.length > MAX_CHANGE_ITEMS) return undefined
  if (change.cells.length === 0) {
    return Object.freeze({ sheetId: change.sheetId, ranges })
  }
  const cells: WorkbookCellDiff[] = []
  for (const item of change.cells) {
    const frozen = freezeCellDiff(item)
    if (!frozen) return undefined
    cells.push(frozen)
  }
  return Object.freeze({
    sheetId: change.sheetId,
    ranges,
    cells: Object.freeze(cells),
  })
}

function changeEvent(value: unknown, connectionId: string): WorkbookChangeEvent | undefined {
  if (!value || typeof value !== 'object') return undefined
  const event = value as Omit<WorkbookChangeEvent, 'connectionId'>
  if (
    typeof event.operationId !== 'string' ||
    typeof event.kind !== 'string' ||
    !Number.isSafeInteger(event.revision) ||
    event.revision < 0 ||
    !['user', 'api', 'import', 'refresh', 'history'].includes(event.source) ||
    !Array.isArray(event.changes) ||
    event.changes.length > MAX_CHANGE_ITEMS ||
    (event.cellsTruncated !== undefined && typeof event.cellsTruncated !== 'boolean')
  )
    return undefined
  const changes: WorkbookChangeEvent['changes'][number][] = []
  for (const item of event.changes) {
    const frozen = freezeChange(item)
    if (!frozen) return undefined
    changes.push(frozen)
  }
  return Object.freeze({
    connectionId,
    operationId: `${connectionId}:${event.operationId}`,
    revision: event.revision,
    source: event.source,
    kind: event.kind,
    changes: Object.freeze(changes),
    ...(event.cellsTruncated === true ? { cellsTruncated: true } : {}),
  })
}

/** 订阅随 Store 当前连接绑定；迟到事件不能写入换簿后的 Store。 */
export function bindHostConnection(get: Getter, set: Setter,
  connection: RustWorkbookConnection | null,
  owns: () => boolean): void {
  get(hostSubscriptionAtom)?.dispose()
  set(hostSubscriptionAtom, null)
  if (!connection) { set(workbookChangeBackingAtom, null); return }
  const connectionId = workbookConnectionId(connection)
  const unsubscribe = connection.subscribe?.((value) => {
    if (!owns()) return
    const event = changeEvent(value, connectionId)
    if (event) set(workbookChangeBackingAtom, event)
  })
  set(hostSubscriptionAtom, unsubscribe ? { dispose: unsubscribe } : null)
  set(workbookChangeBackingAtom, Object.freeze({ connectionId,
    operationId: `${connectionId}:import`, revision: 0, source: 'import',
    kind: 'workbook.open', changes: Object.freeze([]),
  }))
}

/** 候选连接发布前完成控制同步，失败不能交换掉仍可用的旧工作簿。 */
export async function synchronizeHostControls(get: Getter,
  connection: RustWorkbookConnection): Promise<void> {
  let controls
  do {
    controls = get(hostControlsBackingAtom)
    await connection.request('host.configure', controls)
  } while (controls !== get(hostControlsBackingAtom))
}
