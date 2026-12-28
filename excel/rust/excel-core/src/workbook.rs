//! Workbook orchestration facade.
//!
//! This file owns the public `Workbook` state.  Cohesive operations live in
//! the adjacent `workbook_*.rs` family so source-level architecture checks
//! can cover the complete implementation without accepting one mega-module.

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

use einfach_core::{AtomId, Store, Value, ValueError};

use crate::cell::CellAddress;
use crate::eval::{
    eval_expr_with_provider, is_builtin_function_name, CustomFunctionRegistry, EvalProvider,
    ExcelLambda, ResolvedTable,
};
use crate::filter::{ColumnFilterRule, FilterApplyReport, FilterError};
use crate::formula::{parse_formula, Expr, RangeBounds, TableArea};
use crate::range::CellRange;
use crate::sheet::{
    expr_may_produce_array, BulkInstallCleanup, BulkSheetStorage, PendingAsyncCustomCall,
    ProjectedTable, Sheet, SheetError, WorkbookAtomContext,
};

#[path = "advanced_conditional_format/mod.rs"]
pub(crate) mod advanced_conditional_format;
#[path = "advanced_formatting/mod.rs"]
pub(crate) mod advanced_formatting;
pub use advanced_conditional_format::{ConditionalIconDisplay, IconSet};
#[path = "advanced_validation/mod.rs"]
pub mod advanced_validation;

