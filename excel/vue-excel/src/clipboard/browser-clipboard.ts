import type {
  RustClipboardCapture,
  RustClipboardExport,
  RustClipboardExportFormat,
  SystemClipboardData,
} from '@einfach-excel/spreadsheet-ui-core'

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** True when the async Clipboard API is available (HTTPS / localhost). */
export function hasAsyncClipboardWrite(): boolean {
  return typeof navigator !== 'undefined'
    && typeof navigator.clipboard?.write === 'function'
    && typeof ClipboardItem !== 'undefined'
}

/** Formats plain clipboard text as HTML with an optional internal snapshot token. */
export function formatClipboardHtml(text: string, token?: string): string {
  const attr = token ? ` data-einfach-clipboard="${escapeHtml(token)}"` : ''
  return `<pre${attr}>${escapeHtml(text)}</pre>`
}

/** Extracts the internal clipboard snapshot token without storing formulas in browser state. */
export function clipboardToken(html: string): string | undefined {
  return /data-einfach-clipboard=["']([a-f0-9-]{36})["']/i.exec(html)?.[1]
}

export function writeBrowserClipboard(data: Promise<RustClipboardCapture>): Promise<void> {
  const plain = data.then(({ text }) => new Blob([text], { type: 'text/plain' }))
  const html = data.then(
    ({ text, token }) =>
      new Blob([formatClipboardHtml(text, token)], {
        type: 'text/html',
      }),
  )
  return writeClipboardItems({ 'text/plain': plain, 'text/html': html })
}

export function writeBrowserClipboardExport(
  format: RustClipboardExportFormat,
  data: Promise<RustClipboardExport>,
): Promise<void> {
  return writeClipboardItems({
    'text/plain': data.then(({ text }) => new Blob([text], { type: 'text/plain' })),
    ...(format === 'html'
      ? {
          'text/html': data.then(({ html }) => {
            if (html === undefined) throw new Error('The workbook did not return an HTML table.')
            return new Blob([html], { type: 'text/html' })
          }),
        }
      : {}),
  })
}

export function writeBrowserClipboardText(text: Promise<string>): Promise<void> {
  return writeClipboardItems({
    'text/plain': text.then((value) => new Blob([value], { type: 'text/plain' })),
  })
}

async function writeClipboardItems(payload: Record<string, Promise<Blob>>): Promise<void> {
  const parts = Object.values(payload)
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error(
        'This browser cannot write the clipboard. Use a secure HTTPS or localhost page.',
      )
    }
    await Promise.all([navigator.clipboard.write([new ClipboardItem(payload)]), ...parts])
  } catch (error) {
    await Promise.allSettled(parts)
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Clipboard permission was denied. Allow clipboard access and try again.')
    }
    throw error
  }
}

export async function readBrowserClipboard(): Promise<SystemClipboardData> {
  if (!navigator.clipboard?.read) {
    throw new Error('Use Ctrl/⌘+V in the grid to paste from the clipboard.')
  }
  try {
    const items = await navigator.clipboard.read()
    for (const item of items) {
      const hasText = item.types.includes('text/plain')
      const html = item.types.includes('text/html')
        ? await (await item.getType('text/html')).text()
        : ''
      const token = clipboardToken(html)
      if (!hasText && !token) continue
      const text = hasText ? await (await item.getType('text/plain')).text() : ''
      return { text, token }
    }
    throw new Error('The clipboard does not contain cell text.')
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Clipboard permission was denied. Use Ctrl/⌘+V in the grid.')
    }
    throw error
  }
}
