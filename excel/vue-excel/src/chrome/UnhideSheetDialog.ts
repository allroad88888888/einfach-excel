import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  chooseUnhideSheetAtom,
  closeUnhideDialogAtom,
  hiddenSheetListAtom,
  sheetManagementUiAtom,
  sheetTabsAtom,
  unhideSheetAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import { getActiveElement } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { cycleDialogFocus } from './dialog-focus'

/** Native modal listing hidden worksheets so the user can restore one. */
export const UnhideSheetDialog = defineComponent({
  name: 'UnhideSheetDialog',
  setup() {
    const presentation = useWorkbookPresentation()
    const titleId = useElementId('unhide-sheet-title')
    const ui = useAtomValue(sheetManagementUiAtom)
    const hidden = useAtomValue(hiddenSheetListAtom)
    const tabs = useAtomValue(sheetTabsAtom)
    const choose = useSetAtom(chooseUnhideSheetAtom)
    const close = useSetAtom(closeUnhideDialogAtom)
    const unhide = useSetAtom(unhideSheetAtom)
    const dialogRef = ref<HTMLDialogElement | null>(null)

    watch(
      () => ui.value.unhideOpen,
      (open, _prev, onCleanup) => {
        const dialog = dialogRef.value
        if (!dialog || !open) return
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
      if (!ui.value.unhideOpen) return null
      const locale = presentation.locale.value
      const busy = tabs.value.mutation !== null
      const selected = ui.value.unhideSelection

      return h(
        'dialog',
        {
          ref: dialogRef,
          class: 'sheet-unhide-dialog',
          'aria-labelledby': titleId,
          onKeydown: cycleDialogFocus,
          onCancel: (event: Event) => {
            event.preventDefault()
            if (!busy) void close()
          },
        },
        [
          h('h2', { id: titleId }, uiText(locale, 'unhideWorksheet')),
          h(
            'div',
            { role: 'listbox', 'aria-label': uiText(locale, 'hiddenWorksheets'), class: 'sheet-unhide-list' },
            hidden.value.map((sheet) =>
              h(
                'button',
                {
                  key: sheet.id,
                  type: 'button',
                  role: 'option',
                  'aria-selected': sheet.id === selected,
                  onClick: () => void choose(sheet.id),
                  onDblclick: () => void unhide(sheet.id),
                },
                sheet.name,
              ),
            ),
          ),
          h('div', { class: 'sheet-unhide-actions' }, [
            h('button', { type: 'button', disabled: busy, onClick: () => void close() }, uiText(locale, 'cancel')),
            h(
              'button',
              {
                type: 'button',
                class: 'sheet-unhide-confirm',
                disabled: busy || !selected,
                onClick: () => {
                  if (selected) void unhide(selected)
                },
              },
              uiText(locale, 'ok'),
            ),
          ]),
        ],
      )
    }
  },
})
