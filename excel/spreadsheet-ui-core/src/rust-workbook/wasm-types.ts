import type { NativeSubtotalList, NativeSubtotalListRequest, NativeSubtotalReport, SubtotalAction } from './subtotal-commands'
import type { RustFillNamedList } from './fill-types'
import type { SheetDefaults } from '../runtime/sheet-defaults'
import type {
  DisplayCell, RichTextRun, IterativeCalculationConfig,
  SpreadsheetCellFormat,
  SpreadsheetNumberFormat,
  ViewportRowHeight,
  ViewportColumnWidth,
} from '../contracts'
import type { RangeBorderPatch, SetFormatRangeRequest } from '../contracts/format-contracts'
import type { NativeFunctionCatalog } from '../formula-functions/types'
import type {
  RustBulkInstallStats,
  RustClearRangeRequest,
  RustImportCell,
  RustImportStats,
} from './commands'
import type { RustClipboardCapture, RustClipboardPasteRequest } from './clipboard-commands'
import type { RustHistoryState } from '../history/rust-history-types'
import type { SheetVisibilityProjection } from '../viewport/hidden-state'
import type { AutoFitText } from './auto-fit-measurement'
import type { WasmFindQueries } from './find-commands'
import type { WasmSelectSpecialQueries } from './select-special-commands'
import type { CellRange } from '../shared'
import type { SelectionNumbers } from '../status-bar/types'
import type { WasmSortRange } from './sort-commands'
import type { RustConditionalFontColors, RustNativeNumberDisplay, RustNumberFormatPreview } from './native-number-display'
import type { ColumnFilterGroup, ColumnFilterRule } from '../filter-sort/types'
import type { RustFilterReport, RustFilterValuesPage, RustFilterValuesQuery } from './filter-commands'
import type {
  NativeFilterRangeCriteria, WasmAdvancedFilterCopy,
} from './advanced-filter-range-commands'
import type { WasmConsolidate } from './consolidate-commands'
import type { NativeTextColumnsRequest, RustTextColumnsPreview, RustTextColumnsReport } from './text-columns-commands'
import type { NativeRemoveDuplicatesRequest, RustRemoveDuplicatesPreview } from './remove-duplicates-commands'
import type { NativeQuickFormulaRequest, QuickFormulaSuggestion } from './quick-formula-commands'
import type { ConditionalFormatChange, NativeConditionalFormats } from './conditional-format-commands'
import type { NativeDataValidationRule } from '../data-validation/native-rule'
import type { InvalidValidationReport } from './data-validation-commands'
import type { NativeOutlineAction } from '../outline/native-state'
import type { NativeNamedRange, NativeNamedRangeAction } from '../named-ranges/native-types'
import type { NativeTable, NativeTableAction } from '../tables/native-types'
import type { WasmSpillQueries } from './spill-commands'
import type { WasmNoteQueries } from './notes/command'
import type { WasmDrawingQueries } from './drawings/command'
import type { WasmMediaQueries } from './media/command'
import type { WasmDragMoveQueries } from './drag-move/command'
import type { WasmCommentQueries } from './comments/command'
import type { WasmProtectionQueries } from './protection/commands'
import type { WasmCustomFormulaQueries } from './custom-formulas/command'
import type { WasmAsyncFormulaQueries } from './async-formulas/commands'
import type { WasmFormulaAuditingQueries } from '../formula-auditing/types'
import type { HostWasmCommands } from '../host/types'

export interface RustCellSnapshot extends RustNativeNumberDisplay {
  readonly sheet: number
  readonly addr: string
  readonly display: string
  readonly inputText?: string
  readonly richText?: readonly RichTextRun[]
  readonly hyperlink?: string
  readonly noteIndicator?: boolean
  readonly commentIndicator?: boolean
  readonly type: 'number' | 'text' | 'boolean' | 'error' | 'null'
  readonly isError: boolean
  readonly formula: string
}

