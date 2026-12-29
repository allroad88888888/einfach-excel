import { useAtomValue, useSetAtom } from '@einfach/vue'
import {
  directionalFillFeedbackAtom,
  dragFillHandleAtom,
  editingSessionAtom,
  fillHandleDragAtom,
  hostControlsAtom,
  projectedFreezeAtom,
  projectionCommandReadyAtom,
  projectionSnapshotAtom,
  selectionRegionsAtom,
  selectionSnapshotAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
} from '@einfach-excel/spreadsheet-ui-core'
import { computed, defineComponent, h, onUnmounted, ref, watch, type PropType, type Ref } from 'vue'
import { uiText } from '../i18n/ui-messages'
import { useWorkbookPresentation } from '../providers/presentation'
import { fillHandleGeometry } from './fill-handle-geometry'
import { useGridGutter } from './grid-gutter'
import { gridZoomOf } from './grid-zoom'
import { useGridDragAutoscroll } from './use-grid-drag-autoscroll'
import { workbookCellAtViewportPoint } from './workbook-grid-hit-test'
import './fill-handle.css'

/** Single fill handle overlay spanning normal and frozen panes; pointer capture stays in DOM. */
export const FillHandle = defineComponent({
  name: 'FillHandle',
  props: {
    scrollRef: {
      type: Object as PropType<Ref<HTMLDivElement | null>>,
      required: true,
    },
    focusGrid: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const presentation = useWorkbookPresentation()
    const gutterState = useGridGutter()
    const selection = useAtomValue(selectionSnapshotAtom)
    const regions = useAtomValue(selectionRegionsAtom)
    const metrics = useAtomValue(viewportMetricsAtom)
    const sizes = useAtomValue(viewportGeometrySizesAtom)
    const projectedFreeze = useAtomValue(projectedFreezeAtom)
    const projection = useAtomValue(projectionSnapshotAtom)
    const commandReady = useAtomValue(projectionCommandReadyAtom)
    const editing = useAtomValue(editingSessionAtom)
    const feedback = useAtomValue(directionalFillFeedbackAtom)
    const drag = useAtomValue(fillHandleDragAtom)
    const controls = useAtomValue(hostControlsAtom)
    const command = useSetAtom(dragFillHandleAtom)

    const buttonRef = ref<HTMLButtonElement | null>(null)
    let pointer: { id: number; x: number; y: number; moved: boolean } | null = null

    const effectiveFreeze = computed(() =>
      projectedFreeze.value?.sheetId === metrics.value.sheetId ? projectedFreeze.value : null,
    )
    const enabled = computed(() =>
      !controls.value.readOnly
      && (selection.value.selection.kind === 'cell' || selection.value.selection.kind === 'range')
      && regions.value.length === 1
      && editing.value.source === null
      && !feedback.value.busy
      && commandReady.value
      && projection.value.result?.sheetId === selection.value.selection.sheetId,
    )
    const dragging = computed(() => drag.value !== null)
    const autoscrollEnabled = computed(() => metrics.value.rowCount > 0 && !controls.value.readOnly)

    const update = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
      const scroll = props.scrollRef.value
      if (!scroll) return
      const bounds = scroll.getBoundingClientRect()
      const zoom = gridZoomOf(scroll)
      const { gutter, heading } = gutterState.value
      const m = metrics.value
      const s = sizes.value
      const f = effectiveFreeze.value
      const coord = workbookCellAtViewportPoint({
        clientX: Math.max(
          bounds.left + gutter * zoom + 1,
          Math.min(bounds.left + scroll.clientWidth * zoom - 1, clientX),
        ),
        clientY: Math.max(
          bounds.top + heading * zoom + 1,
          Math.min(bounds.top + scroll.clientHeight * zoom - 1, clientY),
        ),
        bounds,
        zoom,
        scrollTop: scroll.scrollTop,
        scrollLeft: scroll.scrollLeft,
        rowHeaderWidth: gutter,
        columnHeaderHeight: heading,
        rowCount: m.rowCount,
        colCount: m.colCount,
        rowHeight: m.rowHeight,
        colWidth: m.colWidth,
        rowHeights: s.rowHeightsBySheet[m.sheetId ?? ''],
        colWidths: s.colWidthsBySheet[m.sheetId ?? ''],
        frozenHeight: f?.height,
        frozenWidth: f?.width,
      })
      if (coord) void command({ type: 'move', coord })
    }

    const autoscroll = useGridDragAutoscroll({
      enabled: autoscrollEnabled,
      scrollRef: props.scrollRef,
      onStep: update,
    })

    const stop = () => {
      autoscroll.stop()
      const id = pointer?.id
      pointer = null
      const button = buttonRef.value
      if (id !== undefined && button) {
        try {
          if (typeof button.hasPointerCapture !== 'function' || button.hasPointerCapture(id)) {
            button.releasePointerCapture?.(id)
          }
        } catch {
          // Capture may already have been released.
        }
      }
    }

    watch(
      dragging,
      (active, _prev, onCleanup) => {
        if (!active) {
          stop()
          void command({ type: 'cancel' })
          return
        }
        const win = buttonRef.value?.ownerDocument.defaultView
          ?? (typeof window !== 'undefined' ? window : null)
        if (!win) return
        const onKey = (event: KeyboardEvent) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            void command({ type: 'cancel' })
          } else if (event.key === 'Control' || event.key === 'Meta') {
            void command({ type: 'copy', copy: event.ctrlKey || event.metaKey })
          }
        }
        const onBlur = () => {
          void command({ type: 'cancel' })
        }
        win.addEventListener('keydown', onKey, true)
        win.addEventListener('keyup', onKey, true)
        win.addEventListener('blur', onBlur)
        onCleanup(() => {
          win.removeEventListener('keydown', onKey, true)
          win.removeEventListener('keyup', onKey, true)
          win.removeEventListener('blur', onBlur)
        })
      },
      { flush: 'post' },
    )

    watch(
      () => controls.value.readOnly,
      (readOnly) => {
        if (!readOnly) return
        stop()
        void command({ type: 'cancel' })
      },
    )

    onUnmounted(() => {
      stop()
      void command({ type: 'cancel' })
    })

    const finish = (event: PointerEvent, cancel = false) => {
      event.stopPropagation()
      if (pointer?.id !== event.pointerId) return
      if (!cancel && drag.value?.direction) update(event)
      stop()
      void command(
        cancel ? { type: 'cancel' } : { type: 'finish', copy: event.ctrlKey || event.metaKey },
      )
      props.focusGrid()
    }

    return () => {
      const currentDrag = drag.value
      const isEnabled = enabled.value
      if (controls.value.readOnly || (!isEnabled && currentDrag === null)) return null

      const locale = presentation.locale.value
      const { gutter, heading } = gutterState.value
      const m = metrics.value
      const s = sizes.value
      const f = effectiveFreeze.value
      const corner = fillHandleGeometry(selection.value.range, m, s, f)
      const preview = currentDrag ? fillHandleGeometry(currentDrag.range, m, s, f) : null

      return h(
        'div',
        {
          class: 'fill-handle-viewport',
          style: {
            width: `${Math.max(0, m.viewportWidth) + gutter}px`,
            height: `${Math.max(0, m.viewportHeight) + heading}px`,
          },
        },
        [
          preview && currentDrag?.direction
            ? h('div', {
                class: 'fill-handle-preview',
                'data-testid': 'fill-preview',
                style: {
                  left: `${preview.left + gutter}px`,
                  top: `${preview.top + heading}px`,
                  width: `${preview.width}px`,
                  height: `${preview.height}px`,
                },
              })
            : null,
          h('button', {
            ref: buttonRef,
            type: 'button',
            'aria-label': uiText(locale, 'dragToFill'),
            tabindex: -1,
            disabled: !isEnabled && !currentDrag,
            title: uiText(locale, 'dragToFillTitle'),
            class: 'fill-handle',
            'data-mode': currentDrag?.copy ? 'copy' : 'auto',
            style: {
              left: `${gutter + corner.cornerX - 6}px`,
              top: `${heading + corner.cornerY - 6}px`,
              visibility: corner.cornerVisible ? 'visible' : 'hidden',
            },
            onDblclick: (event: MouseEvent) => {
              event.preventDefault()
              event.stopPropagation()
              if (!enabled.value) return
              stop()
              void command({ type: 'extend-down', copy: event.ctrlKey || event.metaKey })
              props.focusGrid()
            },
            onPointerdown: (event: PointerEvent) => {
              event.stopPropagation()
              if (!enabled.value || event.button !== 0 || event.isPrimary === false) return
              event.preventDefault()
              pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
              const target = event.currentTarget
              if (target instanceof HTMLElement) {
                try {
                  target.setPointerCapture?.(event.pointerId)
                } catch {
                  // Synthetic events in jsdom may not support pointer capture.
                }
              }
              void command({ type: 'start', copy: event.ctrlKey || event.metaKey })
            },
            onPointermove: (event: PointerEvent) => {
              event.stopPropagation()
              if (pointer?.id !== event.pointerId) return
              // Ignore micro-jitter so resting at the viewport edge does not trigger autoscroll.
              const movedDistance = Math.hypot(
                event.clientX - pointer.x,
                event.clientY - pointer.y,
              )
              if (!pointer.moved && movedDistance < 3) return
              pointer.moved = true
              update(event)
              void command({ type: 'copy', copy: event.ctrlKey || event.metaKey })
              autoscroll.start(event)
            },
            onPointerup: (event: PointerEvent) => finish(event),
            onPointercancel: (event: PointerEvent) => finish(event, true),
            onLostpointercapture: () => {
              if (pointer !== null) {
                stop()
                void command({ type: 'cancel' })
              }
            },
          }),
        ],
      )
    }
  },
})
