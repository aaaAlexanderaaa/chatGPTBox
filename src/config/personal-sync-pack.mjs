// Upstream Personal Sync Pack: portable bundle for custom browser functions
// (compiled from Markdown skills) and redaction rules/glossary.
//
// BUNDLE ISOLATION: Imports ../redaction/rules.mjs (which depends on re2js).
// Only import this module from options UI (DataDiagnosticsPage.jsx), Node CLI
// scripts, and tests — never from storage.mjs, schema.mjs, shared.js,
// background.js, or content-script.js.

import { validateFunction } from '../browser-assistant/functions.mjs'
import { PASTE_LIMITS, validatePasteGlossary, validatePasteRules } from '../redaction/rules.mjs'

export const PERSONAL_SYNC_PACK_FORMAT = 'chatgptbox.personal-sync-pack'
export const PERSONAL_SYNC_PACK_VERSION = 1
export const MAX_SYNC_PACK_FUNCTIONS = 100
export const MAX_MERGED_FUNCTIONS = 200

const FUNCTION_ID_RE = /^[a-zA-Z0-9][\w.-]{0,79}$/
const RESERVED_FUNCTION_ID_RE = /^(?:preset|builtin|legacy)\./i

function deterministicHashHex(input) {
  let hash = 0x811c9dc5
  const text = String(input || '')
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function slugifyPersonalId(raw, seed = '') {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^personal\./, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
  const suffix = cleaned || `skill-${deterministicHashHex(seed || raw || 'skill')}`
  const candidate = `personal.${suffix}`.slice(0, 80).replace(/[._-]+$/, '')
  return FUNCTION_ID_RE.test(candidate)
    ? candidate
    : `personal.skill-${deterministicHashHex(seed || raw || 'skill')}`
}

function unquoteYamlScalar(raw) {
  const trimmed = String(raw ?? '').trim()
  if (trimmed.length >= 2) {
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'")
    }
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        return JSON.parse(trimmed)
      } catch {
        return trimmed.slice(1, -1)
      }
    }
  }
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed === 'null' || trimmed === '~') return null
  return trimmed
}

function parseInlineYamlArray(raw) {
  const inner = raw.slice(1, -1).trim()
  if (!inner) return []
  const items = []
  let current = ''
  let quote = ''
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    if (quote) {
      current += ch
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += inner[++i]
      } else if (ch === quote) {
        quote = ''
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
    } else if (ch === ',') {
      const val = unquoteYamlScalar(current)
      if (val !== '' && val !== null) items.push(String(val))
      current = ''
    } else {
      current += ch
    }
  }
  const tail = unquoteYamlScalar(current)
  if (tail !== '' && tail !== null) items.push(String(tail))
  return items
}

function parseFrontmatterBlock(rawFrontmatter) {
  const data = {}
  const lines = rawFrontmatter.split(/\r?\n/)
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim() || /^\s*#/.test(line)) {
      i += 1
      continue
    }
    const match = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (!match) {
      i += 1
      continue
    }
    const key = match[1]
    const rawVal = match[2].trim()

    // Multiline block scalar (| or >)
    if (/^[|>][+-]?$/.test(rawVal)) {
      const folded = rawVal.startsWith('>')
      const blockLines = []
      i += 1
      let indent = null
      while (i < lines.length) {
        const nextLine = lines[i]
        if (!nextLine.trim()) {
          blockLines.push('')
          i += 1
          continue
        }
        const leading = nextLine.match(/^(\s+)/)
        if (!leading) break
        if (indent === null) indent = leading[1].length
        blockLines.push(nextLine.slice(Math.min(indent, leading[1].length)))
        i += 1
      }
      data[key] = (folded ? blockLines.join(' ') : blockLines.join('\n')).trim()
      continue
    }

    // Inline array: [a, b]
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      data[key] = parseInlineYamlArray(rawVal)
      i += 1
      continue
    }

    // Block list on subsequent indented `- item` lines
    if (!rawVal) {
      const list = []
      let j = i + 1
      while (j < lines.length) {
        const nextLine = lines[j]
        if (!nextLine.trim() || /^\s*#/.test(nextLine)) {
          j += 1
          continue
        }
        const itemMatch = nextLine.match(/^\s+-\s+(.*)$/)
        if (!itemMatch) break
        const val = unquoteYamlScalar(itemMatch[1])
        if (val !== '' && val !== null) list.push(String(val))
        j += 1
      }
      if (list.length > 0) {
        data[key] = list
        i = j
        continue
      }
      data[key] = ''
      i += 1
      continue
    }

    data[key] = unquoteYamlScalar(rawVal)
    i += 1
  }

  return data
}

