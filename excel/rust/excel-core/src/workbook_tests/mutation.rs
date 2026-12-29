//! Workbook mutation tests.

use std::cell::RefCell;
use std::rc::Rc;

use super::*;
use einfach_core::ValueError;

#[test]
fn workbook_set_formula_invalid_sheet_returns_false() {
    let mut wb = Workbook::new();
    assert!(!wb.set_formula(99, "A1", "=1+1"));
}

#[test]
fn workbook_set_formula_parse_error_writes_value_error() {
    let mut wb = Workbook::new();
    let s1 = wb.index_of("Sheet1").unwrap();
    assert!(!wb.set_formula(s1, "A1", "=garbage(("));
    assert_eq!(
        wb.get_cell("Sheet1", "A1"),
        Value::Error(ValueError::InvalidValue),
    );
}

#[test]
fn workbook_debug_formula_eval_count_stays_zero_until_read() {
    let mut wb = Workbook::new();
    let data = wb.add_sheet("Data");
    wb.set_cell(data, "A1", Value::Number(41.0));
    assert!(wb.set_formula(0, "A1", "=Data!A1+1"));

    assert_eq!(wb.debug_formula_eval_count(0), 0);
    assert_eq!(wb.debug_formula_cache_state(0, "A1"), "dirty");

    assert_eq!(wb.get_cell("Sheet1", "A1"), Value::Number(42.0));
    assert_eq!(wb.debug_formula_eval_count(0), 1);
    assert_eq!(wb.debug_formula_cache_state(0, "A1"), "clean");
}

#[test]
fn cross_sheet_runtime_guard_returns_cycle_when_static_bypassed() {
    // Build a cycle by going through Sheet::set_formula directly, which
    // does NOT have workbook-level cycle detection. Then read through
    // Workbook::get_cell. The workbook-scoped in-flight guard shared by
    // formula-inner atom reads must terminate recursive re-entry.
    let mut wb = Workbook::new();
    wb.add_sheet("Sheet2");
    wb.sheet_mut(0).unwrap().set_formula("A1", "=Sheet2!A1");
    wb.sheet_by_name_mut("Sheet2")
        .unwrap()
        .set_formula("A1", "=Sheet1!A1");

    // Reading either side must terminate (no infinite loop) and not
    // return a stale propagated number; cycle/error/null are all
    // acceptable outcomes for this defensive scenario, the key is
    // termination + no stale numeric.
    let v = wb.get_cell("Sheet1", "A1");
    assert!(
        matches!(v, Value::Null | Value::Error(_)),
        "expected Null/Error from cycle, got {:?}",
        v
    );
}

#[test]
fn workbook_set_formula_happy_path_values_propagate() {
    let mut wb = Workbook::new();
    wb.add_sheet("Data");
    let s1 = wb.index_of("Sheet1").unwrap();
    let sd = wb.index_of("Data").unwrap();
    wb.sheet_mut(sd).unwrap().set_cell("A1", Value::Number(7.0));
    assert!(wb.set_formula(s1, "B1", "=Data!A1*3"));
    assert_eq!(wb.get_cell("Sheet1", "B1"), Value::Number(21.0));
}

// === Workbook-scoped Store propagation acceptance ===

/// A workbook-routed source write publishes a changed materialized
/// cross-sheet formula through the shared Store dependency graph.
#[test]
fn cross_sheet_write_fires_dependent_subscriber() {
    let mut wb = Workbook::new();
    let data_idx = wb.add_sheet("Data");
    let s1 = wb.index_of("Sheet1").unwrap();

    wb.sheet_mut(data_idx)
        .unwrap()
        .set_cell("A1", Value::Number(5.0));
    assert!(wb.set_formula(s1, "B1", "=Data!A1*2"));

    // Subscribe AFTER the formula is installed so we measure only
    // fanout from the upcoming write.
    let changes = Rc::new(RefCell::new(0u32));
    let changes_clone = changes.clone();
    wb.sheet_mut(s1).unwrap().subscribe_cell("B1", move || {
        *changes_clone.borrow_mut() += 1;
    });

    wb.set_cell(data_idx, "A1", Value::Number(7.0));

    assert!(
        *changes.borrow() >= 1,
        "subscriber on Sheet1!B1 must fire when Data!A1 is written via wb.set_cell; got {}",
        *changes.borrow()
    );
    assert_eq!(
        wb.get_cell("Sheet1", "B1"),
        Value::Number(14.0),
        "formula must observe the new cross-sheet value on subsequent read"
    );
}

/// `sheet_mut` writes participate in cross-sheet propagation because every
/// attached sheet shares the workbook-scoped Store context.
#[test]
fn raw_sheet_write_uses_shared_store_cross_sheet_subscriber() {
    let mut wb = Workbook::new();
    let data_idx = wb.add_sheet("Data");
    let s1 = wb.index_of("Sheet1").unwrap();

    wb.sheet_mut(data_idx)
        .unwrap()
        .set_cell("A1", Value::Number(5.0));
    assert!(wb.set_formula(s1, "B1", "=Data!A1*2"));

    let changes = Rc::new(RefCell::new(0u32));
    let changes_clone = changes.clone();
    wb.sheet_mut(s1).unwrap().subscribe_cell("B1", move || {
        *changes_clone.borrow_mut() += 1;
    });

    wb.sheet_mut(data_idx)
        .unwrap()
        .set_cell("A1", Value::Number(7.0));

    assert_eq!(
        *changes.borrow(),
        1,
        "shared Store propagation should publish the changed formula once"
    );
    assert_eq!(wb.get_cell("Sheet1", "B1"), Value::Number(14.0));
}

