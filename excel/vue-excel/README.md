# @einfach-excel/vue-excel

Vue 3 workbook component and composables powered by the Einfach Rust/WASM
engine, `@einfach/vue`, `@einfach-excel/spreadsheet-ui-core`, and the bundled
canvas cell renderer.

## Installation

```bash
pnpm add @einfach-excel/vue-excel @einfach-excel/spreadsheet-ui-core @einfach/core @einfach/vue vue
```

Import the stylesheet once in your application entry:

```ts
import '@einfach-excel/vue-excel/style.css'
```

## Quick Start

```ts
import { defineComponent, h } from 'vue'
import { Spreadsheet } from '@einfach-excel/vue-excel'
import '@einfach-excel/vue-excel/style.css'

const definition = {
  title: 'Sales Report',
  sheets: [{ id: 'sheet-1', name: 'Sheet1', rowCount: 100, colCount: 26 }],
  createImportChunks: () => [],
}

export default defineComponent({
  setup() {
    return () =>
      h(Spreadsheet, {
        definition,
        locale: 'en',
        style: { height: '640px' },
      })
  },
})
```

## Public API

- **Components**: `Spreadsheet`, `WorkbookRuntimeProvider`,
  `WorkbookStoreProvider`, `WorkbookView`, `WorkbookGrid`, `WorkbookFooter`,
  `FormulaBar`, `WorkbookHeader`.
- **Composables**: `useWorkbookPresentation`, `useWorkbookUiOptions`,
  `useWorkbookRuntime`, `useWorkbookViewport`, `useWorkbookSelection`,
  `useWorkbookEditing`, `useWorkbookSheetTabs`, `useWorkbookClipboard`.
- **Utilities**: `renderSpreadsheetRangeAsPng`, `translateWorkbookFeedback`.

## Shadow DOM Support

All hit-testing, focus checks, copy-highlight dismissal, and context menus use
root-aware DOM APIs (`getRootNode()`, `composedPath()`, `shadowRoot.activeElement`)
so `@einfach-excel/vue-excel` works cleanly inside both light DOM and open
Shadow DOM micro-frontends (such as Wujie).

## Verification Commands

```bash
pnpm --filter @einfach-excel/vue-excel typecheck
pnpm --filter @einfach-excel/vue-excel test
pnpm --filter @einfach-excel/vue-excel build:lib
pnpm --filter @einfach-excel/vue-excel verify:package-artifact
```
