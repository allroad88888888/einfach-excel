import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  chooseNativeValidationItemAtom,
  editingSessionAtom,
  getViewportRangeRectangle,
  hostControlsAtom,
  mergeRangeAt,
  nativeValidationListAtom,
  nativeValidationTargetAtom,
  projectedFreezeAtom,
  projectionSnapshotAtom,
  refreshNativeValidationListAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, watch, type PropType } from 'vue'
import { isFocusIdleOrOn } from '../dom/shadow-dom'
import { useGridGutter } from '../grid/grid-gutter'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './validation.css'

/** Renders the native dropdown selector for list-validated cells and keeps the active cell rule fresh. */
export const CellValidationList = defineComponent({
  name: 'CellValidationList',
  props: {
    focusGrid: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const gutterState = useGridGutter()
    const target = useAtomValue(nativeValidationTargetAtom)
    const state = useAtomValue(nativeValidationListAtom)
    const projection = useAtomValue(projectionSnapshotAtom)
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const editing = useAtomValue(editingSessionAtom)
    const viewport = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)
    const freeze = useAtomValue(projectedFreezeAtom)
    const controls = useAtomValue(hostControlsAtom)
    const refresh = useSetAtom(refreshNativeValidationListAtom)
    const choose = useSetAtom(chooseNativeValidationItemAtom)

    // Scrolling the same active cell does not re-read the rule; target or revision changes do.
    watch(
      () => state.value,
      (current) => {
        if (current.needsRefresh) void refresh()
      },
      { immediate: true },
    )

    return () => {
      const currentTarget = target.value
      const currentSheet = sheet.value
      const currentState = state.value
      if (
        controls.value.readOnly
        || !currentTarget
        || !currentSheet
        || editing.value.source !== null
        || projection.value.status !== 'ready'
        || currentState.busy
        || currentState.rule?.kind !== 'list'
      ) {
        return null
      }

      const result = projection.value.result
      const range = result?.kind === 'visible-window' && result.sheetId === currentSheet.id
        ? mergeRangeAt(result.mergedRanges ?? [], currentTarget)
        : undefined
      const metrics = {
        ...viewport.value,
        sheetId: currentSheet.id,
        rowCount: currentSheet.rowCount,
        colCount: currentSheet.colCount,
      }
      const rect = getViewportRangeRectangle(
        metrics,
        sizes.value,
        range ?? {
          rowStart: currentTarget.row,
          rowEnd: currentTarget.row,
          colStart: currentTarget.col,
          colEnd: currentTarget.col,
        },
      )
      const effectiveFreeze = freeze.value?.sheetId === currentSheet.id ? freeze.value : null
      const frozenRow = effectiveFreeze !== null && currentTarget.row < effectiveFreeze.rows
      const frozenCol = effectiveFreeze !== null && currentTarget.col < effectiveFreeze.cols
      const { gutter, heading } = gutterState.value
      const width = Math.min(22, rect.width)
      const height = Math.min(24, rect.height)
      const top = heading + rect.top + (frozenRow ? metrics.scrollTop : 0)
      const left = gutter + rect.left + rect.width - width + (frozenCol ? metrics.scrollLeft : 0)
      const viewTop = metrics.scrollTop + heading
      const viewLeft = metrics.scrollLeft + gutter
      const clipTop = Math.max(0, viewTop + (frozenRow ? 0 : effectiveFreeze?.height ?? 0) - top)
      const clipLeft = Math.max(0, viewLeft + (frozenCol ? 0 : effectiveFreeze?.width ?? 0) - left)
      const clipRight = Math.max(0, left + width - viewLeft - metrics.viewportWidth)
      const clipBottom = Math.max(0, top + height - viewTop - metrics.viewportHeight)
      if (width <= clipLeft + clipRight || height <= clipTop + clipBottom) return null

      const locale = presentation.locale.value
      return h(
        'select',
        {
          class: 'cell-validation-list',
          'aria-label': uiText(locale, 'chooseCellValue'),
          title: uiText(locale, 'chooseValidationListValue'),
          value: '',
          style: {
            top: `${top}px`,
            left: `${left}px`,
            width: `${width}px`,
            height: `${height}px`,
            clipPath: `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)`,
          },
          onPointerdown: (event: PointerEvent) => event.stopPropagation(),
          onDblclick: (event: MouseEvent) => event.stopPropagation(),
          onKeydown: (event: KeyboardEvent) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              event.preventDefault()
              const select = event.currentTarget
              if (select instanceof HTMLSelectElement) select.value = ''
              props.focusGrid()
            }
          },
          onChange: (event: Event) => {
            const select = event.currentTarget
            if (!(select instanceof HTMLSelectElement) || select.value === '') return
            const index = Number(select.value)
            const frame = select.parentElement
            select.value = ''
            void choose(index).then((outcome) => {
              if (outcome === 'completed' && isFocusIdleOrOn(frame ?? select, select)) {
                props.focusGrid()
              }
            })
          },
        },
        [
          h('option', { value: '', disabled: true }),
          ...currentState.rule.items.map((item, index) =>
            h('option', { key: index, value: String(index) }, item),
          ),
        ],
      )
    }
  },
})
