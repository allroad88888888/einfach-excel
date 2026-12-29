import type { UiLocale } from './types'
import { ZH_UI_MESSAGES } from './ui-messages-zh'

export type UiMessageKey =
  | 'loadingWorkbook'
  | 'workbookFailedToOpen'
  | 'runtimeReady'
  | 'inMemory'
  | 'workbook'
  | 'interfaceLanguage'
  | 'loadingCells'
  | 'sheetUnavailable'
  | 'allRowsHidden'
  | 'allColumnsHidden'
  | 'canvasCells'
  | 'selectAllCells'
  | 'previousSheet'
  | 'nextSheet'
  | 'workbookSheets'
  | 'newSheet'
  | 'groupBadge'
  | 'sheetName'
  | 'deleteWorksheetTitle'
  | 'cancel'
  | 'deleting'
  | 'deleteWorksheet'
  | 'unhideWorksheet'
  | 'hiddenWorksheets'
  | 'ok'
  | 'worksheetTab'
  | 'deleteSheet'
  | 'renameSheet'
  | 'moveSheetLeft'
  | 'moveSheetRight'
  | 'duplicateSheet'
  | 'hideSheet'
  | 'unhideEllipsis'
  | 'tabColor'
  | 'noColor'
  | 'selectAllSheets'
  | 'ungroupSheets'
  | 'nameBox'
  | 'activeCellValue'
  | 'cellEditor'
  | 'refresh'
  | 'updatingSelection'
  | 'selectionChangeError'
  | 'moveCellsError'
  | 'fillError'
  | 'multiAreaSelection'
  | 'workbookFileStatus'
  | 'clipboardStatus'
  | 'selectionStatistics'
  | 'noStatisticsSelected'
  | 'calculatingSelection'
  | 'selectCellsToCalculate'
  | 'statisticsUnavailable'
  | 'outOfRange'
  | 'statisticsSettings'
  | 'statisticsSettingsDesc'
  | 'statisticsSettingsSession'
  | 'restoreDefaults'
  | 'done'
  | 'statisticCopyStatus'
  | 'zoom'
  | 'zoomOut'
  | 'zoomIn'
  | 'zoomLevel'
  | 'resetZoom'
  | 'cellActions'
  | 'insertEllipsis'
  | 'deleteEllipsis'
  | 'pasteObjectHere'
  | 'insert'
  | 'delete'
  | 'shiftCellsRight'
  | 'shiftCellsDown'
  | 'shiftCellsLeft'
  | 'shiftCellsUp'
  | 'entireRow'
  | 'entireColumn'
  | 'row'
  | 'column'
  | 'validationInputMessage'
  | 'chooseCellValue'
  | 'chooseValidationListValue'
  | 'invalidInput'
  | 'validationWarning'
  | 'validationInformation'
  | 'validationRuleUnsatisfied'
  | 'dismissValidationMessage'
  | 'continueWithInput'
  | 'submittingInput'
  | 'continue'
  | 'dragToFill'
  | 'dragToFillTitle'

const EN: Readonly<Record<UiMessageKey, string>> = {
  loadingWorkbook: 'Loading Rust/WASM workbook…',
  workbookFailedToOpen: 'Workbook failed to open',
  runtimeReady: 'Rust/WASM ready',
  inMemory: 'In memory',
  workbook: 'Workbook',
  interfaceLanguage: 'Interface language',
  loadingCells: 'Loading visible cells…',
  sheetUnavailable: 'The active workbook sheet is unavailable.',
  allRowsHidden: 'All rows are hidden. Use Hide / Unhide to restore them.',
  allColumnsHidden: 'All columns are hidden. Use Hide / Unhide to restore them.',
  canvasCells: 'Canvas worksheet cells',
  selectAllCells: 'Select all cells',
  previousSheet: 'Previous sheet',
  nextSheet: 'Next sheet',
  workbookSheets: 'Workbook sheets',
  newSheet: 'New sheet',
  groupBadge: '[Group]',
  sheetName: 'Sheet name',
  deleteWorksheetTitle: 'Delete worksheet?',
  cancel: 'Cancel',
  deleting: 'Deleting…',
  deleteWorksheet: 'Delete worksheet',
  unhideWorksheet: 'Unhide worksheet',
  hiddenWorksheets: 'Hidden worksheets',
  ok: 'OK',
  worksheetTab: 'Worksheet tab',
  deleteSheet: 'Delete sheet',
  renameSheet: 'Rename sheet',
  moveSheetLeft: 'Move sheet left',
  moveSheetRight: 'Move sheet right',
  duplicateSheet: 'Duplicate',
  hideSheet: 'Hide',
  unhideEllipsis: 'Unhide…',
  tabColor: 'Tab color',
  noColor: 'No color',
  selectAllSheets: 'Select all sheets',
  ungroupSheets: 'Ungroup sheets',
  nameBox: 'Name box',
  activeCellValue: 'Active cell value',
  cellEditor: 'Cell editor',
  refresh: 'Refresh',
  updatingSelection: 'Updating selection…',
  selectionChangeError: 'Selection change error',
  moveCellsError: 'Move cells error',
  fillError: 'Fill error',
  multiAreaSelection: 'Multi-area selection',
  workbookFileStatus: 'Workbook file status',
  clipboardStatus: 'Clipboard status',
  selectionStatistics: 'Selection statistics',
  noStatisticsSelected: 'No statistics selected',
  calculatingSelection: 'Calculating selection…',
  selectCellsToCalculate: 'Select cells to calculate',
  statisticsUnavailable: 'Statistics unavailable',
  outOfRange: 'Out of range',
  statisticsSettings: 'Selection statistics settings',
  statisticsSettingsDesc: 'Choose the summaries shown below. Click a value to copy its full precision.',
  statisticsSettingsSession: 'Applies to this workbook session. Reloading restores all six summaries.',
  restoreDefaults: 'Restore defaults',
  done: 'Done',
  statisticCopyStatus: 'Statistic copy status',
  zoom: 'Zoom',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  zoomLevel: 'Zoom level',
  resetZoom: 'Reset zoom to 100%',
  cellActions: 'Cell actions',
  insertEllipsis: 'Insert…',
  deleteEllipsis: 'Delete…',
  pasteObjectHere: 'Paste object here',
  insert: 'Insert',
  delete: 'Delete',
  shiftCellsRight: 'Shift cells right',
  shiftCellsDown: 'Shift cells down',
  shiftCellsLeft: 'Shift cells left',
  shiftCellsUp: 'Shift cells up',
  entireRow: 'Entire row',
  entireColumn: 'Entire column',
  row: 'row',
  column: 'column',
  validationInputMessage: 'Validation input message',
  chooseCellValue: 'Choose cell value',
  chooseValidationListValue: 'Choose a value from the validation list',
  invalidInput: 'Invalid input',
  validationWarning: 'Validation warning',
  validationInformation: 'Validation information',
  validationRuleUnsatisfied: "This input does not satisfy the cell's data validation rule.",
  dismissValidationMessage: 'Dismiss validation message',
  continueWithInput: 'Continue with this input?',
  submittingInput: 'Submitting input…',
  continue: 'Continue',
  dragToFill: 'Drag to fill',
  dragToFillTitle: 'Drag to fill. Double-click to fill down. Hold Ctrl/⌘ to copy; Escape to cancel.',
}

