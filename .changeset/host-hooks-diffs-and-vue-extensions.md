---
'@einfach-excel/excel-wasm': patch
'@einfach-excel/spreadsheet-ui-core': patch
'@einfach-excel/vue-excel': patch
---

Close host integration and Vue spreadsheet gaps: add unified `beforeBeginEdit`, async/serialized `beforeSheetSwitch`, normalized `beforeChange` targets, async/cell-transforming `beforePaste`, runtime `api.protection`, and bounded per-cell before/after `WorkbookChangeEvent` diffs with compact ranges in Rust/WASM (`MergeChange` and `CellShiftChange` included). Complete `vue-excel` native validation UI (`ValidationInputMessage`, `CellValidationList`, `ValidationErrorAlert`), `FillHandle`, header/cell pointer events with merged-cell rects, target-accurate nested custom context menus, `ui.sheetAdd`, and `FrozenGrid` resize resilience.
