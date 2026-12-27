// AI-Ready declarative config parser, formatter, and safe AI prompt generator.
// Supports three ergonomic inputs in one text box:
// 1. Simple line mappings: `Acme Robotics => [Client A]`, `term -> [alias]`, TSV, or bare terms
// 2. Clean YAML blocks with `glossary:` and `regex:` sections
// 3. Portable JSON objects or raw rule arrays

import { validatePasteGlossary, validatePasteRules } from './rules.mjs'

function unquoteScalar(raw) {
  const trimmed = raw.trim()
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
  return trimmed
}

function quoteYamlString(value) {
  const str = String(value ?? '')
  if (!str) return "''"
  if (/^[A-Za-z0-9_.\-[\]\u4e00-\u9fff]+$/.test(str) && !['true', 'false', 'null'].includes(str)) {
    return str
  }
  return `'${str.replace(/'/g, "''")}'`
}

function parseArrowOrTsvLine(line) {
  const arrowMatch = line.match(/^(.+?)\s*(?:=>|->|→)\s*(.*)$/)
  if (arrowMatch) {
    const term = unquoteScalar(arrowMatch[1])
    const replacement = unquoteScalar(arrowMatch[2])
    return { term, replacement }
  }
  if (line.includes('\t')) {
    const [left, ...rest] = line.split('\t')
    return { term: unquoteScalar(left), replacement: unquoteScalar(rest.join('\t')) }
  }
  return { term: unquoteScalar(line), replacement: '[REDACTED]' }
}

function parseBool(raw, fallback = true) {
  const lower = String(raw).trim().toLowerCase()
  if (lower === 'true' || lower === 'yes' || lower === '1') return true
  if (lower === 'false' || lower === 'no' || lower === '0') return false
  return fallback
}

function parseKeyValue(content) {
  const colon = content.indexOf(':')
  if (colon <= 0) return null
  const key = content.slice(0, colon).trim()
  const rawVal = content.slice(colon + 1).trim()
  return { key, value: unquoteScalar(rawVal), rawVal }
}

const YAML_ITEM_KEY_RE =
  /^(?:term|pattern|name|label|flags|replace|replacement|enabled|caseSensitive|case_sensitive|wholeWord|whole_word)\s*:/i

