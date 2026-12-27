// Background capture & image fetch service.
// Handles CaptureVisibleRegion (chrome.tabs.captureVisibleTab) and CORS-safe image fetching
// for the right-click image context menu.

import Browser from 'webextension-polyfill'
import { isExtensionPageSender, isExtensionSender } from './sender-trust.mjs'
import { MAX_IMAGE_ATTACHMENT_BYTES, parseImageDataUrl } from '../services/apis/shared.mjs'

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_IMAGE_REDIRECT_HOPS = 5
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])

class ResponseTooLargeError extends Error {
  constructor(message = 'Image is empty or exceeds the 8 MB limit.') {
    super(message)
    this.name = 'ResponseTooLargeError'
  }
}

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

function isPrivateOrLocalIpv4(octets) {
  if (!octets) return false
  const [a, b] = octets
  if (a === 0) return true // 0.0.0.0/8 unspecified/local
  if (a === 10) return true // 10.0.0.0/8 RFC 1918
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 RFC 6598 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC 1918
  return false
}

function expandIpv6Groups(rawHost) {
  const host = rawHost.toLowerCase().split('%')[0]
  const doubleColonParts = host.split('::')
  if (doubleColonParts.length > 2) return null

  const parseSide = (side) => {
    if (!side) return []
    const tokens = side.split(':')
    const out = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null
        const octets = parseIpv4Octets(token)
        if (!octets) return null
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
      } else if (/^[0-9a-f]{1,4}$/.test(token)) {
        out.push(parseInt(token, 16))
      } else {
        return null
      }
    }
    return out
  }

  if (doubleColonParts.length === 1) {
    const groups = parseSide(doubleColonParts[0])
    return groups && groups.length === 8 ? groups : null
  }
  const left = parseSide(doubleColonParts[0])
  const right = parseSide(doubleColonParts[1])
  if (!left || !right || left.length + right.length > 8) return null
  const zeros = new Array(8 - left.length - right.length).fill(0)
  return [...left, ...zeros, ...right]
}

function isPrivateOrLocalIpv6(host) {
  const groups = expandIpv6Groups(host)
  if (!groups) return true // fail closed on malformed bracketed IPv6 host
  const allZero = groups.every((g) => g === 0)
  if (allZero) return true // ::
  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1
  if (isLoopback) return true // ::1
  // IPv4-mapped IPv6 (::ffff:0:0/96)
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const hi = groups[6]
    const lo = groups[7]
    return isPrivateOrLocalIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff])
  }
  const first = groups[0]
  if ((first & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
  if ((first & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  return false
}

export function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host.includes(':')) return isPrivateOrLocalIpv6(host)
  return isPrivateOrLocalIpv4(parseIpv4Octets(host))
}

function validateImageFetchUrl(rawUrl, { restrictPrivateHosts = false } = {}) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, error: 'Only http(s) or data URLs can be fetched as images.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http(s) or data URLs can be fetched as images.' }
  }
  if (restrictPrivateHosts && isPrivateOrLocalHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'Fetching images from private or local network addresses is blocked.',
    }
  }
  return { ok: true, parsed }
}

async function readResponseBytesWithLimit(response, maxBytes, controller) {
  const rawLength = response.headers?.get?.('content-length')
  if (rawLength != null && rawLength !== '') {
    const declared = Number(rawLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => {})
      controller?.abort()
      throw new ResponseTooLargeError()
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks = []
    let total = 0
    try {
      for (let step = await reader.read(); !step.done; step = await reader.read()) {
        const value = step.value
        const chunk =
          value instanceof Uint8Array
            ? value
            : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        total += chunk.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          controller?.abort()
          throw new ResponseTooLargeError()
        }
        chunks.push(chunk)
      }
    } finally {
      reader.releaseLock?.()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  }

  const buffer = await response.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > maxBytes) {
    throw new ResponseTooLargeError()
  }
  return bytes
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function captureVisibleRegionForSender(sender, { tabsApi = Browser.tabs } = {}) {
  if (!isExtensionSender(sender)) {
    throw new Error('Region screenshot requires an extension sender')
  }
  let windowId = sender?.tab?.windowId
  if (!Number.isInteger(windowId)) {
    const [activeTab] = await tabsApi.query({ active: true, currentWindow: true })
    windowId = activeTab?.windowId
  }
  if (!Number.isInteger(windowId)) {
    return { ok: false, error: 'No active browser window available for screenshot.' }
  }
  try {
    const dataUrl = await tabsApi.captureVisibleTab(windowId, { format: 'png' })
    return { ok: true, dataUrl }
  } catch (error) {
    return {
      ok: false,
      error:
        error?.message ||
        'Could not capture this tab. Internal browser pages and restricted URLs cannot be captured.',
    }
  }
}

