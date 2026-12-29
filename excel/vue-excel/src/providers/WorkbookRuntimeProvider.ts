import { createStore, type Store } from '@einfach/core'
import { Provider as AtomProvider } from '@einfach/vue'
import type {
  CanvasCellPaintHooks,
  DateInputOrder,
  RustWorkbookDefinition,
  SheetDefaults,
  WorkbookBeforePaste,
  WorkbookBeforePasteResult,
  WorkbookBeforeSheetSwitch,
  WorkbookHooks,
} from '@einfach-excel/spreadsheet-ui-core'
import * as uiCore from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { computed, defineComponent, h, toRaw, watch, type PropType, type SlotsType } from 'vue'
import type { UiLocale } from '../i18n/types'
import {
  provideWorkbookCellRectRegistry,
  provideWorkbookHostCallbacks,
  type WorkbookBeforeBeginEditContext,
  type WorkbookCellHoverEvent,
  type WorkbookCellPointerEvent,
  type WorkbookHeaderPointerEvent,
} from './host-events'
import { provideWorkbookPresentation, type WorkbookRenderer } from './presentation'
import type { WorkbookUiOptions } from './ui-options'
import { WorkbookRuntimeMount } from './WorkbookRuntimeMount'

type UiCoreModule = typeof uiCore

function readOptionalUiCoreExport<K extends keyof UiCoreModule>(
  key: K,
): UiCoreModule[K] | undefined {
  return Reflect.get(uiCore, key) as UiCoreModule[K] | undefined
}

type BeforeBeginEditHandler = (ctx: WorkbookBeforeBeginEditContext) => boolean | void
type BeforeSheetSwitchHandler = (
  ctx: WorkbookBeforeSheetSwitch,
) => boolean | void | Promise<boolean | void>
type BeforePasteHandler = (
  ctx: WorkbookBeforePaste,
) => WorkbookBeforePasteResult | Promise<WorkbookBeforePasteResult>

export interface WorkbookRuntimeProviderProps {
  readonly definition: RustWorkbookDefinition
  readonly initialSnapshot?: string
  readonly defaults?: SheetDefaults
  readonly dateInputOrder?: DateInputOrder
  readonly readOnly?: boolean
  readonly allowSheetStructure?: boolean
  readonly store?: Store
  readonly workerFactory?: () => WorkerLike
  readonly locale?: UiLocale
  readonly renderer?: WorkbookRenderer
  readonly cellPaintHooks?: CanvasCellPaintHooks
  readonly ui?: WorkbookUiOptions
  readonly beforeBeginEdit?: BeforeBeginEditHandler
  readonly beforeSheetSwitch?: BeforeSheetSwitchHandler
  readonly beforePaste?: BeforePasteHandler
}

