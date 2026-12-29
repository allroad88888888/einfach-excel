import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  adjacentVisibleSheet,
  editingCommitLifecycleAtom,
  editingSessionAtom,
  formulaReferenceActiveAtom,
  groupedSheetIdsAtom,
  hostControlsAtom,
  isSheetGroupActiveAtom,
  openSheetTabMenuAtom,
  readOnlySheetIdsAtom,
  runWorkbookSheetCommandAtom,
  rustHistoryPanelAtom,
  sheetTabsAtom,
  switchAdjacentSheetAtom,
  systemClipboardFeedbackAtom,
  visibleSheets,
  workbookDocumentAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import { useElementId } from '../dom/unique-id'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { formatRenameHint, uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { useWorkbookUiOptions } from '../providers/ui-options'
import { SheetDeleteConfirmation } from './SheetDeleteConfirmation'
import { SheetTabContextMenu } from './SheetTabContextMenu'
import { SheetTabRenameInput } from './SheetTabRenameInput'
import { UnhideSheetDialog } from './UnhideSheetDialog'

/** Worksheet tab strip with navigation arrows, add-sheet control, rename, and context menu. */
export const WorkbookSheetTabs = defineComponent({
  name: 'WorkbookSheetTabs',
  setup() {
    const presentation = useWorkbookPresentation()
    const uiOptions = useWorkbookUiOptions()
    const errorId = useElementId('sheet-tabs-error')
    const document = useAtomValue(workbookDocumentAtom)
    const active = useAtomValue(activeWorkbookSheetAtom)
    const state = useAtomValue(sheetTabsAtom)
    const clipboard = useAtomValue(systemClipboardFeedbackAtom)
    const history = useAtomValue(rustHistoryPanelAtom)
    const editing = useAtomValue(editingSessionAtom)
    const lifecycle = useAtomValue(editingCommitLifecycleAtom)
    const picking = useAtomValue(formulaReferenceActiveAtom)
    const grouped = useAtomValue(groupedSheetIdsAtom)
    const isGroupActive = useAtomValue(isSheetGroupActiveAtom)
    const readOnlySheets = useAtomValue(readOnlySheetIdsAtom)
    const controls = useAtomValue(hostControlsAtom)

    const run = useSetAtom(runWorkbookSheetCommandAtom)
    const openMenu = useSetAtom(openSheetTabMenuAtom)
    const switchAdjacent = useSetAtom(switchAdjacentSheetAtom)
    const tabsRef = ref<HTMLDivElement | null>(null)

    watch(
      () => [active.value?.id, active.value?.name, active.value?.index] as const,
      () => {
        const list = tabsRef.value
        const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]')
        if (!list || !tab) return
        const bounds = list.getBoundingClientRect()
        const activeBounds = tab.getBoundingClientRect()
        if (activeBounds.left < bounds.left) {
          list.scrollLeft += activeBounds.left - bounds.left
        } else if (activeBounds.right > bounds.right) {
          list.scrollLeft += activeBounds.right - bounds.right
        }
      },
      { flush: 'post' },
    )

    return () => {
      const locale = presentation.locale.value
      const sheets = document.value.sheets
      const activeSheet = active.value
      const tabsState = state.value
      const busy = tabsState.mutation !== null
        || clipboard.value.busy
        || history.value.busy
        || lifecycle.value.status === 'pending'
        || lifecycle.value.status === 'outcome-unknown'
      const structureBusy = busy
        || picking.value
        || (editing.value.source !== null && editing.value.source.sheetId !== activeSheet?.id)
      const structureLocked = structureBusy
        || controls.value.readOnly
        || !controls.value.allowSheetStructure
      const visible = visibleSheets(sheets)
      const hasPrevious = adjacentVisibleSheet(sheets, activeSheet?.id ?? null, 'previous') !== null
      const hasNext = adjacentVisibleSheet(sheets, activeSheet?.id ?? null, 'next') !== null

      return h('div', { class: 'workbook-sheet-controls' }, [
        h('div', { class: 'sheet-tabs' }, [
          h('button', {
            class: 'sheet-nav',
            'data-direction': 'previous',
            type: 'button',
            'aria-label': uiText(locale, 'previousSheet'),
            disabled: busy || !hasPrevious,
            onPointerdown: (event: PointerEvent) => event.preventDefault(),
            onClick: () => void switchAdjacent({ direction: 'previous', source: 'tab' }),
          }),
          h('button', {
            class: 'sheet-nav',
            'data-direction': 'next',
            type: 'button',
            'aria-label': uiText(locale, 'nextSheet'),
            disabled: busy || !hasNext,
            onPointerdown: (event: PointerEvent) => event.preventDefault(),
            onClick: () => void switchAdjacent({ direction: 'next', source: 'tab' }),
          }),
          h(
            'div',
            {
              class: 'sheet-tab-list',
              role: 'tablist',
              'aria-label': uiText(locale, 'workbookSheets'),
              ref: tabsRef,
            },
            visible.map((sheet) => {
              const isActive = sheet.id === activeSheet?.id
              const isGrouped = isGroupActive.value && grouped.value.includes(sheet.id)
              const isRenaming = tabsState.rename?.sheetId === sheet.id
              return h('div', { class: 'sheet-tab-slot', key: sheet.id }, [
                h(
                  'button',
                  {
                    class: `sheet-tab${isActive ? ' active' : ''}${isGrouped ? ' grouped' : ''}`,
                    type: 'button',
                    role: 'tab',
                    'aria-selected': isActive,
                    'aria-label': sheet.name,
                    'data-sheet-id': sheet.id,
                    'data-renaming': isRenaming || undefined,
                    tabindex: isRenaming ? -1 : 0,
                    'data-grouped': isGrouped ? 'true' : undefined,
                    'data-tab-color': sheet.tabColor,
                    'data-read-only': readOnlySheets.value.has(sheet.id) ? 'true' : undefined,
                    style: sheet.tabColor ? { '--tab-color': sheet.tabColor } : undefined,
                    title: formatRenameHint(locale, sheet.name),
                    disabled: busy,
                    onPointerdown: (event: PointerEvent) => event.preventDefault(),
                    onContextmenu: (event: MouseEvent) => {
                      event.preventDefault()
                      if (event.button === 0 && event.ctrlKey) {
                        void run({ operation: 'switch', sheetId: sheet.id, mode: 'toggle' })
                        return
                      }
                      void openMenu({ sheetId: sheet.id, x: event.clientX, y: event.clientY })
                    },
                    onClick: (event: MouseEvent) => {
                      void run({
                        operation: 'switch',
                        sheetId: sheet.id,
                        mode: event.ctrlKey || event.metaKey
                          ? 'toggle'
                          : event.shiftKey
                            ? 'range'
                            : 'single',
                      })
                    },
                    onDblclick: () => {
                      if (!structureLocked) void run({ operation: 'begin-rename', sheetId: sheet.id })
                    },
                    onKeydown: (event: KeyboardEvent) => {
                      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                        event.preventDefault()
                        const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
                        void openMenu({ sheetId: sheet.id, x: bounds.left, y: bounds.top })
                        return
                      }
                      if (event.key === 'F2' && !structureLocked) {
                        event.preventDefault()
                        void run({ operation: 'begin-rename', sheetId: sheet.id })
                      }
                    },
                  },
                  sheet.name,
                ),
                isRenaming ? h(SheetTabRenameInput, { errorId, busy }) : null,
              ])
            }),
          ),
          uiOptions.value.sheetAdd !== false
            ? h(
                'button',
                {
                  class: 'add-sheet',
                  type: 'button',
                  'aria-label': uiText(locale, 'newSheet'),
                  title: uiText(locale, 'newSheet'),
                  disabled: structureLocked,
                  onPointerdown: (event: PointerEvent) => event.preventDefault(),
                  onClick: () => {
                    if (!structureLocked) void run({ operation: 'add' })
                  },
                },
                '+',
              )
            : null,
          isGroupActive.value
            ? h('span', { class: 'sheet-group-badge', 'data-sheet-group-badge': '' }, uiText(locale, 'groupBadge'))
            : null,
        ]),
        tabsState.error && !tabsState.deleteConfirmation
          ? h(
              'p',
              { id: errorId, 'data-sheet-command-error': '', class: 'sheet-command-error', role: 'alert' },
              translateWorkbookFeedback(locale, tabsState.error),
            )
          : null,
        h(SheetDeleteConfirmation),
        h(SheetTabContextMenu, { structureBusy }),
        h(UnhideSheetDialog),
      ])
    }
  },
})
