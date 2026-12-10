import type { Store } from '@einfach/core'
import type {
  CanvasCellPaintHooks,
  DateInputOrder,
  RustWorkbookDefinition,
  SheetDefaults,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import { defineComponent, h, mergeProps, type PropType, type SlotsType } from 'vue'
import type { UiLocale } from './i18n/types'
import type { WorkbookRenderer } from './providers/presentation'
import type { WorkbookUiOptions } from './providers/ui-options'
import {
  WorkbookRuntimeProvider,
  type WorkbookRuntimeProviderProps,
} from './providers/WorkbookRuntimeProvider'
import { WorkbookView } from './shell/WorkbookView'
import './style.css'

export type SpreadsheetProps = WorkbookRuntimeProviderProps

/** Turnkey Vue 3 workbook component backed by the Einfach Rust/WASM engine and UI Core. */
export const Spreadsheet = defineComponent({
  name: 'Spreadsheet',
  inheritAttrs: false,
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
    renderer: {
      type: String as PropType<WorkbookRenderer>,
      default: 'canvas' as WorkbookRenderer,
    },
    cellPaintHooks: {
      type: Object as PropType<CanvasCellPaintHooks | undefined>,
      default: undefined,
    },
    locale: {
      type: String as PropType<UiLocale | undefined>,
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
    loading?: () => unknown
    error?: (props: { readonly message: string }) => unknown
  }>,
  setup(props, { attrs, emit, slots }) {
    return () =>
      h(
        'div',
        mergeProps({ class: 'einfach-spreadsheet' }, attrs),
        [
          h(
            WorkbookRuntimeProvider,
            {
              definition: props.definition,
              initialSnapshot: props.initialSnapshot,
              defaults: props.defaults,
              dateInputOrder: props.dateInputOrder,
              readOnly: props.readOnly,
              allowSheetStructure: props.allowSheetStructure,
              store: props.store,
              workerFactory: props.workerFactory,
              renderer: props.renderer,
              cellPaintHooks: props.cellPaintHooks,
              locale: props.locale,
              ui: props.ui,
              onReady: () => emit('ready'),
              onError: (message: string) => emit('error', message),
              'onUpdate:locale': (locale: UiLocale) => emit('update:locale', locale),
            },
            {
              default: () => h(WorkbookView),
              ...(slots.loading ? { loading: slots.loading } : {}),
              ...(slots.error ? { error: slots.error } : {}),
            },
          ),
        ],
      )
  },
})
