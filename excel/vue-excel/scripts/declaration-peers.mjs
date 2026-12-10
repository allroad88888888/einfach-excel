import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const PEER_PACKAGES = [
  { name: '@einfach/core', dirName: 'einfach-core' },
  { name: '@einfach/vue', dirName: 'einfach-vue' },
  { name: '@einfach-excel/spreadsheet-ui-core', dirName: 'spreadsheet-ui-core' },
]

function findPackageJson(startDir, packageName) {
  let current = path.resolve(startDir)
  while (true) {
    const candidate = path.join(current, 'node_modules', packageName, 'package.json')
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(current)
    if (parent === current) throw new Error(`Cannot locate package.json for ${packageName}`)
    current = parent
  }
}

function normalizePosix(value) {
  return value.split(path.sep).join('/')
}

export function relativeJsSpecifier(fromOutputFile, toOutputFile) {
  let rel = normalizePosix(path.relative(path.dirname(fromOutputFile), toOutputFile))
  if (!rel.startsWith('.')) rel = `./${rel}`
  return rel.replace(/\.d\.ts$/, '.js')
}

function resolveDtsTarget(fromFile, specifier) {
  const clean = specifier.replace(/\.js$/, '')
  const base = path.resolve(path.dirname(fromFile), clean)
  if (fs.existsSync(`${base}.d.ts`)) return `${base}.d.ts`
  if (fs.existsSync(path.join(base, 'index.d.ts'))) return path.join(base, 'index.d.ts')
  if (fs.existsSync(base) && base.endsWith('.d.ts')) return base
  return null
}

function collectLocalDeclNames(sf) {
  const names = new Set()
  for (const stmt of sf.statements) {
    if (
      (ts.isInterfaceDeclaration(stmt)
        || ts.isTypeAliasDeclaration(stmt)
        || ts.isFunctionDeclaration(stmt)
        || ts.isClassDeclaration(stmt)
        || ts.isEnumDeclaration(stmt)
        || ts.isModuleDeclaration(stmt))
      && stmt.name && ts.isIdentifier(stmt.name)
    ) {
      names.add(stmt.name.text)
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.add(decl.name.text)
      }
    }
  }
  return names
}

/** Resolves peer packages whose published @types use extensionless ESM relative imports. */
export function createPeerDeclarationBundler(packageDir) {
  const packages = new Map()
  const parsedCache = new Map()

  for (const entry of PEER_PACKAGES) {
    const pkgJsonPath = findPackageJson(packageDir, entry.name)
    const pkgRoot = fs.realpathSync(path.dirname(pkgJsonPath))
    const manifest = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
    const typesRoot = path.join(pkgRoot, '@types')
    packages.set(entry.name, { ...entry, pkgRoot, typesRoot, manifest })
  }

  function parseDts(filePath) {
    const real = fs.realpathSync(filePath)
    let cached = parsedCache.get(real)
    if (!cached) {
      const text = fs.readFileSync(real, 'utf8')
      const sf = ts.createSourceFile(real, text, ts.ScriptTarget.Latest, true)
      cached = { real, text, sf, locals: collectLocalDeclNames(sf) }
      parsedCache.set(real, cached)
    }
    return cached
  }

  function resolvePeerEntry(specifier) {
    for (const pkg of packages.values()) {
      if (specifier === pkg.name) {
        const rel = pkg.manifest.exports?.['.']?.types ?? pkg.manifest.types ?? pkg.manifest.typings
        return path.resolve(pkg.pkgRoot, rel)
      }
      if (specifier.startsWith(`${pkg.name}/`)) {
        const sub = `./${specifier.slice(pkg.name.length + 1)}`
        const rel = pkg.manifest.exports?.[sub]?.types
        if (rel) return path.resolve(pkg.pkgRoot, rel)
        return resolveDtsTarget(path.join(pkg.typesRoot, 'index.d.ts'), sub)
      }
    }
    return null
  }

  function outputPathForPeer(realFile, distDir) {
    for (const pkg of packages.values()) {
      const prefix = `${pkg.typesRoot}${path.sep}`
      if (realFile.startsWith(prefix)) {
        const rel = realFile.slice(prefix.length)
        return path.join(distDir, '_peers', pkg.dirName, rel)
      }
    }
    throw new Error(`Peer declaration outside known @types roots: ${realFile}`)
  }

  function resolveExportedSymbol(entryFile, name, visited = new Set()) {
    const { real, sf, locals } = parseDts(entryFile)
    const visitKey = `${real}:${name}`
    if (visited.has(visitKey)) return null
    visited.add(visitKey)
    if (locals.has(name)) return { file: real, exportedName: name }

    for (const stmt of sf.statements) {
      if (!ts.isExportDeclaration(stmt) || !stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) {
        continue
      }
      for (const spec of stmt.exportClause.elements) {
        if (spec.name.text !== name) continue
        const targetName = spec.propertyName ? spec.propertyName.text : spec.name.text
        if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) {
          return { file: real, exportedName: targetName }
        }
        const nextSpec = stmt.moduleSpecifier.text
        const nextFile = nextSpec.startsWith('.')
          ? resolveDtsTarget(real, nextSpec)
          : resolvePeerEntry(nextSpec)
        if (!nextFile) return null
        return resolveExportedSymbol(nextFile, targetName, visited)
      }
    }

    for (const stmt of sf.statements) {
      if (!ts.isExportDeclaration(stmt) || stmt.exportClause) continue
      if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
      const nextSpec = stmt.moduleSpecifier.text
      const nextFile = nextSpec.startsWith('.')
        ? resolveDtsTarget(real, nextSpec)
        : resolvePeerEntry(nextSpec)
      if (!nextFile) continue
      const found = resolveExportedSymbol(nextFile, name, visited)
      if (found) return found
    }
    return null
  }

  function isManagedPeer(specifier) {
    return resolvePeerEntry(specifier) !== null
  }

  return {
    isManagedPeer,
    outputPathForPeer,
    parseDts,
    resolveDtsTarget,
    resolveExportedSymbol,
    resolvePeerEntry,
  }
}
