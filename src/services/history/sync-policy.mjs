// Shared pure history sync pacing and scheduling primitives.
// Zero browser APIs and zero heavy dependencies.

export const HISTORY_AUTO_SYNC_MODES = Object.freeze({
  Off: 'off',
  Adaptive: 'adaptive',
  Fixed: 'fixed',
})

const HISTORY_REQUEST_WINDOW_MS = 60_000
const HISTORY_REQUEST_MISSED_SLOT_GRACE_MS = 250

export function normalizeHistoryAutoSyncMode(value) {
  return Object.values(HISTORY_AUTO_SYNC_MODES).includes(value)
    ? value
    : HISTORY_AUTO_SYNC_MODES.Off
}

export function normalizeHistorySyncRpm(rpm, { min = 1, max = 30, fallback = 6 } = {}) {
  const safeMin = Math.max(1, parseInt(min, 10) || 1)
  const safeMax = Math.max(safeMin, parseInt(max, 10) || 30)
  const safeFallback = Math.min(safeMax, Math.max(safeMin, parseInt(fallback, 10) || 6))
  const parsed = parseInt(rpm, 10)
  return Math.min(safeMax, Math.max(safeMin, parsed || safeFallback))
}

export function getHistoryRequestIntervalMs(rpm, limits) {
  return Math.ceil(HISTORY_REQUEST_WINDOW_MS / normalizeHistorySyncRpm(rpm, limits))
}

export function createHistoryRequestWindow(
  rpm,
  { now = Date.now(), random = Math.random, min = 1, max = 30, fallback = 6 } = {},
) {
  const count = normalizeHistorySyncRpm(rpm, { min, max, fallback })
  const offsets = Array.from({ length: count }, () =>
    Math.round(random() * HISTORY_REQUEST_WINDOW_MS),
  ).sort((left, right) => left - right)
  return {
    startedAt: new Date(now).toISOString(),
    offsets,
    index: 0,
  }
}

function normalizeHistoryRequestSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object') return null
  const startedAt = Date.parse(schedule.startedAt || '')
  if (!Number.isFinite(startedAt)) return null
  const offsets = Array.isArray(schedule.offsets)
    ? schedule.offsets.filter((value) => Number.isFinite(Number(value)))
    : []
  if (offsets.length === 0) return null
  return {
    startedAt: new Date(startedAt).toISOString(),
    offsets,
    index: Math.max(0, parseInt(schedule.index, 10) || 0),
  }
}

export function planHistoryRequestSlot(
  schedule,
  rpm,
  { now = Date.now(), random = Math.random, min = 1, max = 30, fallback = 6 } = {},
) {
  const windowLimits = { min, max, fallback }
  const originOf = (state) => Date.parse(state.startedAt)
  let state = normalizeHistoryRequestSchedule(schedule)
  const origin = state ? originOf(state) : NaN
  const windowAlive = state && Number.isFinite(origin) && now - origin < HISTORY_REQUEST_WINDOW_MS

  if (!windowAlive) {
    state = createHistoryRequestWindow(rpm, { now, random, ...windowLimits })
  }

  let startedAtMs = originOf(state)
  while (
    state.index < state.offsets.length &&
    startedAtMs + state.offsets[state.index] < now - HISTORY_REQUEST_MISSED_SLOT_GRACE_MS
  ) {
    state = { ...state, index: state.index + 1 }
  }

  if (state.index >= state.offsets.length) {
    const nextWindowStart = Math.max(now, startedAtMs + HISTORY_REQUEST_WINDOW_MS)
    state = createHistoryRequestWindow(rpm, { now: nextWindowStart, random, ...windowLimits })
    startedAtMs = originOf(state)
  }

  const fireAt = Math.max(now, startedAtMs + state.offsets[state.index])
  return {
    fireAt,
    schedule: {
      ...state,
      index: state.index + 1,
    },
  }
}

export function getNextAdaptiveSyncIntervalHours(currentHours, changed) {
  if (changed) return 6
  const normalized = Math.min(24, Math.max(6, Number(currentHours) || 6))
  if (normalized < 12) return 12
  return 24
}

export function resolveHistorySyncAlarmAction({
  allowed,
  intervalHours,
  existingAlarm = null,
  replaceExisting = false,
} = {}) {
  if (!allowed || !intervalHours) return { action: 'clear' }
  if (existingAlarm && !replaceExisting) return { action: 'keep' }
  return { action: 'create', delayInMinutes: intervalHours * 60 }
}
