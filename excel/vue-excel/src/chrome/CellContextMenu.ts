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
import { defineComponent, h, ref, watch, type VNode } from 'vue'
import {
  addRootEventListener,
  eventInContainer,
  getActiveElement,
} from '../dom/shadow-dom'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import {
  contextMenuItemShown,
  useWorkbookUiOptions,
  type WorkbookContextMenuContext,
  type WorkbookCustomMenuItem,
} from '../providers/ui-options'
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
    const openSubmenuPath = ref<readonly string[]>([])

    watch(menu, () => {
      openSubmenuPath.value = []
    })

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
      const targetSheetId = current.sheetId ?? activeCell.sheetId
      const targetRow = current.row ?? activeCell.row
      const targetCol = current.col ?? activeCell.col
      const ctx: WorkbookContextMenuContext = {
        sheetId: targetSheetId,
        row: targetRow,
        col: targetCol,
        selection: selection.value,
        readOnly,
      }
      const customItems =
        typeof ui.contextMenu === 'object' && typeof ui.contextMenu.items === 'function'
          ? ui.contextMenu.items(ctx)
          : []

      const renderCustomItem = (
        item: WorkbookCustomMenuItem,
        depth = 0,
        prefix: readonly string[] = [],
      ): VNode => {
        if (item.divider) {
          return h('div', { key: item.id, class: 'cell-context-menu-divider', role: 'separator' })
        }
        const itemPath = [...prefix, item.id]
        if (item.children && item.children.length > 0) {
          const isOpen =
            openSubmenuPath.value.length > depth &&
            itemPath.every((id, idx) => openSubmenuPath.value[idx] === id)
          return h(
            'div',
            {
              key: item.id,
              class: 'cell-context-menu-group',
              onMouseenter: () => {
                if (!item.disabled) openSubmenuPath.value = itemPath
              },
            },
            [
              h(
                'button',
                {
                  type: 'button',
                  role: 'menuitem',
                  class: 'cell-context-menu-trigger',
                  'aria-haspopup': 'menu',
                  'aria-expanded': isOpen ? 'true' : 'false',
                  'data-menu-item': item.id,
                  'data-testid': item.testId,
                  disabled: item.disabled,
                  onClick: () => {
                    openSubmenuPath.value = isOpen ? prefix : itemPath
                  },
                },
                [h('span', item.label), h('span', { 'aria-hidden': 'true' }, '▸')],
              ),
              isOpen
                ? h(
                    'div',
                    { class: 'cell-context-menu-submenu', role: 'menu' },
                    item.children.map((child) => renderCustomItem(child, depth + 1, itemPath)),
                  )
                : null,
            ],
          )
        }
        return h(
          'button',
          {
            key: item.id,
            type: 'button',
            role: 'menuitem',
            'data-menu-item': item.id,
            'data-testid': item.testId,
            disabled: item.disabled,
            onMouseenter: () => {
              if (openSubmenuPath.value.length > depth) openSubmenuPath.value = prefix
            },
            onClick: () => {
              close()
              item.onClick?.(ctx)
            },
          },
          item.label,
        )
      }

      const builtInNodes = [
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
                  void pasteDrawing({ row: targetRow, col: targetCol })
                },
              },
              uiText(locale, 'pasteObjectHere'),
            )
          : null,
      ].filter(Boolean)

      const hasBuiltIn = builtInNodes.length > 0
      const customNodes = customItems.map((item) => renderCustomItem(item))
      if (!hasBuiltIn && customNodes.length === 0) return null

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
          ...builtInNodes,
          hasBuiltIn && customNodes.length > 0
            ? h('div', { class: 'cell-context-menu-divider', role: 'separator' })
            : null,
          ...customNodes,
        ],
      )
    }
  },
})
