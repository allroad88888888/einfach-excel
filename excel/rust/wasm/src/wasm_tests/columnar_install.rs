#[cfg(test)]
mod columnar_install_tests {
    use super::*;

    fn push_u32(buf: &mut Vec<u8>, v: u32) {
        buf.extend_from_slice(&v.to_le_bytes());
    }

    fn push_f64(buf: &mut Vec<u8>, v: f64) {
        buf.extend_from_slice(&v.to_le_bytes());
    }

    fn build_sample_payload() -> Vec<u8> {
        let strings = ["HeaderA", "ACT", "ORG1", "#DIV/0!", "=SUM(A2:A4)"];
        let mut buf = Vec::new();
        push_u32(&mut buf, COLUMNAR_MAGIC);
        push_u32(&mut buf, COLUMNAR_VERSION);
        push_u32(&mut buf, 1); // 1 sheet

        // Sheet 0
        push_u32(&mut buf, 0);
        // String table
        push_u32(&mut buf, strings.len() as u32);
        let total_utf8: usize = strings.iter().map(|s| s.len()).sum();
        push_u32(&mut buf, total_utf8 as u32);
        for s in &strings {
            push_u32(&mut buf, s.len() as u32);
        }
        for s in &strings {
            buf.extend_from_slice(s.as_bytes());
        }

        // 1 dense block: rows 1..4 (3 rows), cols [0, 1, 2, 3]
        push_u32(&mut buf, 1);
        push_u32(&mut buf, 1); // start_row = 1 (row 2 in A1)
        push_u32(&mut buf, 3); // row_count = 3
        push_u32(&mut buf, 4); // col_count = 4
        push_u32(&mut buf, 0);
        push_u32(&mut buf, 1);
        push_u32(&mut buf, 2);
        push_u32(&mut buf, 3);

        // Col 0: DENSE_F64 [10.0, 20.0, 30.0]
        buf.push(1);
        push_f64(&mut buf, 10.0);
        push_f64(&mut buf, 20.0);
        push_f64(&mut buf, 30.0);

        // Col 1: DENSE_STR ["ACT", null, "ORG1"]
        buf.push(2);
        push_u32(&mut buf, 1);
        push_u32(&mut buf, u32::MAX);
        push_u32(&mut buf, 2);

        // Col 2: EMPTY
        buf.push(0);

        // Col 3: MIXED [bool true, error "#DIV/0!", f64 99.5]
        buf.push(3);
        buf.extend_from_slice(&[4, 5, 1]); // tags
        push_u32(&mut buf, 1); // num_count
        push_f64(&mut buf, 99.5);
        push_u32(&mut buf, 1); // str_count
        push_u32(&mut buf, 3); // "#DIV/0!"

        // Sparse primitives: row 0 col 0 = "HeaderA"
        push_u32(&mut buf, 1);
        push_u32(&mut buf, 0);
        push_u32(&mut buf, 0);
        buf.push(2);
        push_u32(&mut buf, 0);

        // Formulas: row 4 col 0 = "=SUM(A2:A4)"
        push_u32(&mut buf, 1);
        push_u32(&mut buf, 4);
        push_u32(&mut buf, 0);
        push_u32(&mut buf, 4);

        buf
    }

    #[test]
    fn decode_and_install_columnar_roundtrip() {
        let mut wb = Workbook::new();
        let bytes = build_sample_payload();
        let payload = decode_columnar_workbook(&wb, &bytes).expect("decode columnar payload");
        let stats = wb
            .install_workbook_bulk_storage(payload)
            .expect("install columnar payload");
        assert_eq!(stats.len(), 1);
        assert_eq!(stats[0].primitives_installed, 9);
        assert_eq!(stats[0].formulas_installed, 1);

        assert_eq!(wb.get_cell("Sheet1", "A1"), Value::Text("HeaderA".into()));
        assert_eq!(wb.get_cell("Sheet1", "A2"), Value::Number(10.0));
        assert_eq!(wb.get_cell("Sheet1", "A3"), Value::Number(20.0));
        assert_eq!(wb.get_cell("Sheet1", "A4"), Value::Number(30.0));
        assert_eq!(wb.get_cell("Sheet1", "B2"), Value::Text("ACT".into()));
        assert_eq!(wb.get_cell("Sheet1", "B3"), Value::Null);
        assert_eq!(wb.get_cell("Sheet1", "B4"), Value::Text("ORG1".into()));
        assert_eq!(wb.get_cell("Sheet1", "C2"), Value::Null);
        assert_eq!(wb.get_cell("Sheet1", "D2"), Value::Boolean(true));
        assert_eq!(
            wb.get_cell("Sheet1", "D3"),
            Value::Error(value_error_from_display("#DIV/0!"))
        );
        assert_eq!(wb.get_cell("Sheet1", "D4"), Value::Number(99.5));
        assert_eq!(wb.get_cell("Sheet1", "A5"), Value::Number(60.0));
    }

    #[test]
    fn decode_columnar_rejects_corrupt_and_merged_covered_cells() {
        let mut wb = WasmWorkbook::new();
        assert!(decode_columnar_workbook(&wb.workbook, b"BAD!").is_err());

        let bytes = build_sample_payload();
        assert!(decode_columnar_workbook(&wb.workbook, &bytes[..bytes.len() - 1]).is_err());

        // Merge A1:B2 covers B2 (row 1, col 1), which the columnar block writes!
        wb.merge_cells(0, 0, 0, 1, 1, "merge", false)
            .expect("merge A1:B2");
        let err = decode_columnar_workbook(&wb.workbook, &bytes)
            .err()
            .expect("must reject covered cell");
        assert!(err.contains("merged covered cells"));
    }
}
