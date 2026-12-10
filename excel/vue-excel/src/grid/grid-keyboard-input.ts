import type { KeyboardInput, ViewportMetrics } from '@einfach-excel/spreadsheet-ui-core'

function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

function isArrowKey(key: string): boolean {
  return key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight'
}

function visiblePageRowCount(metrics: ViewportMetrics): number {
  return Math.max(1, Math.floor(metrics.viewportHeight / metrics.rowHeight))
}

function visiblePageColCount(metrics: ViewportMetrics): number {
  return Math.max(1, Math.floor(metrics.viewportWidth / metrics.colWidth))
}

/** True for printable text keys that initiate inline cell entry without modifier shortcuts. */
export function isPrintableCellEntry(event: KeyboardEvent): boolean {
  return (
    event.key.length === 1
    && !isImeComposing(event)
    && !event.ctrlKey
    && !event.metaKey
    && !event.altKey
  )
}

/** Normalizes browser keyboard events into UI Core KeyboardInput payloads. */
export function getGridKeyboardInput(
  event: KeyboardEvent,
  metrics: ViewportMetrics,
): KeyboardInput | null {
  if (isImeComposing(event)) return null
  const input: KeyboardInput = {
    key: event.key,
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
  }
  if (event.key === 'F4' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    return input
  }
  if (event.key === 'F9' && !event.ctrlKey && !event.metaKey && !event.altKey) return input
  if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
    return input
  }
  if (
    (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && ['a', 'd', 'r', 'e'].includes(event.key.toLowerCase())
  ) {
    return input
  }
  if (isArrowKey(event.key) || event.key === 'Home' || event.key === 'End') {
    return event.altKey ? null : input
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    return event.ctrlKey || event.metaKey || event.altKey ? null : input
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    if (event.ctrlKey || event.metaKey) return null
    if (event.altKey) return { ...input, pageColDelta: visiblePageColCount(metrics) }
    return { ...input, pageRowDelta: visiblePageRowCount(metrics) }
  }
  if (event.key === 'Escape' || event.key === 'F2' || event.key === 'Backspace' || event.key === 'Delete') {
    return event.ctrlKey || event.metaKey || event.altKey ? null : input
  }
  return isPrintableCellEntry(event) ? input : null
}
