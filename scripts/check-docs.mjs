/* eslint-env node */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frozen = new Set(['historical', 'completed', 'superseded'])
const blank = (value) => value.replace(/[^\n]/g, ' ')
const normalizeReference = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const inside = (root, file) => {
  const relative = path.relative(root, file)
  return !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}

function stripQuotePrefix(line, limit = Infinity) {
  let depth = 0
  while (depth < limit) {
    const prefix = line.match(/^ {0,3}>[ \t]?/)
    if (!prefix) break
    line = line.slice(prefix[0].length)
    depth += 1
  }
  return { content: line, depth }
}

function withoutFences(source) {
  let fence = null
  return source
    .replace(/<!--[\s\S]*?-->/g, blank)
    .split('\n')
    .map((line) => {
      let quote = stripQuotePrefix(line, fence?.quoteDepth)
      if (fence && quote.depth < fence.quoteDepth) fence = null
      if (!fence) quote = stripQuotePrefix(line)
      const match = quote.content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
      if (!fence && match) {
        fence = { marker: match[1], quoteDepth: quote.depth }
        return blank(line)
      }
      if (fence) {
        if (
          match &&
          match[1][0] === fence.marker[0] &&
          match[1].length >= fence.marker.length &&
          !match[2].trim()
        ) {
          fence = null
        }
        return blank(line)
      }
      return line
    })
    .join('\n')
}

function referenceDefinitions(source) {
  return [...source.matchAll(/^ {0,3}\[([^\]\n]+)\]:\s*(?:<([^>\n]+)>|(\S+))/gm)].map((match) => ({
    label: normalizeReference(match[1]),
    href: match[2] || match[3],
    index: match.index,
  }))
}

function withoutUnderscoreEmphasis(source) {
  const whitespace = (char) => !char || /\s/u.test(char)
  const punctuation = (char) => !!char && /[\p{P}\p{S}]/u.test(char)
  const runs = []
  const openers = []
  for (const match of source.matchAll(/_+/g)) {
    const before = source[match.index - 1]
    const after = source[match.index + match[0].length]
    const left =
      !whitespace(after) && (!punctuation(after) || whitespace(before) || punctuation(before))
    const right =
      !whitespace(before) && (!punctuation(before) || whitespace(after) || punctuation(after))
    const run = {
      length: match[0].length,
      remaining: match[0].length,
      canOpen: left && (!right || punctuation(before)),
      canClose: right && (!left || punctuation(after)),
    }
    if (run.canClose) {
      while (run.remaining) {
        const index = openers.findLastIndex(
          (opener) =>
            !(
              (opener.canClose || run.canOpen) &&
              (opener.length + run.length) % 3 === 0 &&
              (opener.length % 3 !== 0 || run.length % 3 !== 0)
            ),
        )
        if (index === -1) break
        const opener = openers[index]
        const count = Math.min(opener.remaining, run.remaining)
        opener.remaining -= count
        run.remaining -= count
        openers.splice(index + (opener.remaining ? 1 : 0))
      }
    }
    if (run.canOpen && run.remaining) openers.push(run)
    runs.push(run)
  }
  let cursor = 0
  return source.replace(/_+/g, () => '_'.repeat(runs[cursor++].remaining))
}

