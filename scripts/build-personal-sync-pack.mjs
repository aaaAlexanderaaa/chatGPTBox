#!/usr/bin/env node
/* eslint-env node */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  PERSONAL_SYNC_PACK_FORMAT,
  PERSONAL_SYNC_PACK_VERSION,
  parseSkillMarkdownToFunction,
  validatePersonalSyncPack,
} from '../src/config/personal-sync-pack.mjs'

const HELP_TEXT = `ChatGPTBox Personal Sync Pack Builder

Usage:
  node scripts/build-personal-sync-pack.mjs [options]
  npm run pack:personal -- [options]

Options:
  --skills-dir <dir>    Directory containing *.md and/or */SKILL.md skill files (repeatable)
  --redaction <file>    Optional JSON file with redactionTerms/redactionGlossary
                        (or chatgptNativePasteTerms/chatgptNativePasteGlossary)
  --out <file>          Write formatted JSON bundle to <file> (prints to stdout if omitted)
  -h, --help            Show this help message

Examples:
  npm run pack:personal -- --skills-dir ./skills --out ./personal-sync-pack.json
  npm run pack:personal -- --skills-dir ./skills --redaction ./redaction.json --out ./pack.json
`

export function collectSkillMarkdownFiles(skillsDirs = []) {
  const dirList = Array.isArray(skillsDirs) ? skillsDirs : skillsDirs ? [skillsDirs] : []
  const seenPaths = new Set()
  const collected = []

  for (const rawDir of dirList) {
    const resolvedDir = path.resolve(String(rawDir))
    if (!fs.existsSync(resolvedDir)) {
      throw new Error(`Skills directory not found: ${resolvedDir}`)
    }
    const stat = fs.statSync(resolvedDir)
    if (!stat.isDirectory()) {
      throw new Error(`Expected a directory for --skills-dir: ${resolvedDir}`)
    }

    const entries = fs.readdirSync(resolvedDir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const fullPath = path.join(resolvedDir, entry.name)
      if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const real = path.resolve(fullPath)
        if (!seenPaths.has(real)) {
          seenPaths.add(real)
          const stem = entry.name.replace(/\.md$/i, '')
          collected.push({ filePath: real, fallbackSlug: stem, fallbackName: stem })
        }
      } else if (entry.isDirectory()) {
        const skillMd = path.join(fullPath, 'SKILL.md')
        if (fs.existsSync(skillMd) && fs.statSync(skillMd).isFile()) {
          const real = path.resolve(skillMd)
          if (!seenPaths.has(real)) {
            seenPaths.add(real)
            collected.push({ filePath: real, fallbackSlug: entry.name, fallbackName: entry.name })
          }
        }
      }
    }
  }

  return collected
}

function readRedactionFile(redactionFile) {
  if (!redactionFile) return { redactionTerms: [], redactionGlossary: [] }
  const resolved = path.resolve(String(redactionFile))
  if (!fs.existsSync(resolved)) {
    throw new Error(`Redaction JSON file not found: ${resolved}`)
  }
  const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Redaction file must contain a JSON object: ${resolved}`)
  }
  const redactionTerms = raw.redactionTerms ?? raw.chatgptNativePasteTerms ?? []
  const redactionGlossary = raw.redactionGlossary ?? raw.chatgptNativePasteGlossary ?? []
  return { redactionTerms, redactionGlossary }
}

/**
 * Compile Markdown skills and optional redaction rules JSON into a validated
 * chatgptbox.personal-sync-pack v1 bundle.
 */
export function buildPersonalSyncPackFromFiles({
  skillsDirs = [],
  redactionFile = '',
  exportedAt = new Date().toISOString(),
} = {}) {
  const skillFiles = collectSkillMarkdownFiles(skillsDirs)
  const functionsById = new Map()
  const functionOrder = []

  for (const item of skillFiles) {
    const markdown = fs.readFileSync(item.filePath, 'utf8')
    const fn = parseSkillMarkdownToFunction(markdown, {
      fallbackId: `personal.${item.fallbackSlug}`,
      fallbackName: item.fallbackName,
    })
    if (!functionsById.has(fn.id)) functionOrder.push(fn.id)
    functionsById.set(fn.id, fn)
  }

  const functions = functionOrder.map((id) => functionsById.get(id))
  const { redactionTerms, redactionGlossary } = readRedactionFile(redactionFile)

  return validatePersonalSyncPack({
    format: PERSONAL_SYNC_PACK_FORMAT,
    version: PERSONAL_SYNC_PACK_VERSION,
    exportedAt,
    functions,
    redactionTerms,
    redactionGlossary,
  })
}

export function parseCliArgs(argv = []) {
  const skillsDirs = []
  let redactionFile = ''
  let outFile = ''
  let help = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--skills-dir') {
      const next = argv[++i]
      if (!next) throw new Error('--skills-dir requires a directory path.')
      skillsDirs.push(next)
    } else if (arg.startsWith('--skills-dir=')) {
      const value = arg.slice('--skills-dir='.length)
      if (!value) throw new Error('--skills-dir requires a directory path.')
      skillsDirs.push(value)
    } else if (arg === '--redaction') {
      const next = argv[++i]
      if (!next) throw new Error('--redaction requires a JSON file path.')
      redactionFile = next
    } else if (arg.startsWith('--redaction=')) {
      const value = arg.slice('--redaction='.length)
      if (!value) throw new Error('--redaction requires a JSON file path.')
      redactionFile = value
    } else if (arg === '--out') {
      const next = argv[++i]
      if (!next) throw new Error('--out requires an output file path.')
      outFile = next
    } else if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length)
      if (!value) throw new Error('--out requires an output file path.')
      outFile = value
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }

  return { skillsDirs, redactionFile, outFile, help }
}

export function runCli(argv = process.argv.slice(2)) {
  const parsed = parseCliArgs(argv)
  if (parsed.help) {
    process.stdout.write(HELP_TEXT)
    return 0
  }
  const pack = buildPersonalSyncPackFromFiles({
    skillsDirs: parsed.skillsDirs,
    redactionFile: parsed.redactionFile,
  })
  const formatted = `${JSON.stringify(pack, null, 2)}\n`
  if (parsed.outFile) {
    const resolvedOut = path.resolve(parsed.outFile)
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })
    fs.writeFileSync(resolvedOut, formatted, 'utf8')
    process.stderr.write(
      `Wrote personal sync pack (${pack.functions.length} functions, ${pack.redactionTerms.length} regex rules, ${pack.redactionGlossary.length} glossary terms) to ${resolvedOut}\n`,
    )
  } else {
    process.stdout.write(formatted)
  }
  return 0
}

function isMainModule() {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  }
}

if (isMainModule()) {
  try {
    process.exitCode = runCli(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`Error: ${error?.message || String(error)}\n`)
    process.exitCode = 1
  }
}
