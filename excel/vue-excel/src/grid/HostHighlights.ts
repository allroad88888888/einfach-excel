import { useAtomValue } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  getRangeScreenRectangle,
  projectedFreezeAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  workbookHighlightsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { useGridGutter } from './grid-gutter'
import './host-highlights.css'

/** Renders host-configured range highlights anchored over the active worksheet viewport. */
export const HostHighlights = defineComponent({
  name: 'HostHighlights',
  setup() {
    const highlights = useAtomValue(workbookHighlightsAtom)
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)
    const freeze = useAtomValue(projectedFreezeAtom)
    const gutterState = useGridGutter()

    return () => {
      const currentSheet = sheet.value
      const m = metrics.value
      if (!highlights.value.length || !currentSheet || m.sheetId !== currentSheet.id) return null
      const { gutter, heading } = gutterState.value
      const activeFreeze = freeze.value?.sheetId === currentSheet.id ? freeze.value : null
      const items = highlights.value
        .filter((item) => item.sheetId === currentSheet.id)
        .map((item) => {
          const frame = getRangeScreenRectangle(item.range, m, sizes.value, activeFreeze)
          if (frame.width <= 0 || frame.height <= 0) return null
          return h('div', {
            key: item.id,
            'data-host-highlight': item.id,
            class: 'host-highlight',
            style: {
              left: `${frame.left + gutter}px`,
              top: `${frame.top + heading}px`,
              width: `${frame.width}px`,
              height: `${frame.height}px`,
              borderColor: item.color,
              backgroundColor: `${item.color}18`,
              borderTopWidth: frame.edges.top ? '2px' : '0px',
              borderBottomWidth: frame.edges.bottom ? '2px' : '0px',
              borderLeftWidth: frame.edges.left ? '2px' : '0px',
              borderRightWidth: frame.edges.right ? '2px' : '0px',
            },
          })
        })
        .filter((node): node is NonNullable<typeof node> => node !== null)
      return h(
        'div',
        {
          class: 'host-highlights',
          'aria-hidden': 'true',
          style: {
            width: `${m.viewportWidth + gutter}px`,
            height: `${m.viewportHeight + heading}px`,
          },
        },
        items,
      )
    }
  },
})
