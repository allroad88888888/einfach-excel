import { afterEach, expect, test, vi } from 'vitest'
import { createLayout } from '../src/layout'
import { paintCell } from '../src/paint-cell'
import { paintText } from '../src/text'
import { defaultTheme } from '../src/types'
import { fixture } from './fixture'

afterEach(() => vi.unstubAllGlobals())
test.each(['plain', 'rich'])('%s text in a 20px row can paint up to the cell edges', kind => {
  const { context } = fixture()
  const bounds = { x: 0, y: 20, width: 80, height: 20 }
  const cell = { row: 1, col: 0, displayValue: '21', format: { fontSize: 12 },
    richText: kind === 'rich' ? [{ text: '21', format: {} }] : undefined }
  paintText(context as unknown as CanvasRenderingContext2D, bounds, cell, '21', defaultTheme, false)
  expect(context.rect.mock.calls).toEqual([[7, 20, 66, 20]])
  expect(context.fillText).toHaveBeenCalledWith('21', expect.any(Number), expect.any(Number))
})

test('clearing explicit borders restores gridlines without adding top or left grid edges', () => {
  const { context } = fixture()
  const none = { style: 'none' as const }
  const item = createLayout({ window: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
    cells: [{ row: 0, col: 0, displayValue: '', format: {
      borders: { top: none, right: none, bottom: none, left: none },
    } }] }).items[0]
  paintCell(context as unknown as CanvasRenderingContext2D, { item, appearance: {
    hovered: false, selected: false, edges: 0, reference: false, showFormulas: false,
  } }, defaultTheme)
  expect(context.stroke).toHaveBeenCalledTimes(2)
  expect(context.moveTo).toHaveBeenCalledWith(119.5, 0)
  expect(context.moveTo).toHaveBeenCalledWith(0, 27.5)
})
