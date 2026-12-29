import { useAtomValue } from '@einfach/vue'
import {
  activeSheetZoomAtom,
  activeWorkbookSheetAtom,
  formatPainterAtom,
  getAxisOffsetForIndex,
  getViewportColumnWidth,
  getViewportRowHeight,
  projectedFreezeAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  viewportShowGridlinesAtom,
  workbookDrawingSuspendedAtom,
  type WorkbookDocumentSheet,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, defineComponent, h, type PropType } from 'vue'
import { useGridClipboard } from '../clipboard/use-grid-clipboard'
import { useWorkbookViewport } from '../composables/use-workbook-viewport'
import { CellEditor } from '../editor/CellEditor'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { formatCellsLabel, formatWorksheetLabel, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { CellRenderer } from './CellRenderer'
import { FillHandle } from './FillHandle'
import { FrozenGrid } from './FrozenGrid'
import { useGridGutter } from './grid-gutter'
import { GridHeaders } from './GridHeaders'
import { HostHighlights } from './HostHighlights'
import { ResizeGuide } from './ResizeGuide'
import { useGridEvents } from './use-grid-events'
import { useGridWindow } from './use-grid-window'
import { useGridZoomWheel } from './use-grid-zoom-wheel'
import { CellValidationList } from '../validation/CellValidationList'
import { ValidationInputMessage } from '../validation/ValidationInputMessage'
import './grid.css'

const WorkbookGridProjection = defineComponent({
  name: 'WorkbookGridProjection',
  props: {
    activeSheet: {
      type: Object as PropType<WorkbookDocumentSheet>,
      required: true,
    },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const viewportMetrics = useAtomValue(viewportMetricsAtom)
    const painter = useAtomValue(formatPainterAtom)
    const freeze = useAtomValue(projectedFreezeAtom)
    const sizeOverrides = useAtomValue(viewportGeometrySizesAtom)
    const zoom = useAtomValue(activeSheetZoomAtom)
    const drawingSuspended = useAtomValue(workbookDrawingSuspendedAtom)
    const showGridlines = useAtomValue(viewportShowGridlinesAtom)
    const gutterState = useGridGutter()
    const gridWindow = useGridWindow()

    const viewport = useWorkbookViewport(() => ({
      sheetId: props.activeSheet.id,
      window: gridWindow.value,
      rowCount: props.activeSheet.rowCount,
      colCount: props.activeSheet.colCount,
    }))

    const events = useGridEvents(viewport)
    useGridZoomWheel(events.scrollRef)
    const clipboard = useGridClipboard(viewport.retained)

    const geometry = computed(() => {
      const sheet = props.activeSheet
      const { rowHeight, colWidth } = viewportMetrics.value
      const f = freeze.value
      const frozenRows = f?.sheetId === sheet.id ? f.rows : 0
      const frozenCols = f?.sheetId === sheet.id ? f.cols : 0
      const win = viewport.window.value
      const bodyWindow = {
        ...win,
        rowStart: Math.max(win.rowStart, frozenRows),
        colStart: Math.max(win.colStart, frozenCols),
      }
      const sizes = sizeOverrides.value
      const rowHeightsMap = sizes.rowHeightsBySheet[sheet.id]
      const colWidthsMap = sizes.colWidthsBySheet[sheet.id]
      const rowCount = Math.max(0, bodyWindow.rowEnd - bodyWindow.rowStart + 1)
      const colCount = Math.max(0, bodyWindow.colEnd - bodyWindow.colStart + 1)
      const visibleRowHeights = Array.from({ length: rowCount }, (_, i) =>
        getViewportRowHeight(sizes, sheet.id, bodyWindow.rowStart + i, rowHeight),
      )
      const columnWidths = Array.from({ length: colCount }, (_, i) =>
        getViewportColumnWidth(sizes, sheet.id, bodyWindow.colStart + i, colWidth),
      )
      const colOffset = (index: number) =>
        getAxisOffsetForIndex(index, sheet.colCount, colWidth, colWidthsMap)
      const sheetContentWidth = colOffset(sheet.colCount)
      const sheetContentHeight = getAxisOffsetForIndex(
        sheet.rowCount,
        sheet.rowCount,
        rowHeight,
        rowHeightsMap,
      )
      const windowOffset = getAxisOffsetForIndex(
        Math.max(win.rowStart, frozenRows),
        sheet.rowCount,
        rowHeight,
        rowHeightsMap,
      )
      const windowOffsetX = colOffset(bodyWindow.colStart)
      const windowWidth = colOffset(Math.max(win.colEnd + 1, frozenCols))
        - colOffset(Math.max(win.colStart, frozenCols))
      return {
        frozenRows,
        frozenCols,
        bodyWindow,
        visibleRowHeights,
        columnWidths,
        sheetContentWidth,
        sheetContentHeight,
        windowOffset,
        windowOffsetX,
        windowWidth,
      }
    })

    return () => {
      const locale = presentation.locale.value
      const sheet = props.activeSheet
      const { gutter, heading } = gutterState.value
      const { colWidth } = viewportMetrics.value
      const g = geometry.value
      const frameStyle = {
        '--grid-column-width': `${colWidth}px`,
        '--grid-row-height': `${heading}px`,
        '--grid-row-header-width': `${gutter}px`,
        '--grid-sheet-content-width': `${g.sheetContentWidth}px`,
        '--grid-sheet-height': `${g.sheetContentHeight + heading}px`,
        '--grid-sheet-width': `${g.sheetContentWidth + gutter}px`,
      }
      const windowStyle = {
        '--grid-window-offset': `${g.windowOffset}px`,
        '--grid-window-row-heights': g.visibleRowHeights
          .filter((height) => height > 0)
          .map((height) => `${height}px`)
          .join(' '),
      }
      const columnWindowStyle = {
        '--grid-window-offset-x': `${g.windowOffsetX}px`,
        '--grid-window-column-widths': g.columnWidths
          .filter((width) => width > 0)
          .map((width) => `${width}px`)
          .join(' '),
      }
      const cellWindowStyle = {
        ...windowStyle,
        '--grid-window-offset-x': `${g.windowOffsetX}px`,
        '--grid-window-width': `${g.windowWidth}px`,
      }

      const vp = viewport.state.value
      const surfaceContent = vp.status === 'error'
        ? h(
            'div',
            { class: 'grid-projection-state', role: 'alert' },
            translateWorkbookFeedback(locale, vp.error?.message),
          )
        : vp.status !== 'ready' && !vp.hasResult
          ? h('div', { class: 'grid-projection-state', role: 'status' }, uiText(locale, 'loadingCells'))
          : h(CellRenderer, {
              interactive: !vp.retained,
              cells: vp.cells,
              mergedRanges: vp.mergedRanges,
              anchors: vp.mergeAnchors,
              window: g.bodyWindow,
              rowHeights: g.visibleRowHeights,
              columnWidths: g.columnWidths,
            })

      return h(
        'section',
        {
          class: 'worksheet-panel',
          'data-drawing-suspended': drawingSuspended.value || undefined,
          'aria-label': formatWorksheetLabel(locale, sheet.name),
        },
        [
          g.sheetContentHeight === 0 || g.sheetContentWidth === 0
            ? h(
                'div',
                { class: 'grid-visibility-state', role: 'status' },
                g.sheetContentHeight === 0
                  ? uiText(locale, 'allRowsHidden')
                  : uiText(locale, 'allColumnsHidden'),
              )
            : null,
          h('div', { class: 'split-viewport-grid', 'data-split-mode': 'none' }, [
            h(
              'div',
              {
                ref: events.scrollRef,
                class: 'sheet-scroll',
                'data-testid': 'sheet-scroll',
                'data-zoom': zoom.value,
                style: zoom.value === 100 ? undefined : { zoom: zoom.value / 100 },
                onScroll: events.onScroll,
              },
              [
                h(
                  'div',
                  {
                    class: 'sheet-grid-frame grid-viewport-frame',
                    'data-frozen-rows': g.frozenRows,
                    'data-frozen-cols': g.frozenCols,
                    'data-format-painter': painter.value.mode === 'idle' ? undefined : painter.value.mode,
                    'data-gutter': gutter,
                    'data-heading': heading,
                    'data-gridlines': showGridlines.value ? undefined : 'hidden',
                    style: frameStyle,
                    onCopy: clipboard.onCopy,
                    onCut: clipboard.onCut,
                    onPaste: clipboard.onPaste,
                    onContextmenu: events.onContextMenu,
                    onDblclick: events.onDoubleClick,
                    onKeydown: events.onKeyDown,
                    onPointerdown: events.onPointerDown,
                    onPointerleave: events.onPointerLeave,
                    onPointermove: events.onPointerMove,
                    onPointerup: events.onPointerUp,
                    onPointercancel: events.onPointerCancel,
                    onLostpointercapture: events.onPointerCancel,
                  },
                  [
                    heading > 0 || gutter > 0
                      ? h(GridHeaders, {
                          rowStart: g.bodyWindow.rowStart,
                          rowHeights: g.visibleRowHeights,
                          colStart: g.bodyWindow.colStart,
                          columnWidths: g.columnWidths,
                          rowStyle: windowStyle,
                          columnStyle: columnWindowStyle,
                          focusGrid: events.focusGrid,
                        })
                      : null,
                    h(
                      'div',
                      {
                        ref: events.gridRef,
                        class: 'grid-surface grid-window',
                        'data-workbook-grid': 'true',
                        'data-row-count': sheet.rowCount,
                        'data-projection-retained': vp.retained ? 'true' : 'false',
                        'aria-busy': vp.retained,
                        'aria-label': formatCellsLabel(locale, sheet.name),
                        style: cellWindowStyle,
                        tabindex: vp.retained ? -1 : 0,
                      },
                      [surfaceContent],
                    ),
                    h(FrozenGrid, { focusGrid: events.focusGrid }),
                    h(HostHighlights),
                    h(FillHandle, { scrollRef: events.scrollRef, focusGrid: events.focusGrid }),
                    h(CellEditor, { focusGrid: events.focusGrid }),
                    h(CellValidationList, { focusGrid: events.focusGrid }),
                    h(ResizeGuide),
                  ],
                ),
              ],
            ),
          ]),
          h('div', { class: 'grid-validation-feedback' }, [h(ValidationInputMessage)]),
        ],
      )
    }
  },
})

/** Renders the visible Rust projection for the active workbook sheet. */
export const WorkbookGrid = defineComponent({
  name: 'WorkbookGrid',
  setup() {
    const presentation = useWorkbookPresentation()
    const activeSheet = useAtomValue(activeWorkbookSheetAtom)

    return () => {
      if (activeSheet.value === null) {
        return h('div', { role: 'alert' }, uiText(presentation.locale.value, 'sheetUnavailable'))
      }
      return h(WorkbookGridProjection, { activeSheet: activeSheet.value })
    }
  },
})
