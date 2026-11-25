import { expect, test } from '@playwright/test'
import { select, copy, paste } from '../support/clipboard'
import { cell, drag, nameBox } from '../multi-range-selection/pointer'
import { showRibbonItem } from '../support/ribbon'

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/e2e/fixtures/plain-sales-orders/')
  await expect(page.locator('td[data-cell="1:0"]')).toHaveText('SO-10001')
})

test('copy shades the source until an outside click or Escape', async ({ page }) => {
  const source = await select(page, 'A2:B3', '1:0')
  const highlight = page.locator('.copied-range-highlight')
  await expect(highlight).toHaveCount(0)
  await copy(page)
  await expect(highlight).toBeVisible()
  await expect(highlight).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  const first = (await source.boundingBox())!
  const last = (await page.locator('td[data-cell="2:1"]').boundingBox())!
  const sourceBox = {
    x: first.x, y: first.y, width: last.x + last.width - first.x,
    height: last.y + last.height - first.y,
  }
  expect(await highlight.boundingBox()).toEqual(sourceBox)

  await source.click()
  expect(await highlight.boundingBox()).toEqual(sourceBox)
  const target = page.locator('td[data-cell="4:0"]')
  await target.click()
  await expect(highlight).toHaveCount(0)
  await paste(page)
  await expect(target).toHaveText('SO-10001')

  const grid = page.locator('[data-workbook-grid]')
  await grid.press('ControlOrMeta+c')
  await expect(highlight).toBeVisible()
  await page.getByRole('textbox', { name: 'Name box' }).click()
  await expect(highlight).toHaveCount(0)

  await grid.press('ControlOrMeta+c')
  await expect(highlight).toBeVisible()
  await grid.press('Escape')
  await expect(highlight).toHaveCount(0)
})

for (const clickSource of [false, true]) {
  test(`pending copy tests the new source on a click ${clickSource ? 'inside' : 'outside'} it`, async ({ page }) => {
    const grid = page.locator('[data-workbook-grid]')
    const highlight = page.locator('.copied-range-highlight')
    await cell(page, 1, 0).click()
    await grid.press('ControlOrMeta+c')
    await expect(highlight).toBeVisible()
    await grid.press('ArrowRight')
    await grid.press('Shift+ArrowDown')
    await expect(nameBox(page)).toHaveValue('B2:B3')

    const gate = await page.evaluateHandle(() => {
      let release!: () => void
      const paused = new Promise<void>(resolve => { release = resolve })
      const write = navigator.clipboard.write.bind(navigator.clipboard)
      const started = new Promise<void>(resolve => {
        navigator.clipboard.write = async items => {
          await write(items)
          resolve()
          await paused
        }
      })
      return { started, release }
    })
    await grid.press('ControlOrMeta+c')
    await gate.evaluate(write => write.started)
    await cell(page, 1, clickSource ? 1 : 0).click()
    await gate.evaluate(write => write.release())
    await expect(page.getByLabel('Clipboard status')).toHaveText('Copied 2 × 1 cells.')
    if (clickSource) {
      await expect(highlight).toBeVisible()
      const first = (await cell(page, 1, 1).boundingBox())!
      const last = (await cell(page, 2, 1).boundingBox())!
      const height = last.y + last.height - first.y
      expect(await highlight.boundingBox()).toEqual({ ...first, height })
    } else {
      await expect(highlight).toHaveCount(0)
    }
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Acme Co.\nNorthwind')
  })
}

test('Escape dismisses Copy as without focusing the grid', async ({ page }) => {
  await select(page, 'A2', '1:0')
  await showRibbonItem(page, 'clipboard.copy-as')
  const menu = page.getByRole('combobox', { name: 'Copy as' })
  await menu.focus()
  await menu.selectOption('markdown')
  await expect(page.getByLabel('Clipboard status')).toContainText('as markdown.')
  const highlight = page.locator('.copied-range-highlight')
  await expect(highlight).toBeVisible()
  await expect(page.locator('[data-workbook-grid]')).not.toBeFocused()
  await page.keyboard.press('Escape')
  await expect(highlight).toHaveCount(0)
})

test('clicks on the selection border use the cell beneath the pointer', async ({ page }) => {
  const source = await select(page, 'A2', '1:0')
  await copy(page)
  const highlight = page.locator('.copied-range-highlight')
  const box = (await source.boundingBox())!
  const x = box.x + box.width / 2
  for (const offset of [1, -1]) {
    const y = box.y + offset
    expect(await page.evaluate(point =>
      document.elementFromPoint(point.x, point.y)?.getAttribute('data-testid'), { x, y }))
      .toBe('drag-move-edge-top')
    await page.mouse.click(x, y)
    await expect(highlight).toHaveCount(offset > 0 ? 1 : 0)
  }
})

test('frozen Canvas fragments use the visible cell when dismissing a copy', async ({ page }) => {
  await page.goto('/?locale=en&renderer=canvas')
  const grid = page.locator('[data-workbook-grid]')
  await expect(grid.locator('canvas')).toBeVisible()
  await page.getByRole('tab', { name: 'Summary', exact: true }).click()
  const frozen = page.locator('[data-frozen-pane="top"]')
  await expect(frozen.locator('canvas').first()).toBeVisible()
  await nameBox(page).fill('A1:B2')
  await nameBox(page).press('Enter')
  await expect(nameBox(page)).toHaveValue('A1:B2')
  await expect(grid).toHaveAttribute('data-projection-retained', 'false')
  await grid.press('ControlOrMeta+c')

  const highlight = frozen.locator('.copied-range-highlight')
  await expect(highlight).toBeVisible()
  const box = (await highlight.boundingBox())!
  await page.mouse.click(box.x + 17, box.y + 12)
  await expect(highlight).toBeVisible()
  await page.mouse.click(box.x + box.width + 17, box.y + 12)
  await expect(page.locator('.copied-range-highlight')).toHaveCount(0)
})

for (const horizontal of [true, false]) {
  test(`overlapping ${horizontal ? 'horizontal' : 'vertical'} blocks paint their union`, async ({ page }) => {
    const coord = (i: number): [number, number] => horizontal ? [5, i] : [5 + i, 0]
    await select(page, horizontal ? 'A6:B6' : 'A6:A7', '5:0')
    await drag(page, coord(2), coord(1), 'Meta')
    await expect(nameBox(page)).toHaveValue(horizontal ? 'B6:C6' : 'A7:A8')
    await cell(page, ...coord(4)).click({ modifiers: ['Meta'] })
    await page.locator('[data-workbook-grid]').press('ControlOrMeta+c')
    await expect(page.getByLabel('Clipboard status')).toContainText('Copied')
    const highlights = page.locator('.copied-range-highlight')
    await expect(highlights).toHaveCount(2)
    for (const i of [0, 1, 2, 3, 4]) {
      const box = (await cell(page, ...coord(i)).boundingBox())!
      const layers = await highlights.evaluateAll((elements, { x, y }) => elements.filter(el => {
        const rect = el.getBoundingClientRect()
        return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
      }).length, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
      expect(layers).toBe(i === 3 ? 0 : 1)
    }
  })
}
