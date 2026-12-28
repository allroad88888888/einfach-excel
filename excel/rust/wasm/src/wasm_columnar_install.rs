// Zero-copy binary columnar bulk install (`EEC1` v1) for `WasmWorkbook`.
//
// Decodes string tables once into `Vec<Arc<str>>`, streams dense columnar
// blocks directly into row-major `BulkSheetStorage` with zero intermediate
// `HashMap` or sorting, and commits through `Workbook::install_workbook_bulk_storage`.

const COLUMNAR_MAGIC: u32 = 0x3143_4545; // "EEC1" little-endian
const COLUMNAR_VERSION: u32 = 1;
const COLUMNAR_STR_NULL: u32 = u32::MAX;
const COLUMNAR_MAX_ROWS: u32 = 1_048_576;
const COLUMNAR_MAX_COLS: u32 = 16_384;

struct ColumnarReader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> ColumnarReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }

    fn read_slice(&mut self, len: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(len)
            .ok_or_else(|| "columnar payload length overflow".to_string())?;
        if end > self.bytes.len() {
            return Err("columnar payload truncated".to_string());
        }
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        Ok(self.read_slice(1)?[0])
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        let s = self.read_slice(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }

    fn read_f64(&mut self) -> Result<f64, String> {
        let s = self.read_slice(8)?;
        Ok(f64::from_le_bytes([
            s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7],
        ]))
    }
}

enum DecodedColumn<'a> {
    DenseF64 {
        col: u32,
        data: &'a [u8],
    },
    DenseStr {
        col: u32,
        data: &'a [u8],
    },
    Mixed {
        col: u32,
        tags: &'a [u8],
        nums: &'a [u8],
        strs: &'a [u8],
        num_idx: usize,
        str_idx: usize,
    },
}

impl<'a> DecodedColumn<'a> {
    fn col(&self) -> u32 {
        match self {
            Self::DenseF64 { col, .. } | Self::DenseStr { col, .. } | Self::Mixed { col, .. } => {
                *col
            }
        }
    }

    fn read_row(&mut self, row: usize, strings: &[Arc<str>]) -> Result<Option<Value>, String> {
        match self {
            Self::DenseF64 { data, .. } => {
                let off = row * 8;
                let v = f64::from_le_bytes(data[off..off + 8].try_into().unwrap());
                Ok(v.is_finite().then_some(Value::Number(v)))
            }
            Self::DenseStr { data, .. } => {
                let off = row * 4;
                let idx = u32::from_le_bytes(data[off..off + 4].try_into().unwrap());
                if idx == COLUMNAR_STR_NULL {
                    return Ok(None);
                }
                let text = strings
                    .get(idx as usize)
                    .ok_or_else(|| format!("columnar string index out of range: {idx}"))?;
                Ok(Some(Value::Text(Arc::clone(text))))
            }
            Self::Mixed {
                tags,
                nums,
                strs,
                num_idx,
                str_idx,
                ..
            } => match tags[row] {
                0 => Ok(None),
                1 => {
                    let off = *num_idx * 8;
                    if off + 8 > nums.len() {
                        return Err("columnar mixed number stream truncated".to_string());
                    }
                    *num_idx += 1;
                    let v = f64::from_le_bytes(nums[off..off + 8].try_into().unwrap());
                    Ok(v.is_finite().then_some(Value::Number(v)))
                }
                2 => {
                    let off = *str_idx * 4;
                    if off + 4 > strs.len() {
                        return Err("columnar mixed string stream truncated".to_string());
                    }
                    *str_idx += 1;
                    let idx = u32::from_le_bytes(strs[off..off + 4].try_into().unwrap());
                    let text = strings
                        .get(idx as usize)
                        .ok_or_else(|| format!("columnar string index out of range: {idx}"))?;
                    Ok(Some(Value::Text(Arc::clone(text))))
                }
                3 => Ok(Some(Value::Boolean(false))),
                4 => Ok(Some(Value::Boolean(true))),
                5 => {
                    let off = *str_idx * 4;
                    if off + 4 > strs.len() {
                        return Err("columnar mixed error stream truncated".to_string());
                    }
                    *str_idx += 1;
                    let idx = u32::from_le_bytes(strs[off..off + 4].try_into().unwrap());
                    let text = strings
                        .get(idx as usize)
                        .ok_or_else(|| format!("columnar error index out of range: {idx}"))?;
                    Ok(Some(Value::Error(value_error_from_display(text))))
                }
                tag => Err(format!("unsupported columnar mixed tag: {tag}")),
            },
        }
    }
}

fn is_merged_covered(merges: &[CellRange], addr: CellAddress) -> bool {
    merges.iter().any(|range| {
        addr.row >= range.start.row
            && addr.row <= range.end.row
            && addr.col >= range.start.col
            && addr.col <= range.end.col
            && range.start != addr
    })
}

