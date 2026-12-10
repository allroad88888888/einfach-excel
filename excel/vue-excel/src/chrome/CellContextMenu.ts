import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  cellContextMenuAtom,
  closeCellContextMenuAtom,
  drawingClipboardAtom,
  hostControlsAtom,
  openShiftCellsDialogAtom,
  pasteDrawingAtom,
  selectionSnapshotAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { defineComponent, h, ref, watch } from 'vue'
import {
  addRootEventListener,
  eventInContainer,
  getActiveElement,
} from '../dom/shadow-dom'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { contextMenuItemShown, useWorkbookUiOptions } from '../providers/ui-options'
import './shift-cells.css'

/** Cell context menu with Shadow-DOM-safe focus navigation and outside pointer dismissal. */
export const CellContextMenu = defineComponent({
  name: 'CellContextMenu',
  setup() {
    const presentation = useWorkbookPresentation()
    const uiOptions = useWorkbookUiOptions()
    const menu = useAtomValue(cellContextMenuAtom)
    const controls = useAtomValue(hostControlsAtom)
    const drawingClipboard = useAtomValue(drawingClipboardAtom)
    const selection = useAtomValue(selectionSnapshotAtom)
    const close = useSetAtom(closeCellContextMenuAtom)
    const open = useSetAtom(openShiftCellsDialogAtom)
    const pasteDrawing = useSetAtom(pasteDrawingAtom)
    const menuRef = ref<HTMLDivElement | null>(null)

    watch(
      () => uiOptions.value.contextMenu === false,
      (disabled) => {
        if (disabled && menu.value !== null) close()
      },
    )

    watch(
      menu,
      (current, _prev, onCleanup) => {
        const element = menuRef.value
        if (!current || !element) return
        element.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
        const stopOutside = addRootEventListener(element, 'pointerdown', (event) => {
          if (!eventInContainer(event, element)) close()
        })
        onCleanup(stopOutside)
      },
      { flush: 'post' },
    )

    return () => {
      const current = menu.value
      const ui = uiOptions.value
      if (!current || ui.contextMenu === false) return null
      const locale = presentation.locale.value
      const readOnly = controls.value.readOnly
      const activeCell = selection.value.activeCell

      return h(
        'div',
        {
          ref: menuRef,
          class: 'cell-context-menu',
          role: 'menu',
          'aria-label': uiText(locale, 'cellActions'),
          style: { left: `${current.x}px`, top: `${current.y}px` },
          onKeydown: (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              close()
              return
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            const container = event.currentTarget as HTMLElement
            const items = Array.from(
              container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
            )
            if (items.length === 0) return
            const active = getActiveElement(container)
            const index = active instanceof HTMLButtonElement ? items.indexOf(active) : -1
            const step = event.key === 'ArrowDown' ? 1 : -1
            items[(index + step + items.length) % items.length]?.focus()
          },
        },
        [
          contextMenuItemShown(ui, 'cells.insert')
            ? h(
                'button',
                {
                  type: 'button',
                  role: 'menuitem',
                  'data-menu-item': 'cells.insert',
                  disabled: readOnly,
                  onClick: () => void open({ mode: 'insert', source: 'menu' }),
                },
                uiText(locale, 'insertEllipsis'),
              )
            : null,
          contextMenuItemShown(ui, 'cells.delete')
            ? h(
                'button',
                {
                  type: 'button',
                  role: 'menuitem',
                  'data-menu-item': 'cells.delete',
                  disabled: readOnly,
                  onClick: () => void open({ mode: 'delete', source: 'menu' }),
                },
                uiText(locale, 'deleteEllipsis'),
              )
            : null,
          drawingClipboard.value.pasteHere && contextMenuItemShown(ui, 'drawings.paste')
            ? h(
                'button',
                {
                  type: 'button',
                  role: 'menuitem',
                  'data-menu-item': 'drawings.paste',
                  disabled: readOnly,
                  onClick: () => {
                    close()
                    void pasteDrawing({ row: activeCell.row, col: activeCell.col })
                  },
                },
                uiText(locale, 'pasteObjectHere'),
              )
            : null,
        ],
      )
    }
  },
})
