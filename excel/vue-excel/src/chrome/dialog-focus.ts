import { eventTargetElement } from '../dom/shadow-dom'

/** Cycles keyboard Tab focus within a modal dialog element. */
export function cycleDialogFocus(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const dialog = event.currentTarget
  if (!(dialog instanceof HTMLElement)) return
  const controls = dialog.querySelectorAll<HTMLElement>(
    'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), '
      + 'select:not(:disabled), textarea:not(:disabled), a[href]:not([tabindex="-1"])',
  )
  const first = controls[0]
  const last = controls[controls.length - 1]
  const target = eventTargetElement(event)
  if (event.shiftKey ? target !== first : target !== last) return
  event.preventDefault()
  ;(event.shiftKey ? last : first)?.focus()
}
