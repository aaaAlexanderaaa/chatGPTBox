// Local adapter selectors for Gemini Web (not Google wire model IDs).
export const GEMINI_WEB_MODEL = 'gemini-4-neon-high'
export const GEMINI_WEB_CARBON_MODEL = 'gemini-4-carbon-high'
export const GEMINI_WEB_HYDROGEN_MODEL = 'gemini-4-hydrogen'
export const GEMINI_WEB_HELIUM_MODEL = 'gemini-helium'
export const GEMINI_WEB_AUTO_MODEL = 'gemini-auto'
export const GEMINI_WEB_SELECTION = `geminiweb/${GEMINI_WEB_MODEL}`
export const GEMINI_WEB_MODEL_DESCRIPTION = '4 Neon'

export const GEMINI_THINKING_EFFORTS = Object.freeze(['low', 'medium', 'high'])
export const GEMINI_THINKING_LEVELS = Object.freeze({
  low: 'THINKING_LEVEL_STANDARD',
  medium: 'THINKING_LEVEL_MEDIUM',
  high: 'THINKING_LEVEL_EXTENDED',
})
export const GEMINI_WEB_THINKING_LEVEL = GEMINI_THINKING_LEVELS.high

export const GEMINI_WEB_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: GEMINI_WEB_MODEL,
    label: '4 Neon',
    matchPatterns: Object.freeze(['4 neon', 'neon']),
    defaultThinkingEffort: 'high',
    supportsThinking: true,
  }),
  Object.freeze({
    id: GEMINI_WEB_CARBON_MODEL,
    label: '4 Carbon',
    matchPatterns: Object.freeze(['4 carbon', 'carbon', '4 argon', 'argon']),
    defaultThinkingEffort: 'high',
    supportsThinking: true,
  }),
  Object.freeze({
    id: GEMINI_WEB_HYDROGEN_MODEL,
    label: '4 Hydrogen',
    matchPatterns: Object.freeze(['4 hydrogen', 'hydrogen']),
    defaultThinkingEffort: '',
    supportsThinking: true,
  }),
  Object.freeze({
    id: GEMINI_WEB_HELIUM_MODEL,
    label: 'Helium',
    matchPatterns: Object.freeze(['4 helium', 'helium']),
    defaultThinkingEffort: '',
    supportsThinking: true,
  }),
  Object.freeze({
    id: GEMINI_WEB_AUTO_MODEL,
    label: 'Auto',
    matchPatterns: Object.freeze(['auto']),
    defaultThinkingEffort: '',
    supportsThinking: false,
  }),
])

const GEMINI_WEB_MODEL_ALIASES = Object.freeze({
  'gemini-4-neon': GEMINI_WEB_MODEL,
  'gemini-4-neon-low': GEMINI_WEB_MODEL,
  'gemini-4-neon-medium': GEMINI_WEB_MODEL,
  'gemini-4-neon-high': GEMINI_WEB_MODEL,
  'gemini-4-carbon': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-carbon-low': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-carbon-medium': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-carbon-high': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-argon': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-argon-high': GEMINI_WEB_CARBON_MODEL,
  'gemini-4-hydrogen': GEMINI_WEB_HYDROGEN_MODEL,
  'gemini-4-hydrogen-low': GEMINI_WEB_HYDROGEN_MODEL,
  'gemini-4-hydrogen-medium': GEMINI_WEB_HYDROGEN_MODEL,
  'gemini-4-hydrogen-high': GEMINI_WEB_HYDROGEN_MODEL,
  'gemini-helium': GEMINI_WEB_HELIUM_MODEL,
  'gemini-helium-low': GEMINI_WEB_HELIUM_MODEL,
  'gemini-helium-medium': GEMINI_WEB_HELIUM_MODEL,
  'gemini-helium-high': GEMINI_WEB_HELIUM_MODEL,
  'gemini-4-helium': GEMINI_WEB_HELIUM_MODEL,
  'gemini-4-helium-low': GEMINI_WEB_HELIUM_MODEL,
  'gemini-4-helium-medium': GEMINI_WEB_HELIUM_MODEL,
  'gemini-4-helium-high': GEMINI_WEB_HELIUM_MODEL,
  'gemini-auto': GEMINI_WEB_AUTO_MODEL,
})

