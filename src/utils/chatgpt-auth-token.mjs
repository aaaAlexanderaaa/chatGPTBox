// Pure ChatGPT Web access-token expiry and 401 error classification helpers.
// Shared across storage, wrappers, clients, content proxy, and background so
// JWT expiry checks and auth-error recognition have one authoritative owner.

const DEFAULT_EXPIRY_SKEW_MS = 60_000

function decodeBase64Url(segment) {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  if (typeof atob === 'function') return atob(padded)
  if (typeof globalThis.Buffer === 'function') {
    return globalThis.Buffer.from(padded, 'base64').toString('utf8')
  }
  return ''
}

export function getJwtExpirationMs(token) {
  if (typeof token !== 'string') return null
  const raw = token.trim().replace(/^Bearer\s+/i, '')
  const parts = raw.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]))
    return typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null
  } catch {
    return null
  }
}

export function isChatgptAccessTokenExpired(
  token,
  { now = Date.now(), skewMs = DEFAULT_EXPIRY_SKEW_MS } = {},
) {
  if (typeof token !== 'string' || !token.trim()) return true
  const expMs = getJwtExpirationMs(token)
  if (expMs === null) return false
  return expMs <= now + skewMs
}

export function isChatgptAuthExpiredError(error) {
  if (!error) return false
  if (typeof error === 'object') {
    if (error.status === 401 || error.chatgptWebConversationFetchStatus === 401) return true
    const code = String(error.code || error.errorCode || '').trim()
    if (
      code === 'UNAUTHORIZED' ||
      code === 'CHATGPT_WEB_TOKEN_EXPIRED' ||
      code === 'token_expired'
    ) {
      return true
    }
  }
  const message =
    typeof error === 'string' ? error : typeof error.message === 'string' ? error.message : ''
  if (!message) return false
  return /^(?:UNAUTHORIZED|401\b)|authentication token has expired|auth(?:entication)?\s+token\s+(?:has\s+)?expired|session token expired|token[_\s-]*expired|invalid[_\s-]*jwt/i.test(
    message,
  )
}
