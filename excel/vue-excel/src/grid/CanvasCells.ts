import type { Store } from '@einfach/core'
import { defaultStore, injectStoreRef, useAtomValue } from '@einfach/vue'
import { createCanvasCells, type CanvasCellsInput } from '@einfach-excel/canvas-cells'
import {
  viewportShowGridlinesAtom,
  type CellRange,
  type DisplayCell,
} from '@einfach-excel/spreadsheet-ui-core'
import {
  computed,
  defineComponent,
  h,
  ref,
  toRaw,
  toValue,
  watch,
  type PropType,
} from 'vue'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { bindCanvasViewport } from './canvas-viewport'

/** Vue host for the bundled canvas-cells renderer; canvas-cells owns cell lifetimes. */
export const CanvasCells = defineComponent({
  name: 'CanvasCells',
  props: {
    window: { type: Object as PropType<CellRange>, required: true },
    cells: { type: Array as PropType<readonly DisplayCell[]>, required: true },
    mergedRanges: { type: Array as PropType<readonly CellRange[] | undefined>, default: undefined },
    mergeAnchors: { type: Array as PropType<readonly DisplayCell[] | undefined>, default: undefined },
    selected: { type: Object as PropType<CellRange | undefined>, default: undefined },
    rowHeights: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
    columnWidths: { type: Array as PropType<readonly number[] | undefined>, default: undefined },
    interactive: { type: Boolean, default: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const injectedStore = injectStoreRef()
    const activeStore = computed<Store>(() => (
      injectedStore ? toRaw(toValue(injectedStore)) : defaultStore
    ))
    const showGridlines = useAtomValue(viewportShowGridlinesAtom)
    const canvasRef = ref<HTMLCanvasElement | null>(null)
    let renderer: ReturnType<typeof createCanvasCells> | undefined
    let viewport: ReturnType<typeof bindCanvasViewport> | undefined

    const currentInput = (): CanvasCellsInput => ({
      window: props.window,
      cells: props.cells,
      mergedRanges: props.mergedRanges,
      mergeAnchors: props.mergeAnchors,
      selected: props.selected,
      rowHeights: props.rowHeights,
      columnWidths: props.columnWidths,
      interactive: props.interactive,
    })

    watch(
      [canvasRef, activeStore, showGridlines, presentation.cellPaintHooks],
      ([element, store, gridlines, paintHooks], _prev, onCleanup) => {
        if (!element) return
        const style = getComputedStyle(element)
        const color = (name: string, fallback: string) =>
          style.getPropertyValue(name).trim() || fallback
        const view = createCanvasCells(element, currentInput(), {
          store,
          paintHooks,
          viewport: { x: 0, y: 0, width: 1, height: 1 },
          theme: {
            background: color('--surface', '#ffffff'),
            foreground: color('--text', '#252b37'),
            gridline: gridlines ? color('--gridline', '#dce1e8') : 'transparent',
            selection: color('--primary', '#315cda'),
          },
          onFrame: (stats) => {
            element.dataset.paintedCells = String(stats.cells)
            element.dataset.reusedPixels = String(stats.reusedPixels ?? 0)
          },
        })
        renderer = view
        viewport = bindCanvasViewport(element, view)
        onCleanup(() => {
          viewport?.dispose()
          viewport = undefined
          renderer = undefined
          view.dispose()
        })
      },
      { flush: 'post' },
    )

    watch(
      () => [
        props.window,
        props.cells,
        props.mergedRanges,
        props.mergeAnchors,
        props.selected,
        props.rowHeights,
        props.columnWidths,
        props.interactive,
      ],
      () => {
        if (!renderer) return
        renderer.update(currentInput())
        viewport?.sync()
      },
      { flush: 'post' },
    )

    return () =>
      h('canvas', {
        ref: canvasRef,
        role: 'img',
        'aria-label': uiText(presentation.locale.value, 'canvasCells'),
        style: { display: 'block', touchAction: 'none' },
      })
  },
})
