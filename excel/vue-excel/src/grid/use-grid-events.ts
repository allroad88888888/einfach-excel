import type { AtomState } from '@einfach/core'
import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeSplitPaneAtom,
  activeWorkbookSheetAtom,
  dispatchGridCellKeyboardInputAtom,
  editingSessionAtom,
  formatPainterAtom,
  formulaReferenceActiveAtom,
  hostControlsAtom,
  mergeRangeAt,
  openCellContextMenuAtom,
  openShiftCellsDialogAtom,
  pointerSessionAtom,
  projectedFreezeAtom,
  projectionSnapshotAtom,
  runFormatPainterAtom,
  selectCellAtom,
  selectionRangesAtom,
  selectionSnapshotAtom,
  startCellEditingFromProjectionAtom,
  switchAdjacentSheetAtom,
  updatePointerSelectionAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellCoord,
  type CellRange,
  type ProjectionResult,
  type WorkbookDocumentSheet,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, onUnmounted, ref, watch } from 'vue'
import type { WorkbookViewportComposable } from '../composables/use-workbook-viewport'
import { eventTargetElement, isFocusIdleOrOn } from '../dom/shadow-dom'
import {
  useWorkbookCellRectRegistry,
  useWorkbookHostCallbacks,
  type WorkbookCellPointerEvent,
  type WorkbookCellRect,
} from '../providers/host-events'
import { useWorkbookUiOptions } from '../providers/ui-options'
import { computeCellClientRect } from './cell-rect'
import { useGridGutter, type GridGutter } from './grid-gutter'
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

interface ResolvedCellTarget {
  readonly row: number
  readonly col: number
  readonly anchor: CellCoord
  readonly mergedRange: CellRange | null
}

interface ViewportPointContext {
  readonly sheet: WorkbookDocumentSheet
  readonly scroll: HTMLElement
  readonly gutter: GridGutter
  readonly metrics: AtomState<typeof viewportMetricsAtom>
  readonly sizeOverrides: AtomState<typeof viewportGeometrySizesAtom>
  readonly freeze: AtomState<typeof projectedFreezeAtom>
}

function isWithinRange(coord: CellCoord, range: CellRange): boolean {
  return coord.row >= range.rowStart
    && coord.row <= range.rowEnd
    && coord.col >= range.colStart
    && coord.col <= range.colEnd
}

function viewportPointToCell(
  ctx: ViewportPointContext,
  clientX: number,
  clientY: number,
  bounds = ctx.scroll.getBoundingClientRect(),
): CellCoord | null {
  const { sheet, scroll, gutter, metrics, sizeOverrides, freeze } = ctx
  return workbookCellAtViewportPoint({
    clientX,
    clientY,
    bounds,
    zoom: gridZoomOf(scroll),
    scrollTop: scroll.scrollTop,
    scrollLeft: scroll.scrollLeft,
    rowHeight: metrics.rowHeight,
    colWidth: metrics.colWidth,
    colWidths: sizeOverrides.colWidthsBySheet[sheet.id],
    rowHeaderWidth: gutter.gutter,
    columnHeaderHeight: gutter.heading,
    rowCount: sheet.rowCount,
    colCount: sheet.colCount,
    rowHeights: sizeOverrides.rowHeightsBySheet[sheet.id],
    frozenHeight: freeze?.sheetId === sheet.id ? freeze.height : 0,
    frozenWidth: freeze?.sheetId === sheet.id ? freeze.width : 0,
  })
}

function resolveCellTarget(
  sheet: WorkbookDocumentSheet,
  coord: CellCoord,
  result: ProjectionResult | undefined,
  pointCtx: ViewportPointContext | null,
  clientX?: number,
  clientY?: number,
): ResolvedCellTarget {
  const mergedRanges = result?.kind === 'visible-window' && result.sheetId === sheet.id
    ? (result.mergedRanges ?? [])
    : []
  const mergedRange = mergeRangeAt(mergedRanges, coord) ?? null
  const anchor = mergedRange ? { row: mergedRange.rowStart, col: mergedRange.colStart } : coord
  let raw = coord
  if (mergedRange && pointCtx && clientX !== undefined && clientY !== undefined) {
    const bounds = pointCtx.scroll.getBoundingClientRect()
    if (bounds.width > 0 && bounds.height > 0) {
      const hit = viewportPointToCell(pointCtx, clientX, clientY, bounds)
      if (hit && isWithinRange(hit, mergedRange)) raw = hit
    }
  }
  return { row: raw.row, col: raw.col, anchor, mergedRange }
}

