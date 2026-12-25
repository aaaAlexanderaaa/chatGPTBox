// Single owner of the browser-action badge. The ChatGPT Web 429 safety lock
// takes priority over unread background assistant task counts.

export const RATE_LIMIT_BADGE_COLOR = '#b91c1c'
export const TASK_DONE_BADGE_COLOR = '#0071e3'

export function resolveActionBadge({ rateLimited = false, unreadTasks = 0 } = {}) {
  if (rateLimited) return { text: '429', color: RATE_LIMIT_BADGE_COLOR }
  const unread = Number(unreadTasks) || 0
  if (unread > 0) return { text: String(Math.min(unread, 99)), color: TASK_DONE_BADGE_COLOR }
  return { text: '', color: null }
}

let rateLimited = false
let unreadTasks = 0

export function setRateLimitedFlag(flag) {
  rateLimited = flag === true
  return resolveActionBadge({ rateLimited, unreadTasks })
}

export function setUnreadTasksCount(count) {
  unreadTasks = Math.max(0, Number(count) || 0)
  return resolveActionBadge({ rateLimited, unreadTasks })
}

const CLEARED_BADGE_COLOR = '#000000'

export function applyActionBadge(action, badge) {
  if (!action?.setBadgeText) return
  void Promise.resolve(action.setBadgeText({ text: badge?.text || '' })).catch(() => {})
  if (!action.setBadgeBackgroundColor) return
  const color = badge?.color || CLEARED_BADGE_COLOR
  void Promise.resolve(action.setBadgeBackgroundColor({ color })).catch(() => {})
}