export async function fetchImageAttachmentByUrl(
  imageUrl,
  sender,
  { fetchImpl = fetch, browser = Browser } = {},
) {
  if (!isExtensionSender(sender, browser)) {
    throw new Error('Image fetch requires an extension sender')
  }
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    return { ok: false, error: 'Missing image URL.' }
  }
  const trimmed = imageUrl.trim()
  if (trimmed.startsWith('data:')) {
    const parsed = parseImageDataUrl(trimmed)
    if (!parsed) {
      return { ok: false, error: 'Unsupported image format or image exceeds the 8 MB limit.' }
    }
    const ext = parsed.mimeType.split('/')[1] || 'png'
    return {
      ok: true,
      attachment: {
        type: 'image',
        name: `page-image.${ext}`,
        mimeType: parsed.mimeType,
        base64: parsed.base64,
        sizeBytes: parsed.sizeBytes,
        dataUrl: parsed.dataUrl,
      },
    }
  }

  const restrictPrivateHosts = !isExtensionPageSender(sender, browser)
  const initialCheck = validateImageFetchUrl(trimmed, { restrictPrivateHosts })
  if (!initialCheck.ok) {
    return initialCheck
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  try {
    const initialOrigin = initialCheck.parsed.origin
    let currentParsed = initialCheck.parsed
    let response = null

    for (let hop = 0; hop <= MAX_IMAGE_REDIRECT_HOPS; hop += 1) {
      const sameOrigin = currentParsed.origin === initialOrigin
      response = await fetchImpl(currentParsed.href, {
        ...(sameOrigin ? { credentials: 'include' } : { credentials: 'omit' }),
        redirect: 'manual',
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (response?.type === 'opaqueredirect') {
        await response.body?.cancel?.().catch(() => {})
        controller?.abort()
        return { ok: false, error: 'Blocked opaque redirect while fetching image.' }
      }
      const status = Number(response?.status)
      if (!REDIRECT_STATUS_CODES.has(status)) {
        break
      }
      const location = response.headers?.get?.('location')
      await response.body?.cancel?.().catch(() => {})
      if (!location) {
        return { ok: false, error: `Could not download image (HTTP ${status}).` }
      }
      if (hop >= MAX_IMAGE_REDIRECT_HOPS) {
        controller?.abort()
        return { ok: false, error: 'Too many redirects while fetching image.' }
      }
      let nextUrl
      try {
        nextUrl = new URL(location, currentParsed.href).href
      } catch {
        controller?.abort()
        return { ok: false, error: 'Invalid redirect URL while fetching image.' }
      }
      const hopCheck = validateImageFetchUrl(nextUrl, { restrictPrivateHosts })
      if (!hopCheck.ok) {
        controller?.abort()
        return hopCheck
      }
      currentParsed = hopCheck.parsed
    }

    if (restrictPrivateHosts && response?.url) {
      const finalCheck = validateImageFetchUrl(response.url, { restrictPrivateHosts: true })
      if (!finalCheck.ok) {
        await response.body?.cancel?.().catch(() => {})
        controller?.abort()
        return finalCheck
      }
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {})
      return { ok: false, error: `Could not download image (HTTP ${response.status}).` }
    }
    const contentType = (response.headers?.get?.('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase()
    if (!SUPPORTED_IMAGE_MIMES.has(contentType)) {
      await response.body?.cancel?.().catch(() => {})
      return {
        ok: false,
        error: `This URL did not return a supported image (got ${
          contentType || 'unknown'
        }). Use Region Screenshot instead.`,
      }
    }
    const mimeType = contentType
    const bytes = await readResponseBytesWithLimit(response, MAX_IMAGE_ATTACHMENT_BYTES, controller)
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_ATTACHMENT_BYTES) {
      return { ok: false, error: 'Image is empty or exceeds the 8 MB limit.' }
    }
    const base64 = bytesToBase64(bytes)
    const ext = mimeType.split('/')[1] || 'png'
    return {
      ok: true,
      attachment: {
        type: 'image',
        name: `image.${ext}`,
        mimeType,
        base64,
        sizeBytes: bytes.byteLength,
        dataUrl: `data:${mimeType};base64,${base64}`,
      },
    }
  } catch (error) {
    return { ok: false, error: error?.message || 'Could not fetch image.' }
  }
}
