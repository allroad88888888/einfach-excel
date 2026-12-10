import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  configureSelectionStatisticsAtom,
  selectionStatisticLabels,
  selectionStatisticsPreferencesAtom,
  type SelectionStatistic,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, ref, watch } from 'vue'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { cycleDialogFocus } from './dialog-focus'

const ALL_STATISTICS = Object.keys(selectionStatisticLabels) as SelectionStatistic[]

/** Modal dialog to choose which selection summaries appear in the status bar. */
export const SelectionStatisticsSettings = defineComponent({
  name: 'SelectionStatisticsSettings',
  setup() {
    const presentation = useWorkbookPresentation()
    const preferences = useAtomValue(selectionStatisticsPreferencesAtom)
    const configure = useSetAtom(configureSelectionStatisticsAtom)
    const dialogRef = ref<HTMLDialogElement | null>(null)
    const buttonRef = ref<HTMLButtonElement | null>(null)
    const titleId = useElementId('stats-settings-title')

    watch(
      () => preferences.value.open,
      (open, _prev, onCleanup) => {
        if (!open) return
        const dialog = dialogRef.value
        const button = buttonRef.value
        if (dialog?.showModal) dialog.showModal()
        else dialog?.setAttribute('open', '')
        onCleanup(() => {
          dialog?.close?.()
          button?.focus({ preventScroll: true })
        })
      },
      { flush: 'post' },
    )

    return () => {
      const locale = presentation.locale.value
      const { open, visible } = preferences.value
      return h(Fragment, null, [
        h(
          'button',
          {
            ref: buttonRef,
            type: 'button',
            class: 'statistics-settings-button',
            'aria-label': uiText(locale, 'statisticsSettings'),
            title: uiText(locale, 'statisticsSettings'),
            'aria-haspopup': 'dialog',
            onClick: () => configure('open'),
          },
          '⋯',
        ),
        open
          ? h(
              'dialog',
              {
                ref: dialogRef,
                class: 'statistics-settings',
                'aria-labelledby': titleId,
                onKeydown: cycleDialogFocus,
                onCancel: (event: Event) => {
                  event.preventDefault()
                  configure('close')
                },
              },
              [
                h('h2', { id: titleId }, uiText(locale, 'selectionStatistics')),
                h('p', uiText(locale, 'statisticsSettingsDesc')),
                ...ALL_STATISTICS.map((statistic) =>
                  h('label', { key: statistic }, [
                    h('input', {
                      type: 'checkbox',
                      checked: visible.includes(statistic),
                      onChange: (event: Event) => {
                        configure({
                          statistic,
                          visible: (event.currentTarget as HTMLInputElement).checked,
                        })
                      },
                    }),
                    translateWorkbookFeedback(locale, selectionStatisticLabels[statistic]),
                  ]),
                ),
                h('p', uiText(locale, 'statisticsSettingsSession')),
                h('div', { class: 'statistics-settings-actions' }, [
                  h(
                    'button',
                    { type: 'button', onClick: () => configure('reset') },
                    uiText(locale, 'restoreDefaults'),
                  ),
                  h(
                    'button',
                    { type: 'button', onClick: () => configure('close') },
                    uiText(locale, 'done'),
                  ),
                ]),
              ],
            )
          : null,
      ])
    }
  },
})
