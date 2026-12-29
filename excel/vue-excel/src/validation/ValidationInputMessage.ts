import { useAtomValue } from '@einfach/vue'
import { nativeValidationListAtom } from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './validation.css'

/** Displays the active cell's native data validation input prompt without mutating workbook state. */
export const ValidationInputMessage = defineComponent({
  name: 'ValidationInputMessage',
  setup() {
    const presentation = useWorkbookPresentation()
    const state = useAtomValue(nativeValidationListAtom)

    return () => {
      const message = state.value.rule?.inputMessage
      if (!message || (!message.title && !message.message)) return null
      const locale = presentation.locale.value
      return h(
        'aside',
        {
          class: 'validation-input-message',
          role: 'note',
          'aria-label': uiText(locale, 'validationInputMessage'),
        },
        [
          message.title ? h('strong', message.title) : null,
          message.message ? h('p', message.message) : null,
        ],
      )
    }
  },
})