/** Mounts one UI-core-owned Rust workbook runtime in an isolated Einfach store. */
export const WorkbookRuntimeProvider = defineComponent({
  name: 'WorkbookRuntimeProvider',
  props: {
    definition: {
      type: Object as PropType<RustWorkbookDefinition>,
      required: true,
    },
    initialSnapshot: {
      type: String as PropType<string | undefined>,
      default: undefined,
    },
    defaults: {
      type: Object as PropType<SheetDefaults | undefined>,
      default: undefined,
    },
    dateInputOrder: {
      type: String as PropType<DateInputOrder | undefined>,
      default: undefined,
    },
    readOnly: {
      type: Boolean as PropType<boolean | undefined>,
      default: undefined,
    },
    allowSheetStructure: {
      type: Boolean as PropType<boolean | undefined>,
      default: undefined,
    },
    store: {
      type: Object as PropType<Store | undefined>,
      default: undefined,
    },
    workerFactory: {
      type: Function as PropType<(() => WorkerLike) | undefined>,
      default: undefined,
    },
    locale: {
      type: String as PropType<UiLocale | undefined>,
      default: undefined,
    },
    renderer: {
      type: String as PropType<WorkbookRenderer>,
      default: 'canvas' as WorkbookRenderer,
    },
    cellPaintHooks: {
      type: Object as PropType<CanvasCellPaintHooks | undefined>,
      default: undefined,
    },
    ui: {
      type: Object as PropType<WorkbookUiOptions | undefined>,
      default: undefined,
    },
    beforeBeginEdit: {
      type: Function as PropType<BeforeBeginEditHandler | undefined>,
      default: undefined,
    },
    beforeSheetSwitch: {
      type: Function as PropType<BeforeSheetSwitchHandler | undefined>,
      default: undefined,
    },
    beforePaste: {
      type: Function as PropType<BeforePasteHandler | undefined>,
      default: undefined,
    },
  },
  emits: {
    ready: () => true,
    error: (_message: string) => true,
    'update:locale': (_locale: UiLocale) => true,
    'cell-click': (_event: WorkbookCellPointerEvent) => true,
    'cell-dblclick': (_event: WorkbookCellPointerEvent) => true,
    'cell-contextmenu': (_event: WorkbookCellPointerEvent) => true,
    'cell-hover': (_event: WorkbookCellHoverEvent | null) => true,
    'header-click': (_event: WorkbookHeaderPointerEvent) => true,
    'header-contextmenu': (_event: WorkbookHeaderPointerEvent) => true,
  },
  slots: Object as SlotsType<{
    default?: () => unknown
    loading?: () => unknown
    error?: (props: { readonly message: string }) => unknown
  }>,
  setup(props, { emit, slots }) {
    provideWorkbookPresentation(
      () => ({
        locale: props.locale,
        renderer: props.renderer,
        cellPaintHooks: props.cellPaintHooks,
        ui: props.ui,
      }),
      (next) => emit('update:locale', next),
    )
    const cellRectRegistry = provideWorkbookCellRectRegistry()
    provideWorkbookHostCallbacks(() => ({
      beforeBeginEdit: props.beforeBeginEdit,
      onCellClick: (event) => emit('cell-click', event),
      onCellDblClick: (event) => emit('cell-dblclick', event),
      onCellContextMenu: (event) => emit('cell-contextmenu', event),
      onCellHover: (event) => emit('cell-hover', event),
      onHeaderClick: (event) => emit('header-click', event),
      onHeaderContextMenu: (event) => emit('header-contextmenu', event),
    }))

    const ownedStore = createStore()
    const runtimeStore = computed<Store>(() => props.store ?? ownedStore)

    watch(
      [
        runtimeStore,
        () => props.beforeBeginEdit,
        () => props.beforeSheetSwitch,
        () => props.beforePaste,
      ] as const,
      ([store, beforeBeginEdit, beforeSheetSwitch, beforePaste], _prev, onCleanup) => {
        const configureHooksAtom = readOptionalUiCoreExport('configurePresentationHooksAtom')
        const hooksAtom = readOptionalUiCoreExport('presentationHooksAtom')
        if (!configureHooksAtom || !hooksAtom) return
        const rawStore = toRaw(store)
        const hooks: WorkbookHooks = {
          ...(beforeBeginEdit
            ? {
                beforeBeginEdit: (event) =>
                  beforeBeginEdit({
                    ...event,
                    rect: cellRectRegistry.resolve(event.row, event.col, event.range),
                  }),
              }
            : {}),
          ...(beforeSheetSwitch ? { beforeSheetSwitch } : {}),
          ...(beforePaste ? { beforePaste } : {}),
        }
        rawStore.setter(configureHooksAtom, hooks)
        const installed = rawStore.getter(hooksAtom)
        onCleanup(() => {
          if (rawStore.getter(hooksAtom) === installed) {
            rawStore.setter(configureHooksAtom, {})
          }
        })
      },
      { immediate: true },
    )

    return () =>
      h(
        AtomProvider,
        { store: runtimeStore.value },
        {
          default: () =>
            h(
              WorkbookRuntimeMount,
              {
                definition: props.definition,
                initialSnapshot: props.initialSnapshot,
                defaults: props.defaults,
                dateInputOrder: props.dateInputOrder,
                readOnly: props.readOnly,
                allowSheetStructure: props.allowSheetStructure,
                workerFactory: props.workerFactory,
                runtimeStore: runtimeStore.value,
                onReady: () => emit('ready'),
                onError: (message: string) => emit('error', message),
              },
              slots,
            ),
        },
      )
  },
})
