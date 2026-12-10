import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  cancelEditingAtom,
  commitCellEditingAtom,
  dispatchEditorKeyboardInputAtom,
  editingCommitFeedback,
  editingCommitLifecycleAtom,
  editingDraftAtom,
  editingSessionAtom,
  getViewportRangeRectangle,
  hostControlsAtom,
  insertEditingLineBreakAtom,
  mergeRangeAt,
  projectedFreezeAtom,
  projectionSnapshotAtom,
  reconcileCellEditingAtom,
  updateFormulaDraftAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type EditorKeyboardOutcome,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, nextTick, ref, watch, type PropType } from 'vue'
import { isFocusIdleOrOn } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { useGridGutter } from '../grid/grid-gutter'
import './cell-editor.css'

/** Renders the active in-cell editor overlay anchored to its Rust-projected cell. */
export const CellEditor = defineComponent({
  name: 'CellEditor',
  props: {
    focusGrid: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const gutterState = useGridGutter()
    const session = useAtomValue(editingSessionAtom)
    const draft = useAtomValue(editingDraftAtom)
    const lifecycle = useAtomValue(editingCommitLifecycleAtom)
    const controls = useAtomValue(hostControlsAtom)
    const freeze = useAtomValue(projectedFreezeAtom)
    const activeSheet = useAtomValue(activeWorkbookSheetAtom)
    const projection = useAtomValue(projectionSnapshotAtom)
    const viewportMetrics = useAtomValue(viewportMetricsAtom)
    const sizeOverrides = useAtomValue(viewportGeometrySizesAtom)
    const cancelEditing = useSetAtom(cancelEditingAtom)
    const commitEditing = useSetAtom(commitCellEditingAtom)
    const reconcileEditing = useSetAtom(reconcileCellEditingAtom)
    const dispatchEditorKeyboard = useSetAtom(dispatchEditorKeyboardInputAtom)
    const setDraft = useSetAtom(updateFormulaDraftAtom)
    const insertLineBreak = useSetAtom(insertEditingLineBreakAtom)

    const instanceId = useElementId('cell-editor')
    const inputRef = ref<HTMLTextAreaElement | null>(null)
    let committing = false
    let suppressBlur = false

    watch(
      () => controls.value.readOnly,
      (readOnly) => {
        if (!readOnly || session.value.source === null) return
        suppressBlur = true
        cancelEditing()
      },
    )

    watch(
      () => {
        const src = session.value.source
        if (!src || src.source === 'formula-bar') return null
        return `${src.sheetId}:${src.cell.row}:${src.cell.col}:${src.source}`
      },
      async (sessionKey) => {
        if (sessionKey === null) return
        await nextTick()
        const src = session.value.source
        const input = inputRef.value
        if (!input || !src || src.source === 'formula-bar') return
        input.focus({ preventScroll: true })
        if (src.source === 'keyboard') {
          const end = input.value.length
          input.setSelectionRange(end, end)
        } else {
          input.select()
        }
      },
      { flush: 'post', immediate: true },
    )

    const restoreFocus = (fieldIdentity: string, outcome: EditorKeyboardOutcome) => {
      const input = inputRef.value
      if (input !== null && input.id !== fieldIdentity) return
      if (!isFocusIdleOrOn(input, input)) return
      if (outcome === 'completed' || outcome === 'cancelled') props.focusGrid()
      else if (outcome === 'rejected') input?.focus({ preventScroll: true })
    }

    const commitOnce = async (fieldIdentity: string, restoreKeyboardFocus: boolean) => {
      const status = lifecycle.value.status
      if (committing || status === 'pending' || status === 'outcome-unknown') return
      committing = true
      try {
        const outcome = await commitEditing()
        if (restoreKeyboardFocus) restoreFocus(fieldIdentity, outcome)
      } finally {
        committing = false
      }
    }

    const reconcileOnce = async () => {
      if (committing) return
      committing = true
      try {
        const outcome = await reconcileEditing()
        if (outcome === 'completed') props.focusGrid()
      } finally {
        committing = false
      }
    }

    const runKeyboardCommand = async (fieldIdentity: string, event: KeyboardEvent) => {
      const status = lifecycle.value.status
      if (committing || status === 'pending' || status === 'outcome-unknown') return
      committing = true
      try {
        const outcome = await dispatchEditorKeyboard({
          key: event.key,
          shiftKey: event.shiftKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          isComposing: event.isComposing,
        })
        restoreFocus(fieldIdentity, outcome)
      } finally {
        committing = false
      }
    }

    return () => {
      const source = session.value.source
      if (!source || source.source === 'formula-bar') return null
      const cell = source.cell
      const locale = presentation.locale.value
      const busy = lifecycle.value.status === 'pending' || lifecycle.value.status === 'outcome-unknown'
      const feedback = editingCommitFeedback(lifecycle.value)
      const fieldIdentity = `cell-editor-${instanceId}-r${cell.row}-c${cell.col}`
      const sheetId = activeSheet.value?.id ?? ''
      const { gutter, heading } = gutterState.value
      const proj = projection.value.result
      const mergedRanges = proj?.kind === 'visible-window' && proj.sheetId === sheetId
        ? (proj.mergedRanges ?? [])
        : []
      const merge = mergeRangeAt(mergedRanges, cell)
      const effectiveFreeze = freeze.value?.sheetId === sheetId ? freeze.value : null
      const metrics = {
        ...viewportMetrics.value,
        sheetId,
        rowCount: activeSheet.value?.rowCount ?? 0,
        colCount: activeSheet.value?.colCount ?? 0,
      }
      const rect = getViewportRangeRectangle(
        metrics,
        sizeOverrides.value,
        merge ?? { rowStart: cell.row, rowEnd: cell.row, colStart: cell.col, colEnd: cell.col },
      )
      const frozenRow = effectiveFreeze !== null && cell.row < effectiveFreeze.rows
      const frozenCol = effectiveFreeze !== null && cell.col < effectiveFreeze.cols
      const top = heading + rect.top + (frozenRow ? metrics.scrollTop : 0)
      const left = gutter + rect.left + (frozenCol ? metrics.scrollLeft : 0)
      const height = Math.max(rect.height, Math.min(5, draft.value.split('\n').length) * 18 + 6)
      const viewportTop = metrics.scrollTop + heading
      const viewportLeft = metrics.scrollLeft + gutter
      const frozenHeight = effectiveFreeze ? effectiveFreeze.height : 0
      const frozenWidth = effectiveFreeze ? effectiveFreeze.width : 0
      const clipTop = viewportTop + (frozenRow ? 0 : frozenHeight) - top
      const clipLeft = viewportLeft + (frozenCol ? 0 : frozenWidth) - left
      const clipRight = left + rect.width - viewportLeft - metrics.viewportWidth
      const clipBottom = top + height - viewportTop - metrics.viewportHeight

      return h(
        'div',
        {
          class: 'cell-editor',
          'data-cell-editor': 'true',
          style: {
            '--editor-top': `${top}px`,
            '--editor-height': `${height}px`,
            '--editor-left': `${left}px`,
            '--editor-width': `${rect.width}px`,
            clipPath: `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)`,
          },
          onPointerdown: (event: PointerEvent) => event.stopPropagation(),
          onFocusout: (event: FocusEvent) => {
            if (suppressBlur || controls.value.readOnly) {
              suppressBlur = false
              return
            }
            const related = event.relatedTarget
            if (related instanceof HTMLElement && related.dataset.formulaInput === 'true') return
            const current = event.currentTarget
            if (current instanceof HTMLElement && related instanceof Node && current.contains(related)) {
              return
            }
            void commitOnce(fieldIdentity, false)
          },
        },
        [
          h('textarea', {
            ref: inputRef,
            id: fieldIdentity,
            name: fieldIdentity,
            rows: 1,
            value: draft.value,
            disabled: busy,
            readonly: controls.value.readOnly,
            'aria-label': uiText(locale, 'cellEditor'),
            'aria-invalid': feedback ? true : undefined,
            'aria-describedby': feedback ? `${fieldIdentity}-feedback` : undefined,
            onInput: (event: Event) => {
              if (controls.value.readOnly) return
              const target = event.currentTarget as HTMLTextAreaElement
              setDraft({ draft: target.value, caret: target.selectionStart })
            },
            onKeydown: (event: KeyboardEvent) => {
              event.stopPropagation()
              if (event.isComposing || event.keyCode === 229) return
              if (controls.value.readOnly) {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  suppressBlur = true
                  cancelEditing()
                  props.focusGrid()
                }
                return
              }
              if (event.key === 'Enter' && event.altKey) {
                event.preventDefault()
                const input = event.currentTarget as HTMLTextAreaElement
                const caret = insertLineBreak({
                  start: input.selectionStart,
                  end: input.selectionEnd,
                })
                if (caret !== null) {
                  void nextTick(() => input.setSelectionRange(caret, caret))
                }
                return
              }
              if (event.key !== 'Escape' && event.key !== 'Enter' && event.key !== 'Tab') return
              event.preventDefault()
              if (event.key === 'Escape') suppressBlur = true
              void runKeyboardCommand(fieldIdentity, event)
            },
          }),
          feedback
            ? h('div', { class: 'cell-editor-feedback', role: 'alert' }, [
                h('span', { id: `${fieldIdentity}-feedback` }, translateWorkbookFeedback(locale, feedback.message)),
                lifecycle.value.status === 'outcome-unknown'
                  ? h('button', { type: 'button', onClick: () => void reconcileOnce() }, uiText(locale, 'refresh'))
                  : null,
              ])
            : null,
        ],
      )
    }
  },
})
