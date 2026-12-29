# @einfach-excel/vue-excel

## 0.1.4

### Patch Changes

- 7f703a7: Add zero-copy binary columnar bulk install (`bulk_install_columnar` / `EEC1` v1) with sorted row-major `BulkSheetStorage`, deduplicated `Arc<str>` string tables, Transferable worker RPC support, and `RustWorkbookDefinition.createColumnarImport()`. Fix `WorkbookLoader::flush` formula map pre-allocation to count formulas only.
- f3b412a: Close host integration and Vue spreadsheet gaps: add unified `beforeBeginEdit`, async/serialized `beforeSheetSwitch`, normalized `beforeChange` targets, async/cell-transforming `beforePaste`, runtime `api.protection`, and bounded per-cell before/after `WorkbookChangeEvent` diffs with compact ranges in Rust/WASM (`MergeChange` and `CellShiftChange` included). Complete `vue-excel` native validation UI (`ValidationInputMessage`, `CellValidationList`, `ValidationErrorAlert`), `FillHandle`, header/cell pointer events with merged-cell rects, target-accurate nested custom context menus, `ui.sheetAdd`, and `FrozenGrid` resize resilience.

## 0.0.1

### Patch Changes

- Updated dependencies [9622ccd]
- Updated dependencies [dcc7ebc]
  - @einfach-excel/spreadsheet-ui-core@0.2.0
