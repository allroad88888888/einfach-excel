import type { CanvasCellPaintHooks } from '@einfach-excel/spreadsheet-ui-core'
import { computed, inject, provide, ref, type ComputedRef, type InjectionKey } from 'vue'
import { isUiLocale, type UiLocale } from '../i18n/types'
import { provideWorkbookUiOptions, type WorkbookUiOptions } from './ui-options'

export type WorkbookRenderer = 'canvas' | 'dom'

export interface WorkbookPresentationOptions {
  readonly locale?: UiLocale
  readonly renderer?: WorkbookRenderer
  readonly cellPaintHooks?: CanvasCellPaintHooks
  readonly ui?: WorkbookUiOptions
}

export interface WorkbookPresentationState {
  readonly locale: ComputedRef<UiLocale>
  readonly controlledLocale: ComputedRef<boolean>
  readonly renderer: ComputedRef<WorkbookRenderer>
  readonly cellPaintHooks: ComputedRef<CanvasCellPaintHooks | undefined>
  setLocale(next: UiLocale): void
}

export const WorkbookPresentationKey: InjectionKey<WorkbookPresentationState> =
  Symbol('einfach-workbook-presentation')

const DEFAULT_PRESENTATION: WorkbookPresentationState = {
  locale: computed<UiLocale>(() => 'en'),
  controlledLocale: computed<boolean>(() => false),
  renderer: computed<WorkbookRenderer>(() => 'canvas'),
  cellPaintHooks: computed<CanvasCellPaintHooks | undefined>(() => undefined),
  setLocale: () => undefined,
}

export function provideWorkbookPresentation(
  getter: () => WorkbookPresentationOptions,
  onUpdateLocale?: (locale: UiLocale) => void,
): WorkbookPresentationState {
  const internalLocale = ref<UiLocale>('en')
  const locale = computed<UiLocale>(() => {
    const external = getter().locale
    return isUiLocale(external) ? external : internalLocale.value
  })
  const controlledLocale = computed<boolean>(() => isUiLocale(getter().locale))
  const renderer = computed<WorkbookRenderer>(() => getter().renderer ?? 'canvas')
  const cellPaintHooks = computed<CanvasCellPaintHooks | undefined>(() => getter().cellPaintHooks)

  const state: WorkbookPresentationState = {
    locale,
    controlledLocale,
    renderer,
    cellPaintHooks,
    setLocale(next: UiLocale) {
      if (!isUiLocale(next)) return
      internalLocale.value = next
      onUpdateLocale?.(next)
    },
  }
  provide(WorkbookPresentationKey, state)
  provideWorkbookUiOptions(() => getter().ui)
  return state
}

export function useWorkbookPresentation(): WorkbookPresentationState {
  return inject(WorkbookPresentationKey, DEFAULT_PRESENTATION)
}
