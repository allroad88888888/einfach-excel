import { useAtomValue } from '@einfach/vue'
import { activeWorkbookSheetAtom, workbookDocumentAtom } from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { isUiLocale } from '../i18n/types'
import { formatRowsCount, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import './header.css'

/** Renders workbook title, active sheet name, row count badge, and UI locale selector. */
export const WorkbookHeader = defineComponent({
  name: 'WorkbookHeader',
  setup() {
    const presentation = useWorkbookPresentation()
    const document = useAtomValue(workbookDocumentAtom)
    const activeSheet = useAtomValue(activeWorkbookSheetAtom)

    return () => {
      const locale = presentation.locale.value
      const sheet = activeSheet.value
      return h('header', { class: 'workbook-header' }, [
        h('div', { class: 'univer-mark', 'aria-hidden': 'true' }, [
          h('span'),
          h('span'),
          h('span'),
          h('span'),
        ]),
        h('div', { class: 'workbook-identity' }, [
          h('div', { class: 'workbook-name' }, document.value.title),
          h('div', { class: 'workbook-subtitle' }, sheet?.name ?? uiText(locale, 'workbook')),
        ]),
        h('div', { class: 'header-spacer' }),
        h('span', { class: 'save-state' }, uiText(locale, 'inMemory')),
        sheet !== null
          ? h('span', { class: 'row-count-badge' }, formatRowsCount(locale, sheet.rowCount))
          : null,
        h(
          'select',
          {
            class: 'language-select',
            'aria-label': uiText(locale, 'interfaceLanguage'),
            value: locale,
            onChange: (event: Event) => {
              const next = (event.currentTarget as HTMLSelectElement).value
              if (isUiLocale(next)) presentation.setLocale(next)
            },
          },
          [
            h('option', { value: 'en', lang: 'en' }, 'English'),
            h('option', { value: 'zh', lang: 'zh' }, '中文'),
          ],
        ),
      ])
    }
  },
})