function stripOptionalCodeFence(text) {
  const match = text.match(/^```(?:ya?ml|json|txt|text)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i)
  return match ? match[1].trim() : text
}

/**
 * Parse declarative text (JSON, YAML block, or simple line mappings) into
 * validated `{ glossary, rules, format }`.
 */
export function parseDeclarativeRedactionConfig(inputText) {
  if (typeof inputText !== 'string') {
    throw new Error('Configuration text must be a string.')
  }
  const trimmed = stripOptionalCodeFence(inputText.trim())
  if (!trimmed) {
    return { glossary: [], rules: [], format: 'empty' }
  }

  // 1. JSON object or array
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch (error) {
      throw new Error(`Invalid JSON: ${error.message}`)
    }
    if (Array.isArray(parsed)) {
      return {
        glossary: [],
        rules: validatePasteRules(parsed, { detailedErrors: true }),
        format: 'json',
      }
    }
    if (parsed && typeof parsed === 'object') {
      const allowedTopKeys = new Set(['glossary', 'regex', 'rules'])
      const unknownKeys = Object.keys(parsed).filter((key) => !allowedTopKeys.has(key))
      if (unknownKeys.length > 0) {
        throw new Error(
          `Invalid JSON configuration: unsupported top-level key(s): ${unknownKeys.join(', ')}. Use "glossary" and/or "regex".`,
        )
      }
      if (parsed.glossary !== undefined && !Array.isArray(parsed.glossary)) {
        throw new Error('Invalid JSON configuration: "glossary" must be an array.')
      }
      if (parsed.regex !== undefined && !Array.isArray(parsed.regex)) {
        throw new Error('Invalid JSON configuration: "regex" must be an array.')
      }
      if (parsed.rules !== undefined && !Array.isArray(parsed.rules)) {
        throw new Error('Invalid JSON configuration: "rules" must be an array.')
      }
      if (parsed.regex !== undefined && parsed.rules !== undefined) {
        throw new Error('Invalid JSON configuration: specify either "regex" or "rules", not both.')
      }
      const rawGlossary = parsed.glossary ?? []
      const rawRegex = parsed.regex ?? parsed.rules ?? []
      const mappedRegex = rawRegex.map((item) => {
        if (!item || typeof item !== 'object') return item
        return {
          pattern: item.pattern ?? '',
          flags: item.flags ?? '',
          replacement: item.replacement ?? item.replace ?? '[REDACTED]',
          ...(item.name ? { name: item.name } : {}),
          ...(item.enabled === false ? { enabled: false } : {}),
        }
      })
      const mappedGlossary = rawGlossary.map((item) => {
        if (typeof item === 'string') return parseArrowOrTsvLine(item)
        if (!item || typeof item !== 'object') return item
        return {
          term: item.term ?? '',
          replacement: item.replacement ?? item.replace ?? '[REDACTED]',
          ...(item.caseSensitive === true ? { caseSensitive: true } : {}),
          ...(item.wholeWord === true ? { wholeWord: true } : {}),
          ...(item.enabled === false ? { enabled: false } : {}),
        }
      })
      return {
        glossary: validatePasteGlossary(mappedGlossary),
        rules: validatePasteRules(mappedRegex, { detailedErrors: true }),
        format: 'json',
      }
    }
  }

  // 2. YAML-style block or simple line mappings
  const lines = trimmed.replace(/\r\n?/g, '\n').split('\n')
  const glossary = []
  const regex = []
  let section = 'glossary'
  let currentItem = null
  let hasStructuredHeader = false

  const flushCurrent = () => {
    if (!currentItem) return
    if (currentItem._section === 'regex') {
      regex.push({
        pattern: currentItem.pattern ?? '',
        flags: currentItem.flags ?? '',
        replacement: currentItem.replacement ?? currentItem.replace ?? '[REDACTED]',
        ...(currentItem.name ? { name: currentItem.name } : {}),
        ...(currentItem.enabled === false ? { enabled: false } : {}),
      })
    } else if (currentItem._section === 'glossary') {
      glossary.push({
        term: currentItem.term ?? '',
        replacement: currentItem.replacement ?? currentItem.replace ?? '[REDACTED]',
        ...(currentItem.caseSensitive === true ? { caseSensitive: true } : {}),
        ...(currentItem.wholeWord === true ? { wholeWord: true } : {}),
        ...(currentItem.enabled === false ? { enabled: false } : {}),
      })
    }
    currentItem = null
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const trimmedLine = rawLine.trim()
    if (!trimmedLine || trimmedLine.startsWith('#')) continue

    const indent = rawLine.length - rawLine.trimStart().length

    // Top-level section headers (supports optional empty array `[]`)
    if (indent === 0 && /^(glossary|terms|regex|rules)\s*:\s*(\[\s*\])?$/i.test(trimmedLine)) {
      flushCurrent()
      hasStructuredHeader = true
      section = /^(regex|rules)/i.test(trimmedLine) ? 'regex' : 'glossary'
      continue
    }

    // YAML list item: `- ...`
    if (trimmedLine.startsWith('- ')) {
      flushCurrent()
      const afterDash = trimmedLine.slice(2).trim()
      if (
        section === 'glossary' &&
        !YAML_ITEM_KEY_RE.test(afterDash) &&
        (afterDash.includes('=>') ||
          afterDash.includes('->') ||
          afterDash.includes('→') ||
          !afterDash.includes(':'))
      ) {
        glossary.push(parseArrowOrTsvLine(afterDash))
        continue
      }
      currentItem = { _section: section }
      const kv = parseKeyValue(afterDash)
      if (kv) applyKvToItem(currentItem, kv)
      continue
    }

    // Continuation property inside an active YAML list item
    if (currentItem && indent >= 2) {
      const kv = parseKeyValue(trimmedLine)
      if (kv) {
        applyKvToItem(currentItem, kv)
        continue
      }
    }

    // Simple line entry (in glossary section or standalone plain list)
    flushCurrent()
    if (section === 'regex') {
      throw new Error(`Line ${i + 1}: regex entries must use "- pattern: ..." fields.`)
    }
    glossary.push(parseArrowOrTsvLine(trimmedLine))
  }
  flushCurrent()

  return {
    glossary: validatePasteGlossary(glossary),
    rules: validatePasteRules(regex, { detailedErrors: true }),
    format: hasStructuredHeader ? 'yaml' : 'lines',
  }
}

function applyKvToItem(target, { key, value, rawVal }) {
  const normalizedKey = key.toLowerCase()
  if (normalizedKey === 'name' || normalizedKey === 'label') target.name = value
  else if (normalizedKey === 'pattern') target.pattern = value
  else if (normalizedKey === 'flags') target.flags = value
  else if (normalizedKey === 'replace' || normalizedKey === 'replacement') target.replacement = value
  else if (normalizedKey === 'term') target.term = value
  else if (normalizedKey === 'enabled') target.enabled = parseBool(rawVal, true)
  else if (normalizedKey === 'casesensitive' || normalizedKey === 'case_sensitive') {
    target.caseSensitive = parseBool(rawVal, false)
  } else if (normalizedKey === 'wholeword' || normalizedKey === 'whole_word') {
    target.wholeWord = parseBool(rawVal, false)
  }
}

function needsStructuredGlossaryItem(item) {
  return Boolean(
    item.caseSensitive ||
      item.wholeWord ||
      item.enabled === false ||
      /^(?:#|-\s)/.test(item.term) ||
      /(?:=>|->|→|\t)/.test(item.term) ||
      /^['"]|['"]$/.test(item.term) ||
      /^['"]|['"]$/.test(item.replacement) ||
      /^\s|\s$/.test(item.replacement),
  )
}

/**
 * Format current glossary + regex rules into clean, human- and AI-readable YAML text.
 */
export function formatDeclarativeRedactionConfig({ glossary = [], rules = [] } = {}) {
  const parts = []
  if (glossary.length > 0) {
    parts.push('# Glossary mappings (plain text, auto-escaped — format: Original => Replacement)')
    parts.push('glossary:')
    for (const item of glossary) {
      if (needsStructuredGlossaryItem(item)) {
        parts.push(`  - term: ${quoteYamlString(item.term)}`)
        parts.push(`    replace: ${quoteYamlString(item.replacement)}`)
        if (item.caseSensitive) parts.push('    caseSensitive: true')
        if (item.wholeWord) parts.push('    wholeWord: true')
        if (item.enabled === false) parts.push('    enabled: false')
      } else {
        parts.push(`  ${item.term} => ${item.replacement}`)
      }
    }
  }
  if (rules.length > 0) {
    if (parts.length > 0) parts.push('')
    parts.push('# Advanced RE2 regex rules (linear-time safe; flags: i, m, s)')
    parts.push('regex:')
    for (const rule of rules) {
      parts.push(`  - name: ${quoteYamlString(rule.name || 'Custom rule')}`)
      parts.push(`    pattern: ${quoteYamlString(rule.pattern)}`)
      if (rule.flags) parts.push(`    flags: ${quoteYamlString(rule.flags)}`)
      parts.push(`    replace: ${quoteYamlString(rule.replacement)}`)
      if (rule.enabled === false) parts.push('    enabled: false')
    }
  }
  return parts.join('\n')
}

export function buildAiRedactionPrompt(lang = 'en') {
  if (String(lang).toLowerCase().startsWith('zh')) {
    return [
      '请帮我生成一份 ChatGPTBox 本地脱敏引擎的 YAML 规则配置。',
      '',
      '安全要求：不要让我粘贴真实密钥或真实客户名单，我只向你描述格式规律或提供虚构样例。',
      '',
      '输出格式要求（只输出纯 YAML 代码块）：',
      '1. 固定专有名词/主机名/项目代号放在 `glossary:` 下，每行写成 `原文 => [别名]`（不需要写正则转义）。',
      '2. 变体编号/日志模式放在 `regex:` 下，每条包含 `name`、`pattern`、`flags`（可选，仅支持 i/m/s）、`replace`（支持固定文本、空串删除、$1、$<name>）。',
      '3. 所有 `pattern` 必须严格符合 RE2 语法：不要使用前瞻/后顾 `(?=...)`/`(?<=...)`、不要使用反向引用 `\\1`、不要出现可匹配空串的模式。',
      '',
      '输出示例：',
      '```yaml',
      'glossary:',
      '  Acme Robotics => [客户A]',
      '  prod-db-01.internal => [主库]',
      '',
      'regex:',
      '  - name: 内部工单号',
      "    pattern: 'SEC-\\d{6}'",
      "    replace: '[工单号]'",
      '```',
      '',
      '下面是我需要脱敏的格式说明（使用虚构样例）：',
      '- ',
    ].join('\n')
  }
  return [
    'Generate a YAML redaction configuration for ChatGPTBox local paste redaction.',
    '',
    'Safety note: I will only describe formats and fake examples—never real secrets or customer lists.',
    '',
    'Output format (return a single YAML code block):',
    '1. Put literal names, hostnames, and project codenames under `glossary:` as `Original => [Alias]` lines.',
    '2. Put structured IDs or log patterns under `regex:` with `name`, `pattern`, optional `flags` (only i, m, s), and `replace` (fixed text, empty to delete, $1, or $<name>).',
    '3. Every `pattern` must be valid RE2: no lookaround (?= / ?<=), no backreferences (\\1), and no zero-length matches.',
    '',
    'Example:',
    '```yaml',
    'glossary:',
    '  Acme Robotics => [Client A]',
    '  prod-db-01.internal => [Primary DB]',
    '',
    'regex:',
    '  - name: Security Ticket',
    "    pattern: 'SEC-\\d{6}'",
    "    replace: '[TICKET]'",
    '```',
    '',
    'Formats to cover (using fictional examples):',
    '- ',
  ].join('\n')
}
