import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  chooseShiftCellsOptionAtom,
  closeShiftCellsDialogAtom,
  confirmShiftCellsAtom,
  SHIFT_CELLS_CHOICES,
  shiftCellsDialogAtom,
  type ShiftCellsChoice,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import { getActiveElement } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { cycleDialogFocus } from './dialog-focus'
import './shift-cells.css'

/** Native dialog for inserting or deleting cells/rows/columns. */
export const ShiftCellsDialog = defineComponent({
  name: 'ShiftCellsDialog',
  setup() {
    const presentation = useWorkbookPresentation()
    const state = useAtomValue(shiftCellsDialogAtom)
    const choose = useSetAtom(chooseShiftCellsOptionAtom)
    const close = useSetAtom(closeShiftCellsDialogAtom)
    const confirm = useSetAtom(confirmShiftCellsAtom)
    const dialogRef = ref<HTMLDialogElement | null>(null)
    const id = useElementId('shift-cells')

    watch(
      () => state.value.mode !== null,
      (open, _prev, onCleanup) => {
        const dialog = dialogRef.value
        if (!open || !dialog) return
        const active = getActiveElement(dialog)
        const opener = active instanceof HTMLElement ? active : null
        const grid = dialog.closest('.workbook')
          ?.querySelector<HTMLElement>('[data-workbook-grid="true"]')
        if (dialog.showModal) dialog.showModal()
        else dialog.setAttribute('open', '')
        dialog.querySelector<HTMLInputElement>('input:checked')?.focus()
        onCleanup(() => {
          dialog.close?.()
          const target = opener?.isConnected ? opener : grid
          target?.focus({ preventScroll: true })
        })
      },
      { flush: 'post' },
    )

    return () => {
      const current = state.value
      if (current.mode === null) return null
      const locale = presentation.locale.value
      const labels: Record<ShiftCellsChoice, string> = {
        'shift-right': uiText(locale, 'shiftCellsRight'),
        'shift-down': uiText(locale, 'shiftCellsDown'),
        'shift-left': uiText(locale, 'shiftCellsLeft'),
        'shift-up': uiText(locale, 'shiftCellsUp'),
        'entire-row': uiText(locale, 'entireRow'),
        'entire-column': uiText(locale, 'entireColumn'),
      }
      const title = current.mode === 'insert' ? uiText(locale, 'insert') : uiText(locale, 'delete')

      return h(
        'dialog',
        {
          ref: dialogRef,
          class: 'shift-cells-dialog',
          'aria-labelledby': `${id}-title`,
          onKeydown: cycleDialogFocus,
          onCancel: (event: Event) => {
            event.preventDefault()
            close()
          },
        },
        [
          h('h2', { id: `${id}-title` }, title),
          h(
            'form',
            {
              onSubmit: (event: Event) => {
                event.preventDefault()
                void confirm()
              },
            },
            [
              h('fieldset', { disabled: current.busy }, [
                h('legend', title),
                ...SHIFT_CELLS_CHOICES[current.mode].map((choice) =>
                  h('label', { key: choice }, [
                    h('input', {
                      type: 'radio',
                      name: `${id}-choice`,
                      value: choice,
                      checked: current.choice === choice,
                      onChange: () => choose(choice),
                    }),
                    labels[choice],
                  ]),
                ),
              ]),
              current.error
                ? h(
                    'p',
                    { class: 'shift-cells-error', role: 'alert' },
                    translateWorkbookFeedback(locale, current.error),
                  )
                : null,
              h('div', { class: 'shift-cells-actions' }, [
                h(
                  'button',
                  { type: 'button', disabled: current.busy, onClick: () => close() },
                  uiText(locale, 'cancel'),
                ),
                h('button', { type: 'submit', disabled: current.busy }, uiText(locale, 'ok')),
              ]),
            ],
          ),
        ],
      )
    }
  },
})
