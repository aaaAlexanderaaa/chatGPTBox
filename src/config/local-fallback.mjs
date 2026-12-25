// Pure local/LAN endpoint and Ollama fallback resolution.
// Intentionally ZERO re2js / pdfjs-dist / echarts imports so popup.js,
// shared.js, and options surfaces can check local fallback availability
// using the exact same single-source logic as outbound-redaction.mjs.

import {
  L2_CHATGPT_WEB,
  L2_GEMINI_WEB,
  isEnabledEngineSelection,
  parseEngineSelection,
} from './engine-selection.mjs'

const NON_LOCAL_WEB_PROVIDERS = new Set([L2_CHATGPT_WEB, L2_GEMINI_WEB])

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
  if (NON_LOCAL_WEB_PROVIDERS.has(parsed.providerId)) return false
  const providers = Array.isArray(config?.l1Providers) ? config.l1Providers : []
  const provider = providers.find((item) => item?.id === parsed.providerId)
  return isLocalProvider(provider, config)
}

export function resolveLocalFallbackEngine(config = {}) {
  const explicit =
    typeof config?.localFallbackEngine === 'string' ? config.localFallbackEngine.trim() : ''
  if (
    explicit &&
    isEnabledEngineSelection(explicit, config) &&
    isLocalEngineSelection(explicit, config)
  ) {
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
