import type { SelectionSnapshot } from '@einfach-excel/spreadsheet-ui-core'
import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'

export interface WorkbookContextMenuContext {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly selection: SelectionSnapshot
  readonly readOnly: boolean
}

export interface WorkbookCustomMenuItem {
  readonly id: string
  readonly label: string
  readonly testId?: string
  readonly disabled?: boolean
  readonly divider?: boolean
  readonly children?: readonly WorkbookCustomMenuItem[]
  readonly onClick?: (ctx: WorkbookContextMenuContext) => void
}

/**
 * Host visibility and chrome sizing options for one mounted workbook.
 * Presentation-only: never persisted to workbook files and does not disable host APIs.
 */
export interface WorkbookUiOptions {
  readonly header?: boolean
  readonly ribbon?: boolean | { readonly hidden?: readonly string[] }
  readonly rowHeaderWidth?: number
  readonly columnHeaderHeight?: number
  readonly formulaBar?: boolean
  readonly sheetBar?: boolean
  readonly sheetAdd?: boolean
  readonly statusBar?: boolean
  readonly contextMenu?:
    | false
    | {
        readonly hidden?: readonly string[]
        readonly items?: (ctx: WorkbookContextMenuContext) => readonly WorkbookCustomMenuItem[]
      }
}

const DEFAULT_UI_OPTIONS: WorkbookUiOptions = Object.freeze({})

export const WorkbookUiOptionsKey: InjectionKey<ComputedRef<WorkbookUiOptions>> =
  Symbol('einfach-workbook-ui-options')

export function provideWorkbookUiOptions(
  getter: () => WorkbookUiOptions | undefined,
): ComputedRef<WorkbookUiOptions> {
  const options = computed<WorkbookUiOptions>(() => getter() ?? DEFAULT_UI_OPTIONS)
  provide(WorkbookUiOptionsKey, options)
  return options
}

export function useWorkbookUiOptions(): ComputedRef<WorkbookUiOptions> {
  return inject(
    WorkbookUiOptionsKey,
    computed<WorkbookUiOptions>(() => DEFAULT_UI_OPTIONS),
  )
}

export function contextMenuItemShown(options: WorkbookUiOptions, id: string): boolean {
  const menu = options.contextMenu
  return menu !== false && !menu?.hidden?.includes(id)
}

export function headerDimension(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 512
    ? value
    : fallback
}
