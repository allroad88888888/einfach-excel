import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const artifact = JSON.parse(await readFile(path.join(directory, 'dist/artifact-manifest.json'), 'utf8'))

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vue-excel-pack-'))
const userConfig = path.join(tempDir, 'npmrc')
const cacheDir = path.join(tempDir, 'cache')
writeFileSync(userConfig, '')

let packed
try {
  const output = execFileSync(
    'npm',
    ['pack', '--dry-run', '--ignore-scripts', '--json', '--userconfig', userConfig, '--cache', cacheDir],
    { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  ;[packed] = JSON.parse(output)
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}

const files = packed.files.map((entry) => entry.path).sort()
for (const file of files) {
  const npmDocumentation = /^(?:readme|licen[sc]e|copying|notice)(?:\.[^/]*)?$/i.test(file)
  if (file !== 'package.json' && !npmDocumentation && !file.startsWith('dist/')) {
    throw new Error(`Unexpected packed input: ${file}`)
  }
  if (/(?:^|\/)(?:test|e2e|dist-demo|src|scripts)(?:\/|$)/.test(file)) {
    throw new Error(`Source or script leaked into package: ${file}`)
  }
}
for (const file of [...artifact.files, 'artifact-manifest.json']) {
  if (!files.includes(`dist/${file}`)) throw new Error(`Artifact not packed: ${file}`)
}
for (const required of ['LICENSE', 'NOTICE', 'README.md']) {
  if (!files.includes(required)) throw new Error(`Missing package documentation/notice: ${required}`)
}
process.stdout.write(`${JSON.stringify({ filename: packed.filename, files, size: packed.size }, null, 2)}\n`)
