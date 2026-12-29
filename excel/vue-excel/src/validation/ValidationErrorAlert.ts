import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  nativeValidationConfirmationAtom,
  runNativeValidationConfirmationAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, defineComponent, h, ref, watch } from 'vue'
import { cycleDialogFocus } from '../chrome/dialog-focus'
import { getActiveElement } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './validation.css'

/** Renders native validation stop banners and warning/information confirmation dialogs. */
export const ValidationErrorAlert = defineComponent({
  name: 'ValidationErrorAlert',
  setup() {
    const presentation = useWorkbookPresentation()
    const state = useAtomValue(nativeValidationConfirmationAtom)
    const run = useSetAtom(runNativeValidationConfirmationAtom)
    const dialogRef = ref<HTMLDialogElement | null>(null)
    const id = useElementId('validation-alert')
    const open = computed(() => state.value !== null && state.value.style !== 'stop')

    watch(
      open,
      (isOpen, _prev, onCleanup) => {
        const dialog = dialogRef.value
        if (!isOpen || !dialog) return
        const active = getActiveElement(dialog)
        const opener = active instanceof HTMLElement ? active : null
        const grid = dialog.closest('.workbook')
          ?.querySelector<HTMLElement>('[data-workbook-grid="true"]')
        if (!dialog.hasAttribute('open')) {
          if (typeof dialog.showModal === 'function') dialog.showModal()
          else dialog.setAttribute('open', '')
        }
        dialog.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
        onCleanup(() => {
          if (typeof dialog.close === 'function') dialog.close()
          dialog.removeAttribute('open')
          const target = opener?.isConnected ? opener : grid
          target?.focus({ preventScroll: true })
        })
      },
      { flush: 'post', immediate: true },
    )

    return () => {
      const current = state.value
      if (!current) return null
      const locale = presentation.locale.value
      const title = current.title || (
        current.style === 'stop'
          ? uiText(locale, 'invalidInput')
          : current.style === 'warning'
            ? uiText(locale, 'validationWarning')
            : uiText(locale, 'validationInformation')
      )
      const message = current.message || uiText(locale, 'validationRuleUnsatisfied')

      if (current.style === 'stop') {
        return h(
          'aside',
          {
            class: 'validation-stop-message',
            role: 'status',
            'aria-labelledby': `${id}-title`,
          },
          [
            h('strong', { id: `${id}-title` }, title),
            h('p', message),
            h(
              'button',
              {
                type: 'button',
                'aria-label': uiText(locale, 'dismissValidationMessage'),
                onClick: () => {
                  void run('cancel')
                },
              },
              '×',
            ),
          ],
        )
      }

      return h(
        'dialog',
        {
          ref: dialogRef,
          class: 'validation-error-alert',
          'aria-labelledby': `${id}-title`,
          onKeydown: (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              void run('cancel')
              return
            }
            cycleDialogFocus(event)
          },
          onCancel: (event: Event) => {
            event.preventDefault()
            void run('cancel')
          },
        },
        [
          h('h2', { id: `${id}-title` }, title),
          h('p', message),
          h('p', uiText(locale, 'continueWithInput')),
          current.error
            ? h('p', { role: 'alert' }, translateWorkbookFeedback(locale, current.error))
            : null,
          current.busy
            ? h('p', { role: 'status' }, uiText(locale, 'submittingInput'))
            : null,
          h('div', { class: 'validation-alert-actions' }, [
            h(
              'button',
              {
                type: 'button',
                disabled: current.busy,
                onClick: () => {
                  void run('cancel')
                },
              },
              uiText(locale, 'cancel'),
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: current.busy,
                onClick: () => {
                  void run('continue')
                },
              },
              uiText(locale, 'continue'),
            ),
          ]),
        ],
      )
    }
  },
})
