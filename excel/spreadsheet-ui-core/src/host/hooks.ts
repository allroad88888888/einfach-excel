import { atom, type Getter } from '@einfach/core'
import type { CellRange } from '../shared'
import type { RustClipboardPasteMode } from '../rust-workbook/clipboard-commands'

export interface WorkbookBeforeChangeTarget {
  readonly sheetId: string
  readonly ranges: readonly CellRange[]
}

export interface WorkbookBeforeChange {
  readonly command: string
  readonly kind: string
  readonly source: 'user' | 'api' | 'history'
  readonly targets: readonly WorkbookBeforeChangeTarget[]
  readonly targetsComplete: boolean
  /** Immutable copy of the native command payload, including its explicit target. */
  readonly payload: unknown
}

export type WorkbookEditTrigger =
  | 'dblclick'
  | 'keyboard'
  | 'formula-bar'
  | 'api'
  | 'cell'
  | 'validation-list'

export interface WorkbookBeforeBeginEdit {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly range: CellRange
  readonly trigger: WorkbookEditTrigger
  readonly initialDraft?: string
}

export interface WorkbookBeforeSheetSwitch {
  readonly fromSheetId: string
  readonly toSheetId: string
  readonly source: 'tab' | 'keyboard' | 'api'
  readonly mode?: 'single' | 'toggle' | 'range'
  readonly reference?: boolean
}

export interface WorkbookBeforePaste {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly selection: CellRange
  readonly text: string
  readonly cells: readonly (readonly string[])[]
  readonly token?: string
  readonly mode: RustClipboardPasteMode
  readonly transpose: boolean
  readonly skipBlanks: boolean
}

export type WorkbookBeforePasteResult =
  | boolean
  | void
  | { readonly text: string; readonly keepToken?: boolean }
  | { readonly cells: readonly (readonly string[])[]; readonly keepToken?: boolean }

export interface WorkbookHooks {
  /** Synchronous: return false to cancel before anything enters the Worker queue. */
  readonly beforeChange?: (event: WorkbookBeforeChange) => boolean | void
  readonly beforeBeginEdit?: (event: WorkbookBeforeBeginEdit) => boolean | void
  readonly beforeSheetSwitch?: (
    event: WorkbookBeforeSheetSwitch,
  ) => boolean | void | Promise<boolean | void>
  readonly beforePaste?: (
    event: WorkbookBeforePaste,
  ) => WorkbookBeforePasteResult | Promise<WorkbookBeforePasteResult>
}

const HOOK_KEYS = [
  'beforeChange',
  'beforeBeginEdit',
  'beforeSheetSwitch',
  'beforePaste',
] as const

function normalizeWorkbookHooks(hooks: WorkbookHooks): WorkbookHooks {
  if (!hooks || typeof hooks !== 'object') {
    throw new Error('Invalid workbook hooks.')
  }
  for (const key of HOOK_KEYS) {
    const fn = hooks[key]
    if (fn !== undefined && typeof fn !== 'function') {
      throw new Error('Invalid workbook hooks.')
    }
  }
  return Object.freeze({
    beforeChange: hooks.beforeChange,
    beforeBeginEdit: hooks.beforeBeginEdit,
    beforeSheetSwitch: hooks.beforeSheetSwitch,
    beforePaste: hooks.beforePaste,
  })
}

export const workbookHooksAtom = atom<WorkbookHooks>({})
export const configureWorkbookHooksAtom = atom(null, (_get, set, hooks: WorkbookHooks) => {
  set(workbookHooksAtom, normalizeWorkbookHooks(hooks))
})
workbookHooksAtom.debugLabel = 'spreadsheet.host.hooks'
configureWorkbookHooksAtom.debugLabel = 'spreadsheet.host.configureHooks'

export const presentationHooksAtom = atom<WorkbookHooks>({})
export const configurePresentationHooksAtom = atom(null, (_get, set, hooks: WorkbookHooks) => {
  set(presentationHooksAtom, normalizeWorkbookHooks(hooks))
})
presentationHooksAtom.debugLabel = 'spreadsheet.host.presentationHooks'
configurePresentationHooksAtom.debugLabel = 'spreadsheet.host.configurePresentationHooks'

