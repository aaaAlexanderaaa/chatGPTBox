import Browser from 'webextension-polyfill'
import { CHATGPT_WEB_DEBUG_LOG_KEY } from '../../../config/limits.mjs'

const CHATGPT_WEB_DEBUG_LOG_LIMIT = 80
const CHATGPT_WEB_SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'openai-sentinel-arkose-token',
  'openai-sentinel-chat-requirements-token',
  'openai-sentinel-chat-requirements-prepare-token',
  'openai-sentinel-token',
  'openai-sentinel-so-token',
  'oai-telemetry',
  'openai-sentinel-proof-token',
  'openai-sentinel-turnstile-token',
  'chatgpt-account-id',
  'oai-device-id',
  'oai-session-id',
  'x-conduit-token',
  'x-oai-turn-trace-id',
])

export function createAbortError() {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError()
}

export function waitWithAbort(ms, signal) {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)

    function onAbort() {
      clearTimeout(timer)
      reject(createAbortError())
    }

    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

export function truncateString(value, maxLength = 2000) {
  if (typeof value !== 'string') return value
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength)}...[truncated:${value.length}]`
}

export function safeRawJson(value, maxLength = 32000) {
  try {
    const json = JSON.stringify(value)
    return truncateString(json, maxLength)
  } catch (error) {
    return `[unserializable:${error?.message || String(error)}]`
  }
}

export function sanitizeDebugHeaders(headers = {}) {
  const safeHeaders = {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = String(key || '').toLowerCase()
    if (CHATGPT_WEB_SENSITIVE_HEADERS.has(lower)) {
      safeHeaders[key] = '[REDACTED]'
    } else {
      safeHeaders[key] = truncateString(String(value || ''), 200)
    }
  }
  return safeHeaders
}

export function sanitizeDebugRequestBody(body) {
  if (!body || typeof body !== 'object') return body
  const safeBody = { ...body }

  if (Array.isArray(safeBody.messages)) {
    safeBody.messages = safeBody.messages.map((message) => {
      if (!message || typeof message !== 'object') return message
      const safeMessage = { ...message }
      if (
        safeMessage.content &&
        typeof safeMessage.content === 'object' &&
        Array.isArray(safeMessage.content.parts)
      ) {
        safeMessage.content = {
          ...safeMessage.content,
          parts: safeMessage.content.parts.map((part) =>
            typeof part === 'string' ? truncateString(part, 400) : part,
          ),
        }
      }
      return safeMessage
    })
  }

  return safeBody
}

export function getChatgptWebTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

export function getChatgptWebClientContextualInfo() {
  const page =
    typeof window === 'object' && window
      ? {
          height: Number(window.innerHeight) || 0,
          width: Number(window.innerWidth) || 0,
          pixelRatio: Number(window.devicePixelRatio) || 1,
        }
      : { height: 0, width: 0, pixelRatio: 1 }
  const screenInfo =
    typeof screen === 'object' && screen
      ? { height: Number(screen.height) || 0, width: Number(screen.width) || 0 }
      : { height: 0, width: 0 }
  const documentHeight =
    typeof document === 'object' && document?.documentElement
      ? Number(document.documentElement.scrollHeight) || page.height
      : page.height
  let isDarkMode = false
  try {
    isDarkMode = Boolean(window?.matchMedia?.('(prefers-color-scheme: dark)')?.matches)
  } catch {
    isDarkMode = false
  }

  return {
    is_dark_mode: isDarkMode,
    time_since_loaded:
      typeof performance === 'object' && typeof performance.now === 'function'
        ? Math.max(0, Math.round(performance.now() / 1000))
        : 0,
    page_height: documentHeight,
    page_width: page.width,
    pixel_ratio: page.pixelRatio,
    screen_height: screenInfo.height,
    screen_width: screenInfo.width,
    app_name:
      typeof location === 'object' && typeof location.hostname === 'string' && location.hostname
        ? location.hostname
        : 'chatgpt.com',
    has_web_push_capabilities:
      typeof window === 'object' &&
      Boolean(window?.PushManager) &&
      typeof navigator === 'object' &&
      Boolean(navigator?.serviceWorker),
    web_push_notification_permission:
      typeof Notification === 'function' ? Notification.permission || 'default' : 'default',
  }
}

export async function appendChatgptWebDebugLog(config, stage, payload = {}) {
  if (config?.debugChatgptWebRequests !== true) return
  const entry = {
    at: new Date().toISOString(),
    stage,
    payload,
  }
  console.debug('[chatgpt-web-debug]', entry)
  try {
    const data = await Browser.storage.local.get({ [CHATGPT_WEB_DEBUG_LOG_KEY]: [] })
    const current = Array.isArray(data[CHATGPT_WEB_DEBUG_LOG_KEY])
      ? data[CHATGPT_WEB_DEBUG_LOG_KEY]
      : []
    const next = [...current, entry].slice(-CHATGPT_WEB_DEBUG_LOG_LIMIT)
    await Browser.storage.local.set({ [CHATGPT_WEB_DEBUG_LOG_KEY]: next })
  } catch (error) {
    console.debug('Failed to persist chatgpt web debug log', error)
  }
}