/// Chained cross-sheet propagation: `Sheet1!D = =Sheet2!C`,
/// `Sheet2!C = =Sheet3!A`. A write to `Sheet3!A` must rederive both
/// materialized downstream formula atoms.
#[test]
fn cross_sheet_chain_fires_transitive_subscribers() {
    let mut wb = Workbook::new();
    let s2 = wb.add_sheet("Sheet2");
    let s3 = wb.add_sheet("Sheet3");
    let s1 = wb.index_of("Sheet1").unwrap();

    wb.sheet_mut(s3).unwrap().set_cell("A1", Value::Number(1.0));
    assert!(wb.set_formula(s2, "C1", "=Sheet3!A1"));
    assert!(wb.set_formula(s1, "D1", "=Sheet2!C1"));

    let s1_changes = Rc::new(RefCell::new(0u32));
    let s2_changes = Rc::new(RefCell::new(0u32));
    {
        let s1c = s1_changes.clone();
        wb.sheet_mut(s1).unwrap().subscribe_cell("D1", move || {
            *s1c.borrow_mut() += 1;
        });
        let s2c = s2_changes.clone();
        wb.sheet_mut(s2).unwrap().subscribe_cell("C1", move || {
            *s2c.borrow_mut() += 1;
        });
    }

    wb.set_cell(s3, "A1", Value::Number(99.0));

    assert!(
        *s2_changes.borrow() >= 1,
        "transitive subscriber on Sheet2!C1 must fire when Sheet3!A1 is written"
    );
    assert!(
        *s1_changes.borrow() >= 1,
        "transitive subscriber on Sheet1!D1 must fire through Sheet2!C1"
    );
    assert_eq!(wb.get_cell("Sheet1", "D1"), Value::Number(99.0));
}

/// Clearing a cross-sheet source publishes the same Store update as writing
/// `Value::Null`, so materialized downstream formulas rederive.
#[test]
fn cross_sheet_clear_fires_dependent_subscriber() {
    let mut wb = Workbook::new();
    let data_idx = wb.add_sheet("Data");
    let s1 = wb.index_of("Sheet1").unwrap();
    wb.sheet_mut(data_idx)
        .unwrap()
        .set_cell("A1", Value::Number(5.0));
    assert!(wb.set_formula(s1, "B1", "=Data!A1*2"));

    let changes = Rc::new(RefCell::new(0u32));
    let cc = changes.clone();
    wb.sheet_mut(s1).unwrap().subscribe_cell("B1", move || {
        *cc.borrow_mut() += 1;
    });

    wb.clear_cell(data_idx, "A1");
    assert!(*changes.borrow() >= 1);
}

// === C05: compact changed_ranges & per-cell HostCellDiff tests ===

fn cell_range(a: &str, b: &str) -> CellRange {
    CellRange::new(CellAddress::parse(a).unwrap(), CellAddress::parse(b).unwrap())
}

