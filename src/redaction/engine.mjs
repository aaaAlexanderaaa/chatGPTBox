import {
  PASTE_LIMITS,
  PasteRuleError,
  compilePasteGlossary,
  compilePasteRules,
  expandPasteReplacement,
} from './rules.mjs'
import {
  BUILTIN_DETECTORS,
  LEGACY_BUILTIN_SET,
  PLACEHOLDER_PREFIX,
  SECRET_DETECTORS,
  SECRET_KINDS,
} from './builtins.mjs'

export { PASTE_LIMITS } from './rules.mjs'
export { BUILTIN_DETECTORS, BUILTIN_PACKS, REDACTION_KINDS, SECRET_KINDS } from './builtins.mjs'

function resolveScanOptions(namespaceOrOptions) {
  if (typeof namespaceOrOptions === 'string') {
    return {
      namespace: namespaceOrOptions,
      useLegacyNamespaceFormat: true,
      counters: null,
      glossary: [],
      builtins: LEGACY_BUILTIN_SET,
      maxChars: PASTE_LIMITS.chars,
      detailedErrors: false,
    }
  }
  const opts = namespaceOrOptions && typeof namespaceOrOptions === 'object' ? namespaceOrOptions : {}
  const useLegacyNamespaceFormat = typeof opts.namespace === 'string' && opts.namespace.length > 0
  return {
    namespace: useLegacyNamespaceFormat ? opts.namespace : 'local',
    useLegacyNamespaceFormat,
    counters: opts.counters && typeof opts.counters === 'object' ? opts.counters : null,
    glossary: Array.isArray(opts.glossary) ? opts.glossary : [],
    builtins: opts.builtins && typeof opts.builtins === 'object' ? opts.builtins : LEGACY_BUILTIN_SET,
    maxChars:
      Number.isFinite(opts.maxChars) && opts.maxChars > 0 ? opts.maxChars : PASTE_LIMITS.chars,
    detailedErrors: opts.detailedErrors === true,
  }
}

