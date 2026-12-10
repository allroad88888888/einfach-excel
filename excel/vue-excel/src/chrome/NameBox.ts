import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  blurNameBoxAtom,
  commitNameBoxAtom,
  focusNameBoxAtom,
  nameBoxStateAtom,
  nativeNameChangeBusyAtom,
  revertNameBoxAtom,
  scrollToCellAtom,
  updateNameBoxInputAtom,
  type CellCoord,
  type NameBoxCommitTarget,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, nextTick, ref } from 'vue'
import { getActiveElement } from '../dom/shadow-dom'
import { useElementId } from '../dom/unique-id'
import { useGridGutter } from '../grid/grid-gutter'
import {
  getWorkbookGridViewportHeight,
  getWorkbookGridViewportWidth,
} from '../grid/use-grid-viewport-measurement'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'

function navigationCoord(target: NameBoxCommitTarget): CellCoord | null {
  if (target.kind === 'cell') return target.coord
  if (target.kind === 'range') return { row: target.range.rowStart, col: target.range.colStart }
  if (target.kind !== 'named-range') return null
  return target.coord ?? (target.range ? { row: target.range.rowStart, col: target.range.colStart } : null)
}

/** Adapts UI Core name-box atoms to one address & named-range navigation input. */
export const NameBox = defineComponent({
  name: 'NameBox',
  setup() {
    const presentation = useWorkbookPresentation()
    const gutterState = useGridGutter()
    const state = useAtomValue(nameBoxStateAtom)
    const busy = useAtomValue(nativeNameChangeBusyAtom)
    const errorId = useElementId('name-box-error')
    const focusNameBox = useSetAtom(focusNameBoxAtom)
    const updateNameBoxInput = useSetAtom(updateNameBoxInputAtom)
    const commitNameBox = useSetAtom(commitNameBoxAtom)
    const revertNameBox = useSetAtom(revertNameBoxAtom)
    const blurNameBox = useSetAtom(blurNameBoxAtom)
    const scrollToCell = useSetAtom(scrollToCellAtom)

    const inputRef = ref<HTMLInputElement | null>(null)
    let domSessionId: number | undefined
    let handledBlurSessionId: number | undefined

    const navigate = (target: NameBoxCommitTarget) => {
      const coord = navigationCoord(target)
      if (coord === null) return
      const scroll = inputRef.value?.closest('.workbook')?.querySelector('.sheet-scroll')
      const gutter = gutterState.value
      const viewportHeight = getWorkbookGridViewportHeight(scroll?.clientHeight ?? 0, gutter)
      const viewportWidth = getWorkbookGridViewportWidth(scroll?.clientWidth ?? 0, gutter)
      scrollToCell({
        coord,
        rowAlign: 'nearest',
        colAlign: 'nearest',
        range: target.kind === 'range' || target.kind === 'named-range' ? target.range : undefined,
        viewport: viewportHeight > 0 && viewportWidth > 0 ? { viewportHeight, viewportWidth } : undefined,
      })
    }

    const commit = (input: string, sessionId: number) => {
      const target = commitNameBox({ input, sessionId })
      if (!(target instanceof Promise)) navigate(target)
      return target
    }

    const focusGrid = () => {
      inputRef.value
        ?.closest('.workbook')
        ?.querySelector<HTMLElement>('[data-workbook-grid="true"]')
        ?.focus({ preventScroll: true })
    }

    const finishFromKeyboard = (input: HTMLInputElement, sessionId: number) => {
      handledBlurSessionId = sessionId
      input.blur()
      focusGrid()
    }

    return () => {
      const current = state.value
      const locale = presentation.locale.value
      const value = current.focused || current.error ? current.input : current.display

      return h('span', { class: 'name-box-control' }, [
        h('input', {
          ref: inputRef,
          'aria-invalid': current.error || undefined,
          'aria-label': uiText(locale, 'nameBox'),
          'aria-describedby': current.error ? errorId : undefined,
          'aria-busy': busy.value || undefined,
          readonly: busy.value,
          autocomplete: 'off',
          class: current.error ? 'name-box name-box-error' : 'name-box',
          'data-mode': current.mode,
          spellcheck: false,
          value,
          onFocus: (event: FocusEvent) => {
            domSessionId = focusNameBox()
            handledBlurSessionId = undefined
            const target = event.currentTarget as HTMLInputElement
            void nextTick(() => target.select())
          },
          onInput: (event: Event) => {
            if (domSessionId === undefined) return
            updateNameBoxInput({
              input: (event.currentTarget as HTMLInputElement).value,
              sessionId: domSessionId,
            })
          },
          onKeydown: (event: KeyboardEvent) => {
            const sessionId = domSessionId
            if (sessionId === undefined) return
            event.stopPropagation()
            if (event.isComposing || event.keyCode === 229) return
            const input = event.currentTarget as HTMLInputElement
            if (event.key === 'Enter') {
              if (busy.value) return
              event.preventDefault()
              const result = commit(input.value, sessionId)
              const finish = (target: NameBoxCommitTarget) => {
                if (
                  target.kind !== 'invalid'
                  && domSessionId === sessionId
                  && getActiveElement(input) === input
                ) {
                  finishFromKeyboard(input, sessionId)
                }
              }
              if (result instanceof Promise) void result.then(finish)
              else if (result.kind !== 'invalid') finishFromKeyboard(input, sessionId)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              revertNameBox({ sessionId })
              finishFromKeyboard(input, sessionId)
            }
          },
          onBlur: (event: FocusEvent) => {
            const sessionId = domSessionId
            if (sessionId === undefined) return
            const input = event.currentTarget as HTMLInputElement
            const liveState = state.value
            if (handledBlurSessionId === sessionId) {
              handledBlurSessionId = undefined
            } else if (
              input.value.trim().length === 0
              || input.value === liveState.lastCommitted
            ) {
              revertNameBox({ sessionId })
            } else if (!busy.value && liveState.mode !== 'committing' && !liveState.error) {
              void commit(input.value, sessionId)
            }
            blurNameBox({ sessionId })
            domSessionId = undefined
          },
        }),
        current.errorMessage
          ? h(
              'span',
              { id: errorId, role: 'alert', class: 'name-box-feedback' },
              translateWorkbookFeedback(locale, current.errorMessage),
            )
          : null,
      ])
    }
  },
})
