---
'@einfach-excel/excel-wasm': patch
'@einfach-excel/spreadsheet-ui-core': patch
'@einfach-excel/vue-excel': patch
---

Add zero-copy binary columnar bulk install (`bulk_install_columnar` / `EEC1` v1) with sorted row-major `BulkSheetStorage`, deduplicated `Arc<str>` string tables, Transferable worker RPC support, and `RustWorkbookDefinition.createColumnarImport()`. Fix `WorkbookLoader::flush` formula map pre-allocation to count formulas only.