function splitMarkdownFrontmatter(markdown) {
  const cleaned = markdown.replace(/^\uFEFF/, '')
  const match = cleaned.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/)
  if (!match) {
    return { frontmatter: {}, body: cleaned.trim() }
  }
  return {
    frontmatter: parseFrontmatterBlock(match[1]),
    body: match[2].trim(),
  }
}

function extractLeadingHeading(body) {
  const match = String(body || '').match(/^#\s+(.+?)\s*(?:\r?\n|$)/)
  return match ? match[1].trim() : ''
}

function normalizeEntriesField(rawEntries) {
  if (rawEntries === undefined || rawEntries === null || rawEntries === '') return undefined
  if (Array.isArray(rawEntries)) {
    return rawEntries.map((item) => String(item).trim()).filter(Boolean)
  }
  if (typeof rawEntries === 'string') {
    return rawEntries
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return rawEntries
}

/**
 * Parse a Markdown skill file (with optional YAML frontmatter) into a validated
 * ChatGPTBox browser function.
 */
export function parseSkillMarkdownToFunction(markdown, { fallbackId, fallbackName } = {}) {
  if (typeof markdown !== 'string' || !markdown.trim()) {
    throw new Error('Skill markdown must be a non-empty string.')
  }

  const { frontmatter, body } = splitMarkdownFrontmatter(markdown)
  const heading = extractLeadingHeading(body)

  const rawName =
    (typeof frontmatter.name === 'string' && frontmatter.name.trim()) ||
    (typeof fallbackName === 'string' && fallbackName.trim()) ||
    heading ||
    (typeof fallbackId === 'string' && fallbackId.trim()) ||
    'Personal skill'

  const description =
    typeof frontmatter.description === 'string' ? frontmatter.description.trim() : ''
  const prompt = body || description

  let resolvedId = ''
  if (typeof frontmatter.id === 'string' && frontmatter.id.trim()) {
    const trimmedId = frontmatter.id.trim()
    resolvedId = FUNCTION_ID_RE.test(trimmedId)
      ? trimmedId
      : slugifyPersonalId(trimmedId, rawName)
  } else if (typeof fallbackId === 'string' && fallbackId.trim()) {
    const trimmedFallback = fallbackId.trim()
    resolvedId =
      trimmedFallback.startsWith('personal.') && FUNCTION_ID_RE.test(trimmedFallback)
        ? trimmedFallback
        : slugifyPersonalId(trimmedFallback, rawName)
  } else {
    resolvedId = slugifyPersonalId(rawName, prompt)
  }

  const scope =
    typeof frontmatter.scope === 'string' && frontmatter.scope.trim()
      ? frontmatter.scope.trim().toLowerCase()
      : 'page'
  const output =
    typeof frontmatter.output === 'string' && frontmatter.output.trim()
      ? frontmatter.output.trim().toLowerCase()
      : 'chat'

  const entries = normalizeEntriesField(frontmatter.entries)
  const candidate = {
    id: resolvedId,
    name: rawName.trim(),
    prompt,
    scope,
    output,
    ...(typeof frontmatter.engine === 'string' && frontmatter.engine.trim()
      ? { engine: frontmatter.engine.trim() }
      : {}),
    ...(frontmatter.enabled === false ? { enabled: false } : {}),
    ...(entries !== undefined ? { entries } : {}),
    ...(frontmatter.template === true || frontmatter.template === 'true' ? { template: true } : {}),
    ...(frontmatter.selectionOrPage === true || frontmatter.selectionOrPage === 'true'
      ? { selectionOrPage: true }
      : {}),
    ...(typeof frontmatter.iconKey === 'string' && frontmatter.iconKey.trim()
      ? { iconKey: frontmatter.iconKey.trim() }
      : {}),
  }

  return validateFunction(candidate)
}

function coerceIncomingTermsForValidation(rawTerms) {
  if (!Array.isArray(rawTerms)) {
    throw new Error('redactionTerms must be an array.')
  }
  return rawTerms.map((item) => {
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      item.name === undefined &&
      typeof item.label === 'string' &&
      item.label.trim()
    ) {
      return { ...item, name: item.label.trim() }
    }
    return item
  })
}

function coerceIncomingGlossaryForValidation(rawGlossary) {
  if (!Array.isArray(rawGlossary)) {
    throw new Error('redactionGlossary must be an array.')
  }
  return rawGlossary.map((item) => {
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      item.replacement === undefined &&
      typeof item.alias === 'string'
    ) {
      return { ...item, replacement: item.alias }
    }
    return item
  })
}