export function scanPaste(text, rules = [], namespaceOrOptions = 'local') {
  const opts = resolveScanOptions(namespaceOrOptions)
  if (typeof text !== 'string' || text.length > opts.maxChars)
    return {
      complete: false,
      reason: `Paste exceeds ${opts.maxChars.toLocaleString()} characters and was not scanned. Split it into smaller parts, or insert the original plain text once below.`,
    }
  if (opts.useLegacyNamespaceFormat && !/^[a-z0-9-]{1,40}$/i.test(opts.namespace))
    return { complete: false, reason: 'The local check could not start. Paste again.' }
  const started = performance.now()
  const check = () => {
    if (performance.now() - started > PASTE_LIMITS.softMs)
      throw new PasteRuleError(
        'Local check took too long. Simplify the rules or paste a smaller part.',
      )
  }
  try {
    const custom = compilePasteRules(rules, check, { detailedErrors: opts.detailedErrors })
    const glossary = compilePasteGlossary(opts.glossary, check)
    const found = []
    const add = (item) => {
      check()
      if (found.length >= PASTE_LIMITS.matches)
        throw new PasteRuleError('Too many matches. Split the text and paste again.')
      found.push(item)
    }

    // 1. Enabled built-in detectors
    for (const detector of BUILTIN_DETECTORS) {
      if (opts.builtins[detector.id] !== true) continue
      const regex = detector.createRegex()
      for (const match of text.matchAll(regex)) {
        if (detector.validate && !detector.validate(match[0])) continue
        add({
          start: match.index,
          end: match.index + match[0].length,
          kind: detector.id,
          locked: false,
        })
      }
      check()
    }

    // 2. Glossary literal mappings (longest-first, linear-time RE2)
    // A longer glossary phrase subsumes any shorter glossary prefix/substring fully inside it.
    const glossarySpans = []
    for (const { entry, glossaryIndex, expression } of glossary) {
      const matcher = expression.matcher(text)
      check()
      while (matcher.find()) {
        check()
        const mStart = matcher.start()
        const mEnd = matcher.end()
        if (mStart === mEnd) continue
        if (glossarySpans.some(([s, e]) => s <= mStart && mEnd <= e)) continue
        glossarySpans.push([mStart, mEnd])
        add({
          start: mStart,
          end: mEnd,
          kind: 'glossary',
          locked: false,
          glossaryIndex,
          label: entry.term,
          replacement: entry.replacement,
        })
      }
      check()
    }

    // 3. Enabled custom RE2 regex rules
    for (const { rule, expression, tokens, ruleIndex, enabled } of custom) {
      if (!enabled) continue
      const matcher = expression.matcher(text)
      check()
      while (matcher.find()) {
        check()
        if (matcher.start() === matcher.end())
          throw new PasteRuleError(
            'Zero-length matches are not supported. Require at least one character.',
            ruleIndex,
          )
        add({
          start: matcher.start(),
          end: matcher.end(),
          kind: 'custom',
          locked: false,
          ruleIndex,
          label: rule.name || '',
          replacement: expandPasteReplacement(tokens, matcher, ruleIndex),
        })
      }
      check()
    }

    const groups = []
    for (const item of found.sort((a, b) => a.start - b.start || b.end - a.end)) {
      const previous = groups[groups.length - 1]
      if (previous && item.start < previous.end) {
        previous.end = Math.max(previous.end, item.end)
        previous.items.push(item)
      } else groups.push({ start: item.start, end: item.end, items: [item] })
    }

    const identities = new Map()
    const localCounts = opts.counters || {}
    const nextNumber = (kind) => {
      localCounts[kind] = (localCounts[kind] || 0) + 1
      return localCounts[kind]
    }

    const matches = groups.map(({ start, end, items }, id) => {
      const secretItem = items.find((item) => SECRET_KINDS.has(item.kind))
      const hasSecret = Boolean(secretItem)
      const own = items.filter((item) => item.kind === 'custom' || item.kind === 'glossary')
      const leaksBuiltinPii =
        own.length === 1 &&
        items.some((item) => {
          if (item.kind === 'custom' || item.kind === 'glossary' || SECRET_KINDS.has(item.kind)) {
            return false
          }
          const rawPii = text.slice(item.start, item.end)
          return rawPii.length > 0 && own[0].replacement.toLowerCase().includes(rawPii.toLowerCase())
        })
      const usesRule =
        !hasSecret && !leaksBuiltinPii && own.length === 1 && own[0].start === start && own[0].end === end
      const conflict = !hasSecret && own.length > 0 && !usesRule
      const kind = hasSecret ? secretItem.kind : own.length ? own[0].kind : items[0].kind

      let replacement = '[SECRET REMOVED]'
      if (usesRule) {
        replacement = own[0].replacement
      } else if (!hasSecret) {
        const key = kind + ':' + text.slice(start, end)
        if (!identities.has(key)) identities.set(key, nextNumber(kind))
        const seq = identities.get(key)
        const prefix = PLACEHOLDER_PREFIX[kind] || kind.toUpperCase()
        replacement = opts.useLegacyNamespaceFormat
          ? `[${prefix}_${opts.namespace}_${seq}]`
          : `[${prefix}_${seq}]`
      }

      return {
        start,
        end,
        id,
        kind,
        locked: false,
        replacement,
        conflict,
        ruleIndexes: items.filter((i) => i.kind === 'custom').map((i) => i.ruleIndex),
        glossaryIndexes: items.filter((i) => i.kind === 'glossary').map((i) => i.glossaryIndex),
      }
    })
    identities.clear()

    const maxOutputChars = Math.max(PASTE_LIMITS.outputChars, opts.maxChars * 2)
    if (
      text.length +
        matches.reduce(
          (sum, item) => sum + Math.max(0, item.replacement.length - (item.end - item.start)),
          0,
        ) >
      maxOutputChars
    )
      throw new PasteRuleError(
        'Replacement output is too large. Simplify the rules or paste a smaller part.',
      )
    check()
    return { complete: true, matches }
  } catch (error) {
    return {
      complete: false,
      reason:
        error instanceof PasteRuleError
          ? error.message
          : 'The local check could not start. Paste again.',
      ...(Number.isInteger(error?.ruleIndex) ? { ruleIndex: error.ruleIndex } : {}),
    }
  }
}

