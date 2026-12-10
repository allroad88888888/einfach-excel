import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeSplitPaneAtom,
  activeWorkbookSheetAtom,
  dispatchGridCellKeyboardInputAtom,
  editingSessionAtom,
  formatPainterAtom,
  formulaReferenceActiveAtom,
  hostControlsAtom,
  openCellContextMenuAtom,
  openShiftCellsDialogAtom,
  pointerSessionAtom,
  projectedFreezeAtom,
  runFormatPainterAtom,
  selectCellAtom,
  selectionRangesAtom,
  selectionSnapshotAtom,
  startCellEditingFromProjectionAtom,
  switchAdjacentSheetAtom,
  updatePointerSelectionAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, ref, watch } from 'vue'
import type { WorkbookViewportComposable } from '../composables/use-workbook-viewport'
import { eventTargetElement, isFocusIdleOrOn } from '../dom/shadow-dom'
import { useWorkbookUiOptions } from '../providers/ui-options'
import { useGridGutter } from './grid-gutter'
import { getGridKeyboardInput, isPrintableCellEntry } from './grid-keyboard-input'
import { gridZoomOf } from './grid-zoom'
import { useGridDragAutoscroll } from './use-grid-drag-autoscroll'
import { useGridPointerSelection } from './use-grid-pointer-selection'
import { useGridScrollSync } from './use-grid-scroll-sync'
import { useGridViewportMeasurement } from './use-grid-viewport-measurement'
import {
  isCoordInRanges,
  workbookCellAt,
  workbookCellAtPoint,
  workbookCellAtViewportPoint,
} from './workbook-grid-hit-test'