function headingText(source, references) {
  const literals = []
  const protectedText = source.replace(
    /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|\\([\\`*_[\]<>])/g,
    (_match, _ticks, code, escaped) => {
      const text = code === undefined ? escaped : code
      const literal =
        code?.startsWith(' ') && code.endsWith(' ') && /\S/.test(code) ? code.slice(1, -1) : text
      literals.push(literal)
      return `\0${literals.length - 1}\0`
    },
  )
  const text = protectedText
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (match, label, reference) =>
      references.has(normalizeReference(reference || label)) ? label : match,
    )
    .replace(/&amp;/g, '&')
    .replace(/&(?:lt|gt|quot|apos);/g, '')
  return withoutUnderscoreEmphasis(text).replace(/\0(\d+)\0/g, (_match, index) => literals[index])
}

function headingAnchors(source) {
  const clean = withoutFences(source)
  const references = new Map(referenceDefinitions(clean).map(({ label, href }) => [label, href]))
  const anchors = new Set()
  const used = new Set()
  const lines = clean.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const atx = lines[i].match(/^ {0,3}#{1,6}\s+(.+?)(?:\s+#+\s*)?$/)
    const setext = i > 0 && /^ {0,3}(?:=+|-+)\s*$/.test(lines[i]) && lines[i - 1].trim()
    if (!atx && !setext) continue
    const title = headingText(atx ? atx[1] : lines[i - 1], references)
    const slug = title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
      .replace(/\s/g, '-')
    let unique = slug
    let count = 0
    while (used.has(unique)) unique = `${slug}-${++count}`
    used.add(unique)
    anchors.add(unique)
  }
  for (const match of clean.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/g)) {
    anchors.add(match[1])
  }
  return anchors
}

function markdownLinks(source) {
  const clean = withoutFences(source).replace(/(`+)([^\n]*?)\1/g, blank)
  const links = []
  for (const match of clean.matchAll(/\]\(/g)) {
    let cursor = match.index + 2
    while (/\s/.test(clean[cursor] || '') && cursor < clean.length) cursor += 1
    const start = cursor
    if (clean[cursor] === '<') {
      const end = clean.indexOf('>', cursor + 1)
      if (end !== -1) links.push({ href: clean.slice(cursor + 1, end), index: match.index })
      continue
    }
    let depth = 0
    while (cursor < clean.length) {
      const char = clean[cursor]
      if (char === '\\') {
        cursor += 2
        continue
      }
      if (char === '(') depth += 1
      if (char === ')') {
        if (!depth) break
        depth -= 1
      }
      if (/\s/.test(char) && !depth) break
      cursor += 1
    }
    const href = clean.slice(start, cursor).replace(/\\([() ])/g, '$1')
    if (href) links.push({ href, index: match.index })
  }
  const references = new Map()
  for (const { label, href, index } of referenceDefinitions(clean)) {
    references.set(label, href)
    links.push({ href, index })
  }
  for (const match of clean.matchAll(/\[([^\]\n]+)\](?:\[([^\]\n]*)\])?/g)) {
    const after = clean.slice(match.index + match[0].length)
    if (after.startsWith('(') || after.startsWith(':')) continue
    const label = normalizeReference(match[2] || match[1])
    if (match[2] !== undefined || references.has(label)) {
      links.push({ href: references.get(label), reference: label, index: match.index })
    }
  }
  return links
}

