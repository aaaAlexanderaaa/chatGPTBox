/* eslint-env node */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import * as acorn from 'acorn'
import { transformSync } from '@babel/core'
import { describe, expect, it } from 'vitest'

const repoRoot = process.cwd()
const srcRoot = path.join(repoRoot, 'src')
const scriptsRoot = path.join(repoRoot, 'scripts')

function* walkSourceFiles(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) yield* walkSourceFiles(full)
    else if (/\.(?:mjs|jsx|js)$/.test(name)) yield full
  }
}

const astImportCache = new Map()

function parseProgram(filePath) {
  let code = readFileSync(filePath, 'utf8')
  // Strip optional shebang (e.g. scripts/mcp-server.mjs)
  if (code.startsWith('#!')) {
    code = code.slice(code.indexOf('\n') + 1)
  }
  if (filePath.endsWith('.jsx')) {
    const transformed = transformSync(code, {
      filename: filePath,
      babelrc: false,
      configFile: false,
      plugins: [
        [
          '@babel/plugin-transform-react-jsx',
          { runtime: 'automatic', importSource: 'preact' },
        ],
      ],
    })
    code = transformed?.code || ''
  }
  return acorn.parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    allowHashBang: true,
  })
}

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, visit)
    } else if (value && typeof value.type === 'string') {
      walkAst(value, visit)
    }
  }
}

function getFileSpecifiers(filePath) {
  if (astImportCache.has(filePath)) return astImportCache.get(filePath)
  const ast = parseProgram(filePath)
  const staticSpecifiers = []
  const allSpecifiers = []

  walkAst(ast, (node) => {
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source &&
      typeof node.source.value === 'string'
    ) {
      staticSpecifiers.push(node.source.value)
      allSpecifiers.push(node.source.value)
    } else if (
      node.type === 'ImportExpression' &&
      node.source?.type === 'Literal' &&
      typeof node.source.value === 'string'
    ) {
      allSpecifiers.push(node.source.value)
    }
  })

  const result = { staticSpecifiers, allSpecifiers }
  astImportCache.set(filePath, result)
  return result
}

const RESOLVE_EXTENSIONS = ['.mjs', '.jsx', '.js']

function resolveLocalImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null
  const clean = specifier.split('?')[0]
  if (/\.(?:css|json|svg|png|jpg|woff2?)$/i.test(clean)) return null
  const base = path.resolve(path.dirname(fromFile), clean)
  if (existsSync(base) && statSync(base).isFile()) return base
  for (const ext of RESOLVE_EXTENSIONS) {
    const candidate = `${base}${ext}`
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const indexCandidate = path.join(base, `index${ext}`)
    if (existsSync(indexCandidate) && statSync(indexCandidate).isFile()) return indexCandidate
  }
  return null
}

function collectStaticImportGraph(entryFiles) {
  const visitedFiles = new Set()
  const packageImports = new Map() // pkg -> Array<fromRelativePath>
  const stack = [...entryFiles]

  while (stack.length > 0) {
    const current = stack.pop()
    if (visitedFiles.has(current)) continue
    visitedFiles.add(current)

    const { staticSpecifiers } = getFileSpecifiers(current)
    for (const specifier of staticSpecifiers) {
      if (specifier.startsWith('.')) {
        const resolved = resolveLocalImport(current, specifier)
        if (resolved && !visitedFiles.has(resolved)) {
          stack.push(resolved)
        }
      } else {
        const rootPkg = specifier.startsWith('@')
          ? specifier.split('/').slice(0, 2).join('/')
          : specifier.split('/')[0]
        if (!packageImports.has(rootPkg)) packageImports.set(rootPkg, [])
        packageImports.get(rootPkg).push(path.relative(repoRoot, current))
      }
    }
  }

  return { visitedFiles, packageImports }
}

