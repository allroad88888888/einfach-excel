import { useAtomValue } from '@einfach/vue'
import {
  projectionSnapshotAtom,
  type CellRange,
  type DisplayCell,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, type PropType } from 'vue'
import { CopiedRangeHighlight } from '../clipboard/CopiedRangeHighlight'
import { useWorkbookPresentation } from '../providers/presentation'
import { CanvasCells } from './CanvasCells'
import { DomCells } from './DomCells'

/** Switches between canvas (default) and DOM fallback renderers while preserving overlays. */
export const CellRenderer = defineComponent({
  name: 'CellRenderer',
  props: {
    window: { type: Object as PropType<CellRange>, required: true },
    cells: { type: Array as PropType<readonly DisplayCell[]>, required: true },
    mergedRanges: { type: Array as PropType<readonly CellRange[] | undefined>, default: undefined },
    anchors: { type: Array as PropType<readonly DisplayCell[] | undefined>, default: undefined },
    selected: { type: Object as PropType<CellRange | undefined>, default: undefined },
    rowHeights: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
    columnWidths: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
    interactive: { type: Boolean, default: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const snapshot = useAtomValue(projectionSnapshotAtom)

    return () => {
      const result = snapshot.value.result
      const mergeAnchors = props.anchors
        ?? (result?.kind === 'visible-window' ? result.mergeAnchors : undefined)
      const shared = {
        window: props.window,
        cells: props.cells,
        mergedRanges: props.mergedRanges,
        mergeAnchors,
        selected: props.selected,
        rowHeights: props.rowHeights,
        columnWidths: props.columnWidths,
      }
      return h(Fragment, null, [
        presentation.renderer.value === 'canvas'
          ? h(CanvasCells, { ...shared, interactive: props.interactive })
          : h(DomCells, shared),
        h(CopiedRangeHighlight, { window: props.window }),
      ])
    }
  },
})
