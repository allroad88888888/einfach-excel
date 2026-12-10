import { useSetAtom } from '@einfach/vue'
import {
  clearSystemCopySourceAtom,
  dismissSystemCopyOnPointerAtom,
  type CellCoord,
} from '@einfach-excel/spreadsheet-ui-core'
import { watch, type Ref } from 'vue'
import {
  addRootEventListener,
  elementsFromRootPoint,
  eventTargetElement,
} from '../dom/shadow-dom'
import { workbookCellAtElement } from '../grid/workbook-grid-hit-test'

const GRID_HANDLES = '.drag-move-edge, .fill-handle'

function clickedCell(workbook: HTMLElement, event: PointerEvent): CellCoord | null {
  const target = eventTargetElement(event)
  if (!target || target.closest('.workbook') !== workbook) return null
  if (target.closest('.grid-surface')) {
    const cell = workbookCellAtElement(target, event.clientX, event.clientY)
    if (cell) return cell
  } else if (!target.closest(GRID_HANDLES)) {
    return null
  }
  const frame = target.closest('.grid-viewport-frame')
  for (const layer of elementsFromRootPoint(workbook, event.clientX, event.clientY)) {
    if (layer.closest(GRID_HANDLES)) continue
    if (!layer.closest('.grid-surface') || layer.closest('.grid-viewport-frame') !== frame) break
    const cell = workbookCellAtElement(layer, event.clientX, event.clientY)
    if (cell) return cell
  }
  return null
}

/** Dismisses the copied-range highlight on outside pointerdown or Escape, across Shadow DOM roots. */
export function useDismissCopyHighlight(workbookRef: Ref<HTMLDivElement | null>): void {
  const dismissOnPointer = useSetAtom(dismissSystemCopyOnPointerAtom)
  const clear = useSetAtom(clearSystemCopySourceAtom)

  watch(
    workbookRef,
    (workbook, _prev, onCleanup) => {
      if (!workbook) return
      const owner = workbook.ownerDocument
      const stopPointer = addRootEventListener(workbook, 'pointerdown', (event) => {
        dismissOnPointer(() => clickedCell(workbook, event))
      })
      const stopKey = addRootEventListener(workbook, 'keydown', (event) => {
        if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
        const target = eventTargetElement(event)
        const isRootTarget = target === null
          || target === owner.body
          || target === owner.documentElement
        if (isRootTarget || target.closest('.workbook') === workbook) {
          clear()
        }
      })
      onCleanup(() => {
        stopPointer()
        stopKey()
      })
    },
    { flush: 'post' },
  )
}