/**
 * Validate a Personal Sync Pack v1 envelope and all contained functions, regex
 * rules, and glossary entries. Rejects malformed payloads cleanly.
 */
export function validatePersonalSyncPack(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Personal sync pack must be a JSON object.')
  }
  if (input.format !== PERSONAL_SYNC_PACK_FORMAT) {
    throw new Error('Unsupported personal sync pack format.')
  }
  if (input.version !== PERSONAL_SYNC_PACK_VERSION) {
    throw new Error('Unsupported personal sync pack version.')
  }
  if (input.exportedAt !== undefined && typeof input.exportedAt !== 'string') {
    throw new Error('Invalid exportedAt timestamp.')
  }

  let functions = []
  if (input.functions !== undefined) {
    if (!Array.isArray(input.functions)) {
      throw new Error('functions must be an array.')
    }
    if (input.functions.length > MAX_SYNC_PACK_FUNCTIONS) {
      throw new Error(`Personal sync pack supports up to ${MAX_SYNC_PACK_FUNCTIONS} functions.`)
    }
    functions = input.functions.map((fn) => validateFunction(fn))
  }

  let redactionTerms = []
  if (input.redactionTerms !== undefined) {
    redactionTerms = validatePasteRules(coerceIncomingTermsForValidation(input.redactionTerms), {
      detailedErrors: true,
    })
  }

  let redactionGlossary = []
  if (input.redactionGlossary !== undefined) {
    redactionGlossary = validatePasteGlossary(
      coerceIncomingGlossaryForValidation(input.redactionGlossary),
    )
  }

  return {
    format: PERSONAL_SYNC_PACK_FORMAT,
    version: PERSONAL_SYNC_PACK_VERSION,
    ...(input.exportedAt ? { exportedAt: input.exportedAt } : {}),
    functions,
    redactionTerms,
    redactionGlossary,
  }
}

function cloneEntry(value) {
  return value && typeof value === 'object' ? { ...value } : value
}

function pasteTermUpsertKey(rule) {
  if (typeof rule === 'string') {
    return `legacy:${rule.trim()}`
  }
  if (!rule || typeof rule !== 'object') return ''
  const pattern = String(rule.pattern || '').trim()
  const labelOrKind = String(rule.name || rule.label || rule.kind || '')
    .trim()
    .toLowerCase()
  return `${pattern}\0${labelOrKind}`
}

function pasteGlossaryUpsertKey(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const term = String(entry.term || '').trim()
  const caseSensitive = entry.caseSensitive === true
  const wholeWord = entry.wholeWord === true
  return `${caseSensitive ? 'S' : 'I'}:${wholeWord ? 'W' : 'P'}:${
    caseSensitive ? term : term.toLowerCase()
  }`
}

function dedupeByKeyLastWins(items, keyFn) {
  const order = []
  const byKey = new Map()
  for (const item of items) {
    const key = keyFn(item)
    if (!key) continue
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, item)
  }
  return order.map((key) => byKey.get(key))
}

