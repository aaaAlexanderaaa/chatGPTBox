// Unified outbound redaction check for extension UI surfaces (Command Bar,
// Inline Bubble, Side Panel, Popup, Browser Assistant, Floating Toolbar).
// Intentionally imported ONLY by on-demand UI bundles (content-script-ui.js,
// IndependentPanel.js, popup.js, options.js) — NEVER by shared.js, background.js,
// or content-script.js — to keep re2js isolated.

import { normalizeDomainHost, normalizeOutboundRedactionMode } from '../config/native-chatgpt.mjs'
import {
  L2_CHATGPT_WEB,
  L2_GEMINI_WEB,
  L2_GROK_WEB,
  L3_DSH,
  isEnabledEngineSelection,
  parseEngineSelection,
} from '../config/engine-selection.mjs'
import { SECRET_KINDS, redactPaste, scanPaste } from '../redaction/engine.mjs'

const NON_HISTORY_REPLAY_PROVIDERS = new Set([L2_CHATGPT_WEB, L2_GROK_WEB, L2_GEMINI_WEB, L3_DSH])

function parseIpv4Octets(host) {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const octets = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (!Number.isInteger(value) || value < 0 || value > 255) return null
    octets.push(value)
  }
  return octets
}

function isPrivateOrLoopbackIpv4(octets) {
  if (!octets) return false
  const [a, b] = octets
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 10) return true // 10.0.0.0/8 RFC 1918
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC 1918
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local
  return false
}

function isPrivateOrLoopbackIpv6(host) {
  const lower = host.toLowerCase()
  if (lower === '::1') return true
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length)
    const octets = parseIpv4Octets(mapped)
    if (octets) return isPrivateOrLoopbackIpv4(octets)
    // URL parser may canonicalize IPv4-mapped IPv6 to hex groups: ::ffff:c0a8:010a
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped)
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16)
      const lo = parseInt(hexMatch[2], 16)
      return isPrivateOrLoopbackIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff])
    }
    return false
  }
  const firstGroup = lower.split(':')[0]
  if (/^[0-9a-f]{1,4}$/.test(firstGroup)) {
    const first = parseInt(firstGroup, 16)
    if ((first & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  }
  return false
}

/**
 * Validate whether an endpoint URL points to a local machine or private LAN host
 * (loopback, RFC 1918 private IPv4, IPv6 ULA/link-local, or *.local).
 * Public domains and public IP addresses always return false.
 */
export function isLocalEndpointUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!host) return false
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host.includes(':')) return isPrivateOrLoopbackIpv6(host)
  return isPrivateOrLoopbackIpv4(parseIpv4Octets(host))
}

export function resolveProviderEndpointUrl(provider, config = {}) {
  if (!provider || typeof provider !== 'object') return ''
  const base = typeof provider.baseUrl === 'string' ? provider.baseUrl.trim() : ''
  if (base) return base
  if (provider.format === 'ollama' && typeof config?.ollamaEndpoint === 'string') {
    return config.ollamaEndpoint.trim()
  }
  return ''
}

export function isLocalProvider(provider, config = {}) {
  if (!provider || typeof provider !== 'object') return false
  return isLocalEndpointUrl(resolveProviderEndpointUrl(provider, config))
}

export function isLocalEngineSelection(selection, config = {}) {
  const parsed = parseEngineSelection(selection)
  if (!parsed) return false
  if (NON_HISTORY_REPLAY_PROVIDERS.has(parsed.providerId)) return false
  const providers = Array.isArray(config?.l1Providers) ? config.l1Providers : []
  const provider = providers.find((item) => item?.id === parsed.providerId)
  return isLocalProvider(provider, config)
}

export function engineReplaysConversationHistory(selection, config = {}) {
  const parsed = parseEngineSelection(selection)
  if (!parsed) return false
  if (NON_HISTORY_REPLAY_PROVIDERS.has(parsed.providerId)) return false
  return !isLocalEngineSelection(selection, config)
}

export function resolveEffectiveOutboundMode(config = {}, hostname = '') {
  const host = normalizeDomainHost(hostname)
  const sitePref = host ? config?.sitePreferences?.[host] : null
  if (sitePref && typeof sitePref.redactOutbound === 'boolean') {
    if (!sitePref.redactOutbound) return 'off'
    const base = normalizeOutboundRedactionMode(config?.outboundRedactionMode)
    return base === 'off' ? 'warn' : base
  }
  return normalizeOutboundRedactionMode(config?.outboundRedactionMode)
}

