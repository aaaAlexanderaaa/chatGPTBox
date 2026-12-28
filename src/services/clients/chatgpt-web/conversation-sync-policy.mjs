import {
  HISTORY_AUTO_SYNC_MODES,
  createHistoryRequestWindow as createSharedHistoryRequestWindow,
  getHistoryRequestIntervalMs,
  getNextAdaptiveSyncIntervalHours,
  normalizeHistoryAutoSyncMode,
  normalizeHistorySyncRpm as normalizeSharedHistorySyncRpm,
  planHistoryRequestSlot as planSharedHistoryRequestSlot,
  resolveHistorySyncAlarmAction,
} from '../../history/sync-policy.mjs'

const CHATGPT_HISTORY_RPM_LIMITS = Object.freeze({ min: 1, max: 30, fallback: 6 })

export const CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES = HISTORY_AUTO_SYNC_MODES

export const CHATGPT_WEB_HISTORY_SYNC_ALARM = 'chatgpt-web-conversation-sync'

export function normalizeChatgptWebHistoryAutoSyncMode(value) {
  return normalizeHistoryAutoSyncMode(value)
}

export function normalizeHistorySyncRpm(rpm) {
  return normalizeSharedHistorySyncRpm(rpm, CHATGPT_HISTORY_RPM_LIMITS)
}

export function getChatgptWebHistoryRequestIntervalMs(rpm) {
  return getHistoryRequestIntervalMs(rpm, CHATGPT_HISTORY_RPM_LIMITS)
}

export function createHistoryRequestWindow(rpm, options = {}) {
  return createSharedHistoryRequestWindow(rpm, { ...options, ...CHATGPT_HISTORY_RPM_LIMITS })
}

export function planHistoryRequestSlot(schedule, rpm, options = {}) {
  return planSharedHistoryRequestSlot(schedule, rpm, { ...options, ...CHATGPT_HISTORY_RPM_LIMITS })
}

export { getNextAdaptiveSyncIntervalHours }

export function getChatgptWebHistoryAutoSyncIntervalHours(config = {}, meta = {}) {
  const mode = normalizeChatgptWebHistoryAutoSyncMode(config.chatgptWebHistoryAutoSyncMode)
  if (mode === CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES.Adaptive) {
    return Math.min(24, Math.max(6, Number(meta?.adaptiveSyncIntervalHours) || 6))
  }
  if (mode === CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES.Fixed) {
    return Math.min(168, Math.max(1, Number(config.chatgptWebHistorySyncIntervalHours) || 12))
  }
  return null
}

export function isChatgptWebHistoryAutoSyncAllowed(config = {}, meta = {}) {
  return (
    config.chatgptWebEnabled !== false &&
    config.chatgptWebHistorySyncEnabled === true &&
    normalizeChatgptWebHistoryAutoSyncMode(config.chatgptWebHistoryAutoSyncMode) !==
      CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES.Off &&
    meta?.safetyLock?.reason !== 'rate_limited'
  )
}

export function resolveChatgptWebHistorySyncAlarmAction(options = {}) {
  return resolveHistorySyncAlarmAction(options)
}
