import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  closeSheetTabMenuAtom,
  duplicateSheetAtom,
  groupedSheetIdsAtom,
  hiddenSheetListAtom,
  hideSheetAtom,
  hostControlsAtom,
  isSheetGroupActiveAtom,
  openUnhideDialogAtom,
  runWorkbookSheetCommandAtom,
  selectAllSheetsAtom,
  setSheetTabColorAtom,
  sheetManagementUiAtom,
  sheetTabsAtom,
  toggleTabColorMenuAtom,
  ungroupSheetsAtom,
  visibleSheets,
  workbookDocumentAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import {
  addRootEventListener,
  eventInContainer,
  eventTargetElement,
  getActiveElement,
  isFocusIdleOrOn,
} from '../dom/shadow-dom'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { TAB_COLORS, tabColorLabel } from './tab-colors'
import './sheet-management.css'

/** Sheet-tab context menu with Shadow-DOM-safe outside click dismissal and focus restore. */
export const SheetTabContextMenu = defineComponent({
  name: 'SheetTabContextMenu',
  props: {
    structureBusy: { type: Boolean, required: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const tabs = useAtomValue(sheetTabsAtom)
    const ui = useAtomValue(sheetManagementUiAtom)
    const hidden = useAtomValue(hiddenSheetListAtom)
    const controls = useAtomValue(hostControlsAtom)
    const document = useAtomValue(workbookDocumentAtom)
    const grouped = useAtomValue(groupedSheetIdsAtom)
    const isGroupActive = useAtomValue(isSheetGroupActiveAtom)

    const close = useSetAtom(closeSheetTabMenuAtom)
    const duplicate = useSetAtom(duplicateSheetAtom)
    const hide = useSetAtom(hideSheetAtom)
    const openUnhide = useSetAtom(openUnhideDialogAtom)
    const toggleColors = useSetAtom(toggleTabColorMenuAtom)
    const setColor = useSetAtom(setSheetTabColorAtom)
    const selectAll = useSetAtom(selectAllSheetsAtom)
    const ungroup = useSetAtom(ungroupSheetsAtom)
    const run = useSetAtom(runWorkbookSheetCommandAtom)

    const menuRef = ref<HTMLDivElement | null>(null)

    watch(
      () => [tabs.value.contextMenu, ui.value.colorMenuOpen] as const,
      ([menu], _prev, onCleanup) => {
        const element = menuRef.value
        const view = element?.ownerDocument.defaultView
        if (!menu || !element || !view) return
        const position = () => {
          element.style.left = `${Math.max(8, Math.min(menu.x, view.innerWidth - element.offsetWidth - 8))}px`
          element.style.top = `${Math.max(8, Math.min(menu.y - element.offsetHeight, view.innerHeight - element.offsetHeight - 8))}px`
        }
        position()
        view.addEventListener('resize', position)
        onCleanup(() => view.removeEventListener('resize', position))
      },
      { flush: 'post' },
    )

    watch(
      () => tabs.value.contextMenu,
      (menu, _prev, onCleanup) => {
        const element = menuRef.value
        if (!menu || !element) return
        element.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
        const workbook = element.closest('.workbook')
        const stopOutside = addRootEventListener(element, 'pointerdown', (event) => {
          if (!eventInContainer(event, element)) void close()
        })
        onCleanup(() => {
          stopOutside()
          const active = getActiveElement(element)
          const focusInside = (active !== null && element.contains(active))
            || isFocusIdleOrOn(element, element)
          if (!focusInside) return
          const tabsList = workbook?.querySelectorAll<HTMLElement>('[role="tab"][data-sheet-id]') ?? []
          Array.from(tabsList)
            .find((tab) => tab.dataset.sheetId === menu.sheetId)
            ?.focus({ preventScroll: true })
        })
      },
      { flush: 'post' },
    )

    return () => {
      const menu = tabs.value.contextMenu
      if (!menu) return null
      const sheets = document.value.sheets
      const target = sheets.find((sheet) => sheet.id === menu.sheetId)
      if (!target) return null
      const locale = presentation.locale.value
      const locked = props.structureBusy || !controls.value.allowSheetStructure || controls.value.readOnly
      const visible = visibleSheets(sheets)
      const onlyVisible = visible.length <= 1
      const allGrouped = !onlyVisible && grouped.value.length >= visible.length

      return h(
        'div',
        {
          ref: menuRef,
          class: 'sheet-tab-menu',
          role: 'menu',
          'aria-label': uiText(locale, 'worksheetTab'),
          style: { left: `${menu.x}px`, top: `${menu.y}px` },
          onKeydown: (event: KeyboardEvent) => {
            event.stopPropagation()
            if (event.key === 'Escape' || event.key === 'Tab') {
              event.preventDefault()
              void close()
              return
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            const list = Array.from(
              menuRef.value?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [],
            )
            const activeTarget = eventTargetElement(event)
            const at = activeTarget instanceof HTMLElement ? list.indexOf(activeTarget) : -1
            const step = event.key === 'ArrowDown' ? 1 : -1
            list[(at + step + list.length) % list.length]?.focus()
          },
        },
        [
          h('button', { type: 'button', role: 'menuitem', disabled: locked, onClick: () => void run({ operation: 'add' }) }, uiText(locale, 'newSheet')),
          h('button', { type: 'button', role: 'menuitem', disabled: locked || onlyVisible, onClick: () => void run({ operation: 'request-delete', sheetId: target.id }) }, uiText(locale, 'deleteSheet')),
          h('button', { type: 'button', role: 'menuitem', disabled: locked, onClick: () => void run({ operation: 'begin-rename', sheetId: target.id }) }, uiText(locale, 'renameSheet')),
          h('div', { role: 'separator' }),
          h('button', { type: 'button', role: 'menuitem', disabled: locked || target.index <= 0, onClick: () => void run({ operation: 'move-left', sheetId: target.id }) }, uiText(locale, 'moveSheetLeft')),
          h('button', { type: 'button', role: 'menuitem', disabled: locked || target.index >= sheets.length - 1, onClick: () => void run({ operation: 'move-right', sheetId: target.id }) }, uiText(locale, 'moveSheetRight')),
          h('button', { type: 'button', role: 'menuitem', disabled: locked, onClick: () => void duplicate(target.id) }, uiText(locale, 'duplicateSheet')),
          h('div', { role: 'separator' }),
          h('button', { type: 'button', role: 'menuitem', disabled: locked || onlyVisible, onClick: () => void hide(target.id) }, uiText(locale, 'hideSheet')),
          h('button', { type: 'button', role: 'menuitem', disabled: locked || hidden.value.length === 0, onClick: () => void openUnhide() }, uiText(locale, 'unhideEllipsis')),
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              'aria-label': uiText(locale, 'tabColor'),
              'aria-haspopup': 'menu',
              'aria-expanded': ui.value.colorMenuOpen,
              disabled: locked,
              onClick: () => void toggleColors(),
            },
            `${uiText(locale, 'tabColor')} ▸`,
          ),
          ui.value.colorMenuOpen
            ? h('div', { class: 'sheet-tab-colors', role: 'group', 'aria-label': uiText(locale, 'tabColor') }, [
                ...TAB_COLORS.map((color) =>
                  h('button', {
                    key: color.value,
                    type: 'button',
                    class: 'sheet-tab-swatch',
                    'aria-label': tabColorLabel(color, locale),
                    title: tabColorLabel(color, locale),
                    'aria-pressed': target.tabColor === color.value,
                    style: { background: color.value },
                    onClick: () => void setColor({ sheetId: target.id, color: color.value }),
                  }),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'sheet-tab-no-color',
                    disabled: !target.tabColor,
                    onClick: () => void setColor({ sheetId: target.id, color: null }),
                  },
                  uiText(locale, 'noColor'),
                ),
              ])
            : null,
          h('button', { type: 'button', role: 'menuitem', disabled: onlyVisible || allGrouped, onClick: () => void selectAll() }, uiText(locale, 'selectAllSheets')),
          h('button', { type: 'button', role: 'menuitem', disabled: !isGroupActive.value, onClick: () => void ungroup() }, uiText(locale, 'ungroupSheets')),
        ],
      )
    }
  },
})
