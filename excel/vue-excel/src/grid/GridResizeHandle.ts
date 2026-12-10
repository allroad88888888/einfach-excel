import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  activeWorkbookSheetAtom,
  editingSessionAtom,
  getViewportColumnWidth,
  getViewportRowHeight,
  hostControlsAtom,
  projectionSnapshotAtom,
  resizeDragAtom,
  runResizeDragAtom,
  selectionSizePanelAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, defineComponent, h, ref, watch, type PropType } from 'vue'
import { addRootEventListener } from '../dom/shadow-dom'
import { formatResizeHandleLabel, formatResizeHandleTitle } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { gridZoomOf } from './grid-zoom'
import { readAutoFitLayout } from './read-auto-fit-layout'
import './grid-resize.css'

/** Handles pointer/keyboard row & column resizing via shared UI Core resize drag atoms. */
export const GridResizeHandle = defineComponent({
  name: 'GridResizeHandle',
  props: {
    axis: { type: String as PropType<'row' | 'column'>, required: true },
    index: { type: Number, required: true },
    label: { type: String, required: true },
    focusGrid: { type: Function as PropType<() => void>, required: true },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const sheet = useAtomValue(activeWorkbookSheetAtom)
    const drag = useAtomValue(resizeDragAtom)
    const run = useSetAtom(runResizeDragAtom)
    const projection = useAtomValue(projectionSnapshotAtom)
    const editingSession = useAtomValue(editingSessionAtom)
    const controls = useAtomValue(hostControlsAtom)
    const panel = useAtomValue(selectionSizePanelAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)
    const handleRef = ref<HTMLSpanElement | null>(null)

    const activePointerId = computed<number | undefined>(() => {
      const current = drag.value
      if (
        current !== null
        && current.sheetId === sheet.value?.id
        && current.axis === props.axis
        && current.index === props.index
      ) {
        return current.pointerId
      }
      return undefined
    })

    watch(
      activePointerId,
      (pointerId, _prev, onCleanup) => {
        if (pointerId === undefined) return
        const el = handleRef.value
        const cancel = () => {
          void run({ phase: 'cancel', pointerId })
          if (el?.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId)
        }
        const stopKey = el
          ? addRootEventListener(el, 'keydown', (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              cancel()
              props.focusGrid()
            })
          : undefined
        const view = el?.ownerDocument.defaultView
        view?.addEventListener('blur', cancel)
        onCleanup(() => {
          stopKey?.()
          view?.removeEventListener('blur', cancel)
          void run({ phase: 'cancel', pointerId })
        })
      },
      { flush: 'post' },
    )

    return () => {
      const locale = presentation.locale.value
      const currentDrag = drag.value
      const active = currentDrag !== null
        && currentDrag.sheetId === sheet.value?.id
        && currentDrag.axis === props.axis
        && currentDrag.index === props.index
      const disabled = controls.value.readOnly
        || editingSession.value.source !== null
        || panel.value.busy
        || Boolean(panel.value.target)
        || projection.value.status !== 'ready'
      const sheetId = sheet.value?.id ?? ''
      const pixels = active && currentDrag
        ? currentDrag.pixels
        : props.axis === 'row'
          ? getViewportRowHeight(sizes.value, sheetId, props.index, metrics.value.rowHeight)
          : getViewportColumnWidth(sizes.value, sheetId, props.index, metrics.value.colWidth)

      const autoFit = (element: HTMLSpanElement) => {
        if (disabled) return
        const layout = readAutoFitLayout(element)
        if (layout) {
          void Promise.resolve(run({ phase: 'auto-fit', axis: props.axis, index: props.index, layout }))
            .then(() => props.focusGrid())
        }
      }

      return h('span', {
        ref: handleRef,
        class: `grid-resize-handle grid-resize-${props.axis}`,
        role: 'separator',
        tabindex: disabled ? -1 : 0,
        'aria-label': formatResizeHandleLabel(locale, props.axis, props.label),
        'aria-orientation': props.axis === 'row' ? 'horizontal' : 'vertical',
        'aria-valuemin': props.axis === 'row' ? 16 : 40,
        'aria-valuemax': props.axis === 'row' ? 512 : 1024,
        'aria-valuenow': pixels,
        'aria-disabled': disabled,
        title: formatResizeHandleTitle(locale, props.axis),
        onPointerdown: (event: PointerEvent) => {
          event.preventDefault()
          event.stopPropagation()
          if (disabled || event.button !== 0 || event.isPrimary === false) return
          const target = event.currentTarget as HTMLSpanElement
          const started = run({
            phase: 'start',
            axis: props.axis,
            index: props.index,
            pointerId: event.pointerId,
            position: (props.axis === 'row' ? event.clientY : event.clientX) / gridZoomOf(target),
          })
          if (started === true) {
            target.focus({ preventScroll: true })
            try {
              target.setPointerCapture(event.pointerId)
            } catch {
              // Capture may not be available in synthetic environments.
            }
          }
        },
        onPointermove: (event: PointerEvent) => {
          event.stopPropagation()
          const target = event.currentTarget as HTMLSpanElement
          void run({
            phase: 'move',
            pointerId: event.pointerId,
            position: (props.axis === 'row' ? event.clientY : event.clientX) / gridZoomOf(target),
          })
        },
        onPointerup: (event: PointerEvent) => {
          event.stopPropagation()
          const target = event.currentTarget as HTMLSpanElement
          void run({ phase: 'commit', pointerId: event.pointerId })
          if (target.hasPointerCapture?.(event.pointerId)) {
            target.releasePointerCapture(event.pointerId)
          }
        },
        onPointercancel: (event: PointerEvent) => {
          void run({ phase: 'cancel', pointerId: event.pointerId })
        },
        onLostpointercapture: (event: PointerEvent) => {
          void run({ phase: 'cancel', pointerId: event.pointerId })
        },
        onClick: (event: MouseEvent) => event.stopPropagation(),
        onDblclick: (event: MouseEvent) => {
          event.preventDefault()
          event.stopPropagation()
          autoFit(event.currentTarget as HTMLSpanElement)
        },
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            autoFit(event.currentTarget as HTMLSpanElement)
            return
          }
          const keys = props.axis === 'row' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
          const direction = keys.indexOf(event.key)
          if (direction < 0 || disabled) return
          event.preventDefault()
          event.stopPropagation()
          if (run({ phase: 'start', axis: props.axis, index: props.index, pointerId: -1, position: 0 }) !== true) {
            return
          }
          void run({ phase: 'move', pointerId: -1, position: direction === 0 ? -10 : 10 })
          void run({ phase: 'commit', pointerId: -1 })
        },
      })
    }
  },
})
