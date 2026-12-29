//! 宿主只交换原始类型；值、公式求值与原子提交始终由 Rust 持有。
mod transaction;
mod snapshot_changes;
mod rule_changes;
pub(crate) use snapshot_changes::{changed_ranges, changed_ranges_from_pairs, collect_cell_diffs};
pub(crate) use rule_changes::{conditional_ranges, validation_ranges};
use crate::{CellAddress, CellRange, CellSnapshot, Workbook};
use einfach_core::{Value, ValueError};
use serde::{Deserialize, Serialize};

pub const MAX_CELLS: usize = 4096;
pub const MAX_DIFF_CELLS: usize = 4096;
pub const MAX_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_DIFF_BYTES: usize = MAX_BYTES;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum RawCellValue {
    Number { value: f64 },
    String { value: String },
    Boolean { value: bool },
    Blank,
    Error { code: String },
}

impl RawCellValue {
    pub fn into_value(self) -> Result<Value, &'static str> {
        Ok(match self {
            Self::Number { value } if value.is_finite() => Value::Number(value),
            Self::Number { .. } => return Err("NON_FINITE_NUMBER"),
            Self::String { value } => Value::Text(value.into()),
            Self::Boolean { value } => Value::Boolean(value),
            Self::Blank => Value::Null,
            Self::Error { code } => Value::Error([
                ValueError::Null, ValueError::DivisionByZero, ValueError::NotAvailable,
                ValueError::InvalidRef, ValueError::InvalidValue, ValueError::InvalidName,
                ValueError::CyclicRef, ValueError::Overflow, ValueError::WrongType,
                ValueError::WrongArgCount, ValueError::Spill, ValueError::Calc, ValueError::Busy,
            ].into_iter().find(|value| value.to_string() == code).ok_or("INVALID_ERROR_CODE")?),
        })
    }

    fn from_value(value: Value) -> Result<Self, &'static str> {
        Ok(match value {
            Value::Number(value) => Self::Number { value },
            Value::Text(value) => Self::String { value: value.to_string() },
            Value::Boolean(value) => Self::Boolean { value },
            Value::Error(error) => Self::Error { code: error.to_string() },
            Value::Array(array) => return Self::from_value(array.get(0, 0).cloned().unwrap_or(Value::Null)),
            Value::Null => Self::Blank,
            _ => return Err("HOST_VALUE_UNSUPPORTED"),
        })
    }

    pub fn estimated_bytes(&self) -> usize {
        match self {
            Self::String { value } => value.len(),
            Self::Error { code } => code.len(),
            Self::Number { .. } | Self::Boolean { .. } | Self::Blank => 0,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum HostCellInput {
    Literal { value: RawCellValue },
    Formula { formula: String },
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HostCellWrite {
    pub sheet: usize,
    pub row: u32,
    pub col: u32,
    pub input: HostCellInput,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RawCellSnapshot {
    pub input: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    pub value: RawCellValue,
}

impl RawCellSnapshot {
    pub(crate) fn formula(formula: String) -> Self {
        Self { input: formula.clone(), formula: Some(formula), value: RawCellValue::Blank }
    }

    pub(crate) fn from_cell_snapshot(cell: &CellSnapshot) -> Option<Self> {
        if let Some(formula) = &cell.formula {
            let value = cell
                .value
                .as_ref()
                .and_then(|v| RawCellValue::from_value(v.clone()).ok())
                .unwrap_or(RawCellValue::Blank);
            return Some(Self { input: formula.clone(), formula: Some(formula.clone()), value });
        }
        let raw = RawCellValue::from_value(cell.value.clone()?).ok()?;
        if raw == RawCellValue::Blank {
            return None;
        }
        Some(Self { input: raw_input(None, &raw), formula: None, value: raw })
    }

    pub fn estimated_bytes(&self) -> usize {
        128usize
            .saturating_add(self.input.len())
            .saturating_add(self.formula.as_ref().map_or(0, String::len))
            .saturating_add(self.value.estimated_bytes())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct HostCellDiff {
    pub row: u32,
    pub col: u32,
    pub before: Option<RawCellSnapshot>,
    pub after: Option<RawCellSnapshot>,
}

impl HostCellDiff {
    pub fn estimated_bytes(&self) -> usize {
        128usize
            .saturating_add(self.before.as_ref().map_or(0, RawCellSnapshot::estimated_bytes))
            .saturating_add(self.after.as_ref().map_or(0, RawCellSnapshot::estimated_bytes))
    }
}

struct ByteCounter(usize);

impl std::fmt::Write for ByteCounter {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        self.0 = self.0.saturating_add(s.len());
        Ok(())
    }
}

fn display_len(value: impl std::fmt::Display) -> usize {
    use std::fmt::Write;
    let mut counter = ByteCounter(0);
    let _ = write!(&mut counter, "{value}");
    counter.0
}

fn scalar_value_ref(mut value: &Value) -> Option<&Value> {
    loop {
        match value {
            Value::Array(array) => match array.get(0, 0) {
                Some(first) => value = first,
                None => return Some(&Value::Null),
            },
            Value::Number(_) | Value::Text(_) | Value::Boolean(_) | Value::Error(_) | Value::Null => {
                return Some(value);
            }
            _ => return None,
        }
    }
}

fn scalar_eq_raw(a: Option<&Value>, b: Option<&Value>, exact_number_sign: bool) -> bool {
    match (a.unwrap_or(&Value::Null), b.unwrap_or(&Value::Null)) {
        (Value::Number(x), Value::Number(y)) => {
            x == y && (!exact_number_sign || x.is_sign_positive() == y.is_sign_positive())
        }
        (Value::Text(x), Value::Text(y)) => x == y,
        (Value::Boolean(x), Value::Boolean(y)) => x == y,
        (Value::Error(x), Value::Error(y)) => x == y,
        (Value::Null, Value::Null) => true,
        _ => false,
    }
}

fn scalar_value_estimated_bytes(value: &Value) -> usize {
    match value {
        Value::Text(text) => text.len(),
        Value::Error(error) => display_len(error),
        Value::Number(_) | Value::Boolean(_) | Value::Null => 0,
        _ => 0,
    }
}

fn scalar_input_len(value: &Value) -> usize {
    match value {
        Value::Number(value) => display_len(value),
        Value::Text(text) => text.len(),
        Value::Boolean(value) => if *value { 4 } else { 5 },
        Value::Error(error) => display_len(error),
        Value::Null => 0,
        _ => 0,
    }
}

enum CellSnapshotView<'a> {
    Formula { formula: &'a str, value: Option<&'a Value> },
    Literal(&'a Value),
}

impl<'a> CellSnapshotView<'a> {
    fn from_cell(cell: &'a CellSnapshot) -> Option<Self> {
        if let Some(formula) = &cell.formula {
            let value = cell
                .value
                .as_ref()
                .and_then(scalar_value_ref)
                .filter(|v| !matches!(v, Value::Null));
            return Some(Self::Formula { formula, value });
        }
        let scalar = cell.value.as_ref().and_then(scalar_value_ref)?;
        if matches!(scalar, Value::Null) {
            return None;
        }
        Some(Self::Literal(scalar))
    }

    fn eq_raw(&self, other: &Self) -> bool {
        match (self, other) {
            (
                Self::Formula { formula: f1, value: v1 },
                Self::Formula { formula: f2, value: v2 },
            ) => f1 == f2 && scalar_eq_raw(*v1, *v2, false),
            (Self::Literal(v1), Self::Literal(v2)) => scalar_eq_raw(Some(*v1), Some(*v2), true),
            _ => false,
        }
    }

    fn estimated_bytes(&self) -> usize {
        match self {
            Self::Formula { formula, value } => {
                let value_bytes = value.map_or(0, scalar_value_estimated_bytes);
                128usize
                    .saturating_add(formula.len())
                    .saturating_add(formula.len())
                    .saturating_add(value_bytes)
            }
            Self::Literal(value) => 128usize
                .saturating_add(scalar_input_len(value))
                .saturating_add(scalar_value_estimated_bytes(value)),
        }
    }
}

/// 在分配 `RawCellSnapshot` 之前检查两个快照是否真实变化并估算 diff 字节预算。
pub(crate) fn estimate_cell_diff_bytes(
    from: Option<&CellSnapshot>,
    to: Option<&CellSnapshot>,
) -> Option<usize> {
    let before = from.and_then(CellSnapshotView::from_cell);
    let after = to.and_then(CellSnapshotView::from_cell);
    let equal = match (&before, &after) {
        (None, None) => true,
        (Some(a), Some(b)) => a.eq_raw(b),
        _ => false,
    };
    if equal {
        return None;
    }
    Some(
        128usize
            .saturating_add(before.as_ref().map_or(0, CellSnapshotView::estimated_bytes))
            .saturating_add(after.as_ref().map_or(0, CellSnapshotView::estimated_bytes)),
    )
}

fn raw_input(formula: Option<&String>, raw: &RawCellValue) -> String {
    formula.cloned().unwrap_or_else(|| match raw {
        RawCellValue::Number { value } => value.to_string(),
        RawCellValue::String { value } => value.clone(),
        RawCellValue::Boolean { value } => if *value { "TRUE" } else { "FALSE" }.into(),
        RawCellValue::Error { code } => code.clone(),
        RawCellValue::Blank => String::new(),
    })
}

#[derive(Clone, Debug, Serialize)]
pub struct RawWorkbookCell {
    pub row: u32,
    pub col: u32,
    pub input: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    pub value: RawCellValue,
}

/// 稀疏读取省略无输入的空格；公式返回当前原生值，读取会触发惰性求值。
pub fn read_range(workbook: &Workbook, sheet: usize, range: CellRange)
    -> Result<Vec<RawWorkbookCell>, &'static str>
{
    validate_range(workbook, sheet, range)?;
    let mut cells = Vec::new();
    let mut failure = None;
    let mut bytes = 0;
    workbook.for_each_sparse_range_cell(sheet, range, |addr, value| {
        if failure.is_some() { return; }
        let target = workbook.sheet(sheet).unwrap();
        if target.spill_anchor_for(addr).is_some_and(|anchor| anchor != addr) { return; }
        let formula = target.get_formula(&addr.to_string());
        let raw = match RawCellValue::from_value(value) {
            Ok(value) => value,
            Err(error) => { failure = Some(error); return; },
        };
        let input = raw_input(formula.as_ref(), &raw);
        bytes += input.len() * 2 + 128;
        if cells.len() >= MAX_CELLS || bytes > MAX_BYTES {
            failure = Some("HOST_READ_BUDGET_EXCEEDED"); return;
        }
        cells.push(RawWorkbookCell { row: addr.row, col: addr.col, input, formula, value: raw });
    });
    if let Some(error) = failure { return Err(error); }
    cells.sort_by_key(|cell| (cell.row, cell.col));
    Ok(cells)
}

pub(crate) fn validate_range(workbook: &Workbook, sheet: usize, range: CellRange)
    -> Result<(), &'static str>
{
    if workbook.sheet(sheet).is_none() { return Err("INVALID_SHEET"); }
    if range.start.row > range.end.row || range.start.col > range.end.col
        || range.end.row >= 1_048_576 || range.end.col >= 16_384 {
        return Err("INVALID_RANGE");
    }
    Ok(())
}

pub(crate) fn address(cell: &HostCellWrite) -> CellAddress {
    CellAddress::new(cell.row, cell.col)
}
