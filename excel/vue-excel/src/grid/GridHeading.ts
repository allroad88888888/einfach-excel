import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  getColumnLabel,
  selectGridHeaderAtom,
  selectionSnapshotAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, type CSSProperties, type PropType } from 'vue'
import { formatSelectHeadingLabel } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { GridResizeHandle } from './GridResizeHandle'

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
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const selection = useAtomValue(selectionSnapshotAtom)
    const select = useSetAtom(selectGridHeaderAtom)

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
              },
              onClick: async (event: MouseEvent) => {
                const currentSheet = sheet.value
                if (
                  currentSheet
                  && (await select({
                    kind: props.axis,
                    sheetId: currentSheet.id,
                    index: props.index,
                    extend: event.shiftKey,
                  }))
                ) {
                  props.focusGrid()
                }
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
