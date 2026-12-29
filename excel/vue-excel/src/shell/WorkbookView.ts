import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  formatPainterAtom,
  runFormatPainterAtom,
  viewportShowFormulaBarAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, onMounted, ref, watch } from 'vue'
import { CellContextMenu } from '../chrome/CellContextMenu'
import { FormulaBar } from '../chrome/FormulaBar'
import { ShiftCellsDialog } from '../chrome/ShiftCellsDialog'
import { WorkbookFooter } from '../chrome/WorkbookFooter'
import { WorkbookHeader } from '../chrome/WorkbookHeader'
import { useDismissCopyHighlight } from '../clipboard/use-dismiss-copy-highlight'
import { WorkbookGrid } from '../grid/WorkbookGrid'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { useWorkbookUiOptions } from '../providers/ui-options'
import { ValidationErrorAlert } from '../validation/ValidationErrorAlert'
import '../style.css'
import './workbook.css'

export type WorkbookViewProps = Record<string, never>

/** Composes the workbook shell around the active Einfach UI-core store. */
export const WorkbookView = defineComponent({
  name: 'WorkbookView',
  setup() {
    const presentation = useWorkbookPresentation()
    const uiOptions = useWorkbookUiOptions()
    const painter = useAtomValue(formatPainterAtom)
    const runPainter = useSetAtom(runFormatPainterAtom)
    const showFormulaBarAtomValue = useAtomValue(viewportShowFormulaBarAtom)

    const mounted = ref(false)
    const workbookRef = ref<HTMLDivElement | null>(null)
    useDismissCopyHighlight(workbookRef)

    onMounted(() => {
      mounted.value = true
    })

    // Attach capture listener natively so Vue's event-timestamp guard (_vts) is never
    // stamped before newly mounted child editors/menus handle a same-millisecond keydown.
    watch(
      workbookRef,
      (el, _prev, onCleanup) => {
        if (!el) return
        const onCaptureKeydown = (event: KeyboardEvent) => {
          if (
            event.key === 'Escape'
            && !event.isComposing
            && event.keyCode !== 229
            && painter.value.mode !== 'idle'
          ) {
            event.preventDefault()
            void runPainter('exit')
          }
        }
        el.addEventListener('keydown', onCaptureKeydown, true)
        onCleanup(() => el.removeEventListener('keydown', onCaptureKeydown, true))
      },
      { flush: 'post' },
    )

    return () => {
      const locale = presentation.locale.value
      if (!mounted.value) {
        return h(
          'div',
          { class: 'einfach-spreadsheet workbook', lang: locale, 'data-runtime-state': 'ssr' },
          [h('div', { role: 'status' }, uiText(locale, 'loadingWorkbook'))],
        )
      }

      const ui = uiOptions.value
      const showFormulaBar = showFormulaBarAtomValue.value && ui.formulaBar !== false

      return h(
        'div',
        {
          ref: workbookRef,
          class: 'einfach-spreadsheet workbook',
          lang: locale,
          'data-runtime-state': 'ready',
        },
        [
          ui.header !== false ? h(WorkbookHeader) : null,
          ui.header !== false
            ? h('div', { class: 'rust-runtime-status', role: 'status' }, uiText(locale, 'runtimeReady'))
            : null,
          showFormulaBar ? h(FormulaBar) : null,
          h(WorkbookGrid),
          h(WorkbookFooter),
          h(CellContextMenu),
          h(ShiftCellsDialog),
          h(ValidationErrorAlert),
        ],
      )
    }
  },
})
