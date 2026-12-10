import { configureNativeFilterAtom, type CellCoord } from '@einfach-excel/spreadsheet-ui-core'
import type { Store } from '@einfach/core'
import type { CellPaintModel } from './types'

function scrollEventTargets(canvas: HTMLCanvasElement): EventTarget[] {
  const list: EventTarget[] = []
  const add = (target: EventTarget | null | undefined) => {
    if (target && typeof target.addEventListener === 'function' && !list.includes(target)) {
      list.push(target)
    }
  }
  let current: Node | null = canvas
  while (current) {
    const root = typeof current.getRootNode === 'function' ? current.getRootNode() : null
    add(root)
    if (root && typeof root === 'object' && 'host' in root && root.host) {
      current = root.host as Node
    } else {
      break
    }
  }
  add(canvas.ownerDocument)
  return list
}

/** Canvas hover and filter targets; workbook selection/editing stays with its existing host. */
export function bindEvents(canvas: HTMLCanvasElement, store: Store, options: {
  hit: (x: number, y: number) => CellCoord | null
  model: (coord: CellCoord) => CellPaintModel | undefined
  point: (x: number, y: number) => { x: number; y: number }
  hover: (coord: CellCoord | null) => void
}) {
  let lastPointer: { clientX: number; clientY: number } | null = null
  const seenMoves = new WeakSet<Event>()

  function elementAt(clientX: number, clientY: number): Element | null {
    const root = canvas.getRootNode?.() as Document | ShadowRoot | undefined
    return typeof root?.elementFromPoint === 'function'
      ? root.elementFromPoint(clientX, clientY)
      : canvas.ownerDocument.elementFromPoint(clientX, clientY)
  }
  function move(native: Event) {
    if (seenMoves.has(native)) return
    seenMoves.add(native)
    const event = native as PointerEvent
    if (event.isPrimary === false || event.pointerType === 'touch') return
    const over = elementAt(event.clientX, event.clientY) === canvas
    lastPointer = over ? { clientX: event.clientX, clientY: event.clientY } : null
    options.hover(over ? options.hit(event.clientX, event.clientY) : null)
  }
  function refreshHover() {
    if (!lastPointer) return
    const over = elementAt(lastPointer.clientX, lastPointer.clientY) === canvas
    options.hover(over ? options.hit(lastPointer.clientX, lastPointer.clientY) : null)
  }
  function leave() {
    lastPointer = null
    options.hover(null)
  }
  function filterAt(event: MouseEvent) {
    const coord = options.hit(event.clientX, event.clientY)
    const model = coord && options.model(coord)
    if (!model?.appearance.filter) return undefined
    const { x, y } = options.point(event.clientX, event.clientY)
    const b = model.item.bounds
    return x >= b.x + b.width - 22 && y >= b.y + b.height / 2 - 10
      && y <= b.y + b.height / 2 + 10 ? model : undefined
  }
  function down(event: PointerEvent) {
    if (filterAt(event)) { event.stopPropagation(); event.preventDefault() }
  }
  function click(event: MouseEvent) {
    const model = filterAt(event)
    if (!model) return
    event.stopPropagation()
    if (event.type === 'dblclick' || model.appearance.filter?.disabled) return
    const table = model.appearance.filter?.table
    void store.setter(configureNativeFilterAtom, { type: 'open-column',
      col: model.item.range.colStart, ...(table ? { table } : {}) })
  }
  const rootTargets = scrollEventTargets(canvas)
  for (const target of rootTargets) {
    target.addEventListener('pointermove', move)
    target.addEventListener('scroll', refreshHover, true)
  }
  canvas.addEventListener('pointerleave', leave)
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('click', click)
  canvas.addEventListener('dblclick', click)
  return () => {
    for (const target of rootTargets) {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('scroll', refreshHover, true)
    }
    canvas.removeEventListener('pointerleave', leave)
    canvas.removeEventListener('pointerdown', down)
    canvas.removeEventListener('click', click)
    canvas.removeEventListener('dblclick', click)
  }
}
