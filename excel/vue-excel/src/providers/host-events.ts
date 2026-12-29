import type {
  CellCoord,
  CellRange,
  SelectionSnapshot,
  WorkbookEditTrigger,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'

export interface WorkbookCellRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface WorkbookCellPointerEvent {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly anchor: CellCoord
  readonly mergedRange: CellRange | null
  readonly selection: SelectionSnapshot
  readonly rect: WorkbookCellRect | null
  readonly clientX: number
  readonly clientY: number
  readonly event: MouseEvent | PointerEvent
}

export interface WorkbookCellHoverEvent {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly anchor: CellCoord
  readonly mergedRange: CellRange | null
  readonly rect: WorkbookCellRect | null
  readonly clientX: number
  readonly clientY: number
}

export interface WorkbookHeaderPointerEvent {
  readonly sheetId: string
  readonly axis: 'row' | 'column'
  readonly index: number
  readonly rect: WorkbookCellRect | null
  readonly clientX: number
  readonly clientY: number
  readonly event: MouseEvent | PointerEvent
}

export interface WorkbookBeforeBeginEditContext {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly range: CellRange
  readonly trigger: WorkbookEditTrigger
  readonly initialDraft?: string
  readonly rect: WorkbookCellRect | null
}

export interface WorkbookHostCallbacks {
  readonly beforeBeginEdit?: (ctx: WorkbookBeforeBeginEditContext) => boolean | void
  readonly onCellClick?: (event: WorkbookCellPointerEvent) => void
  readonly onCellDblClick?: (event: WorkbookCellPointerEvent) => void
  readonly onCellContextMenu?: (event: WorkbookCellPointerEvent) => void
  readonly onCellHover?: (event: WorkbookCellHoverEvent | null) => void
  readonly onHeaderClick?: (event: WorkbookHeaderPointerEvent) => void
  readonly onHeaderContextMenu?: (event: WorkbookHeaderPointerEvent) => void
}

export type WorkbookCellRectResolver = (
  row: number,
  col: number,
  range?: CellRange,
) => WorkbookCellRect | null

export interface WorkbookCellRectRegistry {
  register(resolver: WorkbookCellRectResolver): () => void
  resolve(row: number, col: number, range?: CellRange): WorkbookCellRect | null
}

const DEFAULT_CALLBACKS: WorkbookHostCallbacks = Object.freeze({})
const NOOP_RECT_REGISTRY: WorkbookCellRectRegistry = Object.freeze({
  register: () => () => {},
  resolve: () => null,
})

export const WorkbookHostCallbacksKey: InjectionKey<ComputedRef<WorkbookHostCallbacks>> =
  Symbol('einfach-workbook-host-callbacks')

export const WorkbookCellRectRegistryKey: InjectionKey<WorkbookCellRectRegistry> =
  Symbol('einfach-workbook-cell-rect-registry')

export function provideWorkbookHostCallbacks(
  getter: () => WorkbookHostCallbacks | undefined,
): ComputedRef<WorkbookHostCallbacks> {
  const callbacks = computed<WorkbookHostCallbacks>(() => getter() ?? DEFAULT_CALLBACKS)
  provide(WorkbookHostCallbacksKey, callbacks)
  return callbacks
}

export function useWorkbookHostCallbacks(): ComputedRef<WorkbookHostCallbacks> {
  return inject(
    WorkbookHostCallbacksKey,
    computed<WorkbookHostCallbacks>(() => DEFAULT_CALLBACKS),
  )
}

export function createWorkbookCellRectRegistry(): WorkbookCellRectRegistry {
  let active: WorkbookCellRectResolver | null = null
  return {
    register(resolver) {
      active = resolver
      return () => {
        if (active === resolver) active = null
      }
    },
    resolve(row, col, range) {
      return active ? active(row, col, range) : null
    },
  }
}

export function provideWorkbookCellRectRegistry(): WorkbookCellRectRegistry {
  const registry = createWorkbookCellRectRegistry()
  provide(WorkbookCellRectRegistryKey, registry)
  return registry
}

export function useWorkbookCellRectRegistry(): WorkbookCellRectRegistry {
  return inject(WorkbookCellRectRegistryKey, NOOP_RECT_REGISTRY)
}
