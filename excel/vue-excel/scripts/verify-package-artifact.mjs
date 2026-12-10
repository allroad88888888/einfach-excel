import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import ts from 'typescript'

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(directory, 'dist')
const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'))
const fail = (message) => { throw new Error(message) }

async function list(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = await Promise.all(entries.map((entry) => (
    entry.isDirectory()
      ? list(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]
  )))
  return files.flat().sort()
}

function verifyRelativeSpecifier(file, specifier) {
  if (!/\.(?:js|mjs|cjs|css|json)$/.test(specifier)) {
    fail(`Relative import/export lacks explicit ESM extension: ${specifier} in ${file}`)
  }
  const resolved = path.resolve(path.dirname(path.join(dist, file)), specifier)
  if (!resolved.startsWith(`${dist}${path.sep}`)) {
    fail(`Relative import escapes dist/: ${specifier} in ${file}`)
  }
  if (file.endsWith('.d.ts') && specifier.endsWith('.js')) {
    const dtsTarget = resolved.replace(/\.js$/, '.d.ts')
    if (!existsSync(dtsTarget) && !existsSync(resolved)) {
      fail(`Missing declaration target for ${specifier} in ${file}`)
    }
  } else if (!existsSync(resolved)) {
    fail(`Missing asset target for ${specifier} in ${file}`)
  }
}

function verifyNodeNextDeclarations() {
  const entry = path.join(directory, 'dist', '__verify-nodenext__.mts')
  const options = {
    module: ts.ModuleKind.NodeNext,
    types: [],
    target: ts.ScriptTarget.ESNext,
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    noUncheckedSideEffectImports: true,
  }
  const host = ts.createCompilerHost(options)
  const read = host.readFile.bind(host)
  host.readFile = (file) => (
    file === entry
      ? "import { Spreadsheet, WorkbookView, useWorkbookRuntime, useWorkbookSelection, useWorkbookEditing, useWorkbookClipboard, useWorkbookSheetTabs, useWorkbookViewport } from '@einfach-excel/vue-excel'; import '@einfach-excel/vue-excel/style.css'; void [Spreadsheet, WorkbookView, useWorkbookRuntime, useWorkbookSelection, useWorkbookEditing, useWorkbookClipboard, useWorkbookSheetTabs, useWorkbookViewport]"
      : read(file)
  )
  const program = ts.createProgram([entry], options, host)
  const errors = ts.getPreEmitDiagnostics(program)
  if (errors.length > 0) {
    const summary = [...new Set(errors.map((d) =>
      `TS${d.code} ${d.file?.fileName}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`,
    ))]
    fail(`Strict NodeNext declaration check failed:\n${summary.slice(0, 10).join('\n')}`)
  }
}

const files = (await list(dist)).filter((file) => file !== 'artifact-manifest.json')
for (const required of ['index.js', 'index.d.ts', 'style.css', 'style.d.ts']) {
  if (!files.includes(required)) fail(`Missing artifact: ${required}`)
}
if (!files.some((file) => /^assets\/workbook\.worker.*\.js$/.test(file))) {
  fail('Missing module Worker asset under dist/assets/')
}

const forbiddenDependencies = [
  '@einfach-excel/react-cells',
  '@einfach-excel/canvas-cells',
  '@einfach-excel/canvas',
]
const allowedImports = new Set([
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
])
const externalImports = new Set()
const embeddedWasmAssets = []

for (const file of files) {
  if (/(?:^|\/)(?:demo|test|e2e)(?:\/|\.)|\.(?:tsx?|vue|map)$/.test(file) && !file.endsWith('.d.ts')) {
    fail(`Non-library artifact: ${file}`)
  }
  if (!/\.(?:js|css|ts)$/.test(file)) continue
  const text = await readFile(path.join(dist, file), 'utf8')
  if (text.includes(path.resolve(directory, '../..')) || text.includes('?worker')) {
    fail(`Uncompiled build input in ${file}`)
  }
  if (file === 'index.js' && /["']\/assets\/workbook\.worker/.test(text)) {
    fail('Worker URL must be relative to the installed library, not the host origin root')
  }
  if (file === 'index.js' && /import\s*\{[^}]*\buseId\b[^}]*\}\s*from\s*["']vue["']/.test(text)) {
    fail('index.js imports Vue 3.5-only useId while peerDependencies.vue allows 3.3+')
  }
  if (/workbook\.worker.*\.js$/.test(file) && text.includes('data:application/wasm;base64,AGFzb')) {
    embeddedWasmAssets.push(file)
  }
  if (file.endsWith('.css')) continue

  const specifiers = new Set()
  const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.add(node.moduleSpecifier.text)
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
      && ts.isStringLiteral(node.argument.literal)) {
      specifiers.add(node.argument.literal.text)
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && ts.isStringLiteral(node.arguments[0])) {
      specifiers.add(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  for (const specifier of specifiers) {
    if (/\.(?:tsx?|vue)(?:\?|$)/.test(specifier)) fail(`Source import ${specifier} in ${file}`)
    if (specifier.startsWith('data:')) continue
    if (specifier.startsWith('.')) {
      verifyRelativeSpecifier(file, specifier)
      continue
    }
    const name = specifier.startsWith('@')
      ? specifier.split('/').slice(0, 2).join('/')
      : specifier.split('/')[0]
    if (forbiddenDependencies.includes(name) || !allowedImports.has(name)) {
      fail(`Undeclared or private external dependency ${specifier} in ${file}`)
    }
    externalImports.add(specifier)
  }
}

verifyNodeNextDeclarations()

const css = await readFile(path.join(dist, 'style.css'), 'utf8')
if (!css.includes('.einfach-spreadsheet') || !css.includes('.spreadsheet-grid')) {
  fail('style.css is missing core workbook or grid styles')
}
if (!embeddedWasmAssets.length && !files.some((file) => file.endsWith('.wasm'))) {
  fail('Missing precompiled WASM in Worker assets')
}
for (const dependency of forbiddenDependencies) {
  if (manifest.dependencies?.[dependency] || manifest.peerDependencies?.[dependency]) {
    fail(`Private rendering implementation must be bundled: ${dependency}`)
  }
}

const artifact = {
  files,
  externalImports: [...externalImports].sort(),
  dependencies: manifest.dependencies ?? {},
  peerDependencies: manifest.peerDependencies ?? {},
  bundledImplementations: ['@einfach-excel/canvas-cells', '@einfach-excel/canvas'],
  embeddedWasmAssets,
  target: 'Browser ESM / Vue 3',
}
await writeFile(path.join(dist, 'artifact-manifest.json'), `${JSON.stringify(artifact, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`)
