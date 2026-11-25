import { atom, type Getter, type Setter } from '@einfach/core'
import { isCoordInsideRange, type CellCoord, type CellRange } from '../shared'
import { workspaceSessionAtom } from '../workspace'

const emptySource = { sheetId: null, ranges: [] }
interface CopySource {
  readonly sheetId: string
  readonly ranges: readonly CellRange[]
}
const stateAtom = atom<{ source: CopySource; confirmed: boolean } | null>(null)
export const systemCopySourceAtom = atom((get) => {
  const state = get(stateAtom)
  return state?.confirmed ? state.source : emptySource
})
systemCopySourceAtom.debugLabel = 'spreadsheet.clipboard.systemCopySource'

export const dismissSystemCopyOnPointerAtom = atom(null, (
  get, set, hitTest: () => CellCoord | null,
) => {
  const source = get(stateAtom)?.source
  if (!source) return
  const cell = hitTest()
  if (cell && source.sheetId === get(workspaceSessionAtom).activeSheetId &&
    source.ranges.some(range => isCoordInsideRange(cell.row, cell.col, range))) return
  set(stateAtom, null)
})

/** Start hit-testing the new range immediately. Only a successful write can paint it. */
export function beginSystemCopySource(get: Getter, set: Setter, source: CopySource) {
  const previous = get(stateAtom)
  const pending = { source, confirmed: false }
  set(stateAtom, pending)
  return (success: boolean) => {
    if (get(stateAtom) !== pending) return
    set(stateAtom, success
      ? { source: { ...source, ranges: unionCopiedRanges(source.ranges) }, confirmed: true }
      : previous)
  }
}

/** Rust accepts multiple copied blocks only when all row spans or all column spans match. */
function unionCopiedRanges(ranges: readonly CellRange[]): readonly CellRange[] {
  if (ranges.length < 2) return ranges
  const first = ranges[0]!
  const horizontal = ranges.every(r => r.rowStart === first.rowStart && r.rowEnd === first.rowEnd)
  const start = horizontal ? 'colStart' : 'rowStart'
  const end = horizontal ? 'colEnd' : 'rowEnd'
  const union: CellRange[] = []
  for (const range of [...ranges].sort((a, b) => a[start] - b[start])) {
    const last = union[union.length - 1]
    if (last && range[start] <= last[end] + 1) last[end] = Math.max(last[end], range[end])
    else union.push({ ...range })
  }
  return union
}

export const clearSystemCopySourceAtom = atom(null, (_get, set) => {
  set(stateAtom, null)
})
