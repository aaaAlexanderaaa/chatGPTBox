import {
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../config/limits.mjs'
import {
  CHATGPT_WEB_CHAT_SLUGS,
  CHATGPT_WEB_MODEL_LABELS,
} from '../config/chatgpt-web-models.mjs'
import {
  nativeChatgptConfig,
  normalizeNativeModelLockEffort,
  normalizeNativeModelLockSlug,
  resolveNativeModelLockSlugFromConfig,
} from '../config/native-chatgpt.mjs'
import {
  clampChatgptWebThinkingEffort,
  isChatgptWebWorkModelSlug,
  needsChatgptWebThinkingEffort,
  thinkingEffortsForChatgptWebModel,
} from '../services/clients/chatgpt-web/thinking.mjs'
import { isNativeChatgptPage, isNativeChatgptUrl } from './editor.mjs'

export const MODEL_LOCK_URL_ATTEMPT_KEY = 'chatgptbox:native-model-lock-url-attempt'
export const MODEL_LOCK_URL_ATTEMPT_TTL_MS = 15000

const KNOWN_MODEL_LABEL_BY_SLUG = CHATGPT_WEB_MODEL_LABELS

export function isNewChatgptChatUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    url.hostname === 'chatgpt.com' &&
    url.pathname === '/' &&
    !url.searchParams.has('chatgptbox_proxy')
  )
}

export function isExistingChatgptConversationUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    url.hostname === 'chatgpt.com' &&
    /^\/c\/[^/]+\/?$/.test(url.pathname) &&
    !url.searchParams.has('chatgptbox_proxy')
  )
}

export function isNativeChatgptModelLockPage(doc) {
  return isNativeChatgptPage(doc) && isNativeChatgptUrl(doc.location.href)
}

export function formatChatgptModelLabel(slug, catalogMeta = null) {
  const normalized = normalizeNativeModelLockSlug(slug)
  if (!normalized) return ''
  const metaEntry = catalogMeta instanceof Map ? catalogMeta.get(normalized) : null
  const known = KNOWN_MODEL_LABEL_BY_SLUG.get(normalized)
  if (known) return known
  if (metaEntry?.title) return metaEntry.title
  const parts = normalized.split('-')
  if (parts[0] === 'gpt' && parts.length >= 2) {
    let version = parts[1]
    let restStart = 2
    if (parts[2] && /^\d+$/.test(parts[2])) {
      version = `${version}.${parts[2]}`
      restStart = 3
    }
    const tail = parts.slice(restStart)
    const lane =
      tail.join('-') === 't-mini'
        ? 'Thinking Mini'
        : tail
            .map((part) => (part === 'wm' ? 'Work' : part.charAt(0).toUpperCase() + part.slice(1)))
            .join(' ')
    return lane ? `GPT-${version} ${lane}` : `GPT-${version}`
  }
  return normalized
}

export function formatThinkingEffortLabel(effort, t = (s) => s) {
  switch (effort) {
    case 'min':
      return t('Light (min)')
    case 'standard':
      return t('Standard (medium)')
    case 'extended':
      return t('Extended (high)')
    case 'xhigh':
      return t('Extra High (xhigh)')
    case 'max':
      return t('Extra High (max)')
    default:
      return t('Model default')
  }
}

export function formatThinkingEffortShortLabel(effort, t = (s) => s) {
  switch (effort) {
    case 'min':
      return t('Light')
    case 'standard':
      return t('Standard')
    case 'extended':
      return t('Extended')
    case 'xhigh':
      return t('XHigh')
    case 'max':
      return t('Max')
    default:
      return ''
  }
}

export function resolveEffectiveModelLock(config = {}, catalogMeta = null) {
  const native = nativeChatgptConfig(config)
  const modelSlug = resolveNativeModelLockSlugFromConfig(config, CHATGPT_WEB_DEFAULT_MODEL_SLUG)
  const supportsThinkingEffort = needsChatgptWebThinkingEffort(modelSlug)
  const allowedEfforts = supportsThinkingEffort
    ? [...thinkingEffortsForChatgptWebModel(modelSlug)]
    : []
  const configuredEffort =
    native.chatgptNativeModelLockSource === 'custom'
      ? native.chatgptNativeModelLockEffort
      : normalizeNativeModelLockEffort(
          config?.chatgptWebThinkingEffort || CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
        )
  const effectiveEffort =
    supportsThinkingEffort && configuredEffort
      ? clampChatgptWebThinkingEffort(modelSlug, configuredEffort)
      : null
  const effortClamped = Boolean(
    effectiveEffort && configuredEffort && effectiveEffort !== configuredEffort,
  )
  return {
    enabled: native.chatgptNativeModelLockEnabled,
    source: native.chatgptNativeModelLockSource,
    modelSlug,
    modelLabel: formatChatgptModelLabel(modelSlug, catalogMeta),
    configuredEffort,
    effectiveEffort,
    effortClamped,
    supportsThinkingEffort,
    allowedEfforts,
    isWorkModel: isChatgptWebWorkModelSlug(modelSlug),
  }
}

