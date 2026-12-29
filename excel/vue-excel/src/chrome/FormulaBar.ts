import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeCellInputTextAtom,
  activeCellLockedAtom,
  cancelEditingAtom,
  commitCellEditingAtom,
  editingCommitFeedback,
  editingCommitLifecycleAtom,
  editingDraftAtom,
  editingSessionAtom,
  hostControlsAtom,
  insertEditingLineBreakAtom,
  reconcileCellEditingAtom,
  selectionSnapshotAtom,
  startCellEditingFromProjectionAtom,
  updateFormulaDraftAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, Fragment, h, nextTick, ref, watch } from 'vue'
import { isFocusIdleOrOn } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { NameBox } from './NameBox'
import './formula-bar.css'

/** Edits the active cell through the shared UI Core editing session alongside the NameBox. */
export const FormulaBar = defineComponent({
  name: 'FormulaBar',
  setup() {
    const presentation = useWorkbookPresentation()
    const inputId = useElementId('formula-input')
    const feedbackId = useElementId('formula-feedback')
    const selection = useAtomValue(selectionSnapshotAtom)
    const sourceText = useAtomValue(activeCellInputTextAtom)
    const activeCellLocked = useAtomValue(activeCellLockedAtom)
    const controls = useAtomValue(hostControlsAtom)
    const editingSession = useAtomValue(editingSessionAtom)
    const editingDraft = useAtomValue(editingDraftAtom)
    const editingLifecycle = useAtomValue(editingCommitLifecycleAtom)

    const startEditing = useSetAtom(startCellEditingFromProjectionAtom)
    const setEditingDraft = useSetAtom(editingDraftAtom)
    const updateDraft = useSetAtom(updateFormulaDraftAtom)
    const insertLineBreak = useSetAtom(insertEditingLineBreakAtom)
    const commitEditing = useSetAtom(commitCellEditingAtom)
    const reconcileEditing = useSetAtom(reconcileCellEditingAtom)
    const cancelEditing = useSetAtom(cancelEditingAtom)

    const inputRef = ref<HTMLTextAreaElement | null>(null)

    watch(
      () => editingSession.value.source?.source,
      (source) => {
        if (source === 'formula-bar') {
          void nextTick(() => inputRef.value?.focus({ preventScroll: true }))
        }
      },
      { flush: 'post' },
    )

    const focusGrid = () => {
      inputRef.value
        ?.closest('.workbook')
        ?.querySelector<HTMLElement>('[data-workbook-grid="true"]')
        ?.focus({ preventScroll: true })
    }

    const commitFromKeyboard = async () => {
      const input = inputRef.value
      const outcome = await commitEditing()
      if (!input?.isConnected || !isFocusIdleOrOn(input, input)) return
      if (outcome === 'completed') focusGrid()
      else if (outcome === 'rejected' || outcome === 'blocked') input.focus({ preventScroll: true })
    }

    const reconcileFromFormulaBar = async () => {
      const outcome = await reconcileEditing()
      if (outcome === 'completed') focusGrid()
    }

    watch(
      () => controls.value.readOnly,
      (readOnly) => {
        if (readOnly && editingSession.value.source !== null) cancelEditing()
      },
    )

    const isReadOnly = () =>
      controls.value.readOnly || (editingSession.value.source === null && activeCellLocked.value)

    const isBusy = () => {
      const status = editingLifecycle.value.status
      return status === 'pending' || status === 'outcome-unknown'
    }

    const beginFormulaEditing = (event?: Event) => {
      const hasSource = editingSession.value.source !== null
      if (isReadOnly() || isBusy() || (!hasSource && sourceText.value === undefined)) return
      if (hasSource) {
        setEditingDraft({ draft: editingDraft.value, source: 'formula-bar' })
        return
      }
      const { activeCell, selection: sel } = selection.value
      const started = startEditing({
        sheetId: sel.sheetId,
        cell: { row: activeCell.row, col: activeCell.col },
        source: 'formula-bar',
        trigger: 'formula-bar',
      })
      if (started === false) {
        if (event?.type === 'mousedown') event.preventDefault()
        inputRef.value?.blur()
      }
    }

    const updateFormula = (event: Event) => {
      if (isReadOnly()) return
      if (editingSession.value.source === null) {
        const { activeCell, selection: sel } = selection.value
        const started = startEditing({
          sheetId: sel.sheetId,
          cell: { row: activeCell.row, col: activeCell.col },
          source: 'formula-bar',
          trigger: 'formula-bar',
        })
        if (!started) {
          const target = event.currentTarget as HTMLTextAreaElement
          target.value = sourceText.value ?? ''
          target.blur()
          return
        }
      }
      const target = event.currentTarget as HTMLTextAreaElement
      updateDraft({ draft: target.value, source: 'formula-bar', caret: target.selectionStart })
    }

    const commitFormula = (event: FocusEvent) => {
      if (editingSession.value.source === null || isBusy()) return
      const current = event.currentTarget
      const related = event.relatedTarget
      if (current instanceof HTMLElement && related instanceof Node && current.contains(related)) {
        return
      }
      if (related instanceof Element && related.closest('[data-cell-editor]')) return
      void commitEditing()
    }

    const handleFormulaKey = (event: KeyboardEvent) => {
      event.stopPropagation()
      if (event.isComposing || event.keyCode === 229) return
      if (isReadOnly()) {
        if (event.key === 'Escape' || event.key === 'Enter') {
          event.preventDefault()
          focusGrid()
        }
        return
      }
      if (event.key === 'Enter' && event.altKey) {
        event.preventDefault()
        const input = event.currentTarget as HTMLTextAreaElement
        const caret = insertLineBreak({ start: input.selectionStart, end: input.selectionEnd })
        if (caret !== null) void nextTick(() => input.setSelectionRange(caret, caret))
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (cancelEditing() === true) focusGrid()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        if (!isBusy()) void commitFromKeyboard()
      }
    }

    return () => {
      const locale = presentation.locale.value
      const hasEditingSource = editingSession.value.source !== null
      const readOnly = isReadOnly()
      const value = hasEditingSource ? editingDraft.value : (sourceText.value ?? '')
      const status = editingLifecycle.value.status
      const busy = isBusy()
      const feedback = hasEditingSource && editingSession.value.source?.source === 'formula-bar'
        ? editingCommitFeedback(editingLifecycle.value)
        : null

      return h(Fragment, null, [
        h('div', { class: 'formula-bar' }, [
          h(NameBox),
          h('span', { class: 'formula-divider', 'aria-hidden': 'true' }),
          h('span', { class: 'insert-function', 'aria-hidden': 'true' }, 'fx'),
          h('div', { class: 'formula-input-shell', onFocusout: commitFormula }, [
            h('textarea', {
              ref: inputRef,
              id: inputId,
              name: 'formula-input',
              class: 'formula-value',
              'data-formula-input': 'true',
              'aria-label': uiText(locale, 'activeCellValue'),
              'aria-invalid': feedback ? true : undefined,
              'aria-describedby': feedback ? feedbackId : undefined,
              autocomplete: 'off',
              disabled: busy || (!hasEditingSource && sourceText.value === undefined),
              readonly: readOnly,
              spellcheck: false,
              rows: Math.min(4, value.split('\n').length),
              value,
              onFocus: beginFormulaEditing,
              onMousedown: beginFormulaEditing,
              onInput: updateFormula,
              onKeydown: handleFormulaKey,
            }),
          ]),
        ]),
        feedback
          ? h('div', { class: 'formula-edit-feedback', role: 'alert' }, [
              h('span', { id: feedbackId }, translateWorkbookFeedback(locale, feedback.message)),
              status === 'outcome-unknown'
                ? h(
                    'button',
                    { type: 'button', onClick: () => void reconcileFromFormulaBar() },
                    uiText(locale, 'refresh'),
                  )
                : null,
            ])
          : null,
      ])
    }
  },
})