export type RustSparseCellStyle = {
  readonly [Key in keyof SpreadsheetCellFormat]?: SpreadsheetCellFormat[Key] | null
}

export interface RustCellStyleSnapshot {
  readonly addr: string
  readonly format: RustSparseCellStyle
}

export interface RustIndexedStyleSnapshot {
  readonly index: number
  readonly format: RustSparseCellStyle
}

export interface RustIndexedRowStyleSnapshot extends RustIndexedStyleSnapshot {
  readonly height?: number
}

export interface RustFormatRangeSnapshot extends RustConditionalFontColors {
  readonly defaultFontSize?: number
  readonly cellStyles: readonly RustCellStyleSnapshot[]
  readonly rowStyles: readonly RustIndexedRowStyleSnapshot[]
  readonly columnStyles: readonly RustIndexedStyleSnapshot[]
  readonly dataBars?: readonly ({ readonly addr: string } & NonNullable<DisplayCell['dataBar']>)[]
  readonly conditionalIcons?: readonly ({ readonly addr: string } & NonNullable<DisplayCell['conditionalIcon']>)[]
}

export interface WasmWorkbook extends HostWasmCommands, WasmSpillQueries, WasmAdvancedFilterCopy,
  WasmConsolidate,
  WasmFindQueries, WasmSelectSpecialQueries, WasmCustomFormulaQueries,
  WasmNoteQueries, WasmDrawingQueries, WasmMediaQueries,
  WasmCommentQueries, WasmProtectionQueries, WasmAsyncFormulaQueries,
  WasmFormulaAuditingQueries, WasmDragMoveQueries {
  change_rich_text?: (
    sheet: number, row: number, col: number, runs: readonly RichTextRun[]
  ) => boolean
  change_hyperlink?: (sheet: number, row: number, col: number,
    url?: string, text?: string) => boolean
  recalculate?: (sheet?: number) => number
  get_calculation_mode?: () => 'automatic' | 'manual'
  set_calculation_mode?: (mode: 'automatic' | 'manual') => boolean
  get_iterative_calculation?: () => IterativeCalculationConfig
  set_iterative_calculation?: (
    enabled: boolean,
    maxIterations: number,
    maxChange: number,
  ) => boolean
  snapshot_persistence_v1?: () => unknown
  restore_persistence_v1?: (value: unknown) => unknown
  free?: () => void
  filter_values?: (
    query: RustFilterValuesQuery & { readonly sheet: number },
  ) => RustFilterValuesPage
  listTables?: () => readonly NativeTable[]
  change_table?: (sheet: number, action: NativeTableAction) => boolean
  list_named_ranges?: () => readonly NativeNamedRange[]
  change_named_range?: (sheet: number, action: NativeNamedRangeAction) => boolean
  inspect_subtotal_list?: (request: NativeSubtotalListRequest) => NativeSubtotalList
  change_subtotals?: (request: {
    readonly list: NativeSubtotalListRequest
    readonly action: SubtotalAction
  }) => NativeSubtotalReport | undefined
  change_outline?: (sheet: number, axis: 'row' | 'column', action: NativeOutlineAction) => boolean
  getDataValidation?: (sheet: number, row: number, col: number) => NativeDataValidationRule | null
  listInvalidValidationCells?: (sheet: number, maxCount: number) => InvalidValidationReport
  setDataValidation?: (sheet: number, rowStart: number, colStart: number,
    rowEnd: number, colEnd: number, rule: NativeDataValidationRule | null) => void
  listConditionalFormats?: (sheet: number) => NativeConditionalFormats
  manageConditionalFormatRule?: (
    sheet: number,
    request: Exclude<ConditionalFormatChange, { action: 'set' | 'remove' }>,
  ) => NativeConditionalFormats
  setConditionalFormatRule?: (
    sheet: number,
    request: Omit<Extract<ConditionalFormatChange, { action: 'set' }>, 'action'>,
  ) => NativeConditionalFormats
  removeConditionalFormatRule?: (
    sheet: number, request: { revision: number; ruleId: string },
  ) => NativeConditionalFormats
  snapshot_display_format_range?: WasmWorkbook['snapshot_format_range']
  suggest_quick_formula?: (request: NativeQuickFormulaRequest) => QuickFormulaSuggestion
  preview_remove_duplicates?: (
    request: NativeRemoveDuplicatesRequest,
  ) => RustRemoveDuplicatesPreview
  remove_duplicates?: (request: NativeRemoveDuplicatesRequest) => RustRemoveDuplicatesPreview
  preview_text_columns?: (request: NativeTextColumnsRequest) => RustTextColumnsPreview
  split_text_columns?: (
    request: NativeTextColumnsRequest, overwrite: boolean,
  ) => RustTextColumnsReport
  preview_number_format?: (
    sheet: number, addr: string, format: SpreadsheetNumberFormat) => RustNumberFormatPreview
  applyFilter?: (
    sheet: number,
    input: {
      rules: readonly ColumnFilterRule[]
      range?: CellRange
      rangeCriteria?: NativeFilterRangeCriteria
    },
  ) => RustFilterReport
  reapplyFilter?: (sheet: number) => RustFilterReport
  clearFilter?: (sheet: number) => RustFilterReport
  sortRange?: WasmSortRange
  apply_auto_fill?: (input: {
    readonly validationConfirmation?: 'continue'
    readonly sheet: number
    readonly sourceRange: { startRow: number; endRow: number; startCol: number; endCol: number }
    readonly targetRange: { startRow: number; endRow: number; startCol: number; endCol: number }
    readonly direction: 'down' | 'right' | 'up' | 'left'
    readonly series:
      | 'copy'
      | 'geometric'
      | 'integer-step'
      | 'text-number'
      | 'linear-trend'
      | 'weekday-name'
      | 'month-name'
      | 'custom-list'
      | 'date-day'
      | 'date-weekday'
      | 'date-year'
      | 'flash-fill'
    readonly step?: number
    readonly stop?: number
    readonly namedLists?: readonly RustFillNamedList[]
    readonly infer?: boolean
    readonly list?: { listName: string; values: readonly string[]; locale: string }
  }) => { readonly written: number; readonly writeRange: {
    startRow: number; endRow: number; startCol: number; endCol: number
  } | null }
  find_fill_down_end?: (sheet: number,
    source: { startRow: number; endRow: number; startCol: number; endCol: number }, limit: number,
  ) => number | undefined
  aggregate_selection?: (
    targets: readonly (CellRange & { readonly sheet: number })[],
  ) => SelectionNumbers
  auto_fit_dimensions?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    axis: string,
    defaultRow: number,
    defaultColumn: number,
    measure: (text: AutoFitText) => number,
  ) => boolean
  set_frozen_panes?: (sheet: number, rows: number, cols: number) => boolean
  frozen_panes?: (sheet: number) => ArrayLike<number>
  merge_cells?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    action: string,
    discard: boolean,
  ) => boolean
  merged_ranges?: (sheet: number) => ArrayLike<number>
  edit_structure?: (sheet: number, action: string, at: number, count: number) => boolean
  set_visibility?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    action: string,
  ) => boolean
  sheet_visibility?: (sheet: number) => SheetVisibilityProjection & {
    readonly filterRules?: readonly ColumnFilterRule[]
    readonly filterGroups?: readonly ColumnFilterGroup[]
    readonly filterRange?: CellRange
  }
  history_begin?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    label: string,
    content: boolean,
  ) => void
  history_finish?: (success: boolean) => void
  history_clear?: (notice: string) => void
  history_apply?: (direction: 'undo' | 'redo') => boolean
  history_state?: () => RustHistoryState
  resize_range?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    axis: string,
    pixels: number,
  ) => void
  snapshot_viewport_sizes?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
  ) => {
    rowHeights?: ViewportRowHeight[]
    colWidths?: ViewportColumnWidth[]
  }
  set_cell_input?: (sheet: number, address: string, input: string) => void
  getLastValidationFailure?: () => unknown
  setCellInputConfirmed?: (
    sheet: number, address: string, input: string, expandTables: boolean,
  ) => void
  set_cell_input_with_table_expansion?: (
    sheet: number, address: string, input: string, expandTables: boolean,
  ) => void
  set_cell_input_sheets?: (
    sheets: readonly number[],
    address: string,
    input: string,
    expandTables: boolean,
    confirmed: boolean,
  ) => void
  capture_clipboard?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    cut: boolean,
  ) => Omit<RustClipboardCapture, 'token'>
  capture_format_painter?: (
    sheet: number, startRow: number, startCol: number, endRow: number, endCol: number,
  ) => Omit<RustClipboardCapture, 'token'>
  prepare_clipboard?: WasmWorkbook['capture_clipboard']
  finish_clipboard_capture?: (commit: boolean) => void
  paste_clipboard?: (
    sheet: number,
    row: number,
    col: number,
    text: string,
    internal: boolean,
    policy: Pick<
      RustClipboardPasteRequest,
      | 'rowCount'
      | 'painter'
      | 'colCount'
      | 'unlockedRanges'
      | 'mode'
      | 'selection'
      | 'transpose'
      | 'skipBlanks'
      | 'arithmetic'
    >,
  ) => ArrayLike<number>
  sheet_count(): number
  sheet_name(index: number): string
  sheet_key?(index: number): string
  sheet_hidden?(index: number): boolean
  sheet_tab_color?(index: number): string
  duplicate_sheet?(index: number): number
  set_sheet_hidden?(index: number, hidden: boolean): boolean
  set_sheet_tab_color?(index: number, color: string | undefined): boolean
  /** bit 0 = 隐藏网格线，bit 1 = 隐藏行列标题。 */
  sheet_view_flags?(index: number): number
  sheet_defaults?(index: number): SheetDefaults
  initialize_sheet_defaults?(index: number, json: string): void
  set_sheet_view?(index: number, hideGridlines: boolean, hideHeadings: boolean): boolean
  add_sheet(name: string): number
  edit_sheet(index: number | undefined, name: string): number
  remove_sheet(index: number): boolean
  move_sheet(from: number, to: number): boolean
  rename_sheet(index: number, name: string): boolean
  snapshotCell(sheet: number, addr: string): RustCellSnapshot
  bulk_import_cells(cells: readonly RustImportCell[]): RustImportStats
  bulk_install_columnar?(bytes: Uint8Array): readonly RustBulkInstallStats[]
  clear_selection?: (request: {
    sheet: number
    sheets?: readonly number[]
    mode: RustClearRangeRequest['mode']
    targets: NonNullable<RustClearRangeRequest['targets']>
  }) => CellRange
  set_format_range?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    format: SpreadsheetCellFormat | null,
  ) => number
  patch_format_selection?: (request: {
    sheet: number
    sheets?: readonly number[]
    targets: NonNullable<SetFormatRangeRequest['targets']>
    patch: Readonly<Record<string, unknown>>
  }) => CellRange
  patch_range_borders?: (
    sheet: number, startRow: number, startCol: number, endRow: number, endCol: number,
    patch: RangeBorderPatch & { readonly sheets?: readonly number[] },
  ) => number
  snapshot_format_range?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
  ) => RustFormatRangeSnapshot
  read_sparse_range?: (
    sheet: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
  ) => RustCellSnapshot[]
}

export interface RustWasmModule {
  function_catalog?: () => NativeFunctionCatalog
  default(): Promise<unknown>
  WasmWorkbook: new () => unknown
}
