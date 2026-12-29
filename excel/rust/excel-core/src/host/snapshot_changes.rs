//! 从事务已持有的稀疏前后像提取真实位置，不再扫描工作表或把整张选区当作修改。
use super::{estimate_cell_diff_bytes, HostCellDiff, RawCellSnapshot};
use crate::history_snapshot::HistorySnapshot;
use crate::workbook::FormulaSourceChange;
use crate::{CellAddress, CellRange, CellSnapshot};
use std::collections::{BTreeMap, BTreeSet};

const MAX_COMPACT_RANGES: usize = 256;

fn changed_keys<'a, K: Ord + Copy, V: PartialEq + 'a>(
    before: impl Iterator<Item = (K, &'a V)>, after: impl Iterator<Item = (K, &'a V)>,
) -> Vec<K> {
    let before: BTreeMap<_, _> = before.collect();
    let after: BTreeMap<_, _> = after.collect();
    before.keys().chain(after.keys()).copied().collect::<BTreeSet<_>>().into_iter()
        .filter(|key| before.get(key) != after.get(key)).collect()
}

pub(crate) fn compact_point_ranges(mut points: Vec<(u32, u32)>) -> Vec<CellRange> {
    if points.is_empty() {
        return Vec::new();
    }
    points.sort_unstable();
    points.dedup();

    let min_row = points[0].0;
    let max_row = points[points.len() - 1].0;
    let (mut min_col, mut max_col) = (points[0].1, points[0].1);
    for &(_, col) in &points {
        min_col = min_col.min(col);
        max_col = max_col.max(col);
    }
    let bbox = CellRange::new(
        CellAddress::new(min_row, min_col),
        CellAddress::new(max_row, max_col),
    );

    let mut merged: Vec<CellRange> = Vec::new();
    let mut active: BTreeMap<(u32, u32), u32> = BTreeMap::new();
    let mut prev_row: Option<u32> = None;

    let mut i = 0;
    while i < points.len() {
        let row = points[i].0;
        let mut runs: Vec<(u32, u32)> = Vec::new();
        while i < points.len() && points[i].0 == row {
            let start_col = points[i].1;
            let mut end_col = start_col;
            i += 1;
            while i < points.len() && points[i].0 == row && points[i].1 == end_col + 1 {
                end_col = points[i].1;
                i += 1;
            }
            runs.push((start_col, end_col));
        }

        if prev_row.is_some_and(|prev| prev + 1 != row) {
            let end_row = prev_row.unwrap();
            for ((c0, c1), r0) in std::mem::take(&mut active) {
                merged.push(CellRange::new(
                    CellAddress::new(r0, c0),
                    CellAddress::new(end_row, c1),
                ));
            }
            if merged.len() > MAX_COMPACT_RANGES {
                return vec![bbox];
            }
        }

        let mut next_active = BTreeMap::new();
        for span in runs {
            let r0 = active.remove(&span).unwrap_or(row);
            next_active.insert(span, r0);
        }
        if let Some(end_row) = prev_row {
            for ((c0, c1), r0) in active {
                merged.push(CellRange::new(
                    CellAddress::new(r0, c0),
                    CellAddress::new(end_row, c1),
                ));
            }
            if merged.len() > MAX_COMPACT_RANGES {
                return vec![bbox];
            }
        }
        active = next_active;
        prev_row = Some(row);
    }

    if let Some(end_row) = prev_row {
        for ((c0, c1), r0) in active {
            merged.push(CellRange::new(
                CellAddress::new(r0, c0),
                CellAddress::new(end_row, c1),
            ));
        }
    }
    if merged.len() > MAX_COMPACT_RANGES {
        return vec![bbox];
    }
    merged.sort_by_key(|r| (r.start.row, r.start.col, r.end.row, r.end.col));
    merged
}

pub(crate) fn changed_ranges(before: &HistorySnapshot, after: &HistorySnapshot) -> Vec<CellRange> {
    changed_ranges_from_pairs(std::iter::once((before, after)), std::iter::empty())
}

