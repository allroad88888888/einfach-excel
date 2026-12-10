import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  selectGridHeaderAtom,
  selectionSnapshotAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, type CSSProperties, type PropType } from 'vue'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { useGridGutter } from './grid-gutter'
import { GridHeading } from './GridHeading'

/** Renders the select-all corner button and scrollable row/column headings for the current window. */
export const GridHeaders = defineComponent({
  name: 'GridHeaders',
  props: {
    rowStart: { type: Number, required: true },
    rowHeights: { type: Array as PropType<readonly number[]>, required: true },
    colStart: { type: Number, required: true },
    columnWidths: { type: Array as PropType<readonly number[]>, required: true },
    rowStyle: { type: Object as PropType<CSSProperties>, required: true },
    columnStyle: { type: Object as PropType<CSSProperties>, required: true },
    focusGrid: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const selection = useAtomValue(selectionSnapshotAtom)
    const select = useSetAtom(selectGridHeaderAtom)
    const gutterState = useGridGutter()

    return () => {
      const { gutter, heading } = gutterState.value
      let columnTrack = 0
      const columnNodes = props.columnWidths
        .map((width, index) => {
          if (width === 0) return null
          columnTrack += 1
          return h(GridHeading, {
            key: props.colStart + index,
            axis: 'column',
            index: props.colStart + index,
            focusGrid: props.focusGrid,
            headingStyle: { gridColumn: String(columnTrack) },
          })
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)

      const rowNodes = props.rowHeights
        .map((height, index) => (
          height === 0
            ? null
            : h(GridHeading, {
                key: props.rowStart + index,
                axis: 'row',
                index: props.rowStart + index,
                focusGrid: props.focusGrid,
              })
        ))
        .filter((node): node is NonNullable<typeof node> => node !== null)

      return h(Fragment, null, [
        gutter > 0 && heading > 0
          ? h(
              'button',
              {
                class: 'sheet-corner',
                type: 'button',
                'aria-label': uiText(presentation.locale.value, 'selectAllCells'),
                'aria-pressed': selection.value.selection.kind === 'all',
                onPointerdown: (event: PointerEvent) => {
                  event.preventDefault()
                  event.stopPropagation()
                },
                onClick: async () => {
                  const currentSheet = sheet.value
                  if (currentSheet && (await select({ kind: 'all', sheetId: currentSheet.id }))) {
                    props.focusGrid()
                  }
                },
              },
              h('span', { 'aria-hidden': 'true' }, '◢'),
            )
          : null,
        heading > 0
          ? h('div', { class: 'column-headers', role: 'row', style: props.columnStyle }, columnNodes)
          : null,
        gutter > 0
          ? h('div', { class: 'row-headers grid-window', style: props.rowStyle }, rowNodes)
          : null,
      ])
    }
  },
})
