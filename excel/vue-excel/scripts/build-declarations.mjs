import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import ts from 'typescript'
import { createPeerDeclarationBundler, relativeJsSpecifier } from './declaration-peers.mjs'

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(directory, 'dist')
const sourceRoot = path.join(directory, 'src')

const configFile = ts.readConfigFile(path.join(directory, 'tsconfig.lib.json'), ts.sys.readFile)
if (configFile.error) {
  throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'))
}
const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, directory)
const program = ts.createProgram(config.fileNames, config.options)
const declarations = new Map()
const emitted = program.emit(undefined, (filename, contents, _bom, _error, sources) => {
  if (!filename.endsWith('.d.ts') || sources?.length !== 1) return
  const source = path.resolve(sources[0].fileName)
  const parsed = ts.createSourceFile(filename, contents, ts.ScriptTarget.Latest, true)
  // Styles are loaded via the explicit ./style.css export, not side-effect imports in .d.ts.
  const statements = parsed.statements.filter((node) => !(
    ts.isImportDeclaration(node)
    && !node.importClause
    && ts.isStringLiteral(node.moduleSpecifier)
    && node.moduleSpecifier.text.endsWith('.css')
  ))
  const declaration = ts.factory.updateSourceFile(parsed, statements)
  declarations.set(source.replace(/\.ts$/, '.d.ts'), ts.createPrinter().printFile(declaration))
})

