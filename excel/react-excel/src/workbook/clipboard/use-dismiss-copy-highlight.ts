import { useSetAtom } from '@einfach/react'
import {
  clearSystemCopySourceAtom,
  dismissSystemCopyOnPointerAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { useEffect, useRef } from 'react'
import { workbookCellAtElement } from '../grid/viewport/workbook-grid-hit-test'

const gridHandles = '.drag-move-edge, .fill-handle'

function clickedCell(workbook: HTMLElement, event: PointerEvent) {
  const target = event.composedPath()[0]
  if (!(target instanceof Element) || target.closest('.workbook') !== workbook) return null
  if (target.closest('.grid-surface')) {
    const cell = workbookCellAtElement(target, event.clientX, event.clientY)
    if (cell) return cell
  } else if (!target.closest(gridHandles)) return null

  // Handles sit above cells, and a frozen pane can stack several Canvas fragments.
  const frame = target.closest('.grid-viewport-frame')
  const root = workbook.getRootNode() as Document | ShadowRoot
  for (const layer of root.elementsFromPoint?.(event.clientX, event.clientY) ?? []) {
    if (layer.closest(gridHandles)) continue
    if (!layer.closest('.grid-surface') || layer.closest('.grid-viewport-frame') !== frame) break
    const cell = workbookCellAtElement(layer, event.clientX, event.clientY)
    if (cell) return cell
  }
  return null
}

export function useDismissCopyHighlight() {
  const workbookRef = useRef<HTMLDivElement>(null)
  const dismissOnPointer = useSetAtom(dismissSystemCopyOnPointerAtom)
  const clear = useSetAtom(clearSystemCopySourceAtom)

  useEffect(() => {
    const workbook = workbookRef.current
    if (!workbook) return
    const owner = workbook.ownerDocument
    const onPointerDown = (event: PointerEvent) => {
      dismissOnPointer(() => clickedCell(workbook, event))
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const target = event.composedPath()[0]
      if (target === owner.body || (target instanceof Element && target.closest('.workbook') === workbook))
        clear()
    }

    owner.addEventListener('pointerdown', onPointerDown, true)
    owner.addEventListener('keydown', onKeyDown, true)
    return () => {
      owner.removeEventListener('pointerdown', onPointerDown, true)
      owner.removeEventListener('keydown', onKeyDown, true)
    }
  }, [dismissOnPointer, clear])

  return workbookRef
}
