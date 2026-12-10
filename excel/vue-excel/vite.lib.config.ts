import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const directory = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(directory, '../..')
const singletonPeers = [
  'vue',
  '@einfach/core',
  '@einfach/vue',
  '@einfach-excel/spreadsheet-ui-core',
]

export default defineConfig({
  base: './',
  publicDir: false,
  resolve: {
    // Inline private canvas renderer packages while keeping singleton peer deps external.
    alias: {
      '@einfach-excel/canvas-cells': path.resolve(repoRoot, 'packages/canvas-cells/src'),
      '@einfach-excel/canvas': path.resolve(repoRoot, 'packages/canvas/src'),
    },
  },
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'index',
      cssFileName: 'style',
    },
    rolldownOptions: {
      output: { minify: true, comments: { annotation: true, legal: true, jsdoc: false } },
      external: (id) =>
        singletonPeers.some((peer) => id === peer || id.startsWith(`${peer}/`)),
    },
  },
})
