//! WASM binding orchestration.
//!
//! Wire DTOs, listeners, binding exports, and tests live in cohesive
//! `wasm_*` source fragments. They are included in this lexical module so
//! wasm-bindgen sees the same private implementation context as before.

use einfach_core::{CellListener, Value, ValueError};
use einfach_excel_core::{
    Align, AutoFillDirection, AutoFillError, AutoFillListWitness, AutoFillNamedList,
    AutoFillNamedLists, AutoFillReport, AutoFillRequest, AutoFillSeries, AutoFillTextPattern,
    BorderSpec, BorderStyle, BulkSheetStorage, CellAddress, CellBorders, CellFill, CellFormat,
    CellRange, CellStyle, CellSubscription, ColumnFilterRule, ConditionalFormatConfigSnapshot,
    ConditionalFormatRuleEntry, CustomFunctionRegistry, DepGraphStats, FilterApplyReport,
    FilterError, FilterSnapshot, FontBaseline, FormatRangeSnapshot, HiddenRowsSnapshot,
    NumberFormat, Rotation, RowStyle, Sheet, SheetError, SheetFilterState, SheetHiddenRows,
    SortDirection, SortKey, SortRangeError, SortRangeReport, StyleScope, TableEntry, TableError,
    TableRegistrySnapshot, TotalsFunction, VerticalAlign, Workbook, WorkbookError,
    MAX_FILTER_PREDICATE_CELLS,
};
use serde::{de, Deserialize, Serialize};
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use wasm_bindgen::prelude::*;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::JsCast;

include!("wasm_autofill_wire.rs");
include!("wasm_cell_format_wire.rs");
include!("wasm_cell_coordinate_wire.rs");
include!("wasm_diagonal_border_wire.rs");
include!("wasm_number_format_wire.rs");
include!("wasm_special_number_format_wire.rs");
include!("wasm_cell_style_wire.rs");
include!("wasm_font_baseline_tests.rs");
include!("wasm_style_snapshot_wire.rs");
include!("wasm_format_snapshot_wire.rs");
include!("wasm_import_value_wire.rs");
include!("wasm_import_cells_wire.rs");
include!("wasm_import_rich_text.rs");
include!("wasm_bulk_wire.rs");
include!("wasm_cell_snapshot_wire.rs");
include!("hyperlink/mod.rs");
include!("rich_text.rs");
include!("wasm_conditional_format_wire.rs");
include!("wasm_print_config_wire.rs");
include!("wasm_sort_wire.rs");
include!("wasm_table_wire.rs");
include!("wasm_table_projection.rs");
include!("wasm_filter_wire.rs");
include!("wasm_listener.rs");

/// WASM-exposed spreadsheet. Wraps the Rust Sheet.
#[wasm_bindgen]
pub struct WasmSheet {
    sheet: Sheet,
    /// Active subscriptions, keyed by an opaque token id we hand back to JS.
    /// Sheet owns the address-level rewiring when a cell switches between
    /// primitive and formula atoms.
    subscriptions: HashMap<u32, CellSubscription>,
    next_token: u32,
}

include!("wasm_sheet_cells.rs");
include!("wasm_sheet_format.rs");

include!("wasm_workbook_subscriptions.rs");
include!("wasm_custom_registry.rs");
include!("wasm_custom_invoke.rs");
include!("wasm_custom_value.rs");
include!("wasm_custom_array.rs");

