//! 只保留最近一次真实提交的位置；序号独立于有界历史长度及 redo 游标。
use super::*;
use crate::host::HostCellDiff;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub struct MutationFact {
    pub sequence: u64,
    pub changes: Vec<(u64, Vec<CellRange>)>,
    pub cell_diffs: Vec<(u64, Vec<HostCellDiff>)>,
    pub cells_truncated: bool,
}

impl WorkbookHistory {
    pub fn mutation_sequence(&self) -> u64 { self.mutation_sequence }
    pub fn last_mutation(&self) -> Option<&MutationFact> { self.last_mutation.as_ref() }
    /// 不进用户撤销栈的保护配置也属于真实持久修改。
    pub fn record_metadata_mutation(&mut self, sheet_key: u64) {
        self.publish_mutation(vec![(sheet_key, Vec::new())], Vec::new(), false);
    }

    pub(super) fn record_mutation(&mut self, entry: &HistoryEntry, reverse: bool) {
        let (changes, cell_diffs, cells_truncated) = entry.mutation_payload(reverse);
        self.publish_mutation(changes, cell_diffs, cells_truncated);
    }

    pub(super) fn publish_mutation(
        &mut self,
        changes: Vec<(u64, Vec<CellRange>)>,
        cell_diffs: Vec<(u64, Vec<HostCellDiff>)>,
        cells_truncated: bool,
    ) {
        self.mutation_sequence += 1;
        self.last_mutation = Some(MutationFact {
            sequence: self.mutation_sequence,
            changes,
            cell_diffs,
            cells_truncated,
        });
    }
}