fn decode_columnar_string_table(reader: &mut ColumnarReader<'_>) -> Result<Vec<Arc<str>>, String> {
    let count = reader.read_u32()? as usize;
    let total_bytes = reader.read_u32()? as usize;
    let len_bytes = reader.read_slice(
        count
            .checked_mul(4)
            .ok_or_else(|| "string table length overflow".to_string())?,
    )?;
    let utf8_bytes = reader.read_slice(total_bytes)?;
    let mut strings: Vec<Arc<str>> = Vec::with_capacity(count);
    let mut offset = 0usize;
    for i in 0..count {
        let off = i * 4;
        let len = u32::from_le_bytes(len_bytes[off..off + 4].try_into().unwrap()) as usize;
        let end = offset
            .checked_add(len)
            .ok_or_else(|| "string table offset overflow".to_string())?;
        if end > utf8_bytes.len() {
            return Err("string table entry out of bounds".to_string());
        }
        let s = std::str::from_utf8(&utf8_bytes[offset..end])
            .map_err(|err| format!("invalid utf-8 in columnar string table: {err}"))?;
        strings.push(Arc::from(s));
        offset = end;
    }
    Ok(strings)
}

fn decode_columnar_workbook(
    workbook: &Workbook,
    bytes: &[u8],
) -> Result<
    Vec<(usize, BulkSheetStorage, HashMap<CellAddress, String>)>,
    String,
> {
    let mut reader = ColumnarReader::new(bytes);
    let magic = reader.read_u32()?;
    if magic != COLUMNAR_MAGIC {
        return Err(format!("invalid columnar payload magic: 0x{magic:08x}"));
    }
    let version = reader.read_u32()?;
    if version != COLUMNAR_VERSION {
        return Err(format!("unsupported columnar payload version: {version}"));
    }
    let sheet_count = reader.read_u32()? as usize;
    let wb_sheet_count = workbook.sheet_count();
    let mut out = Vec::with_capacity(sheet_count);

    for _ in 0..sheet_count {
        let sheet_idx = reader.read_u32()? as usize;
        if sheet_idx >= wb_sheet_count {
            return Err(format!("columnar sheet index out of range: {sheet_idx}"));
        }
        let merges: &[CellRange] = workbook
            .sheet(sheet_idx)
            .map(|s| s.merged_ranges())
            .unwrap_or(&[]);
        let strings = decode_columnar_string_table(&mut reader)?;
        let mut storage = BulkSheetStorage::new();
        let block_count = reader.read_u32()? as usize;

        for _ in 0..block_count {
            let start_row = reader.read_u32()?;
            let row_count = reader.read_u32()?;
            let col_count = reader.read_u32()? as usize;
            if start_row
                .checked_add(row_count)
                .map_or(true, |end| end > COLUMNAR_MAX_ROWS)
            {
                return Err("columnar block row range out of bounds".to_string());
            }
            let mut col_indices = Vec::with_capacity(col_count);
            for _ in 0..col_count {
                let col = reader.read_u32()?;
                if col >= COLUMNAR_MAX_COLS {
                    return Err(format!("columnar block column out of bounds: {col}"));
                }
                col_indices.push(col);
            }
            let rows_usize = row_count as usize;
            let mut active_cols: Vec<DecodedColumn<'_>> = Vec::with_capacity(col_count);
            for &col in &col_indices {
                let enc = reader.read_u8()?;
                match enc {
                    0 => {}
                    1 => {
                        let byte_len = rows_usize
                            .checked_mul(8)
                            .ok_or_else(|| "dense f64 length overflow".to_string())?;
                        let data = reader.read_slice(byte_len)?;
                        active_cols.push(DecodedColumn::DenseF64 { col, data });
                    }
                    2 => {
                        let byte_len = rows_usize
                            .checked_mul(4)
                            .ok_or_else(|| "dense str length overflow".to_string())?;
                        let data = reader.read_slice(byte_len)?;
                        active_cols.push(DecodedColumn::DenseStr { col, data });
                    }
                    3 => {
                        let tags = reader.read_slice(rows_usize)?;
                        let num_count = reader.read_u32()? as usize;
                        let nums = reader.read_slice(
                            num_count
                                .checked_mul(8)
                                .ok_or_else(|| "mixed f64 length overflow".to_string())?,
                        )?;
                        let str_count = reader.read_u32()? as usize;
                        let strs = reader.read_slice(
                            str_count
                                .checked_mul(4)
                                .ok_or_else(|| "mixed str length overflow".to_string())?,
                        )?;
                        active_cols.push(DecodedColumn::Mixed {
                            col,
                            tags,
                            nums,
                            strs,
                            num_idx: 0,
                            str_idx: 0,
                        });
                    }
                    other => return Err(format!("unsupported columnar encoding: {other}")),
                }
            }
            if active_cols.is_empty() || rows_usize == 0 {
                continue;
            }
            active_cols.sort_by_key(|c| c.col());
            let mut row_buf: Vec<(u32, Value)> = Vec::with_capacity(active_cols.len());
            for r in 0..rows_usize {
                let row_idx = start_row + r as u32;
                row_buf.clear();
                for col_dec in &mut active_cols {
                    if let Some(val) = col_dec.read_row(r, &strings)? {
                        let col_idx = col_dec.col();
                        if !merges.is_empty()
                            && is_merged_covered(merges, CellAddress::new(row_idx, col_idx))
                        {
                            return Err("Import cannot write merged covered cells.".to_string());
                        }
                        row_buf.push((col_idx, val));
                    }
                }
                if !row_buf.is_empty() {
                    storage.push_sorted_row(row_idx, row_buf.drain(..));
                }
            }
        }

        let sparse_count = reader.read_u32()? as usize;
        for _ in 0..sparse_count {
            let row = reader.read_u32()?;
            let col = reader.read_u32()?;
            if row >= COLUMNAR_MAX_ROWS || col >= COLUMNAR_MAX_COLS {
                return Err("sparse cell coordinate out of bounds".to_string());
            }
            let tag = reader.read_u8()?;
            let value = match tag {
                1 => {
                    let v = reader.read_f64()?;
                    v.is_finite().then_some(Value::Number(v))
                }
                2 => {
                    let idx = reader.read_u32()? as usize;
                    let s = strings
                        .get(idx)
                        .ok_or_else(|| format!("sparse string index out of range: {idx}"))?;
                    Some(Value::Text(Arc::clone(s)))
                }
                3 => Some(Value::Boolean(false)),
                4 => Some(Value::Boolean(true)),
                5 => {
                    let idx = reader.read_u32()? as usize;
                    let s = strings
                        .get(idx)
                        .ok_or_else(|| format!("sparse error index out of range: {idx}"))?;
                    Some(Value::Error(value_error_from_display(s)))
                }
                other => return Err(format!("unsupported sparse primitive tag: {other}")),
            };
            if let Some(val) = value {
                let addr = CellAddress::new(row, col);
                if !merges.is_empty() && is_merged_covered(merges, addr) {
                    return Err("Import cannot write merged covered cells.".to_string());
                }
                storage.set_cell(addr, val);
            }
        }

        let formula_count = reader.read_u32()? as usize;
        let mut formulas: HashMap<CellAddress, String> = HashMap::with_capacity(formula_count);
        for _ in 0..formula_count {
            let row = reader.read_u32()?;
            let col = reader.read_u32()?;
            let idx = reader.read_u32()? as usize;
            if row >= COLUMNAR_MAX_ROWS || col >= COLUMNAR_MAX_COLS {
                return Err("formula coordinate out of bounds".to_string());
            }
            let addr = CellAddress::new(row, col);
            if !merges.is_empty() && is_merged_covered(merges, addr) {
                return Err("Import cannot write merged covered cells.".to_string());
            }
            let s = strings
                .get(idx)
                .ok_or_else(|| format!("formula string index out of range: {idx}"))?;
            formulas.insert(addr, s.to_string());
        }

        out.push((sheet_idx, storage, formulas));
    }

    if reader.pos != bytes.len() {
        return Err("columnar payload contains trailing bytes".to_string());
    }
    Ok(out)
}