export function resolveLocalFallbackEngine(config = {}) {
  const explicit =
    typeof config?.localFallbackEngine === 'string' ? config.localFallbackEngine.trim() : ''
  if (explicit && isEnabledEngineSelection(explicit, config) && isLocalEngineSelection(explicit, config)) {
    return explicit
  }
  // Auto-detect an enabled Ollama provider model pointing to a verified local/LAN endpoint.
  const providers = Array.isArray(config?.l1Providers) ? config.l1Providers : []
  for (const provider of providers) {
    if (provider?.format !== 'ollama' || !isLocalProvider(provider, config)) continue
    const models = Array.isArray(provider.models) ? provider.models : []
    const enabledModel = models.find((m) => m?.id && m.enabled !== false)
    if (enabledModel) {
      const candidate = `${provider.id}/${enabledModel.id}`
      if (isEnabledEngineSelection(candidate, config)) return candidate
    }
  }
  return ''
}

function getOutgoingHistorySlice(conversationRecords, config = {}, isRetry = false) {
  if (!Array.isArray(conversationRecords) || conversationRecords.length === 0) return []
  const base = isRetry ? conversationRecords.slice(0, -1) : conversationRecords
  if (base.length === 0) return []
  const maxLen = Number(config?.maxConversationContextLength)
  if (Number.isFinite(maxLen) && maxLen > 0) {
    return base.slice(-Math.floor(maxLen))
  }
  return base
}

function scanAndRedactSegment(value, config, counters) {
  const text = typeof value === 'string' ? value : ''
  if (!text.trim()) {
    return {
      complete: true,
      matches: [],
      hasSecrets: false,
      redactedText: text,
      reversibleEntries: [],
    }
  }
  const scan = scanPaste(text, config.chatgptNativePasteTerms || [], {
    counters: counters || {},
    glossary: config.chatgptNativePasteGlossary || [],
    builtins: config.chatgptNativePasteBuiltins,
    maxChars: config.chatgptNativePasteScanLimit || 100000,
    detailedErrors: false,
  })
  if (!scan.complete) {
    return {
      complete: false,
      reason: scan.reason || 'Local redaction check could not complete.',
      matches: [],
      hasSecrets: false,
      redactedText: text,
      reversibleEntries: [],
    }
  }
  if (scan.matches.length === 0) {
    return {
      complete: true,
      matches: [],
      hasSecrets: false,
      redactedText: text,
      reversibleEntries: [],
    }
  }
  const hasSecrets = scan.matches.some((item) => SECRET_KINDS.has(item.kind))
  const allIds = scan.matches.map((item) => item.id)
  let redactedText = ''
  try {
    redactedText = redactPaste(text, scan.matches, allIds, {
      maxChars: config.chatgptNativePasteScanLimit || 100000,
      builtins: config.chatgptNativePasteBuiltins,
    })
  } catch (error) {
    return {
      complete: false,
      reason: error?.message || 'Redaction output failed secret safety verification.',
      matches: scan.matches,
      hasSecrets: true,
      redactedText: '',
      reversibleEntries: [],
    }
  }
  const reversibleEntries = scan.matches
    .filter((item) => !SECRET_KINDS.has(item.kind) && item.replacement !== '[SECRET REMOVED]')
    .map((item) => ({
      placeholder: item.replacement,
      original: text.slice(item.start, item.end),
      kind: item.kind,
    }))
  return {
    complete: true,
    matches: scan.matches,
    hasSecrets,
    redactedText,
    reversibleEntries,
  }
}