function equalCanonical(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * Idempotently merge a validated Personal Sync Pack into currentConfig without
 * touching secrets, tokens, providers, or host activation flags.
 */
export function mergePersonalSyncPack(pack, currentConfig = {}) {
  const validated = validatePersonalSyncPack(pack)
  const safeConfig =
    currentConfig && typeof currentConfig === 'object' && !Array.isArray(currentConfig)
      ? currentConfig
      : {}

  // 1. Merge browserAssistantFunctions (upsert by id, never overwrite preset.*/builtin.*/legacy.*)
  const mergedFunctions = Array.isArray(safeConfig.browserAssistantFunctions)
    ? safeConfig.browserAssistantFunctions.map((item) =>
        item && typeof item === 'object'
          ? {
              ...item,
              ...(Array.isArray(item.entries) ? { entries: [...item.entries] } : {}),
            }
          : item,
      )
    : []
  const fnIndexById = new Map()
  mergedFunctions.forEach((fn, idx) => {
    if (fn && typeof fn.id === 'string' && !fnIndexById.has(fn.id)) {
      fnIndexById.set(fn.id, idx)
    }
  })

  let functionsAdded = 0
  let functionsUpdated = 0
  let functionsSkipped = 0
  const nonReservedFunctions = []
  for (const fn of validated.functions) {
    if (RESERVED_FUNCTION_ID_RE.test(fn.id)) {
      functionsSkipped += 1
    } else {
      nonReservedFunctions.push(fn)
    }
  }
  const incomingFunctions = dedupeByKeyLastWins(nonReservedFunctions, (fn) => fn.id)
  for (const fn of incomingFunctions) {
    const existingIdx = fnIndexById.get(fn.id)
    if (existingIdx !== undefined) {
      if (!equalCanonical(mergedFunctions[existingIdx], fn)) {
        mergedFunctions[existingIdx] = fn
        functionsUpdated += 1
      }
    } else {
      fnIndexById.set(fn.id, mergedFunctions.length)
      mergedFunctions.push(fn)
      functionsAdded += 1
    }
  }
  if (mergedFunctions.length > MAX_MERGED_FUNCTIONS) {
    throw new Error(`Merged functions exceed the ${MAX_MERGED_FUNCTIONS} function limit.`)
  }

  // 2. Merge chatgptNativePasteTerms (upsert by normalized pattern + label/kind)
  const mergedTerms = Array.isArray(safeConfig.chatgptNativePasteTerms)
    ? safeConfig.chatgptNativePasteTerms.map(cloneEntry)
    : []
  const termIndexByKey = new Map()
  mergedTerms.forEach((rule, idx) => {
    const key = pasteTermUpsertKey(rule)
    if (key && !termIndexByKey.has(key)) termIndexByKey.set(key, idx)
  })

  let termsAdded = 0
  let termsUpdated = 0
  const incomingTerms = dedupeByKeyLastWins(validated.redactionTerms, pasteTermUpsertKey)
  for (const rule of incomingTerms) {
    const key = pasteTermUpsertKey(rule)
    const existingIdx = termIndexByKey.get(key)
    if (existingIdx !== undefined) {
      if (!equalCanonical(mergedTerms[existingIdx], rule)) {
        mergedTerms[existingIdx] = rule
        termsUpdated += 1
      }
    } else {
      termIndexByKey.set(key, mergedTerms.length)
      mergedTerms.push(rule)
      termsAdded += 1
    }
  }
  if (mergedTerms.length > PASTE_LIMITS.rules) {
    throw new Error(`Merged redaction rules exceed the ${PASTE_LIMITS.rules} rule limit.`)
  }

  // 3. Merge chatgptNativePasteGlossary (upsert by normalized term/flags)
  const mergedGlossary = Array.isArray(safeConfig.chatgptNativePasteGlossary)
    ? safeConfig.chatgptNativePasteGlossary.map(cloneEntry)
    : []
  const glossaryIndexByKey = new Map()
  mergedGlossary.forEach((entry, idx) => {
    const key = pasteGlossaryUpsertKey(entry)
    if (key && !glossaryIndexByKey.has(key)) glossaryIndexByKey.set(key, idx)
  })

  let glossaryAdded = 0
  let glossaryUpdated = 0
  const incomingGlossary = dedupeByKeyLastWins(
    validated.redactionGlossary,
    pasteGlossaryUpsertKey,
  )
  for (const entry of incomingGlossary) {
    const key = pasteGlossaryUpsertKey(entry)
    const existingIdx = glossaryIndexByKey.get(key)
    if (existingIdx !== undefined) {
      if (!equalCanonical(mergedGlossary[existingIdx], entry)) {
        mergedGlossary[existingIdx] = entry
        glossaryUpdated += 1
      }
    } else {
      glossaryIndexByKey.set(key, mergedGlossary.length)
      mergedGlossary.push(entry)
      glossaryAdded += 1
    }
  }
  if (mergedGlossary.length > PASTE_LIMITS.glossary) {
    throw new Error(`Merged glossary terms exceed the ${PASTE_LIMITS.glossary} term limit.`)
  }

  return {
    patch: {
      browserAssistantFunctions: mergedFunctions,
      chatgptNativePasteTerms: mergedTerms,
      chatgptNativePasteGlossary: mergedGlossary,
    },
    stats: {
      functionsAdded,
      functionsUpdated,
      functionsSkipped,
      termsAdded,
      termsUpdated,
      glossaryAdded,
      glossaryUpdated,
    },
  }
}

/**
 * Export the current personal functions and redaction rules/glossary as a
 * portable, zero-secret chatgptbox.personal-sync-pack v1 payload.
 */
export function exportPersonalSyncPack(config = {}) {
  const safeConfig =
    config && typeof config === 'object' && !Array.isArray(config) ? config : {}

  const rawFunctions = Array.isArray(safeConfig.browserAssistantFunctions)
    ? safeConfig.browserAssistantFunctions
    : []
  const functions = []
  for (const item of rawFunctions) {
    try {
      const valid = validateFunction(item)
      if (!RESERVED_FUNCTION_ID_RE.test(valid.id)) functions.push(valid)
    } catch {
      // Skip malformed legacy records instead of blocking export
    }
  }

  const rawTerms = Array.isArray(safeConfig.chatgptNativePasteTerms)
    ? safeConfig.chatgptNativePasteTerms
    : []
  const candidateTerms = []
  const seenTermKeys = new Set()
  for (const item of rawTerms) {
    if (candidateTerms.length >= PASTE_LIMITS.rules) break
    try {
      const [normalized] = validatePasteRules([item])
      if (!normalized) continue
      const key = pasteTermUpsertKey(normalized)
      if (key && seenTermKeys.has(key)) continue
      if (key) seenTermKeys.add(key)
      candidateTerms.push(normalized)
    } catch {
      // Skip malformed legacy rule instead of blocking export
    }
  }
  let redactionTerms = []
  if (candidateTerms.length > 0) {
    try {
      redactionTerms = validatePasteRules(candidateTerms)
    } catch {
      // Fallback: greedily keep rules within cumulative RE2 program budget
      for (const rule of candidateTerms) {
        try {
          redactionTerms = validatePasteRules([...redactionTerms, rule])
        } catch {
          // Skip rule that exceeds cumulative RE2 budget
        }
      }
    }
  }

  const rawGlossary = Array.isArray(safeConfig.chatgptNativePasteGlossary)
    ? safeConfig.chatgptNativePasteGlossary
    : []
  const redactionGlossary = []
  const seenGlossaryKeys = new Set()
  for (const item of rawGlossary) {
    if (redactionGlossary.length >= PASTE_LIMITS.glossary) break
    try {
      const [normalized] = validatePasteGlossary([item])
      if (!normalized) continue
      const key = pasteGlossaryUpsertKey(normalized)
      if (key && seenGlossaryKeys.has(key)) continue
      if (key) seenGlossaryKeys.add(key)
      redactionGlossary.push(normalized)
    } catch {
      // Skip malformed legacy glossary entry instead of blocking export
    }
  }

  return {
    format: PERSONAL_SYNC_PACK_FORMAT,
    version: PERSONAL_SYNC_PACK_VERSION,
    exportedAt: new Date().toISOString(),
    functions,
    redactionTerms,
    redactionGlossary,
  }
}