function focusActiveDraftEditor(gridEl: HTMLDivElement | null, source: string): void {
  const selector = source === 'formula-bar'
    ? '[data-formula-input="true"]'
    : '[data-cell-editor] textarea'
  gridEl?.closest('.workbook')
    ?.querySelector<HTMLTextAreaElement>(selector)
    ?.focus({ preventScroll: true })
}

/** Coordinates scroll echo guard, keyboard navigation, pointer selection, and cell editing. */
export function useGridEvents(viewport: WorkbookViewportComposable) {
  const uiOptions = useWorkbookUiOptions()
  const hostCallbacks = useWorkbookHostCallbacks()
  const cellRectRegistry = useWorkbookCellRectRegistry()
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
  const projection = useAtomValue(projectionSnapshotAtom)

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
  let lastHoverKey: string | null = null

  const pointContextFor = (sheet: WorkbookDocumentSheet): ViewportPointContext | null => {
    const scroll = scrollRef.value
    if (!scroll) return null
    return {
      sheet,
      scroll,
      gutter: gutterState.value,
      metrics: viewportMetrics.value,
      sizeOverrides: sizeOverrides.value,
      freeze: freeze.value,
    }
  }

  const cellRectFor = (row: number, col: number, range?: CellRange): WorkbookCellRect | null => {
    const sheet = activeSheet.value
    if (!sheet) return null
    const f = freeze.value
    const { gutter, heading } = gutterState.value
    return computeCellClientRect({
      scrollEl: scrollRef.value,
      sheetId: sheet.id,
      rowCount: sheet.rowCount,
      colCount: sheet.colCount,
      row,
      col,
      range,
      metrics: viewportMetrics.value,
      sizeOverrides: sizeOverrides.value,
      frozenRows: f?.sheetId === sheet.id ? f.rows : 0,
      frozenCols: f?.sheetId === sheet.id ? f.cols : 0,
      gutter,
      heading,
    })
  }
  onUnmounted(cellRectRegistry.register(cellRectFor))

  const resolveCell = (
    sheet: WorkbookDocumentSheet,
    coord: CellCoord,
    clientX?: number,
    clientY?: number,
  ) =>
    resolveCellTarget(
      sheet,
      coord,
      projection.value.result,
      pointContextFor(sheet),
      clientX,
      clientY,
    )

  const buildPointerEvent = (
    sheet: WorkbookDocumentSheet,
    target: ResolvedCellTarget,
    event: MouseEvent | PointerEvent,
  ): WorkbookCellPointerEvent => ({
    sheetId: sheet.id,
    row: target.row,
    col: target.col,
    anchor: target.anchor,
    mergedRange: target.mergedRange,
    selection: selection.value,
    rect: cellRectFor(target.anchor.row, target.anchor.col, target.mergedRange ?? undefined),
    clientX: event.clientX,
    clientY: event.clientY,
    event,
  })

  const pointerHandlers = useGridPointerSelection({
    enabled: hasSheet,
    sheetId: activeSheetId,
    getCellCoord: (event) => workbookCellAt(event, scrollRef.value),
  })

  const dragAutoscroll = useGridDragAutoscroll({
    enabled: hasSheet,
    scrollRef,
    onStep: ({ clientX, clientY }) => {
      const sheet = activeSheet.value
      if (sheet === null) return
      const ctx = pointContextFor(sheet)
      const coord = workbookCellAtPoint(clientX, clientY, scrollRef.value)
        ?? (ctx ? viewportPointToCell(ctx, clientX, clientY) : null)
      if (coord !== null) updatePointerSelection({ sheetId: sheet.id, coord })
    },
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
    const primaryMod = (event.ctrlKey || event.metaKey) && !event.altKey
    if (!readOnly && painter.value.mode === 'idle' && !pickingReference.value && primaryMod) {
      const insert = event.key === '+'
        || (event.shiftKey && (event.key === '=' || event.code === 'Equal'))
      const remove = !event.shiftKey && (event.key === '-' || event.code === 'Minus')
      if (insert || remove) {
        event.preventDefault()
        void openShiftCells({ mode: insert ? 'insert' : 'delete', source: 'keyboard' })
        return
      }
    }
    if (painter.value.mode !== 'idle') {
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
    if (primaryMod && !event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault()
      void switchAdjacentSheet(event.key === 'PageUp' ? 'previous' : 'next')
      return
    }
    if (readOnly && primaryMod && ['z', 'y'].includes(event.key.toLowerCase())) {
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
    const started = pointerHandlers.onPointerDown(event)
    const sheet = activeSheet.value
    if (sheet && event.button === 0 && hostCallbacks.value.onCellClick) {
      const target = resolveCell(sheet, coord, event.clientX, event.clientY)
      hostCallbacks.value.onCellClick(buildPointerEvent(sheet, target, event))
    }
    if (started && event.button === 0 && event.isPrimary !== false) dragAutoscroll.start(event)
  }

  const onPointerMove = (event: PointerEvent) => {
    pointerHandlers.onPointerMove(event)
    dragAutoscroll.track(event)
    if (!hostCallbacks.value.onCellHover) return
    const sheet = activeSheet.value
    const coord = sheet ? workbookCellAt(event, scrollRef.value) : null
    const target = sheet && coord ? resolveCell(sheet, coord, event.clientX, event.clientY) : null
    const nextKey = sheet && target ? `${sheet.id}:${target.row}:${target.col}` : null
    if (nextKey === lastHoverKey) return
    lastHoverKey = nextKey
    if (!sheet || !target) {
      hostCallbacks.value.onCellHover(null)
      return
    }
    const rect = cellRectFor(target.anchor.row, target.anchor.col, target.mergedRange ?? undefined)
    hostCallbacks.value.onCellHover({
      sheetId: sheet.id,
      row: target.row,
      col: target.col,
      anchor: target.anchor,
      mergedRange: target.mergedRange,
      rect,
      clientX: event.clientX,
      clientY: event.clientY,
    })
  }

  const onPointerLeave = () => {
    if (lastHoverKey !== null) {
      lastHoverKey = null
      hostCallbacks.value.onCellHover?.(null)
    }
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
    const sheet = activeSheet.value
    const coord = workbookCellAt(event, scrollRef.value)
    if (sheet === null || coord === null) return
    const target = resolveCell(sheet, coord, event.clientX, event.clientY)
    if (!isCoordInRanges(target.anchor, selectionRanges.value)) {
      selectCell({ sheetId: sheet.id, coord: target.anchor, extend: false })
    }
    if (hostCallbacks.value.onCellContextMenu) {
      hostCallbacks.value.onCellContextMenu(buildPointerEvent(sheet, target, event))
      if (event.defaultPrevented) return
    }
    if (uiOptions.value.contextMenu === false) return
    if (
      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        sheetId: sheet.id,
        row: target.row,
        col: target.col,
      })
    ) {
      event.preventDefault()
    }
  }

  const onDoubleClick = (event: MouseEvent) => {
    const sheet = activeSheet.value
    if (
      sheet === null
      || viewport.retained.value
      || pickingReference.value
      || painter.value.mode !== 'idle'
    ) {
      return
    }
    const cell = workbookCellAt(event, scrollRef.value)
    if (cell === null) return
    if (hostCallbacks.value.onCellDblClick) {
      const target = resolveCell(sheet, cell, event.clientX, event.clientY)
      hostCallbacks.value.onCellDblClick(buildPointerEvent(sheet, target, event))
    }
    if (controls.value.readOnly) return
    setActiveSplitPane(null)
    const frame = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    const isCurrent = () => Boolean(frame?.isConnected) && isFocusIdleOrOn(frame, gridRef.value)
    const restoreDraftFocus = (started: boolean) => {
      const source = editingSession.value.source?.source
      if (!started && isCurrent() && source) focusActiveDraftEditor(gridRef.value, source)
    }
    const started = startCellEditing({
      sheetId: sheet.id,
      cell,
      trigger: 'dblclick',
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
    onPointerLeave,
    onPointerMove,
    onPointerUp,
    onScroll,
  }
}
