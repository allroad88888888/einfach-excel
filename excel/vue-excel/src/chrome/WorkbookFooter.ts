import { useAtomValue } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  directionalFillFeedbackAtom,
  dragMoveFeedbackAtom,
  formatPainterAtom,
  multiRangeSelectionFeedbackAtom,
  selectionCellCountAtom,
  selectionMutationFeedbackAtom,
  selectionRegionsAtom,
  systemClipboardFeedbackAtom,
  workbookFilePanelAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h } from 'vue'
import { translateWorkbookFeedback } from '../i18n/feedback'
import {
  formatMultiAreaNote,
  formatRowsCount,
  formatSelectedCount,
  uiText,
} from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { useWorkbookUiOptions } from '../providers/ui-options'
import { SelectionStatus } from './SelectionStatus'
import { WorkbookSheetTabs } from './WorkbookSheetTabs'
import { ZoomControl } from './ZoomControl'
import './footer.css'

/** Renders sheet tabs, selection aggregates, clipboard feedback, and zoom controls. */
export const WorkbookFooter = defineComponent({
  name: 'WorkbookFooter',
  setup() {
    const presentation = useWorkbookPresentation()
    const uiOptions = useWorkbookUiOptions()
    const activeSheet = useAtomValue(activeWorkbookSheetAtom)
    const selectedCellCount = useAtomValue(selectionCellCountAtom)
    const regions = useAtomValue(selectionRegionsAtom)
    const clipboard = useAtomValue(systemClipboardFeedbackAtom)
    const painter = useAtomValue(formatPainterAtom)
    const mutation = useAtomValue(selectionMutationFeedbackAtom)
    const selectionError = useAtomValue(multiRangeSelectionFeedbackAtom)
    const dragMove = useAtomValue(dragMoveFeedbackAtom)
    const fillFeedback = useAtomValue(directionalFillFeedbackAtom)
    const filePanel = useAtomValue(workbookFilePanelAtom)

    return () => {
      const locale = presentation.locale.value
      const ui = uiOptions.value
      const sheet = activeSheet.value
      const multiple = regions.value.length > 1
      const painting = painter.value.mode !== 'idle'
      const fp = filePanel.value
      const fileNotice = !fp.open && !fp.busy && !fp.error ? fp.message : ''
      const clip = clipboard.value
      const mut = mutation.value
      const dm = dragMove.value
      const fill = fillFeedback.value

      return h('footer', { class: 'workbook-footer' }, [
        selectionError.value
          ? h(
              'div',
              {
                class: 'selection-limit-note sheet-command-error',
                role: 'alert',
                'aria-label': uiText(locale, 'selectionChangeError'),
              },
              translateWorkbookFeedback(locale, selectionError.value),
            )
          : null,
        mut.error
          ? h(
              'div',
              {
                class: 'selection-limit-note sheet-command-error',
                role: 'alert',
                'aria-label': uiText(locale, 'selectionChangeError'),
              },
              translateWorkbookFeedback(locale, mut.error),
            )
          : null,
        dm.error
          ? h(
              'div',
              {
                class: 'selection-limit-note sheet-command-error',
                role: 'alert',
                'aria-label': uiText(locale, 'moveCellsError'),
              },
              translateWorkbookFeedback(locale, dm.error),
            )
          : null,
        fill.error
          ? h(
              'div',
              {
                class: 'selection-limit-note sheet-command-error',
                role: 'alert',
                'aria-label': uiText(locale, 'fillError'),
              },
              translateWorkbookFeedback(locale, fill.error),
            )
          : null,
        mut.busy
          ? h('span', { class: 'visually-hidden', role: 'status' }, uiText(locale, 'updatingSelection'))
          : null,
        multiple
          ? h(
              'div',
              {
                class: 'selection-limit-note',
                role: 'status',
                'aria-label': uiText(locale, 'multiAreaSelection'),
              },
              formatMultiAreaNote(locale, selectedCellCount.value),
            )
          : null,
        ui.sheetBar !== false ? h(WorkbookSheetTabs) : null,
        h('div', { class: 'status-items' }, [
          fileNotice && !clip.message && !painting
            ? h(
                'div',
                {
                  class: 'clipboard-feedback',
                  role: 'status',
                  'aria-label': uiText(locale, 'workbookFileStatus'),
                  title: translateWorkbookFeedback(locale, fileNotice),
                },
                translateWorkbookFeedback(locale, fileNotice),
              )
            : null,
          clip.message && !painting
            ? h(
                'div',
                {
                  class: 'clipboard-feedback',
                  role: clip.error ? 'alert' : 'status',
                  'aria-label': uiText(locale, 'clipboardStatus'),
                  'data-error': String(clip.error),
                  title: translateWorkbookFeedback(locale, clip.message),
                },
                translateWorkbookFeedback(locale, clip.message),
              )
            : null,
          ...(ui.statusBar !== false
            ? [
                sheet !== null
                  ? h('span', { class: 'record-status' }, formatRowsCount(locale, sheet.rowCount))
                  : null,
                h('span', formatSelectedCount(locale, selectedCellCount.value)),
                h(SelectionStatus),
                h(ZoomControl),
              ]
            : []),
        ]),
      ])
    }
  },
})
