import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  endPointerSelectionAtom,
  pointerSessionAtom,
  runFormatPainterAtom,
  startPointerSelectionAtom,
  updatePointerSelectionAtom,
  type CellCoord,
} from '@einfach-excel/spreadsheet-ui-core'
import { onUnmounted, watch, type ComputedRef } from 'vue'

export interface GridPointerSelectionOptions {
  readonly sheetId: ComputedRef<string>
  readonly enabled: ComputedRef<boolean>
  readonly getCellCoord: (event: PointerEvent) => CellCoord | null
}

export interface GridPointerSelectionHandlers {
  onPointerCancel(event: PointerEvent): void
  onPointerDown(event: PointerEvent): boolean
  onPointerMove(event: PointerEvent): void
  onPointerUp(event: PointerEvent): void
}

interface ActivePointer {
  readonly id: number
  readonly target: HTMLElement
}

function releaseCapture(pointer: ActivePointer): void {
  try {
    pointer.target.releasePointerCapture(pointer.id)
  } catch {
    // Capture may already have been released.
  }
}

/** Binds one grid surface's primary-button drag selection to the UI Core pointer session. */
export function useGridPointerSelection(
  options: GridPointerSelectionOptions,
): GridPointerSelectionHandlers {
  const endPointer = useSetAtom(endPointerSelectionAtom)
  const runPainter = useSetAtom(runFormatPainterAtom)
  const startPointerSelection = useSetAtom(startPointerSelectionAtom)
  const updatePointerSelection = useSetAtom(updatePointerSelectionAtom)
  const pointerSession = useAtomValue(pointerSessionAtom)
  let activePointer: ActivePointer | null = null

  const cancelActivePointer = () => {
    const pointer = activePointer
    if (pointer === null) return
    activePointer = null
    releaseCapture(pointer)
    endPointer(true)
  }

  watch([options.enabled, options.sheetId], ([enabled]) => {
    if (!enabled) cancelActivePointer()
  })

  watch(pointerSession, (session) => {
    if (session.status === 'active' && session.interaction?.kind === 'drag-selection') return
    if (activePointer === null) return
    const pointer = activePointer
    activePointer = null
    releaseCapture(pointer)
  })

  onUnmounted(cancelActivePointer)

  return {
    onPointerDown(event) {
      if (!options.enabled.value || event.isPrimary === false || event.button !== 0) return false
      const coord = options.getCellCoord(event)
      if (coord === null) return false
      event.preventDefault()
      cancelActivePointer()
      const outcome = startPointerSelection({
        sheetId: options.sheetId.value,
        coord,
        extend: event.shiftKey,
        append: event.ctrlKey || event.metaKey,
      })
      if (outcome.status !== 'applied') return false
      const target = event.currentTarget
      if (target instanceof HTMLElement) {
        activePointer = { id: event.pointerId, target }
        try {
          target.setPointerCapture(event.pointerId)
        } catch {
          // Synthetic events in jsdom may not support pointer capture.
        }
      }
      return true
    },
    onPointerMove(event) {
      if (!options.enabled.value) {
        cancelActivePointer()
        return
      }
      if (activePointer === null || activePointer.id !== event.pointerId) return
      const coord = options.getCellCoord(event)
      if (coord !== null) updatePointerSelection({ sheetId: options.sheetId.value, coord })
    },
    onPointerUp(event) {
      if (!options.enabled.value) {
        cancelActivePointer()
        return
      }
      if (activePointer === null || activePointer.id !== event.pointerId) return
      const pointer = activePointer
      activePointer = null
      releaseCapture(pointer)
      void runPainter('end-selection')
    },
    onPointerCancel(event) {
      if (activePointer === null || activePointer.id !== event.pointerId) return
      cancelActivePointer()
    },
  }
}