export function uiText(locale: UiLocale, key: UiMessageKey): string {
  return locale === 'zh' ? ZH_UI_MESSAGES[key] : EN[key]
}

export function formatRowsCount(locale: UiLocale, count: number): string {
  return locale === 'zh' ? `${count} 行` : `${count} rows`
}

export function formatSelectedCount(locale: UiLocale, count: number): string {
  return locale === 'zh' ? `已选: ${count}` : `Selected: ${count}`
}

export function formatMultiAreaNote(locale: UiLocale, count: number): string {
  return locale === 'zh'
    ? `已在多个区域中选中 ${count} 个单元格。清除和格式设置将应用于所有区域；边框需要单个连续区域。`
    : `${count} cells selected in multiple areas. Clear and formatting apply to all areas. Borders require one continuous range.`
}

export function formatDeleteConfirmation(locale: UiLocale, name: string): string {
  return locale === 'zh'
    ? `删除“${name}”及其所有数据？在会话历史限制内支持撤销。`
    : `Delete “${name}” and all its data? Undo is available within session history limits.`
}

export function formatWorksheetLabel(locale: UiLocale, name: string): string {
  return locale === 'zh' ? `${name} 工作表` : `${name} worksheet`
}

export function formatCellsLabel(locale: UiLocale, name: string): string {
  return locale === 'zh' ? `${name} 单元格` : `${name} cells`
}

export function formatSelectHeadingLabel(
  locale: UiLocale,
  axis: 'row' | 'column',
  label: string,
): string {
  if (locale === 'zh') return axis === 'row' ? `选择第 ${label} 行` : `选择第 ${label} 列`
  return axis === 'row' ? `Select row ${label}` : `Select column ${label}`
}

export function formatResizeHandleLabel(
  locale: UiLocale,
  axis: 'row' | 'column',
  label: string,
): string {
  if (locale === 'zh') return axis === 'row' ? `调整第 ${label} 行高` : `调整第 ${label} 列宽`
  return axis === 'row' ? `Resize row ${label}` : `Resize column ${label}`
}

export function formatResizeHandleTitle(locale: UiLocale, axis: 'row' | 'column'): string {
  const axisLabel = uiText(locale, axis)
  return locale === 'zh'
    ? `拖动以调整${axisLabel}尺寸；双击或按 Enter 自动适配；方向键每次微调 10 px`
    : `Drag to resize ${axisLabel}; double-click or Enter to auto-fit; arrow keys adjust by 10 px`
}

export function formatRenameHint(locale: UiLocale, name: string): string {
  return locale === 'zh'
    ? `${name} — 双击或按 F2 重命名`
    : `${name} — double-click or F2 to rename`
}

export function formatZoomResetAria(locale: UiLocale, zoom: number): string {
  return locale === 'zh'
    ? `当前缩放 ${zoom}%，点击重置为 100%`
    : `Zoom ${zoom} percent, reset to 100%`
}

export function formatCopyStatisticAria(locale: UiLocale, label: string): string {
  return locale === 'zh' ? `复制${label}` : `Copy ${label}`
}