function activeSecretDetectors(builtins) {
  if (builtins && typeof builtins === 'object') {
    return SECRET_DETECTORS.filter((detector) => builtins[detector.id] === true)
  }
  return SECRET_DETECTORS
}

export function redactPaste(text, matches, selected = matches.map((item) => item.id), options = {}) {
  if (
    !Array.isArray(selected) ||
    selected.length > PASTE_LIMITS.matches ||
    selected.some((id) => !Number.isInteger(id) || !matches.some((item) => item.id === id))
  )
    throw new Error('Invalid review selection.')
  const ids = new Set(selected)
  const allowedSecretSpans = []
  let output = '',
    offset = 0
  for (const item of matches) {
    output += text.slice(offset, item.start)
    if (ids.has(item.id)) {
      output += item.replacement
    } else {
      const start = output.length
      output += text.slice(item.start, item.end)
      if (SECRET_KINDS.has(item.kind)) allowedSecretSpans.push([start, output.length])
    }
    offset = item.end
  }
  output += text.slice(offset)
  const maxOutputChars = Math.max(
    PASTE_LIMITS.outputChars,
    Number.isFinite(options.maxChars) ? options.maxChars * 2 : 0,
  )
  if (output.length > maxOutputChars)
    throw new Error('Replacement output is too large. Simplify the rules or paste a smaller part.')

  // Hard security invariant: reject any newly synthesized secret created by replacement
  // templates or boundary concatenation, while allowing explicitly deselected secret spans
  // and respecting explicitly disabled built-in secret detectors.
  for (const detector of activeSecretDetectors(options.builtins)) {
    for (const found of output.matchAll(detector.createRegex())) {
      const start = found.index,
        end = start + found[0].length
      const allowed = allowedSecretSpans.some(([s, e]) => s <= start && end <= e)
      if (!allowed)
        throw new Error(
          'The candidate contains a known key or token. Change the rules or selection before inserting.',
        )
    }
  }
  return output
}

/**
 * Validate a user-edited candidate string from PasteReview against output limits
 * and active secret detectors. Explicitly deselected secret tokens from `matches`
 * remain allowed up to their deselected occurrence count; newly typed or duplicated
 * secrets are rejected.
 */
export function validateEditedCandidate(
  editedText,
  originalText,
  matches = [],
  selected = [],
  options = {},
) {
  const maxOutputChars = Math.max(
    PASTE_LIMITS.outputChars,
    Number.isFinite(options.maxChars) ? options.maxChars * 2 : 0,
  )
  if (typeof editedText !== 'string' || editedText.length > maxOutputChars) {
    throw new Error('Replacement output is too large. Simplify the rules or paste a smaller part.')
  }
  const detectors = activeSecretDetectors(options.builtins)
  if (detectors.length === 0) return editedText

  const ids = new Set(Array.isArray(selected) ? selected : [])
  const allowedByDetector = new Map()
  for (const detector of detectors) {
    const counts = new Map()
    for (const item of matches) {
      if (ids.has(item.id) || !SECRET_KINDS.has(item.kind)) continue
      const slice = originalText.slice(item.start, item.end)
      for (const match of slice.matchAll(detector.createRegex())) {
        counts.set(match[0], (counts.get(match[0]) || 0) + 1)
      }
    }
    allowedByDetector.set(detector.id, counts)
  }

  for (const detector of detectors) {
    const counts = allowedByDetector.get(detector.id)
    for (const found of editedText.matchAll(detector.createRegex())) {
      const remaining = counts.get(found[0]) || 0
      if (remaining > 0) {
        counts.set(found[0], remaining - 1)
      } else {
        throw new Error(
          'The candidate contains a known key or token. Change the rules or selection before inserting.',
        )
      }
    }
  }
  return editedText
}
