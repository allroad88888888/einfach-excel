import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeSheetZoomAtom,
  MAX_SHEET_ZOOM,
  MIN_SHEET_ZOOM,
  setSheetZoomAtom,
  SHEET_ZOOM_STEP,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { formatZoomResetAria, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './zoom.css'

/** Status-bar zoom control: −/＋ steps by 10%, slider sets directly, percent resets to 100%. */
export const ZoomControl = defineComponent({
  name: 'ZoomControl',
  setup() {
    const presentation = useWorkbookPresentation()
    const zoom = useAtomValue(activeSheetZoomAtom)
    const setZoom = useSetAtom(setSheetZoomAtom)

    return () => {
      const locale = presentation.locale.value
      const value = zoom.value
      return h('div', { class: 'zoom-control', role: 'group', 'aria-label': uiText(locale, 'zoom') }, [
        h(
          'button',
          {
            type: 'button',
            'aria-label': uiText(locale, 'zoomOut'),
            disabled: value <= MIN_SHEET_ZOOM,
            onClick: () => setZoom({ kind: 'step', direction: -1 }),
          },
          '−',
        ),
        h('input', {
          class: 'zoom-slider',
          type: 'range',
          'aria-label': uiText(locale, 'zoomLevel'),
          min: MIN_SHEET_ZOOM,
          max: MAX_SHEET_ZOOM,
          step: SHEET_ZOOM_STEP,
          value,
          onInput: (event: Event) => {
            setZoom({ kind: 'set', percent: Number((event.currentTarget as HTMLInputElement).value) })
          },
        }),
        h(
          'button',
          {
            type: 'button',
            'aria-label': uiText(locale, 'zoomIn'),
            disabled: value >= MAX_SHEET_ZOOM,
            onClick: () => setZoom({ kind: 'step', direction: 1 }),
          },
          '＋',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'zoom-percent',
            title: uiText(locale, 'resetZoom'),
            'aria-label': formatZoomResetAria(locale, value),
            onClick: () => setZoom({ kind: 'reset' }),
          },
          `${value}%`,
        ),
      ])
    }
  },
})