export function evaluateOutboundRedaction(
  text,
  {
    config = {},
    hostname = '',
    counters = null,
    engineSelection = '',
    conversationRecords = null,
    isRetry = false,
  } = {},
) {
  const mode = resolveEffectiveOutboundMode(config, hostname)
  const hasHistoryToInspect =
    engineReplaysConversationHistory(engineSelection, config) &&
    getOutgoingHistorySlice(conversationRecords, config, isRetry).length > 0
  if (mode === 'off' || ((typeof text !== 'string' || !text.trim()) && !hasHistoryToInspect)) {
    return { action: 'allow', mode, text, matches: [], hasSecrets: false, localFallbackEngine: '' }
  }

  // Only bypass scanning when the selected provider's configured endpoint is verified local/LAN.
  if (isLocalEngineSelection(engineSelection, config)) {
    return {
      action: 'allow',
      mode,
      text,
      matches: [],
      hasSecrets: false,
      localTarget: true,
      localFallbackEngine: engineSelection,
    }
  }

  const localFallbackEngine = resolveLocalFallbackEngine(config)
  const sharedCounters = counters || {}
  const promptResult = scanAndRedactSegment(text, config, sharedCounters)
  if (!promptResult.complete) {
    return {
      action: 'block',
      mode,
      reason: promptResult.reason,
      text,
      matches: promptResult.matches,
      hasSecrets: promptResult.hasSecrets,
      localFallbackEngine,
    }
  }

  let historyMatches = []
  let historyHasSecrets = false
  let historyReversible = []
  let redactedConversationRecords = null

  if (hasHistoryToInspect) {
    const outgoing = getOutgoingHistorySlice(conversationRecords, config, isRetry)
    const nextRecords = []
    for (const record of outgoing) {
      const qRes = scanAndRedactSegment(record?.question || '', config, sharedCounters)
      if (!qRes.complete) {
        return {
          action: 'block',
          mode,
          reason: qRes.reason,
          text,
          matches: [...promptResult.matches, ...historyMatches, ...qRes.matches],
          hasSecrets: promptResult.hasSecrets || historyHasSecrets || qRes.hasSecrets,
          localFallbackEngine,
        }
      }
      const aRes = scanAndRedactSegment(record?.answer || '', config, sharedCounters)
      if (!aRes.complete) {
        return {
          action: 'block',
          mode,
          reason: aRes.reason,
          text,
          matches: [...promptResult.matches, ...historyMatches, ...qRes.matches, ...aRes.matches],
          hasSecrets:
            promptResult.hasSecrets || historyHasSecrets || qRes.hasSecrets || aRes.hasSecrets,
          localFallbackEngine,
        }
      }
      historyMatches.push(...qRes.matches, ...aRes.matches)
      historyHasSecrets = historyHasSecrets || qRes.hasSecrets || aRes.hasSecrets
      historyReversible.push(...qRes.reversibleEntries, ...aRes.reversibleEntries)
      nextRecords.push({
        question: qRes.redactedText,
        answer: aRes.redactedText,
      })
    }
    if (historyMatches.length > 0) {
      redactedConversationRecords = nextRecords
    }
  }

  const allMatches = [...promptResult.matches, ...historyMatches]
  if (allMatches.length === 0) {
    return { action: 'allow', mode, text, matches: [], hasSecrets: false, localFallbackEngine }
  }

  const hasSecrets = promptResult.hasSecrets || historyHasSecrets
  const reversibleEntries = [...promptResult.reversibleEntries, ...historyReversible]
  const redactedText = promptResult.redactedText
  const historyNote =
    historyMatches.length > 0
      ? promptResult.matches.length > 0
        ? 'Sensitive content detected in this prompt and conversation history.'
        : 'Sensitive content detected in retained conversation history that will be sent to this cloud model.'
      : ''

  if (mode === 'local_only') {
    return {
      action: localFallbackEngine ? 'switch_local' : 'block',
      mode,
      reason: localFallbackEngine
        ? historyNote
          ? `${historyNote} Routing to local model.`
          : 'Sensitive content detected; routing to local model.'
        : historyNote
        ? `${historyNote} Policy requires a local model, but no verified local model is enabled.`
        : 'Sensitive content detected and policy requires a local model, but no verified local model is enabled.',
      originalText: text,
      redactedText,
      redactedConversationRecords,
      historyMatchCount: historyMatches.length,
      matches: allMatches,
      hasSecrets,
      localFallbackEngine,
      reversibleEntries,
    }
  }

  if (mode === 'redact' && !hasSecrets) {
    return {
      action: 'redacted',
      mode,
      text: redactedText,
      originalText: text,
      redactedText,
      redactedConversationRecords,
      historyMatchCount: historyMatches.length,
      matches: allMatches,
      hasSecrets: false,
      localFallbackEngine,
      reversibleEntries,
    }
  }

  return {
    action: 'confirm',
    mode,
    ...(historyNote ? { reason: historyNote } : {}),
    originalText: text,
    redactedText,
    redactedConversationRecords,
    historyMatchCount: historyMatches.length,
    matches: allMatches,
    hasSecrets,
    localFallbackEngine,
    reversibleEntries,
  }
}