#[path = "workbook_conditional_color_scale.rs"]
mod conditional_color_scale;
#[path = "workbook_conditional_data_bar.rs"]
mod conditional_data_bar;
#[path = "workbook_conditional_format_formula.rs"]
mod conditional_format_formula;
#[path = "workbook_conditional_format_highlight.rs"]
mod conditional_format_highlight;
#[path = "workbook_conditional_format_numeric.rs"]
pub(crate) mod conditional_format_numeric;
#[path = "workbook_conditional_format_projection.rs"]
mod conditional_format_projection;
#[path = "workbook_conditional_range.rs"]
mod conditional_range;
pub use conditional_data_bar::DataBarDisplay;
pub use conditional_format_projection::DisplayFormatRangeSnapshot;
#[path = "workbook_conditional_format_rank.rs"]
mod conditional_format_rank;
#[path = "workbook_conditional_format_text.rs"]
mod conditional_format_text;
#[path = "workbook_conditional_format_time_period.rs"]
mod conditional_format_time_period;
#[path = "workbook_conditional_format_average.rs"]
mod conditional_format_average;
#[path = "workbook_conditional_format_cell_state.rs"]
mod conditional_format_cell_state;
#[path = "workbook_conditional_format_duplicates.rs"]
pub(crate) mod conditional_format_duplicates;
#[path = "workbook_conditional_format_rule.rs"]
pub(crate) mod conditional_format_rule;
#[path = "workbook_conditional_format_sheet_refs.rs"]
mod conditional_format_sheet_refs;
#[path = "workbook_conditional_format_structure.rs"]
mod conditional_format_structure;
#[path = "workbook_conditional_format_scope.rs"]
mod conditional_format_scope;
#[path = "workbook_bulk.rs"]
mod workbook_bulk;
#[path = "workbook_auditing.rs"]
mod workbook_auditing;
pub use self::workbook_auditing::{
    AuditingRef, FormulaEvalStep, FormulaEvaluationTrace, WatchedCellSnapshot,
};
#[path = "workbook_calculation.rs"]
mod workbook_calculation;
#[path = "workbook_bulk_types.rs"]
mod workbook_bulk_types;
#[path = "workbook_conditional_format.rs"]
mod workbook_conditional_format;
#[path = "workbook_conditional_format_types.rs"]
mod workbook_conditional_format_types;
use conditional_format_sheet_refs::ConditionalRuleSources;
use self::advanced_validation::ValidationRuleSources;
#[path = "workbook_custom.rs"]
mod workbook_custom;
#[path = "workbook_cycles.rs"]
mod workbook_cycles;
#[path = "workbook_cycle_refs.rs"]
mod workbook_cycle_refs;
#[path = "workbook_errors.rs"]
mod workbook_errors;
#[path = "workbook_eval_provider.rs"]
mod workbook_eval_provider;
#[path = "workbook_filter_engine.rs"]
mod workbook_filter_engine;
#[path = "workbook_filter_range.rs"]
mod workbook_filter_range;
#[path = "workbook_filter_scan.rs"]
mod workbook_filter_scan;
#[path = "workbook_filter_values.rs"]
mod workbook_filter_values;
pub use workbook_filter_values::{FilterValueEntry, FilterValuesPage, FilterValuesQuery};
#[path = "workbook_table_filter.rs"]
mod workbook_table_filter;
#[path = "workbook_table_filter_geometry.rs"]
mod workbook_table_filter_geometry;
#[path = "workbook_filter_rules.rs"]
mod workbook_filter_rules;
#[path = "workbook_hidden_rows.rs"]
mod workbook_hidden_rows;
#[path = "workbook_initialization.rs"]
mod workbook_initialization;
#[path = "workbook_loader.rs"]
mod workbook_loader;
#[path = "workbook_named.rs"]
mod workbook_named;
#[path = "workbook_named_range_structure.rs"]
mod workbook_named_range_structure;
#[path = "workbook_named_ranges.rs"]
mod workbook_named_ranges;
use workbook_named_range_structure::NamedRangeShift;
#[path = "workbook_named_range_edit.rs"]
mod workbook_named_range_edit;
#[path = "workbook_formula_rule_change.rs"]
mod workbook_formula_rule_change;
#[path = "workbook_formula_lambda_change.rs"]
mod workbook_formula_lambda_change;
#[path = "workbook_formula_source_change.rs"]
mod workbook_formula_source_change;
pub(crate) use workbook_formula_source_change::FormulaSourceChange;
#[path = "workbook_named_range_snapshot.rs"]
mod workbook_named_range_snapshot;
pub use workbook_named_range_snapshot::NamedRangeSnapshot;
pub use workbook_named_range_edit::NamedRangeAction;
pub(crate) use workbook_named_range_edit::NamedRangeChange;
#[path = "workbook_names.rs"]
mod workbook_names;
#[path = "workbook_print_config.rs"]
mod workbook_print_config;
#[path = "workbook_read.rs"]
mod workbook_read;
#[path = "workbook_sheet_archive.rs"]
mod workbook_sheet_archive;
#[path = "workbook_sheet_removal.rs"]
mod workbook_sheet_removal;
pub use workbook_sheet_archive::ArchivedWorksheet;
#[path = "workbook_sheet_history.rs"]
mod workbook_sheet_history;
pub(crate) use workbook_sheet_history::SheetHistoryChange;
#[path = "workbook_structural.rs"]
mod workbook_structural;
#[path = "workbook_table_shift.rs"]
mod workbook_table_shift;
#[path = "workbook_table_insert_inheritance.rs"]
mod workbook_table_insert_inheritance;
#[path = "workbook_structural_history.rs"]
mod workbook_structural_history;
#[path = "workbook_structural_preflight.rs"]
mod workbook_structural_preflight;
pub(crate) use workbook_structural_history::StructuralHistoryChange;
#[path = "workbook_history_restore.rs"]
mod workbook_history_restore;
#[path = "workbook_history_restore_merged.rs"]
mod workbook_history_restore_merged;
#[path = "workbook_sheet_edit.rs"]
mod workbook_sheet_edit;
#[path = "workbook_sheet_tab.rs"]
mod workbook_sheet_tab;
#[path = "workbook_sheet_view.rs"]
mod workbook_sheet_view;
pub use workbook_sheet_view::SheetViewOptions;
#[path = "workbook_sheet_duplicate.rs"]
mod workbook_sheet_duplicate;
pub use workbook_sheet_tab::{normalize_tab_color, SHEET_TAB_LAST_VISIBLE};
#[path = "workbook_sheet_refs.rs"]
mod workbook_sheet_refs;
#[path = "workbook_table_geometry.rs"]
mod workbook_table_geometry;
#[path = "workbook_table_registry.rs"]
mod workbook_table_registry;
#[path = "workbook_table_create.rs"]
mod workbook_table_create;
pub(crate) use workbook_table_create::TableCreation;
#[path = "cell_shift/mod.rs"]
mod cell_shift;
pub use cell_shift::CellShiftDirection;
pub(crate) use cell_shift::CellShiftChange;
#[path = "workbook_table_change.rs"]
mod workbook_table_change;
#[path = "workbook_table_insert_row_write.rs"]
mod workbook_table_insert_row_write;
pub(crate) use workbook_table_change::TableDefinitionChange;
#[path = "workbook_table_restore.rs"]
mod workbook_table_restore;
#[path = "workbook_table_totals.rs"]
mod workbook_table_totals;
#[path = "workbook_table_types.rs"]
mod workbook_table_types;
#[path = "workbook_table_style.rs"]
mod workbook_table_style;
#[path = "workbook_topology.rs"]
mod workbook_topology;
pub(crate) use workbook_sheet_refs::rewrite_sheet_refs;
#[path = "workbook_input.rs"]
mod workbook_input;
#[path = "workbook_merge.rs"]
mod workbook_merge;
#[path = "workbook_visibility_types.rs"]
mod workbook_visibility_types;
#[path = "workbook_write.rs"]
mod workbook_write;
#[path = "workbook_formula_write.rs"]
mod workbook_formula_write;
pub use workbook_merge::MergeAction;

