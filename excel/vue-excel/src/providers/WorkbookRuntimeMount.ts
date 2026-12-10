import type { Store } from '@einfach/core'
import { useAtomValue, useStore } from '@einfach/vue'
import {
  configureHostControlsAtom,
  disposeRustWorkbookRuntimeAtom,
  spreadsheetRuntimeAtom,
  startRustWorkbookRuntimeAtom,
  type DateInputOrder,
  type HostControls,
  type RustWorkbookDefinition,
  type SheetDefaults,
} from '@einfach-excel/spreadsheet-ui-core'
import type { WorkerLike } from '@einfach-excel/spreadsheet-ui-core/rust-worker'
import {
  defineComponent,
  h,
  onMounted,
  onUnmounted,
  ref,
  toRaw,
  watch,
  type PropType,
  type SlotsType,
} from 'vue'
import { translateWorkbookFeedback } from '../i18n/feedback'
import { uiText } from '../i18n/ui-messages'
import { createDefaultWorkbookWorker } from '../worker/create-workbook-worker'
import { useWorkbookPresentation } from './presentation'

const activeRuntimeOwners = new WeakMap<Store, symbol>()

function unwrapReactive<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  const raw = toRaw(value)
  if (raw === null || typeof raw !== 'object') return raw
  if (seen.has(raw)) return seen.get(raw) as T
  if (Array.isArray(raw)) {
    const copy: unknown[] = []
    seen.set(raw, copy)
    for (let i = 0; i < raw.length; i += 1) copy[i] = unwrapReactive(raw[i], seen)
    return copy as T
  }
  const proto = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return raw
  const copy: Record<string, unknown> = {}
  seen.set(raw, copy)
  for (const [key, entry] of Object.entries(raw)) {
    copy[key] = unwrapReactive(entry, seen)
  }
  return copy as T
}

/** Internal client-only lifecycle mount that owns starting and disposing the Rust Worker. */
export const WorkbookRuntimeMount = defineComponent({
  name: 'WorkbookRuntimeMount',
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
    workerFactory: {
      type: Function as PropType<(() => WorkerLike) | undefined>,
      default: undefined,
    },
    runtimeStore: {
      type: Object as PropType<Store>,
      required: true,
    },
  },
  emits: {
    ready: () => true,
    error: (_message: string) => true,
  },
  slots: Object as SlotsType<{
    default?: () => unknown
    loading?: () => unknown
    error?: (props: { readonly message: string }) => unknown
  }>,
  setup(props, { emit, slots }) {
    const presentation = useWorkbookPresentation()
    const runtimeState = useAtomValue(spreadsheetRuntimeAtom)
    const fallbackStore = useStore()
    const mounted = ref(false)
    let hasConsumedInitialSnapshot = false
    let activeCleanup: (() => void) | null = null

    const currentStore = (): Store => toRaw(props.runtimeStore ?? fallbackStore)

    const syncHostControls = (store: Store) => {
      // Never write fallback defaults when control props are omitted; host-owned controls persist.
      const patch: Partial<HostControls> = {
        ...(props.readOnly === undefined ? {} : { readOnly: props.readOnly }),
        ...(props.allowSheetStructure === undefined
          ? {}
          : { allowSheetStructure: props.allowSheetStructure }),
        ...(props.dateInputOrder === undefined ? {} : { dateInputOrder: props.dateInputOrder }),
      }
      if (Object.keys(patch).length > 0) void store.setter(configureHostControlsAtom, patch)
    }

    const stopCurrentRuntime = () => {
      activeCleanup?.()
      activeCleanup = null
    }

    const startRuntime = () => {
      stopCurrentRuntime()
      const store = currentStore()
      syncHostControls(store)
      const snapshot = !hasConsumedInitialSnapshot ? props.initialSnapshot : undefined
      hasConsumedInitialSnapshot = true
      const ownerToken = Symbol('workbook-runtime-owner')
      activeRuntimeOwners.set(store, ownerToken)
      void store.setter(startRustWorkbookRuntimeAtom, {
        definition: unwrapReactive(props.definition),
        defaults: unwrapReactive(props.defaults),
        workerFactory: props.workerFactory ?? createDefaultWorkbookWorker,
        ...(snapshot === undefined ? {} : { snapshot }),
      })
      activeCleanup = () => {
        if (activeRuntimeOwners.get(store) === ownerToken) {
          activeRuntimeOwners.delete(store)
          store.setter(disposeRustWorkbookRuntimeAtom)
        }
      }
    }

    onMounted(() => {
      mounted.value = true
      startRuntime()
    })

    onUnmounted(() => {
      stopCurrentRuntime()
    })

    watch(
      () => [
        props.readOnly,
        props.allowSheetStructure,
        props.dateInputOrder,
        currentStore(),
      ] as const,
      ([, , , store]) => {
        if (!mounted.value) return
        syncHostControls(store)
      },
      { flush: 'post' },
    )

    watch(
      () => [
        props.definition,
        props.workerFactory ?? createDefaultWorkbookWorker,
        currentStore(),
      ] as const,
      () => {
        if (!mounted.value) return
        startRuntime()
      },
      { flush: 'post' },
    )

    let lastEmitted: string | null = null
    watch(
      [mounted, runtimeState],
      ([isMounted, state]) => {
        if (!isMounted) return
        if (state.status === 'ready') {
          if (lastEmitted !== 'ready') {
            lastEmitted = 'ready'
            emit('ready')
          }
        } else if (state.status === 'error') {
          const key = `error:${state.message}`
          if (lastEmitted !== key) {
            lastEmitted = key
            emit('error', state.message)
          }
        } else {
          lastEmitted = null
        }
      },
      { flush: 'sync' },
    )

    return () => {
      const locale = presentation.locale.value
      if (!mounted.value || runtimeState.value.status === 'loading') {
        return slots.loading
          ? slots.loading()
          : h('div', { role: 'status' }, uiText(locale, 'loadingWorkbook'))
      }
      if (runtimeState.value.status === 'error') {
        const message = translateWorkbookFeedback(locale, runtimeState.value.message)
        return slots.error
          ? slots.error({ message })
          : h('section', { role: 'alert' }, [
              h('h1', uiText(locale, 'workbookFailedToOpen')),
              h('p', message),
            ])
      }
      return slots.default?.()
    }
  },
})
