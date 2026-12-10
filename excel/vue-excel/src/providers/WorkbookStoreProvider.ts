import { createStore, type Store } from '@einfach/core'
import { Provider as AtomProvider } from '@einfach/vue'
import {
  createSpreadsheetUi,
  type CanvasCellPaintHooks,
  type RustWorkbookConnection,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, defineComponent, h, type PropType } from 'vue'
import type { UiLocale } from '../i18n/types'
import { provideWorkbookPresentation, type WorkbookRenderer } from './presentation'
import type { WorkbookUiOptions } from './ui-options'

export interface WorkbookStoreProviderProps {
  readonly connection?: RustWorkbookConnection
  readonly store?: Store
  readonly locale?: UiLocale
  readonly renderer?: WorkbookRenderer
  readonly cellPaintHooks?: CanvasCellPaintHooks
  readonly ui?: WorkbookUiOptions
}

/** Supplies an explicitly configured Einfach workbook store to controlled Vue consumers. */
export const WorkbookStoreProvider = defineComponent({
  name: 'WorkbookStoreProvider',
  props: {
    connection: {
      type: Object as PropType<RustWorkbookConnection | undefined>,
      default: undefined,
    },
    store: {
      type: Object as PropType<Store | undefined>,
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
    'update:locale': (_locale: UiLocale) => true,
  },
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
    const runtimeStore = computed<Store>(() => {
      if (props.connection !== undefined) {
        return createSpreadsheetUi({ connection: props.connection, store: props.store }).store
      }
      return props.store ?? ownedStore
    })

    return () => h(AtomProvider, { store: runtimeStore.value }, slots)
  },
})
