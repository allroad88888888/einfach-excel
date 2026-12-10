import { createStore, type Store } from '@einfach/core'
import { Provider as AtomProvider } from '@einfach/vue'
import type {
  CanvasCellPaintHooks,
  DateInputOrder,
  RustWorkbookDefinition,
  SheetDefaults,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { computed, defineComponent, h, type PropType, type SlotsType } from 'vue'
import type { UiLocale } from '../i18n/types'
import { provideWorkbookPresentation, type WorkbookRenderer } from './presentation'
import type { WorkbookUiOptions } from './ui-options'
import { WorkbookRuntimeMount } from './WorkbookRuntimeMount'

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
  },
  emits: {
    ready: () => true,
    error: (_message: string) => true,
    'update:locale': (_locale: UiLocale) => true,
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

    const ownedStore = createStore()
    const runtimeStore = computed<Store>(() => props.store ?? ownedStore)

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