const GEMINI_WEB_EFFORT_FROM_SUFFIX = Object.freeze({
  '-low': 'low',
  '-medium': 'medium',
  '-high': 'high',
})

export const GEMINI_WEB_MAX_CONCURRENT = 3
export const GEMINI_WEB_MAX_TABS = GEMINI_WEB_MAX_CONCURRENT
export const GEMINI_WEB_TIMEOUT_MS = 45 * 60 * 1000

export function normalizeGeminiThinkingEffort(value) {
  if (typeof value !== 'string') return ''
  const lower = value.trim().toLowerCase()
  return GEMINI_THINKING_EFFORTS.includes(lower) ? lower : ''
}

export function resolveGeminiThinkingLevel(thinkingEffort) {
  const normalized = normalizeGeminiThinkingEffort(thinkingEffort)
  return normalized ? GEMINI_THINKING_LEVELS[normalized] : ''
}

export function stripGeminiPrefix(model) {
  if (typeof model !== 'string') return ''
  const trimmed = model.trim()
  return trimmed.startsWith('geminiweb/') ? trimmed.slice('geminiweb/'.length) : trimmed
}

export function isGeminiWebModel(model) {
  return (
    typeof model === 'string' && (model.startsWith('gemini-') || model.startsWith('geminiweb/'))
  )
}

export function resolveGeminiWebTarget(
  modelSelection,
  thinkingEffortOverride = '',
  defaultThinkingLevel = '',
) {
  const rawId = stripGeminiPrefix(modelSelection).toLowerCase()
  const canonicalId = GEMINI_WEB_MODEL_ALIASES[rawId] || rawId
  const entry = GEMINI_WEB_MODEL_CATALOG.find((item) => item.id === canonicalId) || null
  let suffixEffort = ''
  for (const [suffix, effort] of Object.entries(GEMINI_WEB_EFFORT_FROM_SUFFIX)) {
    if (rawId.endsWith(suffix)) {
      suffixEffort = effort
      break
    }
  }
  const explicitEffort = normalizeGeminiThinkingEffort(thinkingEffortOverride)
  // Suffixes embedded in a canonical catalog ID (e.g. gemini-4-neon-high) are part
  // of the model's identifier, not a per-call override — only explicit alias suffixes
  // like gemini-4-neon-medium override the user's configured default thinking level.
  const aliasSuffixEffort = rawId !== entry?.id ? suffixEffort : ''
  const configuredDefault = normalizeGeminiThinkingEffort(defaultThinkingLevel)
  const desiredEffort =
    explicitEffort || aliasSuffixEffort || configuredDefault || entry?.defaultThinkingEffort || ''
  return {
    modelId: entry?.id || canonicalId || GEMINI_WEB_MODEL,
    modelLabel: entry?.label || '',
    matchPatterns: entry?.matchPatterns || [],
    explicitModel: Boolean(entry),
    explicitThinking: Boolean(explicitEffort),
    thinkingEffort: entry?.supportsThinking === false ? '' : desiredEffort,
    thinkingLevel:
      entry?.supportsThinking === false ? '' : resolveGeminiThinkingLevel(desiredEffort),
  }
}

export function matchGeminiModelLabelToId(label) {
  const normalized = String(label || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  if (!normalized) return ''
  for (const item of GEMINI_WEB_MODEL_CATALOG) {
    if (item.matchPatterns.some((pattern) => normalized.includes(pattern))) return item.id
  }
  return ''
}

export function normalizeGeminiAccountModels(items) {
  if (!Array.isArray(items)) return []
  const seen = new Set()
  const out = []
  for (const raw of items) {
    const text = typeof raw === 'string' ? raw : raw?.id || raw?.label || ''
    const canonical = GEMINI_WEB_MODEL_ALIASES[stripGeminiPrefix(text).toLowerCase()]
    const matched = canonical || matchGeminiModelLabelToId(text)
    if (matched && !seen.has(matched)) {
      seen.add(matched)
      out.push(matched)
    }
  }
  return out
}

export function geminiWebConversationUrl(session) {
  try {
    const url = new URL(session?.geminiWebUrl)
    if (
      url.origin === 'https://gemini.google.com' &&
      /^\/app(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(url.pathname)
    )
      return url.origin + url.pathname
  } catch {
    /* use the normal site entry */
  }
  return 'https://gemini.google.com/app'
}