pub(crate) fn changed_ranges_from_pairs<'a>(
    pairs: impl IntoIterator<Item = (&'a HistorySnapshot, &'a HistorySnapshot)>,
    extra_points: impl IntoIterator<Item = (u32, u32)>,
) -> Vec<CellRange> {
    let coord = |addr: CellAddress| (addr.row, addr.col);
    let mut points: Vec<(u32, u32)> = extra_points.into_iter().collect();
    let mut rows = BTreeSet::new();
    let mut columns = BTreeSet::new();
    let mut merges = Vec::new();
    for (before, after) in pairs {
        points.extend(changed_keys(
            before.cells.iter().flatten().map(|cell| (coord(cell.addr), cell)),
            after.cells.iter().flatten().map(|cell| (coord(cell.addr), cell)),
        ));
        points.extend(changed_keys(
            before.formats.cell_styles.iter().map(|(addr, style)| (coord(*addr), style)),
            after.formats.cell_styles.iter().map(|(addr, style)| (coord(*addr), style)),
        ));
        points.extend(changed_keys(
            before.hyperlinks.iter().map(|(addr, value)| (coord(*addr), value)),
            after.hyperlinks.iter().map(|(addr, value)| (coord(*addr), value)),
        ));
        points.extend(changed_keys(
            before.notes.iter().map(|(addr, value)| (coord(*addr), value)),
            after.notes.iter().map(|(addr, value)| (coord(*addr), value)),
        ));
        points.extend(changed_keys(
            before.comments.iter().map(|(addr, value)| (coord(*addr), value)),
            after.comments.iter().map(|(addr, value)| (coord(*addr), value)),
        ));
        points.extend(changed_keys(
            before.rich_text.iter().map(|(addr, value)| (coord(*addr), value)),
            after.rich_text.iter().map(|(addr, value)| (coord(*addr), value)),
        ));
        // 行/列样式与轴尺寸是真实全轴元数据，不能只报告输入格所在的小窗口。
        rows.extend(changed_keys(
            before.formats.row_styles.iter().map(|(index, style)| (*index, style)),
            after.formats.row_styles.iter().map(|(index, style)| (*index, style)),
        ));
        columns.extend(changed_keys(
            before.formats.column_styles.iter().map(|(index, style)| (*index, style)),
            after.formats.column_styles.iter().map(|(index, style)| (*index, style)),
        ));
        columns.extend(changed_keys(
            before.column_widths.iter().map(|(index, width)| (*index, width)),
            after.column_widths.iter().map(|(index, width)| (*index, width)),
        ));
        if before.merges != after.merges {
            merges.extend(before.merges.iter().chain(after.merges.iter()).flatten().copied());
        }
    }
    let mut ranges = compact_point_ranges(points);
    ranges.extend(
        rows.into_iter()
            .map(|row| CellRange::new(CellAddress::new(row, 0), CellAddress::new(row, 16_383))),
    );
    ranges.extend(
        columns.into_iter()
            .map(|col| CellRange::new(CellAddress::new(0, col), CellAddress::new(1_048_575, col))),
    );
    for merge in merges {
        if !ranges.contains(&merge) {
            ranges.push(merge);
        }
    }
    ranges
}

pub(crate) fn collect_cell_diffs(
    pairs: &[(&HistorySnapshot, &HistorySnapshot)],
    ref_changes: &[&FormulaSourceChange],
    reverse: bool,
    remaining_cells: &mut usize,
    remaining_bytes: &mut usize,
    cells_truncated: &mut bool,
) -> Vec<HostCellDiff> {
    let mut from_cells: BTreeMap<(u32, u32), &CellSnapshot> = BTreeMap::new();
    let mut to_cells: BTreeMap<(u32, u32), &CellSnapshot> = BTreeMap::new();
    for &(before, after) in pairs {
        let (from, to) = if reverse { (after, before) } else { (before, after) };
        if let Some(cells) = &from.cells {
            for cell in cells {
                from_cells.insert((cell.addr.row, cell.addr.col), cell);
            }
        }
        if let Some(cells) = &to.cells {
            for cell in cells {
                to_cells.insert((cell.addr.row, cell.addr.col), cell);
            }
        }
    }
    let mut ref_map: BTreeMap<(u32, u32), &FormulaSourceChange> = BTreeMap::new();
    for &change in ref_changes {
        if let Some(range) = change.mutation_range() {
            ref_map.insert((range.start.row, range.start.col), change);
        }
    }
    let coords: BTreeSet<(u32, u32)> = from_cells
        .keys()
        .chain(to_cells.keys())
        .chain(ref_map.keys())
        .copied()
        .collect();
    let mut out = Vec::new();
    for coord in coords {
        if from_cells.contains_key(&coord) || to_cells.contains_key(&coord) {
            let from_cell = from_cells.get(&coord).copied();
            let to_cell = to_cells.get(&coord).copied();
            let Some(diff_bytes) = estimate_cell_diff_bytes(from_cell, to_cell) else {
                continue;
            };
            if *remaining_cells == 0 || diff_bytes > *remaining_bytes {
                *cells_truncated = true;
                break;
            }
            let before = from_cell.and_then(RawCellSnapshot::from_cell_snapshot);
            let after = to_cell.and_then(RawCellSnapshot::from_cell_snapshot);
            debug_assert_ne!(before, after);
            let diff = HostCellDiff { row: coord.0, col: coord.1, before, after };
            debug_assert_eq!(diff.estimated_bytes(), diff_bytes);
            *remaining_cells -= 1;
            *remaining_bytes -= diff_bytes;
            out.push(diff);
        } else if let Some(change) = ref_map.remove(&coord) {
            let payload_bytes = change
                .retained_bytes()
                .saturating_sub(std::mem::size_of::<FormulaSourceChange>());
            let diff_bytes = 384usize.saturating_add(payload_bytes.saturating_mul(2));
            if *remaining_cells == 0 || diff_bytes > *remaining_bytes {
                *cells_truncated = true;
                break;
            }
            let Some(diff) = change.cell_diff(reverse) else {
                continue;
            };
            if diff.before == diff.after {
                continue;
            }
            let actual_bytes = diff.estimated_bytes();
            if actual_bytes > *remaining_bytes {
                *cells_truncated = true;
                break;
            }
            *remaining_cells -= 1;
            *remaining_bytes -= actual_bytes;
            out.push(diff);
        }
    }
    out
}
