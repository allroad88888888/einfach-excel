import { useAtomValue, useSetAtom } from '@einfach/vue'
import { setViewportScrollAtom, viewportMetricsAtom } from '@einfach-excel/spreadsheet-ui-core'
import { watch, type Ref } from 'vue'

/**
 * Bridges native DOM scroll events and commanded UI-core scroll offsets with a one-shot
 * echo guard so compositor scrolling is never rewound while programmatic commands always apply.
 */
export function useGridScrollSync(scrollRef: Ref<HTMLDivElement | null>): (event: Event) => void {
  const viewportMetrics = useAtomValue(viewportMetricsAtom)
  const setViewportScroll = useSetAtom(setViewportScrollAtom)
  let pendingNative: { sheetId?: string; scrollTop: number; scrollLeft: number } | undefined

  watch(
    () => [
      scrollRef.value,
      viewportMetrics.value.sheetId,
      viewportMetrics.value.scrollTop,
      viewportMetrics.value.scrollLeft,
    ] as const,
    ([scroll, sheetId, scrollTop, scrollLeft]) => {
      if (!scroll) return
      const native = pendingNative?.sheetId === sheetId ? pendingNative : undefined
      pendingNative = undefined
      if (native?.scrollTop !== scrollTop) {
        const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
        const next = Math.min(scrollTop, max)
        if (scroll.scrollTop !== next) scroll.scrollTop = next
      }
      if (native?.scrollLeft !== scrollLeft) {
        const max = Math.max(0, scroll.scrollWidth - scroll.clientWidth)
        const next = Math.min(scrollLeft, max)
        if (scroll.scrollLeft !== next) scroll.scrollLeft = next
      }
    },
    { flush: 'post' },
  )

  return (event: Event) => {
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return
    const { scrollLeft, scrollTop } = target
    const current = viewportMetrics.value
    if (scrollTop !== current.scrollTop || scrollLeft !== current.scrollLeft) {
      pendingNative = { sheetId: current.sheetId, scrollTop, scrollLeft }
      setViewportScroll({ scrollTop, scrollLeft })
    }
  }
}
