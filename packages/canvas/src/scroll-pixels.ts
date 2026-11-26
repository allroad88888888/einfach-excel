import type { PaintCell, Rect } from './paint.js'

/** Copy the overlap at exact device-pixel offsets and identify areas that need repainting. */
export function scrollPixels(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement,
  previous: Rect, next: Rect, ratio: number, cells: ReadonlySet<PaintCell>,
): { damage: Rect[]; pixels: number } | undefined {
  const dx = (previous.x - next.x) * ratio, dy = (previous.y - next.y) * ratio
  if (previous.width !== next.width || previous.height !== next.height
    || ![dx, dy, next.width * ratio, next.height * ratio].every(Number.isInteger)) return undefined
  const left = Math.max(previous.x, next.x), top = Math.max(previous.y, next.y)
  const right = Math.min(previous.x + previous.width, next.x + next.width)
  const bottom = Math.min(previous.y + previous.height, next.y + next.height)
  if (right <= left || bottom <= top) return undefined
  const width = (right - left) * ratio, height = (bottom - top) * ratio
  context.save()
  try {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.beginPath()
    context.rect((left - next.x) * ratio, (top - next.y) * ratio, width, height)
    context.clip()
    // Copy replaces transparent pixels too; the clip protects pixels outside the overlap.
    context.globalCompositeOperation = 'copy'
    context.imageSmoothingEnabled = false
    context.drawImage(canvas,
      (left - previous.x) * ratio, (top - previous.y) * ratio, width, height,
      (left - next.x) * ratio, (top - next.y) * ratio, width, height)
  } finally { context.restore() }
  const damage: Rect[] = []
  if (top > next.y) damage.push({ x: next.x, y: next.y, width: next.width, height: top - next.y })
  if (bottom < next.y + next.height) damage.push({ x: next.x, y: bottom,
    width: next.width, height: next.y + next.height - bottom })
  if (left > next.x) damage.push({ x: next.x, y: top, width: left - next.x, height: bottom - top })
  if (right < next.x + next.width) damage.push({ x: right, y: top,
    width: next.x + next.width - right, height: bottom - top })
  // A glyph clipped by the old bitmap edge can rasterize differently once fully visible.
  // The reverse also applies at the new edge. Repaint cells cut by either moving edge.
  for (const { bounds } of cells) {
    const xEnd = bounds.x + bounds.width, yEnd = bounds.y + bounds.height
    if (bounds.x >= right || xEnd <= left || bounds.y >= bottom || yEnd <= top) continue
    if ((dx !== 0 && (bounds.x < left || xEnd > right))
      || (dy !== 0 && (bounds.y < top || yEnd > bottom))) {
      // A partial backing pixel must be cleared and painted with all its contributors.
      const x = Math.floor((bounds.x - next.x) * ratio), y = Math.floor((bounds.y - next.y) * ratio)
      damage.push({ x: next.x + x / ratio, y: next.y + y / ratio,
        width: (Math.ceil((xEnd - next.x) * ratio) - x) / ratio,
        height: (Math.ceil((yEnd - next.y) * ratio) - y) / ratio })
    }
  }
  return { damage, pixels: width * height }
}