#[test]
fn mutation_compact_ranges_scattered_dense_lshape_and_256_fallback() {
    use crate::host::{HostCellInput, HostCellWrite, RawCellValue};
    use crate::workbook_history::{ClearSelectionMode, WorkbookHistory};

    let mut wb = Workbook::new();
    let mut history = WorkbookHistory::default();
    let key = wb.sheet_key(0).unwrap();

    // Scattered writes (0,0) and (99,25) must produce 2 exact ranges, not A1:Z100.
    history.write_host_cells(&mut wb, &[
        HostCellWrite { sheet: 0, row: 99, col: 25,
            input: HostCellInput::Literal { value: RawCellValue::Number { value: 2.0 } } },
        HostCellWrite { sheet: 0, row: 0, col: 0,
            input: HostCellInput::Literal { value: RawCellValue::Number { value: 1.0 } } },
    ]).unwrap();
    let fact = history.last_mutation().unwrap();
    assert_eq!(fact.changes, vec![(key, vec![cell_range("A1", "A1"), cell_range("Z100", "Z100")])]);
    // Diffs must be sorted by (row, col) regardless of write order.
    let diffs = &fact.cell_diffs.iter().find(|(k, _)| *k == key).unwrap().1;
    assert_eq!(diffs.len(), 2);
    assert_eq!((diffs[0].row, diffs[0].col), (0, 0));
    assert_eq!((diffs[1].row, diffs[1].col), (99, 25));

    // Single-snapshot sparse clear of scattered cells also produces 2 compact ranges.
    history.clear_selection(
        &mut wb, 0,
        &[(cell_range("A1", "Z100"), crate::StyleScope::Cell)],
        ClearSelectionMode::Contents,
    ).unwrap();
    assert_eq!(
        history.last_mutation().unwrap().changes,
        vec![(key, vec![cell_range("A1", "A1"), cell_range("Z100", "Z100")])],
    );

    // Dense 3x4 rectangle merges into a single rectangle A1:D3.
    let mut dense = Vec::new();
    for r in 0..3 {
        for c in 0..4 {
            dense.push(HostCellWrite {
                sheet: 0, row: r, col: c,
                input: HostCellInput::Literal { value: RawCellValue::Number { value: (r * 10 + c) as f64 } },
            });
        }
    }
    history.write_host_cells(&mut wb, &dense).unwrap();
    assert_eq!(history.last_mutation().unwrap().changes, vec![(key, vec![cell_range("A1", "D3")])]);

    // Two adjacent columns separated by a gap + L-shape produce minimal row-merged rectangles.
    let mut shapes = Workbook::new();
    let mut sh = WorkbookHistory::default();
    let skey = shapes.sheet_key(0).unwrap();
    let pts = [(0, 0), (0, 1), (1, 0), (1, 1), (0, 5), (1, 5), (2, 0)];
    let writes: Vec<_> = pts.iter().map(|&(row, col)| HostCellWrite {
        sheet: 0, row, col,
        input: HostCellInput::Literal { value: RawCellValue::Number { value: 1.0 } },
    }).collect();
    sh.write_host_cells(&mut shapes, &writes).unwrap();
    assert_eq!(
        sh.last_mutation().unwrap().changes,
        vec![(skey, vec![cell_range("A1", "B2"), cell_range("F1", "F2"), cell_range("A3", "A3")])],
    );

    // 256 isolated cells stay compact (256 ranges); 257 isolated cells fall back to 1 bounding box.
    let mut b256 = Workbook::new();
    let mut h256 = WorkbookHistory::default();
    let w256: Vec<_> = (0..256).map(|i| HostCellWrite {
        sheet: 0, row: i * 2, col: 0,
        input: HostCellInput::Literal { value: RawCellValue::Number { value: 1.0 } },
    }).collect();
    h256.write_host_cells(&mut b256, &w256).unwrap();
    assert_eq!(h256.last_mutation().unwrap().changes[0].1.len(), 256);

    let mut b257 = Workbook::new();
    let mut h257 = WorkbookHistory::default();
    let w257: Vec<_> = (0..257).map(|i| HostCellWrite {
        sheet: 0, row: i * 2, col: 0,
        input: HostCellInput::Literal { value: RawCellValue::Number { value: 1.0 } },
    }).collect();
    h257.write_host_cells(&mut b257, &w257).unwrap();
    assert_eq!(
        h257.last_mutation().unwrap().changes[0].1,
        vec![CellRange::new(CellAddress::new(0, 0), CellAddress::new(512, 0))],
    );
}

