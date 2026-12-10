import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  editingSessionAtom,
  hostControlsAtom,
  projectionSnapshotAtom,
  runSystemClipboardAtom,
  selectionRangesAtom,
  selectionSnapshotAtom,
  type CellRange,
  type DisplayCell,
  type ProjectionResult,
} from '@einfach-excel/spreadsheet-ui-core'
import type { ComputedRef } from 'vue'
import { eventTargetElement } from '../dom/shadow-dom'
import {
  clipboardToken,
  formatClipboardHtml,
  hasAsyncClipboardWrite,
  writeBrowserClipboard,
} from './browser-clipboard'

export interface GridClipboardHandlers {
  onCopy(event: ClipboardEvent): void
  onCut(event: ClipboardEvent): void
  onPaste(event: ClipboardEvent): void
}

const MAX_SYNC_CLIPBOARD_CELLS = 10_000

function collectProjectedCells(
  sheetId: string,
  result: ProjectionResult | undefined,
): Map<string, string> {
  const map = new Map<string, string>()
  if (result?.kind !== 'visible-window' || result.sheetId !== sheetId) return map
  const addAll = (cells?: readonly DisplayCell[]) => {
    if (!cells) return
    for (const cell of cells) map.set(`${cell.row}:${cell.col}`, cell.displayValue ?? '')
  }
  addAll(result.mergeAnchors)
  addAll(result.cells)
  if (result.frozen) {
    for (const region of result.frozen.regions) {
      addAll(region.mergeAnchors)
      addAll(region.cells)
    }
  }
  return map
}

function serializeRange(range: CellRange, cells: Map<string, string>): string {
  const rows = range.rowEnd - range.rowStart + 1
  const cols = range.colEnd - range.colStart + 1
  let rStart = range.rowStart
  let rEnd = range.rowEnd
  let cStart = range.colStart
  let cEnd = range.colEnd
  if (rows * cols > MAX_SYNC_CLIPBOARD_CELLS) {
    let minR = Infinity
    let maxR = -1
    let minC = Infinity
    let maxC = -1
    for (const key of cells.keys()) {
      const [r, c] = key.split(':').map(Number)
      if (r >= rStart && r <= rEnd && c >= cStart && c <= cEnd) {
        if (r < minR) minR = r
        if (r > maxR) maxR = r
        if (c < minC) minC = c
        if (c > maxC) maxC = c
      }
    }
    if (maxR < minR || maxC < minC) return ''
    rStart = minR
    rEnd = maxR
    cStart = minC
    cEnd = maxC
  }
  const lines: string[] = []
  for (let r = rStart; r <= rEnd; r += 1) {
    const line: string[] = []
    for (let c = cStart; c <= cEnd; c += 1) {
      line.push(cells.get(`${r}:${c}`) ?? '')
    }
    lines.push(line.join('\t'))
  }
  return lines.join('\n')
}

function serializeProjectedSelection(
  sheetId: string,
  ranges: readonly CellRange[],
  result: ProjectionResult | undefined,
): string {
  const cells = collectProjectedCells(sheetId, result)
  return ranges.map((range) => serializeRange(range, cells)).join('\n')
}

/** Handles native copy/cut/paste events on the grid frame while letting inputs keep text clipboard. */
export function useGridClipboard(retained: ComputedRef<boolean>): GridClipboardHandlers {
  const activeSheet = useAtomValue(activeWorkbookSheetAtom)
  const editingSession = useAtomValue(editingSessionAtom)
  const controls = useAtomValue(hostControlsAtom)
  const projection = useAtomValue(projectionSnapshotAtom)
  const selection = useAtomValue(selectionSnapshotAtom)
  const selectionRanges = useAtomValue(selectionRangesAtom)
  const run = useSetAtom(runSystemClipboardAtom)

  const owns = (event: ClipboardEvent): boolean => {
    if (editingSession.value.source !== null) return false
    const target = eventTargetElement(event)
    return !(target instanceof HTMLElement
      && target.closest('input, textarea, [contenteditable="true"]'))
  }

  const capture = (event: ClipboardEvent, operation: 'copy' | 'cut') => {
    if (!owns(event)) return
    event.preventDefault()
    if (operation === 'cut' && controls.value.readOnly) return
    if (retained.value) return
    if (!hasAsyncClipboardWrite() && event.clipboardData) {
      const sheet = activeSheet.value
      const ranges = selectionRanges.value.length > 0
        ? selectionRanges.value
        : [selection.value.range]
      const text = sheet
        ? serializeProjectedSelection(sheet.id, ranges, projection.value.result)
        : ''
      event.clipboardData.setData('text/plain', text)
      event.clipboardData.setData('text/html', formatClipboardHtml(text))
      void run({
        operation,
        write: async (captured) => {
          await captured
        },
      })
      return
    }
    void run({ operation, write: writeBrowserClipboard })
  }

  return {
    onCopy: (event) => capture(event, 'copy'),
    onCut: (event) => capture(event, 'cut'),
    onPaste: (event) => {
      if (!owns(event)) return
      event.preventDefault()
      if (retained.value || controls.value.readOnly) return
      const data = event.clipboardData
      if (!data) return
      const hasPlain = data.types.includes('text/plain')
      const hasHtml = data.types.includes('text/html')
      const text = hasPlain ? data.getData('text/plain') : ''
      const token = hasHtml ? clipboardToken(data.getData('text/html')) : undefined
      if (!hasPlain && !token) return
      void run({ operation: 'paste', read: async () => ({ text, token }) })
    },
  }
}