function extractFrontmatterStatus(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) return { status: '', body: source }
  const statusLine = match[1].match(/^status:\s*([^\r\n#]+?)\s*$/m)
  const status = statusLine ? statusLine[1].replace(/^["']|["']$/g, '').trim() : ''
  return { status, body: blank(match[0]) + source.slice(match[0].length) }
}

const REQUIRED_POLICY_KEYS = [
  'version',
  'canonicalRoots',
  'canonicalFiles',
  'entrypoints',
  'requiredFiles',
]
const OPTIONAL_POLICY_KEYS = ['governanceFiles']
const ALLOWED_POLICY_KEYS = [...REQUIRED_POLICY_KEYS, ...OPTIONAL_POLICY_KEYS]

function normalizeRepoPath(value) {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
}

function readPolicy(root, resolveLocal, add) {
  let policy
  try {
    policy = JSON.parse(readFileSync(path.join(root, 'docs-policy.json'), 'utf8'))
  } catch (error) {
    add('docs-policy.json', 'policy', `Cannot read policy: ${error.message}`)
    return null
  }

  if (!policy || Array.isArray(policy) || policy.version !== 1) {
    add('docs-policy.json', 'policy', 'Policy must be an object with version 1')
    return null
  }
  for (const key of Object.keys(policy)) {
    if (!ALLOWED_POLICY_KEYS.includes(key)) add('docs-policy.json', 'policy', `Unknown key: ${key}`)
  }
  const pathListKeys = [
    ...REQUIRED_POLICY_KEYS.slice(1),
    ...OPTIONAL_POLICY_KEYS.filter((key) => policy[key] !== undefined),
  ]
  for (const key of pathListKeys) {
    if (!Array.isArray(policy[key]) || policy[key].some((value) => typeof value !== 'string')) {
      add('docs-policy.json', 'policy', `${key} must be an array of repository paths`)
      return null
    }
    for (const file of policy[key]) {
      if (!file || path.isAbsolute(file) || !resolveLocal(file) || file.includes('\\')) {
        add('docs-policy.json', 'policy', `Invalid or escaping path: ${file}`)
      }
    }
  }
  if (!policy.canonicalRoots.length && !policy.canonicalFiles.length) {
    add('docs-policy.json', 'policy', 'At least one canonical root or file must be checked')
  }
  return policy
}

function listGitChangedFiles(root, { staged = false, diffBase = '' } = {}) {
  const runGit = (args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()

  let output = ''
  if (staged) {
    output = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMRD'])
  } else if (diffBase) {
    if (diffBase.startsWith('-')) {
      throw new Error(`Invalid diff base ref: ${diffBase}`)
    }
    let base = diffBase
    try {
      base = runGit(['merge-base', diffBase, 'HEAD'])
    } catch {
      runGit(['rev-parse', '--verify', `${diffBase}^{commit}`])
    }
    output = runGit(['diff', '--name-only', '--diff-filter=ACMRD', base])
  } else {
    output = runGit(['diff', '--name-only', '--diff-filter=ACMRD', 'HEAD'])
  }
  return output ? output.split(/\r?\n/).filter(Boolean) : []
}

function classifyRingGuardFile(relPath, governanceSet) {
  const normalized = normalizeRepoPath(relPath)
  if (!normalized) return 'ignore'
  if (governanceSet.has(normalized)) return 'governance'
  if (
    normalized.toLowerCase().endsWith('.md') ||
    normalized.startsWith('tests/documentation/') ||
    normalized === '.github/workflows/docs-check.yml' ||
    normalized === '.gitignore'
  ) {
    return 'doc-sync'
  }
  return 'execution'
}

export function checkRingGuard(directory, { changedFiles, staged = false, diffBase = '' } = {}) {
  const root = realpathSync(directory)
  const findings = []
  const add = (file, rule, message, severity = 'error', line = 1) => {
    findings.push({ file, line, rule, severity, message })
  }
  const resolveLocal = (file) => {
    const resolved = path.resolve(root, file)
    return inside(root, resolved) && (!existsSync(resolved) || inside(root, realpathSync(resolved)))
      ? resolved
      : null
  }

  const policy = readPolicy(root, resolveLocal, add)
  if (!policy || findings.length) {
    return { findings, changedFiles: 0, governance: [], execution: [] }
  }
  if (staged && diffBase) {
    add('docs-policy.json', 'ring-guard', 'Cannot combine --staged and --diff-base')
    return { findings, changedFiles: 0, governance: [], execution: [] }
  }

  let files
  if (Array.isArray(changedFiles)) {
    files = changedFiles
  } else {
    try {
      files = listGitChangedFiles(root, { staged, diffBase })
    } catch (error) {
      const detail = error.stderr ? String(error.stderr).trim() : error.message
      add('docs-policy.json', 'ring-guard', `Cannot inspect git diff: ${detail}`)
      return { findings, changedFiles: 0, governance: [], execution: [] }
    }
  }

  const normalizedFiles = [...new Set(files.map(normalizeRepoPath).filter(Boolean))]
  const governanceSet = new Set((policy.governanceFiles || []).map(normalizeRepoPath))
  const governance = []
  const execution = []
  for (const file of normalizedFiles) {
    const role = classifyRingGuardFile(file, governanceSet)
    if (role === 'governance') governance.push(file)
    else if (role === 'execution') execution.push(file)
  }

  if (governance.length && execution.length) {
    add(
      governance[0],
      'ring-guard',
      `Mixed meta-governance and runtime files in one change set: governance=[${governance.join(
        ', ',
      )}] mixed with execution=[${execution.join(
        ', ',
      )}]. Commit pure meta-governance changes separately from runtime code.`,
    )
  }

  return { findings, changedFiles: normalizedFiles.length, governance, execution }
}

export function checkDocumentation(directory) {
  const root = realpathSync(directory)
  const findings = []
  const documents = new Map()
  const add = (file, rule, message, severity = 'error', line = 1) => {
    findings.push({ file, line, rule, severity, message })
  }
  const resolveLocal = (file) => {
    const resolved = path.resolve(root, file)
    return inside(root, resolved) && (!existsSync(resolved) || inside(root, realpathSync(resolved)))
      ? resolved
      : null
  }

  const policy = readPolicy(root, resolveLocal, add)
  if (!policy || findings.length) return { findings, documents: 0 }

  const read = (file) => {
    const resolved = resolveLocal(file)
    if (!resolved || !existsSync(resolved) || !statSync(resolved).isFile()) {
      add(file, 'inventory', 'Required document is missing or escapes the repository')
      return
    }
    if (documents.has(file)) return
    const source = readFileSync(resolved, 'utf8')
    const { status, body } = extractFrontmatterStatus(source)
    documents.set(file, { source, body, status })
  }

  const walk = (file) => {
    const resolved = resolveLocal(file)
    if (!resolved || !existsSync(resolved) || !statSync(resolved).isDirectory()) {
      add(file, 'inventory', 'Canonical root is missing or invalid')
      return
    }
    for (const item of readdirSync(resolved, { withFileTypes: true })) {
      const child = `${file}/${item.name}`
      if (lstatSync(path.join(resolved, item.name)).isSymbolicLink()) {
        add(child, 'inventory', 'Canonical trees must not contain symlinks')
      } else if (item.isDirectory()) walk(child)
      else if (item.name.toLowerCase().endsWith('.md')) read(child)
    }
  }

  for (const file of policy.canonicalRoots) walk(file)
  for (const file of policy.canonicalFiles) read(file)
  for (const file of policy.entrypoints) read(file)
  for (const file of policy.requiredFiles) read(file)

  const anchorCache = new Map()
  for (const [file, doc] of documents) {
    const severity = frozen.has(doc.status) ? 'advisory' : 'error'
    for (const link of markdownLinks(doc.body)) {
      const line = doc.source.slice(0, link.index).split('\n').length
      if (link.href === undefined) {
        add(file, 'link', `Undefined reference: ${link.reference}`, severity, line)
        continue
      }
      if (/^file:/i.test(link.href)) {
        add(file, 'link', 'Local file URLs are not portable repository links', severity, line)
        continue
      }
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link.href)) continue
      let href
      try {
        href = decodeURIComponent(link.href)
      } catch {
        add(file, 'link', `Invalid URL encoding: ${link.href}`, severity, line)
        continue
      }
      const [beforeFragment, fragment] = href.split('#', 2)
      const pathname = beforeFragment.split('?', 1)[0]
      const target = pathname ? path.posix.join(path.posix.dirname(file), pathname) : file
      const resolved = resolveLocal(target)
      if (path.isAbsolute(pathname) || pathname.includes('\\') || !resolved) {
        add(file, 'link', `Link escapes the repository: ${link.href}`, severity, line)
      } else if (!existsSync(resolved)) {
        add(file, 'link', `Missing local target: ${link.href}`, severity, line)
      } else if (fragment && /\.(?:md|html?)$/i.test(resolved)) {
        if (!anchorCache.has(resolved)) {
          const managed = documents.get(target)
          anchorCache.set(resolved, headingAnchors(managed?.body || readFileSync(resolved, 'utf8')))
        }
        if (!anchorCache.get(resolved).has(fragment)) {
          add(file, 'fragment', `Missing heading or HTML id: ${link.href}`, severity, line)
        }
      }
    }
  }

  const unique = [
    ...new Map(findings.map((finding) => [JSON.stringify(finding), finding])).values(),
  ]
  return { findings: unique, documents: documents.size }
}

export function parseCliArgs(argv) {
  let ringGuard = false
  let staged = false
  let diffBase = ''
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--ring-guard') {
      ringGuard = true
    } else if (arg === '--staged') {
      staged = true
    } else if (arg === '--diff-base') {
      const value = argv[i + 1]
      if (!value || value.startsWith('-')) {
        throw new Error('--diff-base requires a git ref argument')
      }
      diffBase = value
      i += 1
    } else if (arg.startsWith('--diff-base=')) {
      const value = arg.slice('--diff-base='.length)
      if (!value || value.startsWith('-')) {
        throw new Error('--diff-base requires a git ref argument')
      }
      diffBase = value
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  if ((staged || diffBase) && !ringGuard) {
    throw new Error('--staged and --diff-base require --ring-guard')
  }
  if (staged && diffBase) {
    throw new Error('Cannot combine --staged and --diff-base')
  }
  return { ringGuard, staged, diffBase }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseCliArgs(process.argv.slice(2))
    if (options.ringGuard) {
      const result = checkRingGuard(process.cwd(), {
        staged: options.staged,
        diffBase: options.diffBase,
      })
      for (const finding of result.findings) {
        console.log(
          `${finding.severity}: ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`,
        )
      }
      const errors = result.findings.filter((finding) => finding.severity === 'error').length
      console.log(`Ring guard: ${result.changedFiles} changed files, ${errors} errors`)
      process.exitCode = errors ? 1 : 0
    } else {
      const result = checkDocumentation(process.cwd())
      for (const finding of result.findings) {
        console.log(
          `${finding.severity}: ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`,
        )
      }
      const errors = result.findings.filter((finding) => finding.severity === 'error').length
      const advisories = result.findings.length - errors
      console.log(
        `Documentation: ${result.documents} files, ${errors} errors, ${advisories} advisories`,
      )
      process.exitCode = errors ? 1 : 0
    }
  } catch (error) {
    console.error(`error: ${error.message}`)
    process.exitCode = 1
  }
}