#[test]
fn mutation_cell_diffs_types_format_only_and_undo_redo_polarity() {
    use crate::host::{HostCellDiff, HostCellInput, HostCellWrite, RawCellSnapshot, RawCellValue};
    use crate::workbook_history::WorkbookHistory;

    let mut wb = Workbook::new();
    let mut history = WorkbookHistory::default();
    let key = wb.sheet_key(0).unwrap();

    // Insert diverse raw value types + formula.
    history.write_host_cells(&mut wb, &[
        HostCellWrite { sheet: 0, row: 0, col: 0,
            input: HostCellInput::Literal { value: RawCellValue::Number { value: 42.0 } } },
        HostCellWrite { sheet: 0, row: 0, col: 1,
            input: HostCellInput::Literal { value: RawCellValue::String { value: "hi".into() } } },
        HostCellWrite { sheet: 0, row: 0, col: 2,
            input: HostCellInput::Literal { value: RawCellValue::Boolean { value: true } } },
        HostCellWrite { sheet: 0, row: 0, col: 3,
            input: HostCellInput::Literal { value: RawCellValue::Error { code: "#DIV/0!".into() } } },
        HostCellWrite { sheet: 0, row: 0, col: 4,
            input: HostCellInput::Formula { formula: "=A1+1".into() } },
        HostCellWrite { sheet: 0, row: 0, col: 5,
            input: HostCellInput::Literal { value: RawCellValue::String { value: String::new() } } },
    ]).unwrap();

    let expected_forward = vec![
        HostCellDiff {
            row: 0, col: 0, before: None,
            after: Some(RawCellSnapshot { input: "42".into(), formula: None, value: RawCellValue::Number { value: 42.0 } }),
        },
        HostCellDiff {
            row: 0, col: 1, before: None,
            after: Some(RawCellSnapshot { input: "hi".into(), formula: None, value: RawCellValue::String { value: "hi".into() } }),
        },
        HostCellDiff {
            row: 0, col: 2, before: None,
            after: Some(RawCellSnapshot { input: "TRUE".into(), formula: None, value: RawCellValue::Boolean { value: true } }),
        },
        HostCellDiff {
            row: 0, col: 3, before: None,
            after: Some(RawCellSnapshot { input: "#DIV/0!".into(), formula: None, value: RawCellValue::Error { code: "#DIV/0!".into() } }),
        },
        HostCellDiff {
            row: 0, col: 4, before: None,
            after: Some(RawCellSnapshot { input: "=A1+1".into(), formula: Some("=A1+1".into()), value: RawCellValue::Blank }),
        },
        HostCellDiff {
            row: 0, col: 5, before: None,
            after: Some(RawCellSnapshot { input: String::new(), formula: None, value: RawCellValue::String { value: String::new() } }),
        },
    ];
    let fact = history.last_mutation().unwrap();
    assert!(!fact.cells_truncated);
    assert_eq!(fact.cell_diffs, vec![(key, expected_forward.clone())]);

    // Verify JSON contract: None -> null, omitted formula for literals, included formula for formulas.
    let json_num = serde_json::to_value(&expected_forward[0]).unwrap();
    assert_eq!(json_num, serde_json::json!({
        "row": 0, "col": 0, "before": null,
        "after": { "input": "42", "value": { "kind": "number", "value": 42.0 } }
    }));
    let json_formula = serde_json::to_value(&expected_forward[4]).unwrap();
    assert_eq!(json_formula, serde_json::json!({
        "row": 0, "col": 4, "before": null,
        "after": { "input": "=A1+1", "formula": "=A1+1", "value": { "kind": "blank" } }
    }));

    // Undo polarity: before = pre-undo (inserted values), after = post-undo (None).
    history.undo(&mut wb).unwrap();
    let expected_undo: Vec<_> = expected_forward.iter().map(|d| HostCellDiff {
        row: d.row, col: d.col, before: d.after.clone(), after: d.before.clone(),
    }).collect();
    assert_eq!(history.last_mutation().unwrap().cell_diffs, vec![(key, expected_undo)]);

    // Redo polarity restores forward diffs.
    history.redo(&mut wb).unwrap();
    assert_eq!(history.last_mutation().unwrap().cell_diffs, vec![(key, expected_forward)]);

    // Overwrite + delete polarity across commit / undo / redo.
    history.write_host_cells(&mut wb, &[
        HostCellWrite { sheet: 0, row: 0, col: 0,
            input: HostCellInput::Literal { value: RawCellValue::Number { value: 99.0 } } },
        HostCellWrite { sheet: 0, row: 0, col: 1,
            input: HostCellInput::Literal { value: RawCellValue::Blank } },
    ]).unwrap();
    let commit_diffs = history.last_mutation().unwrap().cell_diffs[0].1.clone();
    assert_eq!(commit_diffs[0].before.as_ref().unwrap().value, RawCellValue::Number { value: 42.0 });
    assert_eq!(commit_diffs[0].after.as_ref().unwrap().value, RawCellValue::Number { value: 99.0 });
    assert_eq!(commit_diffs[1].before.as_ref().unwrap().value, RawCellValue::String { value: "hi".into() });
    assert_eq!(commit_diffs[1].after, None);

    history.undo(&mut wb).unwrap();
    let undo_diffs = &history.last_mutation().unwrap().cell_diffs[0].1;
    assert_eq!(undo_diffs[0].before.as_ref().unwrap().value, RawCellValue::Number { value: 99.0 });
    assert_eq!(undo_diffs[0].after.as_ref().unwrap().value, RawCellValue::Number { value: 42.0 });
    assert_eq!(undo_diffs[1].before, None);
    assert_eq!(undo_diffs[1].after.as_ref().unwrap().value, RawCellValue::String { value: "hi".into() });

    // Format-only edit must report range but empty cell_diffs.
    let patch = crate::CellStyle { bold: Some(true), ..crate::CellStyle::default() };
    history.patch_format_selection(
        &mut wb, 0, &[(cell_range("A1", "B1"), crate::StyleScope::Cell)], patch.clone(),
    ).unwrap();
    let fmt_fact = history.last_mutation().unwrap();
    assert_eq!(fmt_fact.changes, vec![(key, vec![cell_range("A1", "B1")])]);
    assert!(fmt_fact.cell_diffs.is_empty());
    assert!(!fmt_fact.cells_truncated);

    // Row-style and column-style edits still report full-axis ranges with empty cell_diffs.
    history.patch_format_selection(
        &mut wb, 0, &[(cell_range("A3", "A3"), crate::StyleScope::Row)], patch.clone(),
    ).unwrap();
    let row_fact = history.last_mutation().unwrap();
    assert_eq!(
        row_fact.changes,
        vec![(key, vec![CellRange::new(CellAddress::new(2, 0), CellAddress::new(2, 16_383))])],
    );
    assert!(row_fact.cell_diffs.is_empty());

    history.patch_format_selection(
        &mut wb, 0, &[(cell_range("D1", "D1"), crate::StyleScope::Column)], patch,
    ).unwrap();
    let col_fact = history.last_mutation().unwrap();
    assert!(col_fact.changes[0].1.contains(&CellRange::new(CellAddress::new(0, 3), CellAddress::new(1_048_575, 3))));
    assert!(col_fact.cell_diffs.is_empty());
}