const RETIRED_IMPORT_PATTERNS = [
  /(?:^|\/)modules(?:\/|$)/,
  /dsh-bridge/,
  /DshDecisionCard/,
  /dsh-decision-state/,
  /DshEngineTab/,
  /^countries-list(?:\/|$)/,
  /^react-toastify(?:\/|$)/,
]

describe('AST-enforced bundle isolation & architecture boundaries', () => {
  it('enforces that shared, background, content-script, and grok-proxy never statically import re2js, pdfjs-dist, or echarts', () => {
    const bundles = {
      shared: [
        path.join(srcRoot, 'utils/index.mjs'),
        path.join(srcRoot, '_locales/i18n-react.mjs'),
        path.join(srcRoot, 'components/index.mjs'),
      ],
      background: [path.join(srcRoot, 'background/index.mjs')],
      'content-script': [path.join(srcRoot, 'content-script/shell.mjs')],
      'grok-proxy': [path.join(srcRoot, 'content-script/grok-proxy-entry.mjs')],
    }
    const forbiddenPackages = ['re2js', 'pdfjs-dist', 'echarts', 'countries-list', 'react-toastify']

    for (const [bundleName, entries] of Object.entries(bundles)) {
      const { visitedFiles, packageImports } = collectStaticImportGraph(entries)
      expect(visitedFiles.size).toBeGreaterThan(0)
      for (const pkg of forbiddenPackages) {
        const importers = packageImports.get(pkg) || []
        expect(
          importers,
          `Bundle "${bundleName}" must never statically import "${pkg}" (imported by: ${importers.join(', ')})`,
        ).toEqual([])
      }
    }
  })

  it('has zero leftover imports to retired DSH, src/modules, or removed dependencies while keeping restored Grok Web', () => {
    expect(existsSync(path.join(srcRoot, 'modules'))).toBe(false)
    expect(existsSync(path.join(srcRoot, 'services/clients/grok-web'))).toBe(true)
    expect(existsSync(path.join(srcRoot, 'manifest.v2.json'))).toBe(false)
    expect(existsSync(path.join(srcRoot, 'rules.json'))).toBe(false)

    const violations = []
    for (const file of [...walkSourceFiles(srcRoot), ...walkSourceFiles(scriptsRoot)]) {
      const { allSpecifiers } = getFileSpecifiers(file)
      for (const specifier of allSpecifiers) {
        for (const pattern of RETIRED_IMPORT_PATTERNS) {
          if (pattern.test(specifier)) {
            violations.push(`${path.relative(repoRoot, file)} -> ${specifier}`)
          }
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('hardens Chromium MV3 manifest web_accessible_resources with use_dynamic_url and scopes grok-proxy to grok.com', () => {
    const manifest = JSON.parse(readFileSync(path.join(srcRoot, 'manifest.json'), 'utf8'))
    expect(manifest.manifest_version).toBe(3)
    expect(manifest.declarative_net_request).toBeUndefined()
    const grokEntry = manifest.content_scripts.find((entry) =>
      (entry.js || []).includes('grok-proxy.js'),
    )
    expect(grokEntry?.matches).toEqual(['https://grok.com/*'])
    expect(grokEntry?.js).toEqual(['grok-proxy.js'])
    expect(Array.isArray(manifest.web_accessible_resources)).toBe(true)
    expect(manifest.web_accessible_resources.length).toBeGreaterThan(0)
    for (const entry of manifest.web_accessible_resources) {
      expect(entry.use_dynamic_url).toBe(true)
      expect(entry.resources || []).not.toContain('locales/*.json')
    }
  })

  it('does not eagerly load genui-charts.js via static script tags in extension HTML pages', () => {
    const htmlPages = [
      'src/popup/index.html',
      'src/options/index.html',
      'src/pages/ApiServer/index.html',
      'src/pages/IndependentPanel/index.html',
    ]
    for (const relative of htmlPages) {
      const html = readFileSync(path.join(repoRoot, relative), 'utf8')
      expect(html, `${relative} should load genui-charts.js lazily on demand`).not.toContain(
        'genui-charts.js',
      )
    }
  })
})