/// WASM-exposed workbook. Wraps the Rust Workbook so browser demos can
/// evaluate formulas through workbook context, including cross-sheet refs.
#[wasm_bindgen]
pub struct WasmWorkbook {
    workbook: Workbook,
    history: einfach_excel_core::workbook_history::WorkbookHistory,
    clipboard: Option<einfach_excel_core::clipboard::ClipboardSnapshot>,
    /// 浏览器确认写入前临时持有；失败不能替换上一次成功的快照。
    pending_clipboard: Option<einfach_excel_core::clipboard::ClipboardSnapshot>,
    /// 格式刷独立占一个原生快照槽，不能覆盖用户普通复制／剪切的内容。
    format_painter: Option<einfach_excel_core::clipboard::ClipboardSnapshot>,
    /// Workbook-level ownership for opaque JS subscription tokens. Each entry
    /// points at an underlying stable-facade subscription; cross-sheet
    /// reactivity reaches that facade through the shared Store graph. The
    /// retained sheet index exists only for unsubscribe and topology remap.
    subscriptions: HashMap<u32, WorkbookCellSubscription>,
    next_token: u32,
    /// Wave 8 custom-formula registry handle. The same `Arc` is installed
    /// on the inner `Workbook` so the formula engine can reach the JS
    /// callbacks via `WorkbookEvalProvider::call_custom`. We keep a
    /// second handle here so `register_custom_formula` /
    /// `unregister_custom_formula` can mutate the map without going
    /// through the workbook's borrow.
    custom_formulas: Arc<WasmCustomFormulaRegistry>,
    /// Phase timings recorded by the most recent
    /// `bulk_import_cells_instrumented` call. `None` until the host calls
    /// the instrumented variant at least once. Stored as a flat
    /// `[f64; 12]` rather than a struct so the wasm-bindgen exposure can
    /// reach it via the simple `Vec<f64>` accessor below — no extra
    /// `serde` wire type needed for a one-shot debug surface.
    ///
    /// Layout (matches `debug_last_bulk_import_phase_ms` doc):
    ///   [0]  cell_count
    ///   [1]  formula_count
    ///   [2]  rpc_deserialize_ms
    ///   [3]  parse_only_ms
    ///   [4]  set_cell_loop_ms
    ///   [5]  set_formula_loop_ms
    ///   [6]  flush_ms
    ///   [7]  engine_total_ms
    ///   [8]  flush_parse_ms          (Phase 1 sub-slice of [6])
    ///   [9]  flush_dep_extract_ms    (Phase 1 sub-slice of [6])
    ///   [10] flush_dep_register_ms   (Phase 1 sub-slice of [6])
    ///   [11] flush_formula_record_ms (Phase 1 sub-slice of [6])
    last_bulk_import_phase_ms: Cell<Option<[f64; 12]>>,
    /// 图片等字节；不进撤销历史，保存时只写出仍被对象引用的条目。
    media: einfach_excel_core::media::MediaStore,
}

include!("notes/mod.rs");
include!("drawings/mod.rs");
include!("media/mod.rs");
include!("drag_move/mod.rs");
include!("comments/mod.rs");
include!("protection/mod.rs");
include!("custom_formulas/mod.rs");

include!("wasm_workbook_topology.rs");
include!("wasm_workbook_sheet_tab.rs");
include!("wasm_workbook_sheet_view.rs");
include!("wasm_workbook_defaults.rs");
include!("wasm_workbook_tables.rs");
include!("wasm_workbook_table_commands.rs");
include!("wasm_workbook_visibility.rs");
include!("advanced_filter/range_wire.rs");
include!("wasm_workbook_advanced_filter_copy.rs");
include!("wasm_workbook_filter_values.rs");
include!("wasm_workbook_manual_visibility.rs");
include!("wasm_workbook_table_totals.rs");
include!("wasm_workbook_writes.rs");
include!("wasm_workbook_spills_subscriptions.rs");
include!("wasm_workbook_custom.rs");
include!("wasm_workbook_import.rs");
include!("wasm_workbook_bulk_install.rs");
include!("wasm_columnar_install.rs");
include!("wasm_workbook_instrumentation.rs");
include!("wasm_workbook_diagnostics.rs");
include!("wasm_workbook_autofill_format.rs");
include!("wasm_workbook_borders.rs");
include!("wasm_workbook_clipboard.rs");
include!("wasm_workbook_viewport_persistence.rs");
include!("wasm_workbook_auto_fit.rs");
include!("wasm_workbook_number_format_preview.rs");
include!("wasm_workbook_find.rs");
include!("wasm_workbook_locate.rs");
include!("wasm_workbook_auditing.rs");
include!("wasm_workbook_select_special.rs");
include!("wasm_workbook_text_columns.rs");
include!("wasm_workbook_remove_duplicates.rs");
include!("wasm_workbook_quick_formula.rs");
include!("wasm_function_catalog.rs");
include!("wasm_workbook_calculation.rs");
include!("wasm_workbook_aggregate.rs");
include!("wasm_workbook_history.rs");
include!("host/mod.rs");
include!("wasm_workbook_clear.rs");
include!("wasm_workbook_format_selection.rs");
include!("wasm_workbook_structure.rs");
include!("wasm_workbook_merge.rs");
include!("wasm_workbook_shift_cells.rs");
include!("wasm_workbook_freeze.rs");
include!("wasm_workbook_outline.rs");
include!("wasm_workbook_subtotal.rs");
include!("wasm_workbook_consolidate.rs");
include!("wasm_workbook_print_config.rs");
include!("wasm_workbook_conditional_format.rs");
include!("wasm_workbook_data_validation.rs");
include!("advanced_validation/confirmed_input.rs");

