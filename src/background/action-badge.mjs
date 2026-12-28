// Single owner of the browser-action badge. History-sync HTTP 429 safety locks
// (ChatGPT Web and/or Gemini Web) take priority over unread background assistant
// task counts, and keep the 429 badge active until every locked source is unlocked.

export const RATE_LIMIT_BADGE_COLOR = '#b91c1c'
export const TASK_DONE_BADGE_COLOR = '#0071e3'
export const DEFAULT_ACTION_TITLE = 'ChatGPTBox'
export const HISTORY_SYNC_RATE_LIMIT_TITLE =
  'ChatGPTBox — History sync paused after HTTP 429 (normal chat still works)'

function formatRateLimitTitle(sources) {
  const hasChatgpt = sources.has('chatgpt')
  const hasGemini = sources.has('gemini')
  if (hasChatgpt && hasGemini) {
    return 'ChatGPTBox — ChatGPT & Gemini history sync paused after HTTP 429 (normal chat still works)'
  }
  if (hasChatgpt) {
    return 'ChatGPTBox — ChatGPT Web history sync paused after HTTP 429 (normal chat still works)'
  }
  if (hasGemini) {
    return 'ChatGPTBox — Gemini Web history sync paused after HTTP 429 (normal chat still works)'
  }
  return HISTORY_SYNC_RATE_LIMIT_TITLE
}

export function resolveActionBadge({
  rateLimited = false,
  rateLimitedSources = null,
  unreadTasks = 0,
} = {}) {
  const sources =
    rateLimitedSources instanceof Set
      ? rateLimitedSources
      : new Set(Array.isArray(rateLimitedSources) ? rateLimitedSources.filter(Boolean) : [])
  const isRateLimited = Boolean(rateLimited) || sources.size > 0
  if (isRateLimited) {
    return {
      text: '429',
      color: RATE_LIMIT_BADGE_COLOR,
      title: formatRateLimitTitle(sources),
    }
  }
  const unread = Number(unreadTasks) || 0
  if (unread > 0) {
    return {
      text: String(Math.min(unread, 99)),
      color: TASK_DONE_BADGE_COLOR,
      title: DEFAULT_ACTION_TITLE,
    }
  }
  return { text: '', color: null, title: DEFAULT_ACTION_TITLE }
}

const rateLimitedSources = new Set()
let unreadTasks = 0

export function setRateLimitedFlag(flag, source = 'default') {
  const key = typeof source === 'string' && source.trim() ? source.trim() : 'default'
  if (flag === true) {
    rateLimitedSources.add(key)
  } else {
    rateLimitedSources.delete(key)
  }
  return resolveActionBadge({ rateLimitedSources, unreadTasks })
}

export function resetActionBadgeState() {
  rateLimitedSources.clear()
  unreadTasks = 0
  return resolveActionBadge({ rateLimitedSources, unreadTasks })
}

export function setUnreadTasksCount(count) {
  unreadTasks = Math.max(0, Number(count) || 0)
  return resolveActionBadge({ rateLimitedSources, unreadTasks })
}

const CLEARED_BADGE_COLOR = '#000000'

export function applyActionBadge(action, badge) {
  if (!action?.setBadgeText) return
  void Promise.resolve(action.setBadgeText({ text: badge?.text || '' })).catch(() => {})
  if (action.setBadgeBackgroundColor) {
    const color = badge?.color || CLEARED_BADGE_COLOR
    void Promise.resolve(action.setBadgeBackgroundColor({ color })).catch(() => {})
  }
  if (action.setTitle && typeof badge?.title === 'string') {
    void Promise.resolve(action.setTitle({ title: badge.title })).catch(() => {})
  }
}
