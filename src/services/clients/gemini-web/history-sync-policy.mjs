import {
  HISTORY_AUTO_SYNC_MODES,
  getHistoryRequestIntervalMs,
  getNextAdaptiveSyncIntervalHours,
  normalizeHistoryAutoSyncMode,
  normalizeHistorySyncRpm,
  planHistoryRequestSlot,
  resolveHistorySyncAlarmAction,
} from '../../history/sync-policy.mjs'

export const GEMINI_WEB_HISTORY_SYNC_ALARM = 'gemini-web-conversation-sync'
export const GEMINI_WEB_HISTORY_AUTO_SYNC_MODES = HISTORY_AUTO_SYNC_MODES

export const GEMINI_WEB_HISTORY_SYNC_MIN_RPM = 1
export const GEMINI_WEB_HISTORY_SYNC_MAX_RPM = 20
export const GEMINI_WEB_HISTORY_SYNC_DEFAULT_RPM = 6

const GEMINI_HISTORY_RPM_LIMITS = Object.freeze({
  min: GEMINI_WEB_HISTORY_SYNC_MIN_RPM,
  max: GEMINI_WEB_HISTORY_SYNC_MAX_RPM,
  fallback: GEMINI_WEB_HISTORY_SYNC_DEFAULT_RPM,
})

export function normalizeGeminiWebHistoryAutoSyncMode(value) {
  return normalizeHistoryAutoSyncMode(value)
}

export function normalizeGeminiHistorySyncRpm(rpm) {
  return normalizeHistorySyncRpm(rpm, GEMINI_HISTORY_RPM_LIMITS)
}

export function getGeminiWebHistoryRequestIntervalMs(rpm) {
  return getHistoryRequestIntervalMs(rpm, GEMINI_HISTORY_RPM_LIMITS)
}

export function getGeminiWebHistoryAutoSyncIntervalHours(config = {}, meta = {}) {
  const mode = normalizeGeminiWebHistoryAutoSyncMode(config.geminiWebHistoryAutoSyncMode)
  if (mode === GEMINI_WEB_HISTORY_AUTO_SYNC_MODES.Adaptive) {
    return Math.min(24, Math.max(6, Number(meta?.adaptiveSyncIntervalHours) || 6))
  }
  if (mode === GEMINI_WEB_HISTORY_AUTO_SYNC_MODES.Fixed) {
    return Math.min(168, Math.max(1, Number(config.geminiWebHistorySyncIntervalHours) || 12))
  }
  return null
}

export function isGeminiWebHistoryAutoSyncAllowed(
  config = {},
  meta = {},
  { accountPaused = false } = {},
) {
  return (
    config.geminiWebEnabled === true &&
    config.geminiWebHistorySyncEnabled === true &&
    normalizeGeminiWebHistoryAutoSyncMode(config.geminiWebHistoryAutoSyncMode) !==
      GEMINI_WEB_HISTORY_AUTO_SYNC_MODES.Off &&
    meta?.safetyLock?.reason !== 'rate_limited' &&
    accountPaused !== true
  )
}

export function resolveGeminiWebHistorySyncAlarmAction(options = {}) {
  return resolveHistorySyncAlarmAction(options)
}

export function planGeminiHistoryRequestSlot(schedule, rpm, options = {}) {
  return planHistoryRequestSlot(schedule, rpm, { ...options, ...GEMINI_HISTORY_RPM_LIMITS })
}

export { getNextAdaptiveSyncIntervalHours }