#[wasm_bindgen]
impl WasmWorkbook {
    /// Zero-copy binary columnar bulk install (`EEC1` v1).
    ///
    /// Replaces each listed sheet using pre-sorted `BulkSheetStorage` with
    /// deduplicated `Arc<str>` text cells, bypassing per-cell serde and
    /// `HashMap` construction.
    pub fn bulk_install_columnar(&mut self, bytes: &[u8]) -> Result<JsValue, JsValue> {
        self.ensure_protection_workbook()?;
        let engine_payload = decode_columnar_workbook(&self.workbook, bytes)
            .map_err(|err| JsValue::from_str(&err))?;
        let sheet_indexes: Vec<usize> = engine_payload.iter().map(|(s, _, _)| *s).collect();
        let stats = self
            .workbook
            .install_workbook_bulk_storage(engine_payload)
            .map_err(|err| JsValue::from_str(&format!("bulk columnar install rejected: {err}")))?;
        let stats_json: Vec<BulkInstallStatsJSON> = sheet_indexes
            .into_iter()
            .zip(stats)
            .map(|(sheet, s)| BulkInstallStatsJSON {
                sheet,
                primitives_installed: s.primitives_installed as u32,
                formulas_installed: s.formulas_installed as u32,
                cross_sheet_parsed: s.cross_sheet_parsed as u32,
            })
            .collect();
        serde_wasm_bindgen::to_value(&stats_json)
            .map_err(|err| JsValue::from_str(&format!("serialize columnar install stats: {err}")))
    }
}
