import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  getColumnLabel,
  selectGridHeaderAtom,
  selectionSnapshotAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, type CSSProperties, type PropType } from 'vue'
import { formatSelectHeadingLabel } from '../i18n/ui-messages'
import { useWorkbookHostCallbacks, type WorkbookCellRect } from '../providers/host-events'
import { useWorkbookPresentation } from '../providers/presentation'
import { GridResizeHandle } from './GridResizeHandle'

function headerRectOf(element: HTMLElement | null): WorkbookCellRect | null {
  if (!element) return null
  const bounds = element.getBoundingClientRect()
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
  }
}

/** Shared row/column header button with selected styling, Shift-extend, and resize handle. */
export const GridHeading = defineComponent({
  name: 'GridHeading',
  props: {
    axis: { type: String as PropType<'row' | 'column'>, required: true },
    index: { type: Number, required: true },
    focusGrid: { type: Function as PropType<() => void>, required: true },
    headingStyle: { type: Object as PropType<CSSProperties | undefined>, default: undefined },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const hostCallbacks = useWorkbookHostCallbacks()
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const selection = useAtomValue(selectionSnapshotAtom)
    const select = useSetAtom(selectGridHeaderAtom)
    let suppressNextClick = false

    const activateHeader = async (event: MouseEvent | PointerEvent) => {
      const currentSheet = sheet.value
      if (!currentSheet) return
      const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
      const ok = await select({
        kind: props.axis,
        sheetId: currentSheet.id,
        index: props.index,
        extend: event.shiftKey,
      })
      if (ok) props.focusGrid()
      hostCallbacks.value.onHeaderClick?.({
        sheetId: currentSheet.id,
        axis: props.axis,
        index: props.index,
        rect: headerRectOf(target),
        clientX: event.clientX,
        clientY: event.clientY,
        event,
      })
    }

    return () => {
      const label = props.axis === 'row' ? String(props.index + 1) : getColumnLabel(props.index)
      const range = selection.value.range
      const selected = props.axis === 'row'
        ? props.index >= range.rowStart && props.index <= range.rowEnd
        : props.index >= range.colStart && props.index <= range.colEnd

      return h(
        'div',
        {
          class: selected ? 'sheet-heading heading-selected' : 'sheet-heading',
          style: props.headingStyle,
        },
        [
          h(
            'button',
            {
              class: 'sheet-heading-button',
              role: props.axis === 'column' ? 'columnheader' : undefined,
              type: 'button',
              'aria-label': formatSelectHeadingLabel(presentation.locale.value, props.axis, label),
              'aria-selected': props.axis === 'column' ? selected : undefined,
              'aria-pressed': props.axis === 'row' ? selected : undefined,
              onPointerdown: (event: PointerEvent) => {
                event.preventDefault()
                event.stopPropagation()
                if (event.button !== 0) return
                suppressNextClick = true
                void activateHeader(event)
              },
              onPointerleave: () => {
                suppressNextClick = false
              },
              onPointercancel: () => {
                suppressNextClick = false
              },
              onClick: (event: MouseEvent) => {
                if (suppressNextClick) {
                  suppressNextClick = false
                  return
                }
                void activateHeader(event)
              },
              onContextmenu: (event: MouseEvent) => {
                event.stopPropagation()
                const currentSheet = sheet.value
                if (!currentSheet) return
                const target = event.currentTarget instanceof HTMLElement
                  ? event.currentTarget
                  : null
                hostCallbacks.value.onHeaderContextMenu?.({
                  sheetId: currentSheet.id,
                  axis: props.axis,
                  index: props.index,
                  rect: headerRectOf(target),
                  clientX: event.clientX,
                  clientY: event.clientY,
                  event,
                })
              },
            },
            label,
          ),
          h(GridResizeHandle, {
            axis: props.axis,
            index: props.index,
            label,
            focusGrid: props.focusGrid,
          }),
        ],
      )
    }
  },
})