export function listSelectableChatgptModels(config = {}, catalogMeta = null) {
  const accountModels = Array.isArray(config?.chatgptWebAccountModels)
    ? config.chatgptWebAccountModels.map(normalizeNativeModelLockSlug).filter(Boolean)
    : []
  const fallbackChatSlugs = CHATGPT_WEB_CHAT_SLUGS.map(normalizeNativeModelLockSlug).filter(Boolean)
  const effective = resolveEffectiveModelLock(config, catalogMeta)
  const ordered = []
  const seen = new Set()
  const add = (slug, group) => {
    if (!slug || seen.has(slug)) return
    seen.add(slug)
    ordered.push({
      slug,
      label: formatChatgptModelLabel(slug, catalogMeta),
      group,
      isWorkModel: isChatgptWebWorkModelSlug(slug),
      supportsThinkingEffort: needsChatgptWebThinkingEffort(slug),
    })
  }
  if (accountModels.length > 0) {
    for (const slug of accountModels) {
      if (!isChatgptWebWorkModelSlug(slug)) add(slug, 'chat')
    }
    for (const slug of accountModels) {
      if (isChatgptWebWorkModelSlug(slug)) add(slug, 'work')
    }
  } else {
    for (const slug of fallbackChatSlugs) add(slug, 'chat')
  }
  if (effective.modelSlug && !seen.has(effective.modelSlug)) {
    add(effective.modelSlug, isChatgptWebWorkModelSlug(effective.modelSlug) ? 'work' : 'chat')
  }
  return ordered
}