impl Default for WasmWorkbook {
    fn default() -> Self {
        Self::new()
    }
}

include!("wasm_workbook_helpers.rs");
include!("wasm_workbook_persistence_helpers.rs");
include!("wasm_workbook_restore.rs");
include!("wasm_merge_persistence.rs");
include!("wasm_freeze_persistence.rs");
include!("wasm_outline_persistence.rs");
include!("wasm_data_validation_wire.rs");
include!("wasm_data_validation_persistence.rs");
include!("wasm_workbook_named_ranges.rs");

include!("wasm_sparse_install.rs");
include!("wasm_write_errors.rs");
include!("wasm_error_wires.rs");
include!("wasm_value_display.rs");

#[cfg(test)]
mod tests {
    include!("hyperlink/tests.rs");
    use super::*;

    #[cfg(target_arch = "wasm32")]
    wasm_bindgen_test::wasm_bindgen_test_configure!(run_in_browser);

    include!("wasm_tests/custom.rs");
    include!("wasm_tests/named_lists.rs");
    include!("wasm_tests/advanced_number_formats.rs");
    include!("wasm_tests/number_format_preview.rs");
    include!("wasm_tests/accounting_format.rs");
    include!("wasm_tests/special_number_formats.rs");
    include!("wasm_tests/tables.rs");
    include!("wasm_tests/table_commands.rs");
    include!("wasm_tests/table_append.rs");
    include!("wasm_tests/table_filter.rs");
    include!("wasm_tests/table_totals_commands.rs");
    include!("wasm_tests/hidden_rows.rs");
    include!("wasm_tests/sheet_tab.rs");
    include!("wasm_tests/sheet_view.rs");
    include!("wasm_tests/manual_visibility.rs");
    include!("wasm_tests/structure_history.rs");
    include!("wasm_tests/shift_cells.rs");
    include!("wasm_tests/clipboard_recovery.rs");
    include!("wasm_tests/merge.rs");
    include!("wasm_tests/frozen_panes.rs");
    include!("wasm_tests/find_wire.rs");
    include!("wasm_tests/text_columns_wire.rs");
    include!("wasm_tests/remove_duplicates_wire.rs");
    include!("wasm_tests/quick_formula_wire.rs");
    include!("wasm_tests/aggregate_wire.rs");
    include!("wasm_tests/filters_support.rs");
    include!("wasm_tests/filters_persistence.rs");
    include!("wasm_tests/filters_wire_contract.rs");
    include!("wasm_tests/filter_top.rs");
    include!("wasm_tests/filter_date_period.rs");
    include!("wasm_tests/filter_colors.rs");
    include!("wasm_tests/filter_values.rs");
    include!("wasm_tests/table_restore.rs");
    include!("wasm_tests/table_style.rs");
    include!("wasm_tests/table_headers.rs");
    include!("wasm_tests/table_column_formula.rs");
    include!("wasm_tests/sort_and_sheet.rs");
    include!("wasm_tests/sort_options.rs");
    include!("wasm_tests/sort_custom_list.rs");
    include!("wasm_tests/sort_colors.rs");
    include!("wasm_tests/sort_icons.rs");
    include!("wasm_tests/sort_columns.rs");
    include!("wasm_tests/workbook_sparse.rs");
    include!("wasm_tests/persistence_roundtrip.rs");
    include!("wasm_tests/merge_persistence.rs");
    include!("wasm_tests/persistence_validation.rs");
    include!("wasm_tests/sheet_defaults.rs");
    include!("wasm_tests/print_config.rs");
    include!("wasm_tests/conditional_format.rs");
    include!("wasm_tests/conditional_visuals.rs");
    include!("wasm_tests/conditional_text.rs");
    include!("wasm_tests/data_validation_persistence.rs");
    include!("wasm_tests/outline_persistence.rs");
    include!("wasm_tests/named_range_persistence.rs");
    include!("wasm_tests/named_range_wire.rs");
    include!("wasm_tests/diagnostics.rs");
    include!("wasm_tests/history_topology.rs");
    include!("wasm_tests/center_across.rs");
    include!("wasm_tests/import_rich_text.rs");
    include!("wasm_tests/shrink_to_fit.rs");
    include!("wasm_tests/diagonal_borders.rs");
    include!("wasm_tests/pattern_fill.rs");
    include!("wasm_tests/gradient_fill.rs");
    include!("wasm_tests/consolidate.rs");
    include!("wasm_tests/columnar_install.rs");
}
