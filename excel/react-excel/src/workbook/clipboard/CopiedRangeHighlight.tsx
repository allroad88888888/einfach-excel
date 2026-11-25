import { useAtomValue } from '@einfach/react'
import {
  getViewportRangeRectangle,
  systemCopySourceAtom,
  viewportGeometrySizesAtom,
  viewportMetricsAtom,
  type CellRange,
} from '@einfach-excel/spreadsheet-ui-core'
import './copied-range-highlight.css'

/** Shades the part of the copied range painted by this grid surface. */
export function CopiedRangeHighlight({ window }: { readonly window: CellRange }) {
  const { sheetId, ranges } = useAtomValue(systemCopySourceAtom)
  const metrics = useAtomValue(viewportMetricsAtom)
  const sizes = useAtomValue(viewportGeometrySizesAtom)
  if (sheetId !== metrics.sheetId || ranges.length === 0) return null

  const origin = getViewportRangeRectangle(metrics, sizes, window)
  return <>{ranges.map((range, index) => {
    const clipped = {
      rowStart: Math.max(window.rowStart, range.rowStart),
      rowEnd: Math.min(window.rowEnd, range.rowEnd),
      colStart: Math.max(window.colStart, range.colStart),
      colEnd: Math.min(window.colEnd, range.colEnd),
    }
    if (clipped.rowStart > clipped.rowEnd || clipped.colStart > clipped.colEnd) return null
    const { top, left, width, height } = getViewportRangeRectangle(metrics, sizes, clipped)
    if (width <= 0 || height <= 0) return null
    return <div key={index} aria-hidden="true" className="copied-range-highlight"
      style={{ top: top - origin.top, left: left - origin.left, width, height }} />
  })}</>
}