function normalizeSearchText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[()[\]{},·•/|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseModelIdentity(textOrSlug) {
  const raw = normalizeSearchText(textOrSlug)
  if (!raw) return null
  // Detect GPT-family major(.minor) version, e.g. "gpt-6-thinking", "ChatGPT 6.2", "GPT-6.2 Thinking".
  const gptMatch = raw.match(
    /(?:^|\b)(?:chat)?gpt[\s-]*(\d+)(?:(?:\.|-|\s+)(\d+))?(?=$|\b|\s|-)/i,
  )
  const bareVersionMatch = !gptMatch
    ? raw.match(/^(?:version\s*)?(\d+)(?:\.(\d+))?(?=$|\s|-)/)
    : null
  const match = gptMatch || bareVersionMatch
  if (!match) return null
  const major = match[1]
  const minor = match[2] || ''
  const hasThinkingMini =
    /\bt[\s-]*mini\b/.test(raw) ||
    /\bthinking[\s-]*mini\b/.test(raw) ||
    /思考[\s-]*mini/.test(raw)
  const hasMini = !hasThinkingMini && /\bmini\b/.test(raw)
  const hasThinking =
    !hasThinkingMini && (/\bthinking\b/.test(raw) || /\breasoning\b/.test(raw) || /思考/.test(raw))
  const hasInstant = /\binstant\b/.test(raw) || /即时|即時|快速/.test(raw)
  const hasPro = /\bpro\b/.test(raw)
  const hasWork = /\b(?:wm|work)\b/.test(raw) || /-wm\b/.test(raw)
  let lane = 'auto'
  if (hasWork) lane = 'work'
  else if (hasThinkingMini) lane = 'thinking-mini'
  else if (hasMini) lane = 'mini'
  else if (hasPro) lane = 'pro'
  else if (hasThinking) lane = 'thinking'
  else if (hasInstant) lane = 'instant'
  const workSubmodel = hasWork
    ? raw.match(/\b(astra|sol|luna|terra)\b/)?.[1] || ''
    : ''
  return { family: 'gpt', major, minor, lane, workSubmodel }
}

export function extractModelLabelFromTrigger(ariaLabel, textContent) {
  const aria = String(ariaLabel || '').trim()
  const englishMatch = aria.match(/current model is\s+(.+)$/i)
  if (englishMatch?.[1]) return englishMatch[1].trim()
  const zhMatch = aria.match(/(?:当前模型(?:为|是)|目前模型(?:為|是))[:：\s]*(.+)$/)
  if (zhMatch?.[1]) return zhMatch[1].trim()
  return String(textContent || '').replace(/\s+/g, ' ').trim()
}

export function matchesModelLabel(observedText, targetSlug, catalogMeta = null) {
  const normalizedSlug = normalizeNativeModelLockSlug(targetSlug)
  const observed = normalizeSearchText(observedText)
  if (!normalizedSlug || !observed) return 'none'

  if (normalizedSlug === 'auto' || normalizedSlug === 'latest') {
    return observed === 'latest' || observed === 'auto' ? 'exact' : 'none'
  }

  if (observed === normalizedSlug || observed.includes(normalizedSlug)) return 'exact'

  const targetIdentity = parseModelIdentity(normalizedSlug)
  const observedIdentity = parseModelIdentity(observed)

  if (targetIdentity && observedIdentity) {
    if (
      targetIdentity.major !== observedIdentity.major ||
      targetIdentity.minor !== observedIdentity.minor
    ) {
      return 'none'
    }
    if (targetIdentity.lane === observedIdentity.lane) {
      if (
        targetIdentity.lane === 'work' &&
        targetIdentity.workSubmodel &&
        observedIdentity.workSubmodel &&
        targetIdentity.workSubmodel !== observedIdentity.workSubmodel
      ) {
        return 'none'
      }
      return 'exact'
    }
    // A header sometimes displays only the version ("ChatGPT 6") while the thinking pill
    // carries the lane; treat same major+minor with auto header vs thinking target as ambiguous
    // rather than an exact match so the driver verifies via dropdown / composer pill.
    if (targetIdentity.lane === 'thinking' && observedIdentity.lane === 'auto') {
      return 'ambiguous'
    }
    return 'none'
  }

  const metaEntry = catalogMeta instanceof Map ? catalogMeta.get(normalizedSlug) : null
  if (metaEntry?.title) {
    const normalizedTitle = normalizeSearchText(metaEntry.title)
    if (normalizedTitle && observed === normalizedTitle) return 'exact'
  }

  const formatted = normalizeSearchText(formatChatgptModelLabel(normalizedSlug, catalogMeta))
  if (formatted && observed === formatted) return 'exact'

  return 'none'
}

export function matchesModelFamilyLabel(observedText, targetSlug) {
  const normalizedSlug = normalizeNativeModelLockSlug(targetSlug)
  const observed = normalizeSearchText(observedText)
  if (!normalizedSlug || !observed) return false
  if (normalizedSlug === 'auto' || normalizedSlug === 'latest') {
    return observed === 'latest' || observed === 'auto'
  }
  const targetIdentity = parseModelIdentity(normalizedSlug)
  const observedIdentity = parseModelIdentity(observed)
  if (!targetIdentity || !observedIdentity) return false
  if (
    targetIdentity.major !== observedIdentity.major ||
    targetIdentity.minor !== observedIdentity.minor
  ) {
    return false
  }
  if (observedIdentity.lane === targetIdentity.lane) {
    if (
      targetIdentity.lane === 'work' &&
      targetIdentity.workSubmodel &&
      observedIdentity.workSubmodel &&
      targetIdentity.workSubmodel !== observedIdentity.workSubmodel
    ) {
      return false
    }
    return true
  }
  // ChatGPT's unified composer picker lists base model families ("GPT-6", "GPT-6.2", "GPT-5.6")
  // and delegates Instant / Thinking / Pro lanes to the Power slider inside the same popover.
  const unifiedChatLanes = new Set(['auto', 'thinking', 'instant', 'pro'])
  return observedIdentity.lane === 'auto' && unifiedChatLanes.has(targetIdentity.lane)
}

export function parseReasoningEffortAttribute(attrValue) {
  const normalized = String(attrValue || '').trim().toLowerCase()
  switch (normalized) {
    case 'none':
    case 'instant':
      return { effort: null, isInstant: true }
    case 'min':
    case 'low':
    case 'light':
      return { effort: 'min', isInstant: false }
    case 'standard':
    case 'medium':
      return { effort: 'standard', isInstant: false }
    case 'extended':
    case 'high':
      return { effort: 'extended', isInstant: false }
    case 'xhigh':
      return { effort: 'xhigh', isInstant: false }
    case 'max':
    case 'heavy':
      return { effort: 'max', isInstant: false }
    default:
      return { effort: null, isInstant: false }
  }
}

const EFFORT_MATCHERS = [
  {
    effort: 'xhigh',
    patterns: [/\bx[\s-]*high\b/, /\bextra[\s-]*high\b/, /\bultra[\s-]*high\b/, /极高|極高|超高/],
  },
  {
    effort: 'max',
    patterns: [/\bmax\b/, /\bheavy(?:\s+thinking)?\b/, /深度思考|深入|最高/],
  },
  {
    effort: 'extended',
    patterns: [
      /\bextended(?:\s+thinking)?\b/,
      /\bhigh\b/,
      /进阶思考|進階思考|进阶|進階|深度(?!思考)|高/,
    ],
  },
  {
    effort: 'standard',
    patterns: [/\bstandard\b/, /\bmedium\b/, /\bbalanced\b/, /\bnormal\b/, /标准|標準|中等|常规|常規/],
  },
  {
    effort: 'min',
    patterns: [
      /\bmin\b/,
      /\blight(?:\s+thinking)?\b/,
      /\blow\b/,
      /\bquick(?:\s+thinking)?\b/,
      /轻度|輕度|快速思考|快速|低/,
    ],
  },
]

const GENERIC_THINKING_RE = /^(?:thinking|思考中?|推理中?)$/i

export function parseObservedEffort(observedText, catalogEffortEntries = null) {
  const normalized = normalizeSearchText(observedText)
  if (!normalized) return { effort: null, ambiguous: false }

  if (Array.isArray(catalogEffortEntries)) {
    for (const entry of catalogEffortEntries) {
      const code = normalizeNativeModelLockEffort(entry?.thinking_effort)
      if (!code) continue
      const candidates = [entry.short_label, entry.full_label, entry.mobile_full_label]
        .map(normalizeSearchText)
        .filter(Boolean)
      if (candidates.some((label) => normalized === label)) {
        return { effort: code, ambiguous: GENERIC_THINKING_RE.test(normalized) }
      }
    }
  }

  for (const matcher of EFFORT_MATCHERS) {
    if (matcher.patterns.some((re) => re.test(normalized))) {
      return { effort: matcher.effort, ambiguous: false }
    }
  }

  if (GENERIC_THINKING_RE.test(normalized)) {
    return { effort: 'standard', ambiguous: true }
  }

  return { effort: null, ambiguous: false }
}

export function matchesEffort(observedEffort, targetEffectiveEffort, targetSlug = '') {
  if (!targetEffectiveEffort) return true
  if (!observedEffort) return false
  if (observedEffort === targetEffectiveEffort) return true
  // On Chat *-thinking models, UI "Extra High" / "Heavy" / "深入" maps to wire `max`,
  // while the user may think of it as `xhigh`.
  if (!isChatgptWebWorkModelSlug(targetSlug)) {
    const isMaxPair =
      (observedEffort === 'xhigh' && targetEffectiveEffort === 'max') ||
      (observedEffort === 'max' && targetEffectiveEffort === 'xhigh')
    if (isMaxPair) return true
  }
  return false
}

export function buildModelParamUrl(href, targetSlug) {
  const slug = normalizeNativeModelLockSlug(targetSlug)
  if (!slug) return null
  let url
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (!isNewChatgptChatUrl(url.toString())) return null
  url.searchParams.set('model', slug)
  return url.toString()
}

export function canAttemptUrlModelFallback({
  href,
  targetSlug,
  hasTurns = false,
  draftText = '',
  lastAttempt = null,
  now = Date.now(),
}) {
  const slug = normalizeNativeModelLockSlug(targetSlug)
  if (!slug || hasTurns || String(draftText || '').trim().length > 0) return false
  if (!isNewChatgptChatUrl(href)) return false
  try {
    const url = new URL(href)
    if (url.searchParams.get('model') === slug) return false
  } catch {
    return false
  }
  if (
    lastAttempt &&
    lastAttempt.slug === slug &&
    typeof lastAttempt.at === 'number' &&
    now - lastAttempt.at < MODEL_LOCK_URL_ATTEMPT_TTL_MS
  ) {
    return false
  }
  return true
}

export function readUrlModelAttempt(storage) {
  if (!storage) return null
  try {
    const raw = storage.getItem(MODEL_LOCK_URL_ATTEMPT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.slug === 'string' && typeof parsed.at === 'number') {
      return parsed
    }
  } catch {
    /* ignore storage errors */
  }
  return null
}

export function writeUrlModelAttempt(storage, slug, now = Date.now()) {
  if (!storage) return
  try {
    storage.setItem(MODEL_LOCK_URL_ATTEMPT_KEY, JSON.stringify({ slug, at: now }))
  } catch {
    /* ignore storage errors */
  }
}
