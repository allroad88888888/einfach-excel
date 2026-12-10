import { useAtomValue, useSetAtom } from '@einfach/vue'
import { runWorkbookSheetCommandAtom, sheetTabsAtom } from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import { getActiveElement } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { formatDeleteConfirmation, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { cycleDialogFocus } from './dialog-focus'

/** Native confirmation modal for deleting a worksheet. */
export const SheetDeleteConfirmation = defineComponent({
  name: 'SheetDeleteConfirmation',
  setup() {
    const presentation = useWorkbookPresentation()
    const titleId = useElementId('sheet-delete-title')
    const descriptionId = useElementId('sheet-delete-desc')
    const state = useAtomValue(sheetTabsAtom)
    const run = useSetAtom(runWorkbookSheetCommandAtom)
    const dialogRef = ref<HTMLDialogElement | null>(null)

    watch(
      () => state.value.deleteConfirmation,
      (confirmation, _prev, onCleanup) => {
        const dialog = dialogRef.value
        if (!dialog || !confirmation) return
        const previousFocus = getActiveElement(dialog)
        if (dialog.showModal) dialog.showModal()
        else dialog.setAttribute('open', '')
        onCleanup(() => {
          dialog.close?.()
          if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
            previousFocus.focus({ preventScroll: true })
          }
        })
      },
      { flush: 'post' },
    )

    return () => {
      const confirmation = state.value.deleteConfirmation
      if (!confirmation) return null
      const locale = presentation.locale.value
      const busy = state.value.mutation !== null

      return h(
        'dialog',
        {
          ref: dialogRef,
          class: 'sheet-delete-dialog',
          role: 'alertdialog',
          'aria-labelledby': titleId,
          'aria-describedby': descriptionId,
          onKeydown: cycleDialogFocus,
          onCancel: (event: Event) => {
            event.preventDefault()
            if (!busy) void run({ operation: 'cancel-delete' })
          },
        },
        [
          h('h2', { id: titleId }, uiText(locale, 'deleteWorksheetTitle')),
          h('p', { id: descriptionId }, formatDeleteConfirmation(locale, confirmation.sheetName)),
          state.value.error
            ? h(
                'p',
                { class: 'sheet-command-error', role: 'alert' },
                translateWorkbookFeedback(locale, state.value.error),
              )
            : null,
          h('div', { class: 'sheet-delete-actions' }, [
            h(
              'button',
              {
                type: 'button',
                disabled: busy,
                onClick: () => void run({ operation: 'cancel-delete' }),
              },
              uiText(locale, 'cancel'),
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: busy,
                class: 'sheet-delete-confirm',
                onClick: () => void run({ operation: 'delete' }),
              },
              busy ? uiText(locale, 'deleting') : uiText(locale, 'deleteWorksheet'),
            ),
          ]),
        ],
      )
    }
  },
})
