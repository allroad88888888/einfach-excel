import { useAtomValue, useSetAtom } from '@einfach/vue'
import { runWorkbookSheetCommandAtom, sheetTabsAtom } from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, onMounted, ref, watch } from 'vue'
import { addRootEventListener, eventInContainer } from '../dom/shadow-dom'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './sheet-tab-rename.css'

/** Inline sheet-tab rename editor with Shadow-DOM-safe outside pointer commit. */
export const SheetTabRenameInput = defineComponent({
  name: 'SheetTabRenameInput',
  props: {
    errorId: { type: String, required: true },
    busy: { type: Boolean, required: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const state = useAtomValue(sheetTabsAtom)
    const run = useSetAtom(runWorkbookSheetCommandAtom)
    const inputRef = ref<HTMLInputElement | null>(null)

    onMounted(() => {
      const input = inputRef.value
      input?.focus()
      input?.select()
    })

    watch(
      inputRef,
      (input, _prev, onCleanup) => {
        if (!input) return
        const stopOutside = addRootEventListener(input, 'pointerdown', (event) => {
          const controls = input.closest('.workbook-sheet-controls')
          if (!eventInContainer(event, controls)) {
            void run({ operation: 'rename' })
          }
        })
        onCleanup(stopOutside)
      },
      { flush: 'post' },
    )

    watch(
      () => [state.value.error, props.busy] as const,
      ([error, busy]) => {
        if (error && !busy) inputRef.value?.focus()
      },
    )

    return () => {
      const current = state.value
      const locale = presentation.locale.value
      return h(
        'form',
        {
          class: 'sheet-tab-rename',
          onSubmit: (event: Event) => {
            event.preventDefault()
            const form = event.currentTarget as HTMLFormElement
            const tab = form.parentElement?.querySelector<HTMLButtonElement>('[role="tab"]')
            void run({ operation: 'rename' }).then((completed) => {
              if (completed) tab?.focus()
            })
          },
        },
        [
          h('input', {
            ref: inputRef,
            'aria-label': uiText(locale, 'sheetName'),
            value: current.rename?.draftName ?? '',
            'aria-invalid': Boolean(current.error),
            'aria-describedby': current.error ? props.errorId : undefined,
            readonly: props.busy,
            onInput: (event: Event) => {
              void run({
                operation: 'change-name',
                name: (event.currentTarget as HTMLInputElement).value,
              })
            },
            onBlur: () => void run({ operation: 'rename' }),
            onKeydown: (event: KeyboardEvent) => {
              event.stopPropagation()
              if (event.isComposing || event.keyCode === 229) {
                if (event.key === 'Enter') event.preventDefault()
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                const target = event.currentTarget as HTMLInputElement
                const tab = target.parentElement?.parentElement?.querySelector<HTMLButtonElement>(
                  '[role="tab"]',
                )
                void run({ operation: 'cancel-rename' }).then((completed) => {
                  if (completed) tab?.focus()
                })
              }
            },
          }),
        ],
      )
    }
  },
})
