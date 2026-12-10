import type { Atom } from '@einfach/core'
import { loadable, useAtomValue, useSetAtom } from '@einfach/vue'
import {
  copySelectionStatisticAtom,
  selectionAggregatesAtom,
  selectionStatisticCopyFeedbackAtom,
  selectionStatisticLabels,
  selectionStatisticsPreferencesAtom,
  type SelectionAggregateState,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { writeBrowserClipboardText } from '../clipboard/browser-clipboard'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { formatCopyStatisticAria, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { SelectionStatisticsSettings } from './SelectionStatisticsSettings'
import './selection-status.css'

const selectionAggregatesLoadableAtom = loadable(
  selectionAggregatesAtom as Atom<Promise<SelectionAggregateState>>,
)

function formatNumber(value: number): string {
  return value.toLocaleString(undefined, {
    maximumSignificantDigits: 12,
    notation: Math.abs(value) >= 1e12 || (value !== 0 && Math.abs(value) < 1e-6)
      ? 'scientific'
      : 'standard',
  })
}

/** Renders async Rust selection aggregates locally via @einfach/vue loadable(). */
export const SelectionStatus = defineComponent({
  name: 'SelectionStatus',
  setup() {
    const presentation = useWorkbookPresentation()
    const aggregates = useAtomValue(selectionAggregatesLoadableAtom)
    const preferences = useAtomValue(selectionStatisticsPreferencesAtom)
    const feedback = useAtomValue(selectionStatisticCopyFeedbackAtom)
    const copy = useSetAtom(copySelectionStatisticAtom)

    return () => {
      const locale = presentation.locale.value
      const { visible } = preferences.value
      const copyState = feedback.value
      const state = aggregates.value

      let content
      if (visible.length === 0) {
        content = [h('span', uiText(locale, 'noStatisticsSelected'))]
      } else if (state.status === 'loading') {
        content = [h('span', uiText(locale, 'calculatingSelection'))]
      } else if (state.status === 'hasError') {
        const message = state.error?.message ?? 'Selection statistics failed.'
        content = [
          h(
            'span',
            {
              class: 'selection-statistics-error',
              title: translateWorkbookFeedback(locale, message),
            },
            uiText(locale, 'statisticsUnavailable'),
          ),
        ]
      } else {
        const data = state.data
        if (!data || data.status === 'idle') {
          content = [h('span', uiText(locale, 'selectCellsToCalculate'))]
        } else if (data.status === 'error') {
          content = [
            h(
              'span',
              {
                class: 'selection-statistics-error',
                title: translateWorkbookFeedback(locale, data.message),
              },
              uiText(locale, 'statisticsUnavailable'),
            ),
          ]
        } else {
          content = visible.map((statistic) => {
            const value = data.numbers[statistic]
            const label = translateWorkbookFeedback(locale, selectionStatisticLabels[statistic])
            const display = value === null
              ? (statistic === 'sum' && data.numbers.numericCount > 0
                  ? uiText(locale, 'outOfRange')
                  : '—')
              : formatNumber(value)
            return h(
              'button',
              {
                key: statistic,
                type: 'button',
                class: 'selection-statistic',
                'aria-label': formatCopyStatisticAria(locale, label),
                title: value === null ? undefined : String(value),
                disabled: copyState.busy || value === null,
                onClick: () => void copy({ statistic, value, write: writeBrowserClipboardText }),
              },
              `${label}: ${display}`,
            )
          })
        }
      }

      return h('div', { class: 'selection-status' }, [
        h(
          'div',
          {
            class: 'selection-statistics',
            role: 'status',
            'aria-label': uiText(locale, 'selectionStatistics'),
            'aria-atomic': 'true',
          },
          content,
        ),
        h(SelectionStatisticsSettings),
        copyState.message
          ? h(
              'span',
              {
                class: 'statistic-copy-feedback',
                role: copyState.error ? 'alert' : 'status',
                'aria-label': uiText(locale, 'statisticCopyStatus'),
              },
              translateWorkbookFeedback(locale, copyState.message),
            )
          : null,
      ])
    }
  },
})
