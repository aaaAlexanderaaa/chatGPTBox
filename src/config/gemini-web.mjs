// Local adapter selector, not a Google wire model ID.
export const GEMINI_WEB_MODEL = 'gemini-4-neon-high'
export const GEMINI_WEB_SELECTION = `geminiweb/${GEMINI_WEB_MODEL}`
export const GEMINI_WEB_MODEL_DESCRIPTION = '4 Neon'
// Observed from the native model service for High in Gemini Web.
export const GEMINI_WEB_THINKING_LEVEL = 'THINKING_LEVEL_EXTENDED'
export const GEMINI_THINKING_LEVELS = Object.freeze({
  low: 'THINKING_LEVEL_STANDARD',
  medium: 'THINKING_LEVEL_MEDIUM',
  high: 'THINKING_LEVEL_EXTENDED',
})
export const GEMINI_WEB_MAX_CONCURRENT = 3
export const GEMINI_WEB_MAX_TABS = GEMINI_WEB_MAX_CONCURRENT
export const GEMINI_WEB_TIMEOUT_MS = 45 * 60 * 1000

export function resolveGeminiThinkingLevel(thinkingEffort) {
  if (typeof thinkingEffort !== 'string') return ''
  return GEMINI_THINKING_LEVELS[thinkingEffort] || ''
}

export function isGeminiWebModel(model) {
  return (
    typeof model === 'string' && (model.startsWith('gemini-') || model.startsWith('geminiweb/'))
  )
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