export function immutableCommandPayload(input: unknown): unknown {
  const copy = structuredClone(input)
  function freeze(value: unknown): void {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  freeze(copy)
  return copy
}

export function parsePasteTsv(text: string): string[][] {
  if (text.length === 0) return []
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let closedQuote = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
          closedQuote = true
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"' && field.length === 0 && !closedQuote) {
      quoted = true
    } else if (ch === '\t') {
      row.push(field)
      field = ''
      closedQuote = false
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      closedQuote = false
    } else if (closedQuote) {
      return fallbackSplitTsv(text)
    } else {
      field += ch
    }
  }
  if (quoted) return fallbackSplitTsv(text)
  if (field.length > 0 || row.length > 0 || rows.length === 0 || closedQuote) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function fallbackSplitTsv(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  if (trimmed.length === 0) return []
  return trimmed.split('\n').map((line) => line.split('\t'))
}

export function serializePasteTsv(cells: readonly (readonly string[])[]): string {
  if (cells.length === 0) return ''
  return cells
    .map((row, index) => {
      const isLast = index === cells.length - 1
      if (isLast && (row.length === 0 || (row.length === 1 && String(row[0]) === ''))) {
        return '""'
      }
      return row
        .map((cell) => {
          const text = String(cell)
          return /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
        })
        .join('\t')
    })
    .join('\n')
}

export function hasBeforePasteHooks(get: Getter): boolean {
  return Boolean(get(presentationHooksAtom).beforePaste || get(workbookHooksAtom).beforePaste)
}

export interface BeforePasteHookInput {
  readonly sheetId: string
  readonly row: number
  readonly col: number
  readonly selection: CellRange
  readonly text: string
  readonly token?: string
  readonly mode: RustClipboardPasteMode
  readonly transpose: boolean
  readonly skipBlanks: boolean
}

export interface BeforePasteHookOutcome {
  readonly cancelled: boolean
  readonly text: string
  readonly token?: string
}

export async function runBeforePasteHooks(
  get: Getter,
  input: BeforePasteHookInput,
): Promise<BeforePasteHookOutcome> {
  const hooks = [get(presentationHooksAtom).beforePaste, get(workbookHooksAtom).beforePaste]
  let currentText = input.text
  let currentCells = parsePasteTsv(currentText)
  let currentToken = input.token
  const frozenSelection = Object.freeze({ ...input.selection })
  for (const hook of hooks) {
    if (!hook) continue
    const event: WorkbookBeforePaste = Object.freeze({
      sheetId: input.sheetId,
      row: input.row,
      col: input.col,
      selection: frozenSelection,
      text: currentText,
      cells: Object.freeze(currentCells.map((r) => Object.freeze([...r]))),
      ...(currentToken !== undefined ? { token: currentToken } : {}),
      mode: input.mode,
      transpose: input.transpose,
      skipBlanks: input.skipBlanks,
    })
    const result = await hook(event)
    if (result === false) return { cancelled: true, text: currentText }
    if (result && typeof result === 'object') {
      if ('cells' in result && Array.isArray(result.cells)) {
        const rows = result.cells as readonly (readonly unknown[])[]
        if (rows.length === 0 || rows.every((r) => !Array.isArray(r) || r.length === 0)) {
          return { cancelled: true, text: currentText }
        }
        currentCells = rows.map((r) => (Array.isArray(r) ? r.map((v) => String(v)) : []))
        currentText = serializePasteTsv(currentCells)
        currentToken = result.keepToken ? currentToken : undefined
      } else if ('text' in result && typeof result.text === 'string') {
        currentText = result.text
        currentCells = parsePasteTsv(currentText)
        currentToken = result.keepToken ? currentToken : undefined
      }
    }
  }
  return {
    cancelled: false,
    text: currentText,
    ...(currentToken !== undefined ? { token: currentToken } : {}),
  }
}