pub(crate) use self::workbook_bulk_types::CustomCallScope;
pub use self::workbook_bulk_types::{BulkInstallStats, InstallError};
pub use self::workbook_calculation::{CalculationMode, IterativeConfig};
pub use self::workbook_conditional_format_types::{
    ConditionalFormatConfigSnapshot, ConditionalFormatError, ConditionalFormatRuleAction,
    ConditionalFormatRuleEntry,
};
pub use self::workbook_errors::{HiddenRowsError, TableError, TotalsFunction};
pub use self::workbook_loader::WorkbookLoader;
pub(crate) use self::workbook_named::{NamedDefinition, NamedEntry};
pub use self::workbook_named::WorkbookError;
pub use self::workbook_print_config::{
    HeaderFooterFields, ManualPageBreak, ManualPageBreakAxis, PrintConfig, PrintConfigError,
    PrintConfigSnapshot, PrintOrientation, PrintScale,
};
pub use self::workbook_table_types::{TableEntry, TableRegistrySnapshot};
pub use self::workbook_visibility_types::{
    FilterSnapshot, HiddenRowsSnapshot, SheetFilterState, SheetHiddenRows, SheetVisibility,
};

use self::workbook_eval_provider::WorkbookEvalProvider;
use self::workbook_named::*;
use self::workbook_table_geometry::*;

/// An ordered collection of named sheets sharing one dependency store.
pub struct Workbook {
    pub(super) store: Store,
    pub(super) atom_context: Rc<WorkbookAtomContext>,
    pub(super) sheets: Vec<Sheet>,
    sheet_keys: Vec<u64>,
    next_sheet_key: u64,
    pub(super) names: Vec<String>,
    pub(super) by_name: HashMap<String, usize>,
    pub(super) cycle_ast_walk_count: Cell<usize>,
    pub(super) named_values: BTreeMap<String, NamedEntry>,
    pub(super) sheet_named_values: BTreeMap<(u64, String), NamedEntry>,
    pub(super) custom_functions: Option<Arc<dyn CustomFunctionRegistry>>,
    pub(crate) protection: BTreeMap<u64, crate::protection::SheetProtection>,
    pub(crate) validation_confirmation: Rc<Cell<bool>>,
    pub(crate) validation_failure: std::cell::RefCell<Option<advanced_validation::ValidationFailure>>,
    pub(crate) custom_call_depth: Rc<Cell<usize>>,
    pub(super) calculation_mode: CalculationMode,
    pub(super) suspended_calculation_mode: Option<CalculationMode>,
    pub(super) calculation_suspension_depth: u32,
    pub(super) iterative_calculation: IterativeConfig,
    pub(super) cyclic_formulas: HashMap<(usize, CellAddress), String>,
    pub(super) content_revision: u64,
    pub(super) tables: BTreeMap<String, TableEntry>,
    pub(super) tables_epoch: u64,
    print_configs: Vec<workbook_print_config::SheetPrintConfig>,
    conditional_formats: Vec<workbook_conditional_format_types::SheetConditionalFormatConfig>,
    conditional_range_atoms: conditional_range::RangeAtoms,
    pub(crate) date_input_order: crate::DateInputOrder,
}

#[cfg(test)]
#[path = "workbook_tests/async_custom.rs"]
mod workbook_tests_async_custom;
#[cfg(test)]
#[path = "workbook_tests/basics.rs"]
mod workbook_tests_basics;
#[cfg(test)]
#[path = "workbook_tests/conditional_format.rs"]
mod workbook_tests_conditional_format;
#[cfg(test)]
#[path = "workbook_tests/custom.rs"]
mod workbook_tests_custom;
#[cfg(test)]
#[path = "workbook_tests/dependencies.rs"]
mod workbook_tests_dependencies;
#[cfg(test)]
#[path = "workbook_tests/mutation.rs"]
mod workbook_tests_mutation;
#[cfg(test)]
#[path = "workbook_tests/print_config.rs"]
mod workbook_tests_print_config;
#[cfg(test)]
#[path = "workbook_tests/read_boundary.rs"]
mod workbook_tests_read_boundary;
#[cfg(test)]
#[path = "workbook_tests/topology.rs"]
mod workbook_tests_topology;