#[test]
fn mutation_cell_diffs_formula_references_and_truncation_cap() {
    use crate::clipboard::ClipboardPasteOptions;
    use crate::host::{RawCellValue, MAX_DIFF_CELLS};
    use crate::workbook_history::{ClearSelectionMode, WorkbookHistory};

    // FormulaSourceChange (references) in cross-sheet cut + undo/redo polarity.
    let mut wb = Workbook::new();
    wb.add_sheet("Target");
    wb.add_sheet("Audit");
    wb.set_cell(0, "A1", Value::Number(7.0));
    wb.set_formula(2, "J30", "=Sheet1!A1");
    let clip = wb.capture_clipboard(0, cell_range("A1", "A1"), true).unwrap();
    let mut history = WorkbookHistory::default();
    wb.paste_clipboard_with_history(
        &clip, 1, &ClipboardPasteOptions::new(cell_range("C4", "C4")), &mut history,
    ).unwrap();
    let audit_key = wb.sheet_key(2).unwrap();
    let audit_diffs = &history.last_mutation().unwrap().cell_diffs
        .iter().find(|(k, _)| *k == audit_key).unwrap().1;
    assert_eq!(audit_diffs.len(), 1);
    assert_eq!((audit_diffs[0].row, audit_diffs[0].col), (29, 9));
    assert_eq!(audit_diffs[0].before.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!A1"));
    assert_eq!(audit_diffs[0].after.as_ref().unwrap().formula.as_deref(), Some("=Target!C4"));

    history.undo(&mut wb).unwrap();
    let audit_undo = &history.last_mutation().unwrap().cell_diffs
        .iter().find(|(k, _)| *k == audit_key).unwrap().1;
    assert_eq!(audit_undo[0].before.as_ref().unwrap().formula.as_deref(), Some("=Target!C4"));
    assert_eq!(audit_undo[0].after.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!A1"));

    // Exact MAX_DIFF_CELLS (4096) does NOT truncate; 4097 DOES truncate.
    let mut big = Workbook::new();
    for r in 0..MAX_DIFF_CELLS as u32 {
        big.set_cell(0, &CellAddress::new(r, 0).to_string(), Value::Number(1.0));
    }
    let mut big_hist = WorkbookHistory::default();
    big_hist.clear_selection(
        &mut big, 0,
        &[(CellRange::new(CellAddress::new(0, 0), CellAddress::new(5000, 0)), crate::StyleScope::Cell)],
        ClearSelectionMode::Contents,
    ).unwrap();
    let exact = big_hist.last_mutation().unwrap();
    assert!(!exact.cells_truncated);
    assert_eq!(exact.cell_diffs[0].1.len(), MAX_DIFF_CELLS);
    assert_eq!(exact.cell_diffs[0].1[0].before.as_ref().unwrap().value, RawCellValue::Number { value: 1.0 });
    assert_eq!(exact.cell_diffs[0].1[0].after, None);

    let mut over = Workbook::new();
    for r in 0..(MAX_DIFF_CELLS as u32 + 1) {
        over.set_cell(0, &CellAddress::new(r, 0).to_string(), Value::Number(1.0));
    }
    let mut over_hist = WorkbookHistory::default();
    over_hist.clear_selection(
        &mut over, 0,
        &[(CellRange::new(CellAddress::new(0, 0), CellAddress::new(5000, 0)), crate::StyleScope::Cell)],
        ClearSelectionMode::Contents,
    ).unwrap();
    let truncated = over_hist.last_mutation().unwrap();
    assert!(truncated.cells_truncated);
    assert_eq!(truncated.cell_diffs[0].1.len(), MAX_DIFF_CELLS);
    // Compact range still covers all 4097 cleared cells.
    assert_eq!(
        truncated.changes[0].1,
        vec![CellRange::new(CellAddress::new(0, 0), CellAddress::new(MAX_DIFF_CELLS as u32, 0))],
    );

    // Cross-sheet truncation: 3000 cells on Sheet1 + 2000 on Sheet2 -> capped at 4096 total.
    let mut multi = Workbook::new();
    multi.add_sheet("Second");
    let mut multi_hist = WorkbookHistory::default();
    let mut targets = Vec::new();
    for r in 0..3000u32 {
        multi.set_cell(0, &CellAddress::new(r, 0).to_string(), Value::Number(1.0));
    }
    for r in 0..2000u32 {
        multi.set_cell(1, &CellAddress::new(r, 0).to_string(), Value::Number(2.0));
    }
    targets.push((0, CellRange::new(CellAddress::new(0, 0), CellAddress::new(2999, 0)), true));
    targets.push((1, CellRange::new(CellAddress::new(0, 0), CellAddress::new(1999, 0)), true));
    multi_hist.begin_ranges(&multi, 0, targets[0].1, "Clear two sheets", &targets, false).unwrap();
    for r in 0..3000u32 { multi.clear_cell(0, &CellAddress::new(r, 0).to_string()); }
    for r in 0..2000u32 { multi.clear_cell(1, &CellAddress::new(r, 0).to_string()); }
    multi_hist.finish(&mut multi, true).unwrap();
    let mf = multi_hist.last_mutation().unwrap();
    assert!(mf.cells_truncated);
    let total: usize = mf.cell_diffs.iter().map(|(_, d)| d.len()).sum();
    assert_eq!(total, MAX_DIFF_CELLS);
    assert_eq!(mf.cell_diffs.len(), 2);
    assert_eq!(mf.cell_diffs[0].1.len(), 3000);
    assert_eq!(mf.cell_diffs[1].1.len(), MAX_DIFF_CELLS - 3000);
    assert_eq!(mf.changes.len(), 2);
}

#[test]
fn mutation_cell_diffs_cumulative_byte_budget_single_and_cross_sheet() {
    use crate::host::{HostCellDiff, MAX_DIFF_BYTES, MAX_DIFF_CELLS};
    use crate::workbook_history::WorkbookHistory;

    let payload = "x".repeat(32 * 1024);
    let mut wb = Workbook::new();
    let mut history = WorkbookHistory::default();
    let key = wb.sheet_key(0).unwrap();
    let range = CellRange::new(CellAddress::new(0, 0), CellAddress::new(199, 0));

    history.begin(&wb, 0, range, "Write 200 large cells", true).unwrap();
    for r in 0..200u32 {
        wb.set_cell(0, &CellAddress::new(r, 0).to_string(), Value::Text(payload.clone().into()));
    }
    history.finish(&mut wb, true).unwrap();

    let fact = history.last_mutation().unwrap();
    assert!(fact.cells_truncated);
    assert_eq!(fact.changes, vec![(key, vec![range])]);
    let diffs = &fact.cell_diffs.iter().find(|(k, _)| *k == key).unwrap().1;
    let diff_count = diffs.len();
    assert!(diff_count > 0);
    assert!(diff_count < 200 && diff_count < MAX_DIFF_CELLS);
    // Each 32 KiB string literal stores both `input` and `value`, so per-diff cost > 64 KiB.
    assert!(diffs[0].estimated_bytes() > 64 * 1024);
    let total_bytes: usize = diffs.iter().map(HostCellDiff::estimated_bytes).sum();
    assert!(total_bytes <= MAX_DIFF_BYTES);
    assert!(total_bytes + diffs[0].estimated_bytes() > MAX_DIFF_BYTES);

    // Undo also enforces the same cumulative byte budget with reversed polarity.
    history.undo(&mut wb).unwrap();
    let undo_fact = history.last_mutation().unwrap();
    assert!(undo_fact.cells_truncated);
    assert_eq!(undo_fact.changes, vec![(key, vec![range])]);
    let undo_diffs = &undo_fact.cell_diffs[0].1;
    assert_eq!(undo_diffs.len(), diff_count);
    assert!(undo_diffs[0].before.is_some());
    assert!(undo_diffs[0].after.is_none());
    assert!(undo_diffs.iter().map(HostCellDiff::estimated_bytes).sum::<usize>() <= MAX_DIFF_BYTES);

    // Cross-sheet byte budget: 40 x 32 KiB on Sheet1 + 40 x 32 KiB on Sheet2 (> 4 MiB total).
    let mut multi = Workbook::new();
    multi.add_sheet("Second");
    let k0 = multi.sheet_key(0).unwrap();
    let k1 = multi.sheet_key(1).unwrap();
    let r40 = CellRange::new(CellAddress::new(0, 0), CellAddress::new(39, 0));
    let mut mh = WorkbookHistory::default();
    mh.begin_ranges(&multi, 0, r40, "Write two large sheets", &[(0, r40, true), (1, r40, true)], false).unwrap();
    for r in 0..40u32 {
        let addr = CellAddress::new(r, 0).to_string();
        multi.set_cell(0, &addr, Value::Text(payload.clone().into()));
        multi.set_cell(1, &addr, Value::Text(payload.clone().into()));
    }
    mh.finish(&mut multi, true).unwrap();
    let mf = mh.last_mutation().unwrap();
    assert!(mf.cells_truncated);
    assert_eq!(mf.changes, vec![(k0, vec![r40]), (k1, vec![r40])]);
    assert_eq!(mf.cell_diffs.len(), 2);
    assert_eq!(mf.cell_diffs[0].1.len(), 40);
    assert!(!mf.cell_diffs[1].1.is_empty() && mf.cell_diffs[1].1.len() < 40);
    let multi_bytes: usize = mf.cell_diffs.iter()
        .flat_map(|(_, d)| d.iter())
        .map(HostCellDiff::estimated_bytes)
        .sum();
    assert!(multi_bytes <= MAX_DIFF_BYTES);
}

#[test]
fn mutation_cell_diffs_merge_discard_commit_undo_redo_and_unmerge() {
    use crate::host::RawCellValue;
    use crate::workbook_history::WorkbookHistory;
    use crate::MergeAction;

    let mut wb = Workbook::new();
    let key = wb.sheet_key(0).unwrap();
    wb.set_cell(0, "A1", Value::Text("keep".into()));
    wb.set_cell(0, "B1", Value::Text("drop".into()));

    let mut history = WorkbookHistory::default();
    let target = cell_range("A1", "B1");
    assert!(history.merge_cells(&mut wb, 0, target, MergeAction::Merge, true).unwrap());

    let commit = history.last_mutation().unwrap();
    assert!(!commit.cells_truncated);
    assert_eq!(commit.changes, vec![(key, vec![target])]);
    let commit_diffs = &commit.cell_diffs.iter().find(|(k, _)| *k == key).unwrap().1;
    assert_eq!(commit_diffs.len(), 1);
    assert_eq!((commit_diffs[0].row, commit_diffs[0].col), (0, 1));
    assert_eq!(commit_diffs[0].before.as_ref().unwrap().value, RawCellValue::String { value: "drop".into() });
    assert_eq!(commit_diffs[0].after, None);

    history.undo(&mut wb).unwrap();
    let undo = history.last_mutation().unwrap();
    assert!(!undo.cells_truncated);
    assert_eq!(undo.changes, vec![(key, vec![target])]);
    let undo_diffs = &undo.cell_diffs.iter().find(|(k, _)| *k == key).unwrap().1;
    assert_eq!(undo_diffs.len(), 1);
    assert_eq!((undo_diffs[0].row, undo_diffs[0].col), (0, 1));
    assert_eq!(undo_diffs[0].before, None);
    assert_eq!(undo_diffs[0].after.as_ref().unwrap().value, RawCellValue::String { value: "drop".into() });

    history.redo(&mut wb).unwrap();
    let redo = history.last_mutation().unwrap();
    assert!(!redo.cells_truncated);
    let redo_diffs = &redo.cell_diffs.iter().find(|(k, _)| *k == key).unwrap().1;
    assert_eq!(redo_diffs.len(), 1);
    assert_eq!((redo_diffs[0].row, redo_diffs[0].col), (0, 1));
    assert_eq!(redo_diffs[0].before.as_ref().unwrap().value, RawCellValue::String { value: "drop".into() });
    assert_eq!(redo_diffs[0].after, None);

    // Unmerge changes geometry only: no cell_diffs and not truncated.
    assert!(history.merge_cells(&mut wb, 0, target, MergeAction::Unmerge, false).unwrap());
    let unmerge = history.last_mutation().unwrap();
    assert!(!unmerge.cells_truncated);
    assert_eq!(unmerge.changes, vec![(key, vec![target])]);
    assert!(unmerge.cell_diffs.is_empty());
}

#[test]
fn mutation_cell_diffs_cell_shift_commit_undo_redo() {
    use crate::host::{HostCellDiff, RawCellSnapshot, RawCellValue};
    use crate::workbook::CellShiftDirection;
    use crate::workbook_history::WorkbookHistory;

    let num = |n: f64| Some(RawCellSnapshot {
        input: n.to_string(),
        formula: None,
        value: RawCellValue::Number { value: n },
    });

    let mut wb = Workbook::new();
    wb.add_sheet("Audit");
    let k0 = wb.sheet_key(0).unwrap();
    let k1 = wb.sheet_key(1).unwrap();
    wb.set_cell(0, "B1", Value::Number(10.0));
    wb.set_cell(0, "B2", Value::Number(20.0));
    wb.set_cell(0, "B3", Value::Number(30.0));
    wb.set_formula(1, "D5", "=Sheet1!B2");

    let mut history = WorkbookHistory::default();
    assert!(history.shift_cells(&mut wb, 0, cell_range("B1", "B1"), CellShiftDirection::DeleteUp).unwrap());
    let expected_delete = vec![
        HostCellDiff { row: 0, col: 1, before: num(10.0), after: num(20.0) },
        HostCellDiff { row: 1, col: 1, before: num(20.0), after: num(30.0) },
        HostCellDiff { row: 2, col: 1, before: num(30.0), after: None },
    ];
    let del_fact = history.last_mutation().unwrap();
    assert!(!del_fact.cells_truncated);
    assert_eq!(del_fact.cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_delete);
    let audit_del = &del_fact.cell_diffs.iter().find(|(k, _)| *k == k1).unwrap().1;
    assert_eq!(audit_del.len(), 1);
    assert_eq!((audit_del[0].row, audit_del[0].col), (4, 3));
    assert_eq!(audit_del[0].before.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B2"));
    assert_eq!(audit_del[0].after.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B1"));

    history.undo(&mut wb).unwrap();
    let expected_delete_undo: Vec<_> = expected_delete.iter().map(|d| HostCellDiff {
        row: d.row, col: d.col, before: d.after.clone(), after: d.before.clone(),
    }).collect();
    let undo_fact = history.last_mutation().unwrap();
    assert!(!undo_fact.cells_truncated);
    assert_eq!(undo_fact.cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_delete_undo);
    let audit_undo = &undo_fact.cell_diffs.iter().find(|(k, _)| *k == k1).unwrap().1;
    assert_eq!(audit_undo[0].before.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B1"));
    assert_eq!(audit_undo[0].after.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B2"));

    history.redo(&mut wb).unwrap();
    let redo_fact = history.last_mutation().unwrap();
    assert!(!redo_fact.cells_truncated);
    assert_eq!(redo_fact.cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_delete);

    // InsertDown on B1 shifts B1:B3 -> B2:B4.
    history.undo(&mut wb).unwrap();
    assert!(history.shift_cells(&mut wb, 0, cell_range("B1", "B1"), CellShiftDirection::InsertDown).unwrap());
    let expected_insert = vec![
        HostCellDiff { row: 0, col: 1, before: num(10.0), after: None },
        HostCellDiff { row: 1, col: 1, before: num(20.0), after: num(10.0) },
        HostCellDiff { row: 2, col: 1, before: num(30.0), after: num(20.0) },
        HostCellDiff { row: 3, col: 1, before: None, after: num(30.0) },
    ];
    let ins_fact = history.last_mutation().unwrap();
    assert!(!ins_fact.cells_truncated);
    assert_eq!(ins_fact.cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_insert);
    let audit_ins = &ins_fact.cell_diffs.iter().find(|(k, _)| *k == k1).unwrap().1;
    assert_eq!(audit_ins[0].before.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B2"));
    assert_eq!(audit_ins[0].after.as_ref().unwrap().formula.as_deref(), Some("=Sheet1!B3"));

    history.undo(&mut wb).unwrap();
    let expected_insert_undo: Vec<_> = expected_insert.iter().map(|d| HostCellDiff {
        row: d.row, col: d.col, before: d.after.clone(), after: d.before.clone(),
    }).collect();
    assert_eq!(history.last_mutation().unwrap().cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_insert_undo);

    history.redo(&mut wb).unwrap();
    assert_eq!(history.last_mutation().unwrap().cell_diffs.iter().find(|(k, _)| *k == k0).unwrap().1, expected_insert);
}

#[test]
fn mutation_incomplete_flag_for_structure_subtotal_consolidate_and_table_create() {
    use crate::consolidate::{ConsolidateFunction, ConsolidateRequest, ConsolidateSource};
    use crate::shift::ShiftEdit;
    use crate::subtotal::{
        SubtotalAction, SubtotalCalculation, SubtotalFunction, SubtotalPlacement,
        SubtotalRequest, SubtotalSettings,
    };
    use crate::workbook_history::WorkbookHistory;

    // 1. Structure (RowInsert + RowDelete) sets cells_truncated = true across commit/undo/redo.
    let mut wb = Workbook::new();
    wb.set_cell(0, "A1", Value::Number(1.0));
    wb.set_cell(0, "A2", Value::Number(2.0));
    let mut history = WorkbookHistory::default();
    assert!(history.edit_structure(&mut wb, 0, ShiftEdit::RowInsert { at: 1, count: 1 }).unwrap());
    assert!(history.last_mutation().unwrap().cells_truncated);
    history.undo(&mut wb).unwrap();
    assert!(history.last_mutation().unwrap().cells_truncated);
    history.redo(&mut wb).unwrap();
    assert!(history.last_mutation().unwrap().cells_truncated);

    assert!(history.edit_structure(&mut wb, 0, ShiftEdit::RowDelete { at: 1, count: 1 }).unwrap());
    assert!(history.last_mutation().unwrap().cells_truncated);

    // 2. Subtotal sets cells_truncated = true.
    let mut sub_wb = Workbook::new();
    sub_wb.set_cell(0, "A1", Value::Text("Dept".into()));
    sub_wb.set_cell(0, "B1", Value::Text("Sales".into()));
    sub_wb.set_cell(0, "A2", Value::Text("East".into()));
    sub_wb.set_cell(0, "B2", Value::Number(10.0));
    sub_wb.set_cell(0, "A3", Value::Text("East".into()));
    sub_wb.set_cell(0, "B3", Value::Number(20.0));
    let mut sub_hist = WorkbookHistory::default();
    let req = SubtotalRequest {
        sheet: 0,
        selection: cell_range("A1", "B3"),
        row_count: 100,
        col_count: 26,
        action: SubtotalAction::Apply(SubtotalSettings {
            group_by_column: 0,
            calculation: SubtotalCalculation {
                function: SubtotalFunction::Sum,
                columns: vec![1],
            },
            placement: SubtotalPlacement::Below,
            replace: true,
            total_suffix: "Total".into(),
            grand_total: "Grand Total".into(),
        }),
    };
    assert!(sub_hist.change_subtotals(&mut sub_wb, &req).unwrap().is_some());
    assert!(sub_hist.last_mutation().unwrap().cells_truncated);
    sub_hist.undo(&mut sub_wb).unwrap();
    assert!(sub_hist.last_mutation().unwrap().cells_truncated);

    // 3. Consolidate sets cells_truncated = true.
    let mut cons_wb = Workbook::new();
    cons_wb.set_cell(0, "A1", Value::Number(3.0));
    cons_wb.set_cell(0, "B1", Value::Number(4.0));
    let mut cons_hist = WorkbookHistory::default();
    let creq = ConsolidateRequest {
        function: ConsolidateFunction::Sum,
        sources: vec![
            ConsolidateSource { sheet: 0, range: cell_range("A1", "A1") },
            ConsolidateSource { sheet: 0, range: cell_range("B1", "B1") },
        ],
        sheet: 0,
        destination: CellAddress::parse("D1").unwrap(),
        top_row: false,
        left_column: false,
        create_links: false,
        row_count: 100,
        col_count: 26,
    };
    cons_hist.consolidate(&mut cons_wb, &creq, None).unwrap();
    assert!(cons_hist.last_mutation().unwrap().cells_truncated);

    // 4. TableCreate sets cells_truncated = true.
    let mut tbl_wb = Workbook::new();
    tbl_wb.set_cell(0, "A1", Value::Text("Item".into()));
    tbl_wb.set_cell(0, "A2", Value::Text("Widget".into()));
    let mut tbl_hist = WorkbookHistory::default();
    tbl_hist.create_table(&mut tbl_wb, 0, cell_range("A1", "A2"), Some("Sales")).unwrap();
    assert!(tbl_hist.last_mutation().unwrap().cells_truncated);
}
