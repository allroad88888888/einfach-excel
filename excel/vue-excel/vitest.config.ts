import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const packageRoot = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(packageRoot, '../..')
const uiCoreSource = path.resolve(packageRoot, '../spreadsheet-ui-core/src')

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@einfach-excel/canvas-cells',
        replacement: path.resolve(repoRoot, 'packages/canvas-cells/src/index.ts'),
      },
      {
        find: '@einfach-excel/canvas',
        replacement: path.resolve(repoRoot, 'packages/canvas/src/index.ts'),
      },
      {
        find: /^@einfach-excel\/spreadsheet-ui-core$/,
        replacement: path.resolve(uiCoreSource, 'index.ts'),
      },
      {
        find: /^@einfach-excel\/spreadsheet-ui-core\/(.*)$/,
        replacement: `${uiCoreSource}/$1`,
      },
      {
        find: '@einfach-excel/vue-excel',
        replacement: path.resolve(packageRoot, 'src/index.ts'),
      },
    ],
  },
  test: {
    name: 'vue-excel',
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup-vitest.ts'],
  },
})
