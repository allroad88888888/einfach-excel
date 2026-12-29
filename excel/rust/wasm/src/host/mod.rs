// 宿主协议只暴露原始值与一次原生事务；不复用会清历史的 bulk import。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HostRangeJSON {
    row_start: u32,
    row_end: u32,
    col_start: u32,
    col_end: u32,
}

impl HostRangeJSON {
    fn range(&self) -> CellRange {
        CellRange::new(CellAddress::new(self.row_start, self.col_start),
            CellAddress::new(self.row_end, self.col_end))
    }
    fn from_range(range: CellRange) -> Self {
        Self { row_start: range.start.row, row_end: range.end.row,
            col_start: range.start.col, col_end: range.end.col }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HostReadTargetJSON { sheet: usize, range: HostRangeJSON }

#[derive(Serialize)]
struct HostReadResultJSON {
    sheet: usize,
    range: HostRangeJSON,
    cells: Vec<einfach_excel_core::host::RawWorkbookCell>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostMutationChangeJSON {
    sheet_key: String,
    ranges: Vec<HostRangeJSON>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    cells: Vec<einfach_excel_core::host::HostCellDiff>,
}

fn host_is_false(v: &bool) -> bool { !*v }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostMutationJSON {
    sequence: u64,
    changes: Vec<HostMutationChangeJSON>,
    #[serde(skip_serializing_if = "host_is_false")]
    cells_truncated: bool,
}

#[wasm_bindgen]
impl WasmWorkbook {
    pub fn host_read_ranges(&self, targets: JsValue) -> Result<JsValue, JsValue> {
        let targets: Vec<HostReadTargetJSON> = serde_wasm_bindgen::from_value(targets)
            .map_err(|error| JsValue::from_str(&error.to_string()))?;
        if targets.len() > 64 { return Err(JsValue::from_str("HOST_READ_BUDGET_EXCEEDED")); }
        let mut out = Vec::new();
        let mut count = 0;
        let mut bytes = 0;
        for target in targets {
            let cells = einfach_excel_core::host::read_range(&self.workbook, target.sheet,
                target.range.range()).map_err(JsValue::from_str)?;
            count += cells.len();
            bytes += cells.iter().map(|cell| cell.input.len() * 2 + 128).sum::<usize>();
            if count > einfach_excel_core::host::MAX_CELLS || bytes > einfach_excel_core::host::MAX_BYTES {
                return Err(JsValue::from_str("HOST_READ_BUDGET_EXCEEDED"));
            }
            out.push(HostReadResultJSON { sheet: target.sheet, range: target.range, cells });
        }
        serde_wasm_bindgen::to_value(&out).map_err(|error| JsValue::from_str(&error.to_string()))
    }

    pub fn host_write_cells(&mut self, cells: JsValue) -> Result<bool, JsValue> {
        let cells: Vec<einfach_excel_core::host::HostCellWrite> = serde_wasm_bindgen::from_value(cells)
            .map_err(|error| JsValue::from_str(&error.to_string()))?;
        self.history.write_host_cells(&mut self.workbook, &cells).map_err(JsValue::from_str)
    }

    pub fn host_mutation_state(&self) -> Result<JsValue, JsValue> {
        self.host_mutation_json()
            .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
            .map_err(|error| JsValue::from_str(&error.to_string()))
    }
}

impl WasmWorkbook {
    fn host_mutation_json(&self) -> HostMutationJSON {
        let fact = self.history.last_mutation();
        HostMutationJSON {
            sequence: self.history.mutation_sequence(),
            changes: fact.map(|fact| fact.changes.iter().map(|(key, ranges)| {
                let cells = fact.cell_diffs.iter()
                    .find(|(diff_key, _)| diff_key == key)
                    .map(|(_, diffs)| diffs.clone())
                    .unwrap_or_default();
                HostMutationChangeJSON {
                    sheet_key: key.to_string(),
                    ranges: ranges.iter().copied().map(HostRangeJSON::from_range).collect(),
                    cells,
                }
            }).collect()).unwrap_or_default(),
            cells_truncated: fact.is_some_and(|fact| fact.cells_truncated),
        }
    }
}

#[cfg(test)]
mod host_mutation_wire_tests {
    use super::*;

    #[test]
    fn host_mutation_json_contract_omits_empty_cells_and_false_truncated() {
        let mut wb = WasmWorkbook::new();
        let initial = serde_json::to_value(wb.host_mutation_json()).unwrap();
        assert_eq!(initial, serde_json::json!({ "sequence": 0, "changes": [] }));

        // Format-only edit omits `cells` and `cellsTruncated`.
        let patch = CellStyle { bold: Some(true), ..CellStyle::default() };
        let r = CellRange::single(CellAddress::new(0, 0));
        wb.history.patch_format_selection(&mut wb.workbook, 0, &[(r, StyleScope::Cell)], patch).unwrap();
        let fmt_json = serde_json::to_value(wb.host_mutation_json()).unwrap();
        assert!(fmt_json.get("cellsTruncated").is_none());
        assert!(fmt_json["changes"][0].get("cells").is_none());

        // Cell value edit includes `cells` with `before: null` and omits `cellsTruncated`.
        wb.history.set_cell_input(&mut wb.workbook, 0, "A1", "42").unwrap();
        let edit_json = serde_json::to_value(wb.host_mutation_json()).unwrap();
        assert!(edit_json.get("cellsTruncated").is_none());
        assert_eq!(edit_json["changes"][0]["cells"], serde_json::json!([{
            "row": 0, "col": 0, "before": null,
            "after": { "input": "42", "value": { "kind": "number", "value": 42.0 } }
        }]));

        // Undo reverses before/after polarity.
        wb.history.undo(&mut wb.workbook).unwrap();
        let undo_json = serde_json::to_value(wb.host_mutation_json()).unwrap();
        assert_eq!(undo_json["changes"][0]["cells"], serde_json::json!([{
            "row": 0, "col": 0,
            "before": { "input": "42", "value": { "kind": "number", "value": 42.0 } },
            "after": null
        }]));

        // Truncation sets `cellsTruncated: true`.
        let cap = einfach_excel_core::host::MAX_DIFF_CELLS;
        for row in 0..=cap as u32 {
            wb.workbook.set_cell(0, &CellAddress::new(row, 1).to_string(), Value::Number(1.0));
        }
        wb.history.clear_selection(
            &mut wb.workbook, 0,
            &[(CellRange::new(CellAddress::new(0, 1), CellAddress::new(cap as u32 + 10, 1)), StyleScope::Cell)],
            einfach_excel_core::workbook_history::ClearSelectionMode::Contents,
        ).unwrap();
        let trunc_json = serde_json::to_value(wb.host_mutation_json()).unwrap();
        assert_eq!(trunc_json["cellsTruncated"], serde_json::json!(true));
        assert_eq!(trunc_json["changes"][0]["cells"].as_array().unwrap().len(), cap);
    }
}
