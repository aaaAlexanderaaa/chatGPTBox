// Non-secret health telemetry for ChatGPT Web silent degradation signals:
// 1. OpenAI Sentinel PoW difficulty spikes (lower hex threshold = more leading zeros = harder PoW).
// 2. Silent model substitution (requested model slug vs backend resolved/reported model slug).
//
// Stored directly in Browser.storage.local under CHATGPT_WEB_HEALTH_TELEMETRY_KEY
// (never in defaultConfig) and strictly excludes tokens, cookies, prompts, or account IDs.

import Browser from 'webextension-polyfill'

export const CHATGPT_WEB_HEALTH_TELEMETRY_KEY = 'chatgptWebHealthTelemetryV1'
export const CHATGPT_WEB_HEALTH_TTL_MS = 2 * 60 * 60 * 1000

const HEX_PATTERN = /^[0-9a-f]+$/i
const UNSPECIFIED_MODEL_SLUGS = new Set(['auto', 'default'])

function normalizeModelSlug(value) {
  if (typeof value !== 'string') return ''
  return value
    .trim()
    .replace(/^chatgptweb\//i, '')
    .trim()
    .toLowerCase()
}

export function assessPowDifficulty(difficulty) {
  if (typeof difficulty !== 'string') {
    return { severity: 'unknown', leadingZeros: 0, raw: null }
  }
  const cleaned = difficulty.trim().replace(/^0x/i, '').toLowerCase()
  if (!cleaned || !HEX_PATTERN.test(cleaned)) {
    return { severity: 'unknown', leadingZeros: 0, raw: null }
  }

  let leadingZeros = 0
  while (leadingZeros < cleaned.length && cleaned[leadingZeros] === '0') {
    leadingZeros += 1
  }

  // OpenAI Sentinel PoW checks hash < target hex difficulty (typically 6 hex chars,
  // e.g. "0fffff" normal, "000100" elevated, "000032" severe). More leading zeros = harder.
  let severity = 'normal'
  if (leadingZeros >= 4) {
    severity = 'severe'
  } else if (leadingZeros === 3) {
    severity = 'elevated'
  }

  return {
    severity,
    leadingZeros,
    raw: cleaned,
  }
}

export function detectSilentModelMismatch({
  requestedModel,
  reportedModels = [],
  resolvedModels = [],
} = {}) {
  const requested = normalizeModelSlug(requestedModel)
  const resolved = (Array.isArray(resolvedModels) ? resolvedModels : [])
    .map(normalizeModelSlug)
    .filter(Boolean)
  const reported = (Array.isArray(reportedModels) ? reportedModels : [])
    .map(normalizeModelSlug)
    .filter(Boolean)

  const candidates = resolved.length > 0 ? resolved : reported
  const actual = candidates[0] || null

  if (!requested || UNSPECIFIED_MODEL_SLUGS.has(requested)) {
    return {
      mismatch: false,
      requestedModel: requested,
      actualModel: actual,
    }
  }

  if (candidates.length === 0) {
    return {
      mismatch: false,
      requestedModel: requested,
      actualModel: null,
    }
  }

  const matched = candidates.find(
    (returned) =>
      returned === requested ||
      returned.startsWith(`${requested}-20`) ||
      requested.startsWith(`${returned}-20`),
  )

  if (matched) {
    return {
      mismatch: false,
      requestedModel: requested,
      actualModel: matched,
    }
  }

  return {
    mismatch: true,
    requestedModel: requested,
    actualModel: candidates[0],
  }
}

export function evaluateChatgptWebHealth({
  requestedModel,
  responseDiagnostics,
  integrityTelemetry,
  observedAt = Date.now(),
} = {}) {
  const pow = assessPowDifficulty(integrityTelemetry?.powDifficulty)
  const modelCheck = detectSilentModelMismatch({
    requestedModel,
    reportedModels: responseDiagnostics?.reportedModels,
    resolvedModels: responseDiagnostics?.resolvedModels,
  })

  return {
    observedAt: Number.isFinite(observedAt) ? observedAt : Date.now(),
    requestedModel: modelCheck.requestedModel || null,
    actualModel: modelCheck.actualModel || null,
    modelMismatch: Boolean(modelCheck.mismatch),
    powDifficulty: pow.raw,
    powSeverity: pow.severity,
    powRequired: Boolean(integrityTelemetry?.powRequired),
    turnstileRequired: Boolean(integrityTelemetry?.turnstileRequired),
  }
}

export function isChatgptWebHealthStale(telemetry, now = Date.now()) {
  if (!telemetry || typeof telemetry !== 'object') return true
  const observedAt = Number(telemetry.observedAt)
  if (!Number.isFinite(observedAt) || observedAt <= 0) return true
  return now - observedAt > CHATGPT_WEB_HEALTH_TTL_MS
}

export async function readChatgptWebHealthTelemetry() {
  try {
    const get = Browser?.storage?.local?.get
    if (typeof get !== 'function') return null
    const stored = await get.call(Browser.storage.local, CHATGPT_WEB_HEALTH_TELEMETRY_KEY)
    const value = stored?.[CHATGPT_WEB_HEALTH_TELEMETRY_KEY]
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

export async function recordChatgptWebHealthTelemetry(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false
  try {
    const set = Browser?.storage?.local?.set
    if (typeof set !== 'function') return false
    await set.call(Browser.storage.local, { [CHATGPT_WEB_HEALTH_TELEMETRY_KEY]: snapshot })
    return true
  } catch {
    return false
  }
}

export async function clearChatgptWebHealthTelemetry() {
  try {
    const remove = Browser?.storage?.local?.remove
    if (typeof remove !== 'function') return false
    await remove.call(Browser.storage.local, CHATGPT_WEB_HEALTH_TELEMETRY_KEY)
    return true
  } catch {
    return false
  }
}