/** Coordinates scroll echo guard, keyboard navigation, pointer selection, and cell editing. */
export function useGridEvents(viewport: WorkbookViewportComposable) {
  const uiOptions = useWorkbookUiOptions()
  const activeSheet = useAtomValue(activeWorkbookSheetAtom)
  const selection = useAtomValue(selectionSnapshotAtom)
  const selectionRanges = useAtomValue(selectionRangesAtom)
  const editingSession = useAtomValue(editingSessionAtom)
  const pickingReference = useAtomValue(formulaReferenceActiveAtom)
  const painter = useAtomValue(formatPainterAtom)
  const pointer = useAtomValue(pointerSessionAtom)
  const controls = useAtomValue(hostControlsAtom)
  const viewportMetrics = useAtomValue(viewportMetricsAtom)
  const sizeOverrides = useAtomValue(viewportGeometrySizesAtom)
  const freeze = useAtomValue(projectedFreezeAtom)

  const runPainter = useSetAtom(runFormatPainterAtom)
  const dispatchGridKeyboard = useSetAtom(dispatchGridCellKeyboardInputAtom)
  const selectCell = useSetAtom(selectCellAtom)
  const startCellEditing = useSetAtom(startCellEditingFromProjectionAtom)
  const setActiveSplitPane = useSetAtom(activeSplitPaneAtom)
  const switchAdjacentSheet = useSetAtom(switchAdjacentSheetAtom)
  const updatePointerSelection = useSetAtom(updatePointerSelectionAtom)
  const openContextMenu = useSetAtom(openCellContextMenuAtom)
  const openShiftCells = useSetAtom(openShiftCellsDialogAtom)

  const gridRef = ref<HTMLDivElement | null>(null)
  const scrollRef = ref<HTMLDivElement | null>(null)
  const gutterState = useGridGutter()
  useGridViewportMeasurement(scrollRef)
  const onScroll = useGridScrollSync(scrollRef)

  const focusGrid = () => gridRef.value?.focus({ preventScroll: true })
  const hasSheet = computed(() => activeSheet.value !== null)
  const activeSheetId = computed(() => activeSheet.value?.id ?? '')

  const pointerHandlers = useGridPointerSelection({
    enabled: hasSheet,
    sheetId: activeSheetId,
    getCellCoord: (event) => workbookCellAt(event, scrollRef.value),
  })

  const updateSelectionAtPoint = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const sheet = activeSheet.value
    if (sheet === null) return
    const scroll = scrollRef.value
    const { gutter, heading } = gutterState.value
    const f = freeze.value
    const coord = workbookCellAtPoint(clientX, clientY, scroll)
      ?? (scroll === null
        ? null
        : workbookCellAtViewportPoint({
            clientX,
            clientY,
            bounds: scroll.getBoundingClientRect(),
            zoom: gridZoomOf(scroll),
            scrollTop: scroll.scrollTop,
            scrollLeft: scroll.scrollLeft,
            rowHeight: viewportMetrics.value.rowHeight,
            colWidth: viewportMetrics.value.colWidth,
            colWidths: sizeOverrides.value.colWidthsBySheet[sheet.id],
            rowHeaderWidth: gutter,
            columnHeaderHeight: heading,
            rowCount: sheet.rowCount,
            colCount: sheet.colCount,
            rowHeights: sizeOverrides.value.rowHeightsBySheet[sheet.id],
            frozenHeight: f?.sheetId === sheet.id ? f.height : 0,
            frozenWidth: f?.sheetId === sheet.id ? f.width : 0,
          }))
    if (coord !== null) updatePointerSelection({ sheetId: sheet.id, coord })
  }

  const dragAutoscroll = useGridDragAutoscroll({
    enabled: hasSheet,
    scrollRef,
    onStep: updateSelectionAtPoint,
  })

  watch(pointer, (session) => {
    if (!(session.status === 'active' && session.interaction?.kind === 'drag-selection')) {
      dragAutoscroll.stop()
    }
  })

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return
    const target = eventTargetElement(event)
    if (target instanceof HTMLElement && target.closest('button, input, textarea')) return
    const sheet = activeSheet.value
    if (sheet === null || editingSession.value.source !== null) return

    const readOnly = controls.value.readOnly
    if (
      !readOnly
      && painter.value.mode === 'idle'
      && !pickingReference.value
      && !event.isComposing
      && !event.altKey
      && (event.ctrlKey || event.metaKey)
    ) {
      const insert = event.key === '+'
        || (event.shiftKey && (event.key === '=' || event.code === 'Equal'))
      const remove = !event.shiftKey && (event.key === '-' || event.code === 'Minus')
      if (insert || remove) {
        event.preventDefault()
        void openShiftCells({ mode: insert ? 'insert' : 'delete', source: 'keyboard' })
        return
      }
    }

    if (painter.value.mode !== 'idle' && !event.isComposing) {
      if (event.key === 'Enter') {
        event.preventDefault()
        void runPainter('apply')
        return
      }
      if (event.key === 'F2' || isPrintableCellEntry(event)) {
        event.preventDefault()
        return
      }
    }
    if (
      (event.ctrlKey || event.metaKey)
      && !event.altKey
      && !event.shiftKey
      && (event.key === 'PageUp' || event.key === 'PageDown')
    ) {
      event.preventDefault()
      void switchAdjacentSheet(event.key === 'PageUp' ? 'previous' : 'next')
      return
    }
    if (
      readOnly
      && (event.ctrlKey || event.metaKey)
      && !event.altKey
      && ['z', 'y'].includes(event.key.toLowerCase())
    ) {
      event.preventDefault()
      return
    }

    const f = freeze.value
    const keyboard = getGridKeyboardInput(event, {
      ...viewportMetrics.value,
      viewportHeight: Math.max(
        0,
        viewportMetrics.value.viewportHeight - (f?.sheetId === sheet.id ? f.height : 0),
      ),
      viewportWidth: Math.max(
        0,
        viewportMetrics.value.viewportWidth - (f?.sheetId === sheet.id ? f.width : 0),
      ),
    })
    if (keyboard === null) return

    event.preventDefault()
    dispatchGridKeyboard({
      sheetId: sheet.id,
      cell: { row: selection.value.activeCell.row, col: selection.value.activeCell.col },
      keyboard,
      allowEditing: !viewport.retained.value && !readOnly,
    })
  }

  const onPointerDown = (event: PointerEvent) => {
    if (viewport.retained.value) return
    const coord = workbookCellAt(event, scrollRef.value)
    if (coord === null) return
    if (!pickingReference.value) {
      setActiveSplitPane(null)
      focusGrid()
    }
    if (!pointerHandlers.onPointerDown(event)) return
    if (event.button === 0 && event.isPrimary !== false) dragAutoscroll.start(event)
  }

  const onPointerMove = (event: PointerEvent) => {
    pointerHandlers.onPointerMove(event)
    dragAutoscroll.track(event)
  }

  const onPointerUp = (event: PointerEvent) => {
    dragAutoscroll.stop(event.pointerId)
    pointerHandlers.onPointerUp(event)
  }

  const onPointerCancel = (event: PointerEvent) => {
    dragAutoscroll.stop(event.pointerId)
    pointerHandlers.onPointerCancel(event)
  }

  const onContextMenu = (event: MouseEvent) => {
    if (uiOptions.value.contextMenu === false) return
    const sheet = activeSheet.value
    const coord = workbookCellAt(event, scrollRef.value)
    if (sheet === null || coord === null) return
    if (!isCoordInRanges(coord, selectionRanges.value)) {
      selectCell({ sheetId: sheet.id, coord, extend: false })
    }
    if (openContextMenu({ x: event.clientX, y: event.clientY })) event.preventDefault()
  }

  const onDoubleClick = (event: MouseEvent) => {
    const sheet = activeSheet.value
    if (
      sheet === null
      || viewport.retained.value
      || controls.value.readOnly
      || pickingReference.value
      || painter.value.mode !== 'idle'
    ) {
      return
    }
    const cell = workbookCellAt(event, scrollRef.value)
    if (cell === null) return
    setActiveSplitPane(null)
    const frame = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    const isCurrent = () => Boolean(frame?.isConnected) && isFocusIdleOrOn(frame, gridRef.value)
    const restoreDraftFocus = (started: boolean) => {
      if (started || !isCurrent() || editingSession.value.source === null) return
      const selector = editingSession.value.source.source === 'formula-bar'
        ? '[data-formula-input="true"]'
        : '[data-cell-editor] textarea'
      gridRef.value?.closest('.workbook')
        ?.querySelector<HTMLTextAreaElement>(selector)
        ?.focus({ preventScroll: true })
    }
    const started = startCellEditing({
      sheetId: sheet.id,
      cell,
      waitForPending: true,
      isCurrent,
    })
    if (typeof started === 'boolean') restoreDraftFocus(started)
    else void started.then(restoreDraftFocus)
  }

  return {
    focusGrid,
    gridRef,
    scrollRef,
    onContextMenu,
    onDoubleClick,
    onKeyDown,
    onPointerCancel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onScroll,
  }
}