impl HistoryEntry {
    pub(super) fn mutation_payload(
        &self,
        reverse: bool,
    ) -> (Vec<(u64, Vec<CellRange>)>, Vec<(u64, Vec<HostCellDiff>)>, bool) {
        let mut positions = BTreeMap::<u64, Vec<CellRange>>::new();
        let mut cell_diffs: Vec<(u64, Vec<HostCellDiff>)> = Vec::new();
        let mut cells_truncated = false;
        let mut metadata_keys = vec![self.sheet_key];
        let mut stable_positions = Vec::new();
        let key_for = |sheet: usize| {
            self.affected_indices.iter().position(|index| *index == sheet)
                .and_then(|index| self.affected_keys.get(index)).copied().unwrap_or(self.sheet_key)
        };
        let mut add = |sheet: usize, range: Option<CellRange>| {
            let key = key_for(sheet);
            let ranges = positions.entry(key).or_default();
            if let Some(range) = range {
                if !ranges.contains(&range) { ranges.push(range); }
            }
        };
        let mut remaining_cells = crate::host::MAX_DIFF_CELLS;
        let mut remaining_bytes = crate::host::MAX_DIFF_BYTES;
        match &self.change {
            HistoryChange::Cells { before, after, table_rows, references, .. } => {
                metadata_keys.clear();
                let mut per_sheet_pairs: BTreeMap<u64, Vec<(&HistorySnapshot, &HistorySnapshot)>> = BTreeMap::new();
                for ((sheet, b), (_, a)) in before.iter().zip(after) {
                    per_sheet_pairs.entry(key_for(*sheet)).or_default().push((b, a));
                }
                let mut per_sheet_ref_points: BTreeMap<u64, Vec<(u32, u32)>> = BTreeMap::new();
                let mut per_sheet_ref_changes: BTreeMap<u64, Vec<&FormulaSourceChange>> = BTreeMap::new();
                for change in references {
                    let key = key_for(change.sheet);
                    if let Some(range) = change.mutation_range() {
                        per_sheet_ref_points.entry(key).or_default().push((range.start.row, range.start.col));
                        per_sheet_ref_changes.entry(key).or_default().push(change);
                    } else {
                        positions.entry(key).or_default();
                    }
                }
                let all_keys: BTreeSet<u64> = per_sheet_pairs.keys().copied()
                    .chain(per_sheet_ref_points.keys().copied())
                    .collect();
                for key in all_keys {
                    let pairs = per_sheet_pairs.get(&key).map(Vec::as_slice).unwrap_or(&[]);
                    let ref_points = per_sheet_ref_points.get(&key).into_iter().flatten().copied();
                    let ranges = crate::host::changed_ranges_from_pairs(pairs.iter().copied(), ref_points);
                    if !ranges.is_empty() {
                        positions.entry(key).or_default().extend(ranges);
                    }
                    if !cells_truncated {
                        let ref_changes = per_sheet_ref_changes.get(&key).map(Vec::as_slice).unwrap_or(&[]);
                        let diffs = crate::host::collect_cell_diffs(
                            pairs,
                            ref_changes,
                            reverse,
                            &mut remaining_cells,
                            &mut remaining_bytes,
                            &mut cells_truncated,
                        );
                        if !diffs.is_empty() {
                            cell_diffs.push((key, diffs));
                        }
                    }
                }
                if !table_rows.is_empty() { metadata_keys.extend(&self.affected_keys); }
            }
            HistoryChange::Merge(change) => {
                add(self.sheet, Some(self.range));
                if let Some((before, after)) = change.snapshots() {
                    let diffs = crate::host::collect_cell_diffs(
                        &[(before, after)],
                        &[],
                        reverse,
                        &mut remaining_cells,
                        &mut remaining_bytes,
                        &mut cells_truncated,
                    );
                    if !diffs.is_empty() {
                        cell_diffs.push((key_for(self.sheet), diffs));
                    }
                }
            }
            HistoryChange::CellShift(change) => {
                for (sheet, range) in change.mutation_ranges() { add(sheet, range); }
                let shift_key = key_for(change.sheet);
                let mut per_sheet_ref_changes: BTreeMap<u64, Vec<&FormulaSourceChange>> = BTreeMap::new();
                for formula in change.formula_changes() {
                    if formula.mutation_range().is_some() {
                        per_sheet_ref_changes.entry(key_for(formula.sheet)).or_default().push(formula);
                    }
                }
                let all_keys: BTreeSet<u64> = std::iter::once(shift_key)
                    .chain(per_sheet_ref_changes.keys().copied())
                    .collect();
                let (before, after) = change.cell_snapshots();
                for key in all_keys {
                    if cells_truncated {
                        break;
                    }
                    let pairs: &[(&HistorySnapshot, &HistorySnapshot)] =
                        if key == shift_key { &[(before, after)] } else { &[] };
                    let ref_changes = per_sheet_ref_changes.get(&key).map(Vec::as_slice).unwrap_or(&[]);
                    let diffs = crate::host::collect_cell_diffs(
                        pairs,
                        ref_changes,
                        reverse,
                        &mut remaining_cells,
                        &mut remaining_bytes,
                        &mut cells_truncated,
                    );
                    if !diffs.is_empty() {
                        cell_diffs.push((key, diffs));
                    }
                }
            }
            HistoryChange::Structure(change) => {
                for (sheet, range) in change.mutation_ranges() { add(sheet, range); }
                cells_truncated = true;
            }
            HistoryChange::Subtotal(change) => {
                for (sheet, range) in change.mutation_ranges(self.sheet) { add(sheet, range); }
                cells_truncated = true;
            }
            HistoryChange::Consolidate(change) => {
                for (sheet, range) in change.mutation_ranges(self.sheet) { add(sheet, range); }
                cells_truncated = true;
            }
            HistoryChange::TableCreate(_) => {
                add(self.sheet, Some(self.range));
                cells_truncated = true;
            }
            HistoryChange::Sheet(change) => {
                if let SheetHistoryChange::Presence { mutation, .. } = change.as_ref() {
                    if mutation.iter().any(|(_, ranges)| !ranges.is_empty()) {
                        cells_truncated = true;
                    }
                    stable_positions.extend(mutation.iter().cloned());
                }
                if let SheetHistoryChange::Rename { before_refs, after_refs, templates,
                    before_rules, after_rules, before_validations, after_validations,
                    before_hyperlinks, after_hyperlinks, .. } = change.as_ref() {
                    for ((sheet, addr, before), (_, _, after)) in before_refs.iter().zip(after_refs) {
                        if before != after {
                            add(*sheet, Some(CellRange::single(*addr)));
                            cells_truncated = true;
                        }
                    }
                    for ((sheet, addr, before), (_, _, after)) in before_hyperlinks.iter().zip(after_hyperlinks) {
                        if before != after { add(*sheet, Some(CellRange::single(*addr))); }
                    }
                    for change in templates { add(change.sheet, change.mutation_range()); }
                    metadata_keys.extend(before_rules.iter().zip(after_rules)
                        .filter(|((_, before), (_, after))| before != after).map(|((key, _), _)| *key));
                    metadata_keys.extend(before_validations.iter().zip(after_validations)
                        .filter(|((_, before), (_, after))| before != after).map(|((key, _), _)| *key));
                }
            }
            HistoryChange::TableDefinition(change) => {
                for (sheet, range) in change.mutation_ranges() { add(sheet, range); }
                cells_truncated = true;
            }
            HistoryChange::NamedRange(change) => {
                for (sheet, range) in change.mutation_ranges() {
                    if range.is_some() { cells_truncated = true; }
                    add(sheet, range);
                }
            }
            HistoryChange::CustomFormula(_) => metadata_keys.clear(),
            HistoryChange::ConditionalFormat(change) => {
                for range in change.mutation_ranges() { add(self.sheet, Some(range)); }
            }
            HistoryChange::DataValidation(_) => add(self.sheet, Some(self.range)),
            HistoryChange::Visibility(_) | HistoryChange::Freeze(_) | HistoryChange::Outline(_)
                | HistoryChange::Filter(_) | HistoryChange::SheetTab(_)
                | HistoryChange::Drawing(_) => {},
        }
        // 空范围数组明确表示目录/结构元数据变化，不把相同主范围虚构到每张表。
        if matches!(self.change, HistoryChange::Structure(_) | HistoryChange::NamedRange(_)
            | HistoryChange::TableDefinition(_) | HistoryChange::Subtotal(_)) {
            metadata_keys.extend(&self.affected_keys);
        }
        // 权限足迹可能包含未修改的整本工作簿，不能直接充当事件修改清单。
        for key in metadata_keys { positions.entry(key).or_default(); }
        for (key, ranges) in stable_positions { positions.entry(key).or_default().extend(ranges); }
        for ranges in positions.values_mut() {
            let mut unique = Vec::new();
            for range in ranges.drain(..) { if !unique.contains(&range) { unique.push(range); } }
            *ranges = unique;
        }
        (positions.into_iter().collect(), cell_diffs, cells_truncated)
    }
}
