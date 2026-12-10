import type { UiLocale } from './types'
import { EN_CODE_MESSAGES, ZH_FEEDBACK_MESSAGES } from './feedback-zh'

const FORMAT_LABELS_ZH: Readonly<Record<string, string>> = {
  text: '文本',
  markdown: 'Markdown',
  html: 'HTML',
}

/** Translates UI Core system feedback into English or Chinese; never alters unknown diagnostics. */
export function translateWorkbookFeedback(
  locale: UiLocale,
  message: string | null | undefined,
): string {
  if (!message) return ''
  if (locale === 'en') {
    return Object.hasOwn(EN_CODE_MESSAGES, message) ? EN_CODE_MESSAGES[message] : message
  }
  if (Object.hasOwn(ZH_FEEDBACK_MESSAGES, message)) {
    return ZH_FEEDBACK_MESSAGES[message]
  }
  let match = /^Copied (\d+) × (\d+) cells(?: as (text|markdown|html))?\.$/.exec(message)
  if (match) {
    const [, rows, cols, format] = match
    return format
      ? `已将 ${rows} × ${cols} 个单元格复制为 ${FORMAT_LABELS_ZH[format] ?? format}。`
      : `已复制 ${rows} × ${cols} 个单元格。`
  }
  match = /^(\d+) × (\d+) cells ready to move\. Paste to finish\.$/.exec(message)
  if (match) return `已准备好移动 ${match[1]} × ${match[2]} 个单元格，请粘贴以完成。`

  match = /^Copied (Count|Numerical count|Sum|Average|Min|Max)\.$/.exec(message)
  if (match) return `已复制${translateWorkbookFeedback('zh', match[1])}。`

  match = /^Sorted (\d+) (rows|columns)\.$/.exec(message)
  if (match) return `已排序 ${match[1]} ${match[2] === 'rows' ? '行' : '列'}。`

  match = /^(\d+) rows filtered out\.$/.exec(message)
  if (match) return `已筛除 ${match[1]} 行。`

  match = /^(Worksheet|Workbook) recalculated \((\d+) formulas\)\.$/.exec(message)
  if (match) {
    return `${match[1] === 'Worksheet' ? '工作表' : '工作簿'}已重新计算（${match[2]} 个公式）。`
  }
  match = /^(Filling|Filled) (down|right)(…|\.)$/.exec(message)
  if (match) {
    const dir = match[2] === 'down' ? '向下' : '向右'
    return match[1] === 'Filling' ? `正在${dir}填充…` : `已${dir}填充。`
  }
  match = /^Enter a whole number from (\d+) to (\d+) pixels\.$/.exec(message)
  if (match) return `请输入 ${match[1]} 到 ${match[2]} 之间的整数像素值。`

  match = /^Selected (\d+) cells in (\d+) areas\. Searched (.+)\.$/.exec(message)
  if (match) return `已在 ${match[2]} 个区域中选中 ${match[1]} 个单元格（搜索范围：${match[3]}）。`

  const kept = ' Current workbook kept.'
  if (message.endsWith(kept)) {
    const detail = translateWorkbookFeedback('zh', message.slice(0, -kept.length))
    return `${detail} 已保留当前工作簿。`
  }
  const capture = 'Could not capture formatting: '
  if (message.startsWith(capture)) {
    return `无法采集格式：${translateWorkbookFeedback('zh', message.slice(capture.length))}`
  }
  return message
}