const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program), ...emitted.diagnostics]
if (diagnostics.length || emitted.emitSkipped) {
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => directory,
    getCanonicalFileName: (file) => file,
    getNewLine: () => '\n',
  }))
  process.exitCode = 1
} else {
  const peers = createPeerDeclarationBundler(directory)
  await rm(path.join(distDir, '_peers'), { recursive: true, force: true })

  const pendingLocal = [path.join(sourceRoot, 'index.d.ts')]
  const pendingPeers = []
  const written = new Set()

  function resolveLocalDependency(fromFile, specifier) {
    const clean = specifier.replace(/\.js$/, '')
    const target = path.resolve(path.dirname(fromFile), clean)
    const candidates = [`${target}.d.ts`, path.join(target, 'index.d.ts')]
    const dependency = candidates.find((candidate) => declarations.has(candidate))
    if (!dependency) throw new Error(`Missing declaration for ${specifier} in ${fromFile}`)
    return dependency
  }

  function resolveTargetEntry(specText, fromFile, isPeer) {
    if (specText.startsWith('.')) {
      if (!isPeer) return null
      const dep = peers.resolveDtsTarget(fromFile, specText)
      if (!dep) throw new Error(`Missing peer declaration ${specText} in ${fromFile}`)
      return dep
    }
    return peers.resolvePeerEntry(specText)
  }

  function rewriteNamedPeerImport(stmt, fromOutput, peerEntry) {
    const clause = stmt.importClause
    if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings) || clause.name) {
      return null
    }
    const grouped = new Map()
    for (const el of clause.namedBindings.elements) {
      const orig = el.propertyName ? el.propertyName.text : el.name.text
      const resolved = peers.resolveExportedSymbol(peerEntry, orig)
      if (!resolved) return null
      pendingPeers.push(resolved.file)
      const list = grouped.get(resolved.file) ?? []
      const propName = resolved.exportedName !== el.name.text
        ? ts.factory.createIdentifier(resolved.exportedName)
        : undefined
      list.push(ts.factory.createImportSpecifier(el.isTypeOnly, propName, el.name))
      grouped.set(resolved.file, list)
    }
    return [...grouped.entries()].map(([peerFile, elements]) => {
      const spec = relativeJsSpecifier(fromOutput, peers.outputPathForPeer(peerFile, distDir))
      return ts.factory.createImportDeclaration(
        stmt.modifiers,
        ts.factory.createImportClause(clause.isTypeOnly, undefined, ts.factory.createNamedImports(elements)),
        ts.factory.createStringLiteral(spec),
        stmt.attributes,
      )
    })
  }

  function rewriteNamedPeerExport(stmt, fromOutput, peerEntry) {
    if (!stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) return null
    const grouped = new Map()
    for (const el of stmt.exportClause.elements) {
      const orig = el.propertyName ? el.propertyName.text : el.name.text
      const resolved = peers.resolveExportedSymbol(peerEntry, orig)
      if (!resolved) return null
      pendingPeers.push(resolved.file)
      const list = grouped.get(resolved.file) ?? []
      const propName = resolved.exportedName !== el.name.text
        ? ts.factory.createIdentifier(resolved.exportedName)
        : undefined
      list.push(ts.factory.createExportSpecifier(el.isTypeOnly, propName, el.name))
      grouped.set(resolved.file, list)
    }
    return [...grouped.entries()].map(([peerFile, elements]) => {
      const spec = relativeJsSpecifier(fromOutput, peers.outputPathForPeer(peerFile, distDir))
      return ts.factory.createExportDeclaration(
        stmt.modifiers,
        stmt.isTypeOnly,
        ts.factory.createNamedExports(elements),
        ts.factory.createStringLiteral(spec),
        stmt.attributes,
      )
    })
  }

  function transformFile(sourceFile, fromFile, fromOutput, isPeer) {
    const rewriteSpecifier = (specText) => {
      if (specText.startsWith('.')) {
        if (isPeer) {
          const dep = peers.resolveDtsTarget(fromFile, specText)
          if (!dep) throw new Error(`Missing peer declaration ${specText} in ${fromFile}`)
          pendingPeers.push(dep)
          return relativeJsSpecifier(fromOutput, peers.outputPathForPeer(dep, distDir))
        }
        const dep = resolveLocalDependency(fromFile, specText)
        pendingLocal.push(dep)
        const depOut = path.join(distDir, path.relative(sourceRoot, dep))
        return relativeJsSpecifier(fromOutput, depOut)
      }
      if (peers.isManagedPeer(specText)) {
        const entry = peers.resolvePeerEntry(specText)
        pendingPeers.push(entry)
        return relativeJsSpecifier(fromOutput, peers.outputPathForPeer(entry, distDir))
      }
      return specText
    }

    const transformer = (context) => {
      const visit = (node) => {
        // Visit children first so nested import("...") inside type arguments are also rewritten.
        const visited = ts.visitEachChild(node, visit, context)
        if (ts.isImportTypeNode(visited) && ts.isLiteralTypeNode(visited.argument)
          && ts.isStringLiteral(visited.argument.literal)) {
          const specText = visited.argument.literal.text
          const peerEntry = resolveTargetEntry(specText, fromFile, isPeer)
          if (peerEntry && visited.qualifier && ts.isIdentifier(visited.qualifier)) {
            const resolved = peers.resolveExportedSymbol(peerEntry, visited.qualifier.text)
            if (resolved) {
              pendingPeers.push(resolved.file)
              const nextSpec = relativeJsSpecifier(fromOutput, peers.outputPathForPeer(resolved.file, distDir))
              const nextQualifier = resolved.exportedName === visited.qualifier.text
                ? visited.qualifier
                : ts.factory.createIdentifier(resolved.exportedName)
              return ts.factory.updateImportTypeNode(
                visited,
                ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(nextSpec)),
                visited.attributes,
                nextQualifier,
                visited.typeArguments,
                visited.isTypeOf,
              )
            }
          }
          const next = rewriteSpecifier(specText)
          if (next !== specText) {
            return ts.factory.updateImportTypeNode(
              visited,
              ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(next)),
              visited.attributes,
              visited.qualifier,
              visited.typeArguments,
              visited.isTypeOf,
            )
          }
        }
        return visited
      }
      return (sf) => {
        const nextStatements = []
        for (const stmt of sf.statements) {
          if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
            const specText = stmt.moduleSpecifier.text
            const peerEntry = resolveTargetEntry(specText, fromFile, isPeer)
            if (peerEntry) {
              const split = rewriteNamedPeerImport(stmt, fromOutput, peerEntry)
              if (split) {
                nextStatements.push(...split)
                continue
              }
            }
            const nextSpec = rewriteSpecifier(specText)
            nextStatements.push(nextSpec !== specText
              ? ts.factory.updateImportDeclaration(
                  stmt, stmt.modifiers, stmt.importClause, ts.factory.createStringLiteral(nextSpec), stmt.attributes,
                )
              : stmt)
            continue
          }
          if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
            const specText = stmt.moduleSpecifier.text
            const peerEntry = resolveTargetEntry(specText, fromFile, isPeer)
            if (peerEntry) {
              const split = rewriteNamedPeerExport(stmt, fromOutput, peerEntry)
              if (split) {
                nextStatements.push(...split)
                continue
              }
            }
            const nextSpec = rewriteSpecifier(specText)
            nextStatements.push(nextSpec !== specText
              ? ts.factory.updateExportDeclaration(
                  stmt, stmt.modifiers, stmt.isTypeOnly, stmt.exportClause, ts.factory.createStringLiteral(nextSpec), stmt.attributes,
                )
              : stmt)
            continue
          }
          nextStatements.push(ts.visitNode(stmt, visit))
        }
        return ts.factory.updateSourceFile(sf, nextStatements)
      }
    }

    const result = ts.transform(sourceFile, [transformer])
    const printed = ts.createPrinter({ removeComments: false }).printFile(result.transformed[0])
    result.dispose()
    return printed.replace(/\/\/# sourceMappingURL=.*(?:\r?\n)?/g, '')
  }

  let localCount = 0
  let peerCount = 0

  while (pendingLocal.length || pendingPeers.length) {
    if (pendingLocal.length) {
      const filename = pendingLocal.pop()
      if (written.has(filename)) continue
      written.add(filename)
      const contents = declarations.get(filename)
      if (contents === undefined || !filename.startsWith(`${sourceRoot}${path.sep}`)) {
        throw new Error(`Public declaration escapes the package: ${filename}`)
      }
      const parsed = ts.createSourceFile(filename, contents, ts.ScriptTarget.Latest, true)
      const output = path.join(distDir, path.relative(sourceRoot, filename))
      const transformed = transformFile(parsed, filename, output, false)
      await mkdir(path.dirname(output), { recursive: true })
      await writeFile(output, transformed)
      localCount += 1
      continue
    }
    const peerFile = pendingPeers.pop()
    const { real, sf } = peers.parseDts(peerFile)
    if (written.has(real)) continue
    written.add(real)
    const output = peers.outputPathForPeer(real, distDir)
    const transformed = transformFile(sf, real, output, true)
    await mkdir(path.dirname(output), { recursive: true })
    await writeFile(output, transformed)
    peerCount += 1
  }

  await writeFile(path.join(distDir, 'style.d.ts'), 'export {}\n')
  process.stdout.write(`Public declarations: ${localCount} public + ${peerCount} peer files + style.d.ts\n`)
}
