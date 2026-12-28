// Account-safe background controller for Gemini Web history list sync,
// multi-page body hydration, circuit breaker, and on-demand export reading.
// Always routes reads through `geminiService` (single reused readTab, zero extra tabs).

import {
  GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD,
  getGeminiWebConversationIndex,
  getGeminiWebConversationMeta,
  getGeminiWebConversationSnapshot,
  isGeminiIndexEntryHydrateNeeded,
  mergeGeminiConversationMessages,
  saveGeminiWebConversationSnapshot,
  selectGeminiHydrateCandidates,
  toGeminiSortableTimestamp,
  updateGeminiWebConversationMeta,
  upsertGeminiWebConversationIndex,
} from '../services/clients/gemini-web/history-cache.mjs'
import {
  GEMINI_WEB_HISTORY_SYNC_ALARM,
  GEMINI_WEB_HISTORY_SYNC_DEFAULT_RPM,
  getNextAdaptiveSyncIntervalHours,
  normalizeGeminiHistorySyncRpm,
  planGeminiHistoryRequestSlot,
} from '../services/clients/gemini-web/history-sync-policy.mjs'
import { parseGeminiConversationReference } from '../services/clients/gemini-web/history-transfer.mjs'

const WAIT_SLICE_MS = 1000
const DEFAULT_LIST_PAGE_LIMIT = 50
const DEFAULT_MAX_SYNC_PAGES = 100
const DEFAULT_MAX_INCREMENTAL_ITEMS = 100
const DEFAULT_MAX_PAGES_PER_CONVERSATION = 50
const DEFAULT_HYDRATE_PAGE_LIMIT = 100

function clampInt(value, fallback, min, max) {
  const parsed = parseInt(value, 10)
  if (Number.isNaN(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function createAbortError() {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

function createCodedError(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  return Object.assign(error, extra)
}

function normalizeFailures(failures) {
  return failures && typeof failures === 'object' && !Array.isArray(failures) ? { ...failures } : {}
}

function isGeminiServiceBusy(geminiService) {
  if (!geminiService) return false
  if (typeof geminiService.hasActiveRuns === 'function' && geminiService.hasActiveRuns()) {
    return true
  }
  if (typeof geminiService.isIdle === 'function' && !geminiService.isIdle()) {
    return true
  }
  return false
}

const STORAGE_QUOTA_ERROR_RE = /QUOTA_BYTES|QuotaExceededError|storage\.local/i
const RATE_LIMIT_CODES = new Set(['GEMINI_RATE_LIMITED', 'GEMINI_HISTORY_RATE_LIMITED'])
const RATE_LIMIT_TEXT_RE = /\bHTTP\s*429\b|too many requests|rate[- ]?limit(?:ed)?/i
const GEMINI_ACCOUNT_PAUSE_CODES = new Set([
  'GEMINI_SIGN_IN_REQUIRED',
  'GEMINI_ACCOUNT_CHANGED',
  'GEMINI_ACCOUNT_PAUSED',
  'GEMINI_CHECK_REQUIRED',
  'GEMINI_PAGE_REQUIRED',
])

export function isGeminiRateLimitError(error) {
  if (!error) return false
  const name = String(error.name || '')
  const message = String(error.message || '')
  if (STORAGE_QUOTA_ERROR_RE.test(name) || STORAGE_QUOTA_ERROR_RE.test(message)) {
    return false
  }
  if (error.status === 429 || error.details?.status === 429) return true
  const codes = [error.code, error.nativeCode, error.details?.nativeCode]
  if (codes.some((code) => typeof code === 'string' && RATE_LIMIT_CODES.has(code))) {
    return true
  }
  return RATE_LIMIT_TEXT_RE.test(message)
}

export function isGeminiBusyError(error) {
  if (!error) return false
  return error.code === 'ENGINE_BUSY' || error.code === 'GEMINI_PAGE_BUSY'
}

export function isGeminiAccountPauseError(error) {
  if (!error || isGeminiRateLimitError(error)) return false
  if (
    error.accountBlocked === true ||
    error.accountPaused === true ||
    error.details?.accountBlocked === true
  ) {
    return true
  }
  const codes = [error.code, error.nativeCode, error.details?.nativeCode]
  if (codes.some((code) => typeof code === 'string' && GEMINI_ACCOUNT_PAUSE_CODES.has(code))) {
    return true
  }
  const message = String(error.message || '')
  return /accountPause|paused Gemini account|sign in to gemini|check the gemini account|account differs|requires attention/i.test(
    message,
  )
}

function parseGeminiListCursor(cursor) {
  if (typeof cursor !== 'string' || !cursor) return null
  try {
    const parsed = JSON.parse(cursor)
    if (parsed && typeof parsed.pinned === 'boolean') return parsed
  } catch {
    // Non-JSON / opaque cursor token
  }
  return null
}

function isPinnedToUnpinnedTransition(cursor) {
  const parsed = parseGeminiListCursor(cursor)
  return parsed?.pinned === false && parsed?.token === ''
}

function isUnpinnedListPage(requestCursor, nextCursor) {
  const reqParsed = parseGeminiListCursor(requestCursor)
  if (reqParsed) return reqParsed.pinned === false
  if (typeof requestCursor === 'string' && requestCursor.length > 0) return true
  const nextParsed = parseGeminiListCursor(nextCursor)
  if (nextParsed?.pinned === true) return false
  if (isPinnedToUnpinnedTransition(nextCursor)) return false
  return true
}

export function createGeminiHistorySyncController({
  geminiService,
  getConfig,
  storage,
  browser = null,
  now,
  delay,
  random,
} = {}) {
  const getNow = typeof now === 'function' ? now : () => Date.now()
  const sleep =
    typeof delay === 'function' ? delay : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const getRandom = typeof random === 'function' ? random : () => Math.random()
  const isoNow = () => new Date(getNow()).toISOString()

  let activeListSync = null
  let syncCancelRequested = false
  let activeHydrateJob = null
  let activeHydrateRetry = null
  let hydrateCancelRequested = false

  async function readConfig() {
    if (typeof getConfig === 'function') {
      const cfg = await getConfig()
      return cfg && typeof cfg === 'object' ? cfg : {}
    }
    return {}
  }

  async function assertSyncEnabled() {
    const config = await readConfig()
    if (config.geminiWebEnabled !== true) {
      throw createCodedError(
        'GEMINI_WEB_DISABLED',
        'Gemini Web is disabled. Enable it in Settings → Engines & API.',
      )
    }
    if (config.geminiWebHistorySyncEnabled !== true) {
      throw createCodedError(
        'GEMINI_HISTORY_SYNC_DISABLED',
        'Gemini history synchronization is disabled in settings.',
      )
    }
    return config
  }

  async function assertSafetyLockClear() {
    const meta = await getGeminiWebConversationMeta(storage)
    if (meta?.safetyLock?.reason === 'rate_limited') {
      throw createCodedError(
        'GEMINI_HISTORY_RATE_LIMITED',
        'Gemini history synchronization is paused after HTTP 429; unlock it manually in Settings.',
        { status: 429 },
      )
    }
    return meta
  }

  async function recordRequest({ kind, automatic, reason, status = 200 }) {
    const at = isoNow()
    const nowMs = getNow()
    const cutoff = nowMs - 60 * 60 * 1000
    const hourlyCutoff = nowMs - 24 * 60 * 60 * 1000
    const hourKey = at.slice(0, 13)

    return updateGeminiWebConversationMeta((meta) => {
      const stats = meta.requestStats || {}
      const recent = Array.isArray(stats.recent) ? stats.recent : []
      const hourly = Object.fromEntries(
        Object.entries(stats.hourly || {}).filter(
          ([key]) => Date.parse(`${key}:00:00.000Z`) >= hourlyCutoff,
        ),
      )
      hourly[hourKey] = (Number(hourly[hourKey]) || 0) + 1
      return {
        ...meta,
        requestStats: {
          total: (Number(stats.total) || 0) + 1,
          automatic: (Number(stats.automatic) || 0) + (automatic ? 1 : 0),
          manual: (Number(stats.manual) || 0) + (automatic ? 0 : 1),
          list: (Number(stats.list) || 0) + (kind === 'list' ? 1 : 0),
          detail: (Number(stats.detail) || 0) + (kind === 'detail' ? 1 : 0),
          rateLimited: (Number(stats.rateLimited) || 0) + (status === 429 ? 1 : 0),
          lastRequestAt: at,
          hourly,
          recent: [...recent, { at, kind, automatic, reason, status }]
            .filter((entry) => Date.parse(entry?.at || '') >= cutoff)
            .slice(-100),
        },
      }
    }, storage)
  }

  async function latchRateLimitSafetyLock(error, { target = 'sync', reason = 'unknown' } = {}) {
    const triggeredAt = isoNow()
    const message = error?.message || 'HTTP 429: Gemini history synchronization was stopped'
    const currentMeta = await getGeminiWebConversationMeta(storage)
    const alreadyLatched = currentMeta?.safetyLock?.reason === 'rate_limited'
    if (!alreadyLatched) {
      await recordRequest({
        kind: target === 'hydrate' ? 'detail' : 'list',
        automatic: false,
        reason,
        status: 429,
      })
    }
    const meta = await updateGeminiWebConversationMeta(
      (current) => ({
        ...current,
        lastSyncError: target === 'sync' ? message : current.lastSyncError,
        lastHydrateError: target === 'hydrate' ? message : current.lastHydrateError,
        safetyLock: current.safetyLock?.reason === 'rate_limited'
          ? current.safetyLock
          : {
              reason: 'rate_limited',
              triggeredAt,
              status: 429,
              message,
              target,
            },
        ...(target === 'sync'
          ? {
              syncState: {
                ...(current.syncState || {}),
                status: 'rate_limited',
                lastError: message,
                stoppedAt: triggeredAt,
                updatedAt: triggeredAt,
              },
            }
          : {
              hydrateState: {
                ...(current.hydrateState || {}),
                status: 'rate_limited',
                lastError: message,
                stoppedAt: triggeredAt,
                updatedAt: triggeredAt,
              },
            }),
      }),
      storage,
    )
    await Promise.resolve(browser?.alarms?.clear?.(GEMINI_WEB_HISTORY_SYNC_ALARM)).catch(() => {})
    return meta
  }

  async function waitForRequestSlot(rpm, { shouldAbort } = {}) {
    const checkGuards = async () => {
      if (typeof shouldAbort === 'function' && (await shouldAbort())) {
        throw createAbortError()
      }
      await assertSafetyLockClear()
    }

    await checkGuards()
    const normalizedRpm = normalizeGeminiHistorySyncRpm(rpm || GEMINI_WEB_HISTORY_SYNC_DEFAULT_RPM)
    const meta = await getGeminiWebConversationMeta(storage)
    const planned = planGeminiHistoryRequestSlot(meta?.historyRequestSchedule, normalizedRpm, {
      now: getNow(),
      random: getRandom,
    })
    const storedNextAt = Date.parse(meta?.nextHistoryRequestAt || '')
    const nextAt = Math.max(planned.fireAt, Number.isFinite(storedNextAt) ? storedNextAt : 0)

    let remaining = Math.max(0, nextAt - getNow())
    while (remaining > 0) {
      const slice = Math.min(remaining, WAIT_SLICE_MS)
      const before = getNow()
      await sleep(slice)
      const elapsed = Math.max(0, getNow() - before)
      remaining = Math.max(0, remaining - Math.max(slice, elapsed))
      await checkGuards()
    }

    await checkGuards()
    const slotBaseMs = Math.max(getNow(), nextAt)
    const following = planGeminiHistoryRequestSlot(planned.schedule, normalizedRpm, {
      now: slotBaseMs,
      random: getRandom,
    })
    await updateGeminiWebConversationMeta(
      (current) => ({
        ...current,
        nextHistoryRequestAt: new Date(following.fireAt).toISOString(),
        historyRequestSchedule: planned.schedule,
      }),
      storage,
    )
  }

  async function isSyncCancelled() {
    if (syncCancelRequested) return true
    const meta = await getGeminiWebConversationMeta(storage)
    return meta?.syncState?.status === 'pause_requested'
  }

  async function isHydrateCancelled() {
    if (hydrateCancelRequested) return true
    const meta = await getGeminiWebConversationMeta(storage)
    return meta?.hydrateState?.status === 'pause_requested'
  }

  async function runConversationListSync(
    {
      mode = 'full',
      resume = false,
      automatic = false,
      trigger = '',
      onlyWhenIdle = false,
      reason = 'manual',
      maxPages = DEFAULT_MAX_SYNC_PAGES,
      maxIncrementalItems = DEFAULT_MAX_INCREMENTAL_ITEMS,
    } = {},
    { allowDuringHydrate = false } = {},
  ) {
    const isAutomaticOrIdleOnly =
      automatic === true || trigger === 'alarm' || reason === 'scheduled' || onlyWhenIdle === true

    const checkHydrateConflict = async () => {
      if (allowDuringHydrate || (!activeHydrateJob && !activeHydrateRetry)) return null
      if (isAutomaticOrIdleOnly) {
        const meta = await getGeminiWebConversationMeta(storage)
        return { ok: true, skipped: true, reason: 'busy', meta }
      }
      throw createCodedError(
        'GEMINI_HISTORY_OPERATION_BUSY',
        'Another Gemini history sync or hydration task is already running.',
      )
    }

    const earlyConflict = await checkHydrateConflict()
    if (earlyConflict) return earlyConflict
    if (activeListSync) return activeListSync

    await reconcileHydrateState()

    const postReconcileConflict = await checkHydrateConflict()
    if (postReconcileConflict) return postReconcileConflict
    if (activeListSync) return activeListSync

    const normalizedMode = mode === 'incremental' ? 'incremental' : 'full'
    const safeMaxPages = clampInt(maxPages, DEFAULT_MAX_SYNC_PAGES, 1, 500)
    const safeMaxIncremental = clampInt(maxIncrementalItems, DEFAULT_MAX_INCREMENTAL_ITEMS, 1, 2000)

    syncCancelRequested = false
    activeListSync = (async () => {
      const config = await assertSyncEnabled()
      const previousMeta = await assertSafetyLockClear()

      if (
        automatic === true &&
        config.geminiWebHistorySyncOnlyWhenIdle !== false &&
        isGeminiServiceBusy(geminiService)
      ) {
        return { ok: true, skipped: true, reason: 'busy', meta: previousMeta }
      }

      if (resume === true && previousMeta?.syncState?.status === 'pause_requested') {
        await updateGeminiWebConversationMeta(
          (meta) => ({
            ...meta,
            syncState: { ...(meta.syncState || {}), status: 'paused', updatedAt: isoNow() },
          }),
          storage,
        )
      }

      const rpm = normalizeGeminiHistorySyncRpm(config.geminiWebHistorySyncRpm)
      const prevSync = previousMeta?.syncState || {}
      const canResume =
        resume === true &&
        prevSync.mode === normalizedMode &&
        ['paused', 'failed', 'pause_requested'].includes(prevSync.status) &&
        typeof prevSync.nextCursor === 'string' &&
        prevSync.nextCursor.length > 0

      let cursor = canResume ? prevSync.nextCursor : null
      let pagesCompleted = canResume ? Number(prevSync.pagesCompleted) || 0 : 0
      let itemsFetched = canResume ? Number(prevSync.itemsFetched) || 0 : 0
      const startedAt = canResume && prevSync.startedAt ? prevSync.startedAt : isoNow()
      const newIds = new Set()
      const updatedIds = new Set()
      const seenCursors = new Set()
      let entries = await getGeminiWebConversationIndex(storage)
      let unpinnedPagesScanned = 0

      await updateGeminiWebConversationMeta(
        (meta) => ({
          ...meta,
          lastSyncError: null,
          syncState: {
            status: 'running',
            mode: normalizedMode,
            reason,
            automatic: automatic === true,
            nextCursor: cursor,
            pagesCompleted,
            itemsFetched,
            startedAt,
            updatedAt: isoNow(),
            lastError: null,
            pauseReason: null,
          },
        }),
        storage,
      )

      try {
        for (let pageIdx = 0; pageIdx < safeMaxPages; pageIdx += 1) {
          if (await isSyncCancelled()) {
            const pausedMeta = await updateGeminiWebConversationMeta(
              (meta) => ({
                ...meta,
                syncState: {
                  ...(meta.syncState || {}),
                  status: 'paused',
                  nextCursor: cursor,
                  pagesCompleted,
                  itemsFetched,
                  pauseReason: 'user_requested',
                  pausedAt: isoNow(),
                  updatedAt: isoNow(),
                },
              }),
              storage,
            )
            return {
              skipped: false,
              paused: true,
              index: entries,
              meta: pausedMeta,
              newIds: [...newIds],
              updatedIds: [...updatedIds],
              pagesCompleted,
              itemsFetched,
            }
          }

          if (
            automatic === true &&
            config.geminiWebHistorySyncOnlyWhenIdle !== false &&
            isGeminiServiceBusy(geminiService)
          ) {
            const busyMeta = await updateGeminiWebConversationMeta(
              (meta) => ({
                ...meta,
                syncState: {
                  ...(meta.syncState || {}),
                  status: 'paused',
                  nextCursor: cursor,
                  pagesCompleted,
                  itemsFetched,
                  pauseReason: 'busy',
                  pausedAt: isoNow(),
                  updatedAt: isoNow(),
                },
              }),
              storage,
            )
            return {
              skipped: true,
              paused: true,
              reason: 'busy',
              index: entries,
              meta: busyMeta,
              newIds: [...newIds],
              updatedIds: [...updatedIds],
              pagesCompleted,
              itemsFetched,
            }
          }

          await waitForRequestSlot(rpm, { shouldAbort: isSyncCancelled })

          const requestCursor = cursor
          if (requestCursor) seenCursors.add(requestCursor)

          const page = await geminiService.listConversations({
            ...(requestCursor ? { cursor: requestCursor } : {}),
            limit: DEFAULT_LIST_PAGE_LIMIT,
          })
          await recordRequest({
            kind: 'list',
            automatic: automatic === true,
            reason,
            status: 200,
          })

          const pageItems = Array.isArray(page?.items) ? page.items : []
          const syncedAt = isoNow()
          const merged = await upsertGeminiWebConversationIndex(pageItems, { syncedAt, storage })
          entries = merged.entries
          merged.newIds.forEach((id) => newIds.add(id))
          merged.updatedIds.forEach((id) => updatedIds.add(id))

          const pageChanged = merged.newIds.length > 0 || merged.updatedIds.length > 0
          const nextCursor = typeof page?.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null
          const wasUnpinnedPage = isUnpinnedListPage(requestCursor, nextCursor)

          pagesCompleted += 1
          itemsFetched += pageItems.length
          if (wasUnpinnedPage) unpinnedPagesScanned += 1

          if (nextCursor && (nextCursor === requestCursor || seenCursors.has(nextCursor))) {
            const pausedAt = isoNow()
            const cycleMessage = 'Gemini history pagination returned a repeated cursor.'
            const cycleMeta = await updateGeminiWebConversationMeta(
              (meta) => ({
                ...meta,
                lastSyncError: cycleMessage,
                syncState: {
                  ...(meta.syncState || {}),
                  status: 'paused',
                  nextCursor: null,
                  pagesCompleted,
                  itemsFetched,
                  pauseReason: 'cursor_cycle',
                  lastError: cycleMessage,
                  lastSuccessfulPageAt: syncedAt,
                  pausedAt,
                  updatedAt: pausedAt,
                },
              }),
              storage,
            )
            return {
              skipped: false,
              paused: true,
              reason: 'cursor_cycle',
              index: entries,
              meta: cycleMeta,
              newIds: [...newIds],
              updatedIds: [...updatedIds],
              pagesCompleted,
              itemsFetched,
            }
          }

          cursor = nextCursor

          await updateGeminiWebConversationMeta(
            (meta) => ({
              ...meta,
              syncState: {
                ...(meta.syncState || {}),
                status: meta?.syncState?.status === 'pause_requested' ? 'pause_requested' : 'running',
                nextCursor: cursor,
                pagesCompleted,
                itemsFetched,
                lastSuccessfulPageAt: syncedAt,
                updatedAt: syncedAt,
              },
            }),
            storage,
          )

          if (await isSyncCancelled()) {
            const pausedMeta = await updateGeminiWebConversationMeta(
              (meta) => ({
                ...meta,
                syncState: {
                  ...(meta.syncState || {}),
                  status: 'paused',
                  nextCursor: cursor,
                  pagesCompleted,
                  itemsFetched,
                  pauseReason: 'user_requested',
                  pausedAt: isoNow(),
                  updatedAt: isoNow(),
                },
              }),
              storage,
            )
            return {
              skipped: false,
              paused: true,
              index: entries,
              meta: pausedMeta,
              newIds: [...newIds],
              updatedIds: [...updatedIds],
              pagesCompleted,
              itemsFetched,
            }
          }

          if (!cursor) break
          if (normalizedMode === 'incremental') {
            if (wasUnpinnedPage && unpinnedPagesScanned >= 1 && !pageChanged) break
            if (unpinnedPagesScanned >= 1 && itemsFetched >= safeMaxIncremental) break
          }
        }

        if (normalizedMode === 'full' && cursor !== null) {
          const pausedAt = isoNow()
          const maxPagesMeta = await updateGeminiWebConversationMeta(
            (meta) => ({
              ...meta,
              lastSyncItemCount: Object.keys(entries).length,
              lastSyncError: null,
              syncState: {
                ...(meta.syncState || {}),
                status: 'paused',
                nextCursor: cursor,
                pagesCompleted,
                itemsFetched,
                pauseReason: 'max_pages',
                pausedAt,
                updatedAt: pausedAt,
                lastError: null,
              },
            }),
            storage,
          )
          return {
            skipped: false,
            paused: true,
            reason: 'max_pages',
            index: entries,
            meta: maxPagesMeta,
            newIds: [...newIds],
            updatedIds: [...updatedIds],
            pagesCompleted,
            itemsFetched,
          }
        }

        const changed = newIds.size > 0 || updatedIds.size > 0
        const completedAt = isoNow()
        const nextMeta = await updateGeminiWebConversationMeta(
          (meta) => ({
            ...meta,
            ...(normalizedMode === 'full'
              ? {
                  lastSyncAt: completedAt,
                  lastSyncItemCount: Object.keys(entries).length,
                }
              : {
                  lastIncrementalSyncAt: completedAt,
                  lastSyncItemCount: Object.keys(entries).length,
                  adaptiveSyncIntervalHours: getNextAdaptiveSyncIntervalHours(
                    meta.adaptiveSyncIntervalHours,
                    changed,
                  ),
                }),
            lastSyncError: null,
            syncState: {
              ...(meta.syncState || {}),
              status: 'complete',
              nextCursor: null,
              pagesCompleted,
              itemsFetched,
              completedAt,
              updatedAt: completedAt,
              lastError: null,
              pauseReason: null,
            },
          }),
          storage,
        )

        return {
          skipped: false,
          paused: false,
          index: entries,
          meta: nextMeta,
          newIds: [...newIds],
          updatedIds: [...updatedIds],
          pagesCompleted,
          itemsFetched,
        }
      } catch (error) {
        if (error?.name === 'AbortError') {
          const pausedMeta = await updateGeminiWebConversationMeta(
            (meta) => ({
              ...meta,
              syncState: {
                ...(meta.syncState || {}),
                status: 'paused',
                nextCursor: cursor,
                pagesCompleted,
                itemsFetched,
                pauseReason: 'user_requested',
                pausedAt: isoNow(),
                updatedAt: isoNow(),
              },
            }),
            storage,
          )
          return {
            skipped: false,
            paused: true,
            index: entries,
            meta: pausedMeta,
            newIds: [...newIds],
            updatedIds: [...updatedIds],
            pagesCompleted,
            itemsFetched,
          }
        }

        if (isGeminiRateLimitError(error)) {
          await latchRateLimitSafetyLock(error, { target: 'sync', reason })
          throw createCodedError(
            'GEMINI_HISTORY_RATE_LIMITED',
            error.message || 'HTTP 429: Gemini history synchronization was stopped',
            { status: 429, cause: error },
          )
        }

        if (isGeminiBusyError(error)) {
          const busyMeta = await updateGeminiWebConversationMeta(
            (meta) => ({
              ...meta,
              syncState: {
                ...(meta.syncState || {}),
                status: 'paused',
                nextCursor: cursor,
                pagesCompleted,
                itemsFetched,
                pauseReason: 'busy',
                lastError: error.message,
                pausedAt: isoNow(),
                updatedAt: isoNow(),
              },
            }),
            storage,
          )
          if (automatic === true) {
            return { skipped: true, paused: true, reason: 'busy', meta: busyMeta }
          }
          throw error
        }

        if (isGeminiAccountPauseError(error)) {
          // Account pause / sign-in required pauses sync cleanly WITHOUT latching 429 safetyLock.
          await updateGeminiWebConversationMeta(
            (meta) => ({
              ...meta,
              lastSyncError: error.message || String(error),
              syncState: {
                ...(meta.syncState || {}),
                status: 'paused',
                nextCursor: cursor,
                pagesCompleted,
                itemsFetched,
                pauseReason: 'account_paused',
                lastError: error.message || String(error),
                pausedAt: isoNow(),
                updatedAt: isoNow(),
              },
            }),
            storage,
          )
          throw error
        }

        await updateGeminiWebConversationMeta(
          (meta) => ({
            ...meta,
            lastSyncError: error?.message || String(error),
            syncState: {
              ...(meta.syncState || {}),
              status: 'failed',
              nextCursor: cursor,
              pagesCompleted,
              itemsFetched,
              lastError: error?.message || String(error),
              failedAt: isoNow(),
              updatedAt: isoNow(),
            },
          }),
          storage,
        )
        throw error
      }
    })()

    try {
      return await activeListSync
    } finally {
      syncCancelRequested = false
      activeListSync = null
    }
  }

  function syncConversationList(options = {}) {
    return runConversationListSync(options, { allowDuringHydrate: false })
  }

  async function stopConversationSync() {
    if (!activeListSync) {
      syncCancelRequested = false
      return reconcileHydrateState()
    }
    syncCancelRequested = true
    const stoppedAt = isoNow()
    return updateGeminiWebConversationMeta(
      (meta) => ({
        ...meta,
        syncState: {
          ...(meta.syncState || {}),
          status: ['running', 'pause_requested'].includes(meta?.syncState?.status)
            ? 'pause_requested'
            : 'paused',
          pauseRequestedAt: stoppedAt,
          updatedAt: stoppedAt,
        },
      }),
      storage,
    )
  }

  async function unlockConversationSync() {
    const unlockedAt = isoNow()
    const nextMeta = await updateGeminiWebConversationMeta(
      (meta) => ({
        ...meta,
        safetyLock: null,
        lastSyncError: null,
        lastHydrateError: null,
        nextHistoryRequestAt: null,
        historyRequestSchedule: null,
        syncState:
          meta?.syncState?.status === 'rate_limited'
            ? {
                ...(meta.syncState || {}),
                status: 'paused',
                lastError: null,
                unlockedAt,
                updatedAt: unlockedAt,
              }
            : meta.syncState,
        hydrateState:
          meta?.hydrateState?.status === 'rate_limited'
            ? {
                ...(meta.hydrateState || {}),
                status: 'paused',
                lastError: null,
                unlockedAt,
                updatedAt: unlockedAt,
              }
            : meta.hydrateState,
      }),
      storage,
    )
    return nextMeta
  }

  async function fetchAllConversationPages(
    conversationId,
    { maxPages = DEFAULT_MAX_PAGES_PER_CONVERSATION, pace = false, rpm, shouldAbort, reason } = {},
  ) {
    const safeMaxPages = clampInt(maxPages, DEFAULT_MAX_PAGES_PER_CONVERSATION, 1, 500)
    const pages = []
    const seenCursors = new Set()
    let cursor = null
    let truncatedReason = null
    let serverHead = null
    let responseId = null
    let headCompleted = false

    for (let pageIdx = 0; pageIdx < safeMaxPages; pageIdx += 1) {
      if (pace) {
        await waitForRequestSlot(rpm, { shouldAbort })
      } else if (typeof shouldAbort === 'function' && (await shouldAbort())) {
        throw createAbortError()
      }

      const requestCursor = cursor
      if (requestCursor) seenCursors.add(requestCursor)

      const detail = await geminiService.readConversation({
        conversationId,
        limit: DEFAULT_HYDRATE_PAGE_LIMIT,
        ...(requestCursor ? { cursor: requestCursor, verifyHeadOnPaginated: false } : {}),
      })
      if (pace) {
        await recordRequest({ kind: 'detail', automatic: false, reason: reason || 'hydrate', status: 200 })
      }

      pages.push(detail)
      if (pageIdx === 0) {
        serverHead = detail?.serverHead || null
        responseId = detail?.responseId || null
        headCompleted = detail?.headCompleted === true
      }

      const nextCursor =
        typeof detail?.nextCursor === 'string' && detail.nextCursor ? detail.nextCursor : null
      if (!nextCursor) {
        cursor = null
        break
      }
      if (nextCursor === requestCursor || seenCursors.has(nextCursor)) {
        cursor = nextCursor
        truncatedReason = 'cursor_cycle'
        break
      }
      cursor = nextCursor
    }

    if (!truncatedReason && cursor) {
      truncatedReason = 'max_pages'
    }
    const messages = mergeGeminiConversationMessages(pages)
    const completeness = cursor || truncatedReason ? 'partial' : 'complete'
    return {
      conversationId,
      messages,
      completeness,
      ...(truncatedReason ? { truncatedReason } : {}),
      nextCursor: cursor,
      serverHead,
      responseId,
      headCompleted,
      pagesLoaded: pages.length,
    }
  }

  async function hydrateOneConversationWithRetries(
    conversationId,
    { retryCount = 1, maxPagesPerConversation = DEFAULT_MAX_PAGES_PER_CONVERSATION, rpm, indexEntry } = {},
  ) {
    const attempts = Math.max(1, clampInt(retryCount, 1, 0, 5) + 1)
    let lastError = null

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (await isHydrateCancelled()) throw createAbortError()
      try {
        const loaded = await fetchAllConversationPages(conversationId, {
          maxPages: maxPagesPerConversation,
          pace: true,
          rpm,
          shouldAbort: isHydrateCancelled,
          reason: 'hydrate',
        })
        const hydratedAt = isoNow()
        const saved = await saveGeminiWebConversationSnapshot(
          {
            ...loaded,
            title: indexEntry?.title || '',
            pinned: indexEntry?.pinned === true,
            updatedAt: indexEntry?.updatedAt || hydratedAt,
            source: 'hydrate',
            lastHydratedAt: hydratedAt,
            cachedAt: hydratedAt,
          },
          { storage, hydratedAt },
        )
        return { ok: true, attempts: attempt + 1, snapshot: saved }
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        if (isGeminiRateLimitError(error)) throw error
        if (isGeminiAccountPauseError(error) || isGeminiBusyError(error)) throw error
        lastError = error
        if (await isHydrateCancelled()) throw createAbortError()
      }
    }

    return { ok: false, attempts, error: lastError }
  }

  async function persistHydrateState(partial, extras = {}) {
    const updatedAt = isoNow()
    return updateGeminiWebConversationMeta((meta) => {
      const current = meta.hydrateState || {}
      const nextStatus = Object.prototype.hasOwnProperty.call(partial, 'status')
        ? partial.status
        : current.status
      const status =
        current.status === 'pause_requested' && nextStatus === 'running'
          ? 'pause_requested'
          : nextStatus
      return {
        ...meta,
        lastHydrateError:
          extras.lastHydrateError === undefined ? meta.lastHydrateError : extras.lastHydrateError,
        hydrateFailures:
          extras.hydrateFailures === undefined ? meta.hydrateFailures : extras.hydrateFailures,
        hydrateState: {
          ...current,
          ...partial,
          status,
          updatedAt,
        },
      }
    }, storage)
  }

  async function hydrateConversations({
    limit = 0,
    order,
    retryCount = 1,
    refreshListFirst = false,
    resume = false,
    maxPagesPerConversation = DEFAULT_MAX_PAGES_PER_CONVERSATION,
    includePartial = true,
  } = {}) {
    if (activeHydrateJob) return activeHydrateJob
    if (activeListSync) {
      throw createCodedError(
        'GEMINI_HISTORY_OPERATION_BUSY',
        'Another Gemini history sync or hydration task is already running.',
      )
    }
    if (activeHydrateRetry) {
      throw createCodedError(
        'GEMINI_HISTORY_HYDRATE_BUSY',
        'A Gemini conversation hydration job is already running.',
      )
    }

    await reconcileHydrateState()
    if (activeHydrateJob) return activeHydrateJob
    if (activeListSync) {
      throw createCodedError(
        'GEMINI_HISTORY_OPERATION_BUSY',
        'Another Gemini history sync or hydration task is already running.',
      )
    }
    if (activeHydrateRetry) {
      throw createCodedError(
        'GEMINI_HISTORY_HYDRATE_BUSY',
        'A Gemini conversation hydration job is already running.',
      )
    }
    hydrateCancelRequested = false

    activeHydrateJob = (async () => {
      const config = await assertSyncEnabled()
      const previousMeta = await assertSafetyLockClear()

      const prevHydrate = previousMeta?.hydrateState || {}
      if (resume !== true && prevHydrate.status === 'circuit_open') {
        throw createCodedError(
          'GEMINI_HISTORY_HYDRATE_CIRCUIT_OPEN',
          'Gemini body hydration paused after repeated failures. Resume or reset the circuit first.',
        )
      }

      const resolvedOrder = order || config.geminiWebHistoryHydrateOrder || 'updated'
      const rpm = normalizeGeminiHistorySyncRpm(config.geminiWebHistorySyncRpm)
      const safeLimit = clampInt(limit, 0, 0, 100_000)
      const safeRetryCount = clampInt(retryCount, 1, 0, 5)
      const safeMaxPages = clampInt(
        maxPagesPerConversation,
        DEFAULT_MAX_PAGES_PER_CONVERSATION,
        1,
        500,
      )

      try {
        if (refreshListFirst === true && resume !== true) {
          await persistHydrateState({ status: 'running', phase: 'list_refresh', lastError: null })
          const existingIndex = await getGeminiWebConversationIndex(storage)
          const refreshMode = Object.keys(existingIndex).length === 0 ? 'full' : 'incremental'
          const refreshResult = await runConversationListSync(
            {
              mode: refreshMode,
              automatic: false,
              reason: 'hydrate_refresh_list',
            },
            { allowDuringHydrate: true },
          )
          if (refreshResult?.paused || (await isHydrateCancelled())) {
            throw createAbortError()
          }
        }

        if (await isHydrateCancelled()) throw createAbortError()

        const index = await getGeminiWebConversationIndex(storage)
        const latestMeta = await getGeminiWebConversationMeta(storage)
        const latestHydrate = latestMeta?.hydrateState || {}
        let failures = normalizeFailures(latestMeta?.hydrateFailures)

        const canRestore =
          resume === true &&
          ['paused', 'failed', 'circuit_open', 'pause_requested'].includes(latestHydrate.status) &&
          Array.isArray(latestHydrate.candidateIds) &&
          latestHydrate.candidateIds.length > 0

        const startedAt =
          canRestore && latestHydrate.startedAt ? latestHydrate.startedAt : isoNow()
        const progress = canRestore
          ? {
              candidateIds: [...latestHydrate.candidateIds],
              nextIndex: Number(latestHydrate.nextIndex) || 0,
              fetchedCount: Number(latestHydrate.fetchedCount) || 0,
              hydrated: Number(latestHydrate.hydrated) || 0,
              skippedFresh: Number(latestHydrate.skippedFresh) || 0,
              failed: Number(latestHydrate.failed) || 0,
              consecutiveFailures: 0,
            }
          : {
              candidateIds: selectGeminiHydrateCandidates(index, {
                order: resolvedOrder,
                limit: safeLimit,
                failedIds: failures,
                includePartial,
              }).map((entry) => entry.id),
              nextIndex: 0,
              fetchedCount: 0,
              hydrated: 0,
              skippedFresh: 0,
              failed: 0,
              consecutiveFailures: 0,
            }

        await persistHydrateState(
          {
            status: 'running',
            phase: 'hydrate',
            order: resolvedOrder,
            limit: safeLimit,
            candidateIds: progress.candidateIds,
            nextIndex: progress.nextIndex,
            fetchedCount: progress.fetchedCount,
            hydrated: progress.hydrated,
            skippedFresh: progress.skippedFresh,
            failed: progress.failed,
            consecutiveFailures: progress.consecutiveFailures,
            currentConversationId: null,
            lastError: null,
            pauseReason: null,
            startedAt,
            completedAt: null,
          },
          { lastHydrateError: null, hydrateFailures: failures },
        )

        while (progress.nextIndex < progress.candidateIds.length) {
          if (await isHydrateCancelled()) throw createAbortError()
          if (safeLimit > 0 && progress.fetchedCount >= safeLimit) break

          const conversationId = progress.candidateIds[progress.nextIndex]
          const indexEntry = index[conversationId] || { id: conversationId }

          if (
            index[conversationId] &&
            !isGeminiIndexEntryHydrateNeeded(indexEntry, { includePartial })
          ) {
            progress.skippedFresh += 1
            progress.nextIndex += 1
            await persistHydrateState({
              status: 'running',
              phase: 'hydrate',
              currentConversationId: conversationId,
              nextIndex: progress.nextIndex,
              skippedFresh: progress.skippedFresh,
            })
            continue
          }

          await persistHydrateState({
            status: 'running',
            phase: 'hydrate',
            currentConversationId: conversationId,
          })

          const result = await hydrateOneConversationWithRetries(conversationId, {
            retryCount: safeRetryCount,
            maxPagesPerConversation: safeMaxPages,
            rpm,
            indexEntry,
          })

          progress.fetchedCount += 1
          if (result.ok) {
            progress.hydrated += 1
            progress.consecutiveFailures = 0
            delete failures[conversationId]
          } else {
            progress.failed += 1
            progress.consecutiveFailures += 1
            failures = {
              ...failures,
              [conversationId]: {
                conversationId,
                title: typeof indexEntry.title === 'string' ? indexEntry.title : '',
                error: result.error?.message || String(result.error || 'unknown error'),
                code:
                  result.error?.nativeCode ||
                  result.error?.details?.nativeCode ||
                  result.error?.code ||
                  null,
                status: result.error?.status || null,
                attempts: result.attempts,
                skipped: true,
                failedAt: isoNow(),
              },
            }
          }

          progress.nextIndex += 1
          const nextMeta = await persistHydrateState(
            {
              status: 'running',
              phase: 'hydrate',
              currentConversationId: conversationId,
              nextIndex: progress.nextIndex,
              fetchedCount: progress.fetchedCount,
              hydrated: progress.hydrated,
              failed: progress.failed,
              consecutiveFailures: progress.consecutiveFailures,
            },
            {
              hydrateFailures: failures,
              lastHydrateError: result.ok ? null : result.error?.message || String(result.error),
            },
          )

          if (hydrateCancelRequested || nextMeta?.hydrateState?.status === 'pause_requested') {
            throw createAbortError()
          }

          if (
            !result.ok &&
            progress.consecutiveFailures >= GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD
          ) {
            const circuitMessage =
              result.error?.message ||
              `Paused after ${GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD} consecutive hydration failures`
            return await persistHydrateState(
              {
                status: 'circuit_open',
                currentConversationId: null,
                lastError: circuitMessage,
                pausedAt: isoNow(),
              },
              { hydrateFailures: failures, lastHydrateError: circuitMessage },
            )
          }
        }

        return await persistHydrateState(
          {
            status: 'complete',
            currentConversationId: null,
            nextIndex: progress.nextIndex,
            fetchedCount: progress.fetchedCount,
            hydrated: progress.hydrated,
            failed: progress.failed,
            consecutiveFailures: progress.consecutiveFailures,
            completedAt: isoNow(),
            lastError: null,
            pauseReason: null,
          },
          { lastHydrateError: null, hydrateFailures: failures },
        )
      } catch (error) {
        if (error?.name === 'AbortError') {
          return await persistHydrateState({
            status: 'paused',
            currentConversationId: null,
            pauseReason: 'user_requested',
            pausedAt: isoNow(),
            lastError: null,
          })
        }

        if (isGeminiRateLimitError(error)) {
          await latchRateLimitSafetyLock(error, { target: 'hydrate', reason: 'hydrate' })
          throw createCodedError(
            'GEMINI_HISTORY_RATE_LIMITED',
            error.message || 'HTTP 429: Gemini history hydration was stopped',
            { status: 429, cause: error },
          )
        }

        if (isGeminiAccountPauseError(error) || isGeminiBusyError(error)) {
          // Account pause / sign-in required or busy pauses cleanly WITHOUT latching 429 lock.
          const pauseReason = isGeminiBusyError(error) ? 'busy' : 'account_paused'
          await persistHydrateState(
            {
              status: 'paused',
              currentConversationId: null,
              pauseReason,
              lastError: error.message || String(error),
              pausedAt: isoNow(),
            },
            { lastHydrateError: error.message || String(error) },
          )
          throw error
        }

        await persistHydrateState(
          {
            status: 'failed',
            currentConversationId: null,
            lastError: error?.message || String(error),
          },
          { lastHydrateError: error?.message || String(error) },
        )
        throw error
      }
    })()

    try {
      return await activeHydrateJob
    } finally {
      hydrateCancelRequested = false
      activeHydrateJob = null
    }
  }

  async function stopConversationHydrate() {
    if (!activeHydrateJob) {
      hydrateCancelRequested = false
      return reconcileHydrateState()
    }
    hydrateCancelRequested = true
    const current = await getGeminiWebConversationMeta(storage)
    if (current?.hydrateState?.phase === 'list_refresh' && activeListSync) {
      await stopConversationSync()
    }
    const stoppedAt = isoNow()
    return updateGeminiWebConversationMeta(
      (meta) => ({
        ...meta,
        hydrateState: {
          ...(meta.hydrateState || {}),
          status: ['running', 'pause_requested'].includes(meta?.hydrateState?.status)
            ? 'pause_requested'
            : 'paused',
          pauseRequestedAt: stoppedAt,
          updatedAt: stoppedAt,
        },
      }),
      storage,
    )
  }

  async function retryHydrateFailure(conversationId) {
    const id = typeof conversationId === 'string' ? conversationId.trim() : ''
    if (!id) throw new Error('conversationId is required')
    if (activeListSync) {
      throw createCodedError(
        'GEMINI_HISTORY_OPERATION_BUSY',
        'Another Gemini history sync or hydration task is already running.',
      )
    }
    if (activeHydrateJob || activeHydrateRetry) {
      throw createCodedError(
        'GEMINI_HISTORY_HYDRATE_BUSY',
        'A Gemini conversation hydration job is already running.',
      )
    }

    await reconcileHydrateState()
    if (activeListSync) {
      throw createCodedError(
        'GEMINI_HISTORY_OPERATION_BUSY',
        'Another Gemini history sync or hydration task is already running.',
      )
    }
    if (activeHydrateJob || activeHydrateRetry) {
      throw createCodedError(
        'GEMINI_HISTORY_HYDRATE_BUSY',
        'A Gemini conversation hydration job is already running.',
      )
    }
    activeHydrateRetry = (async () => {
      const config = await assertSyncEnabled()
      await assertSafetyLockClear()
      const rpm = normalizeGeminiHistorySyncRpm(config.geminiWebHistorySyncRpm)
      const previousMeta = await getGeminiWebConversationMeta(storage)
      const index = await getGeminiWebConversationIndex(storage)
      const indexEntry = index[id] || { id }

      try {
        const result = await hydrateOneConversationWithRetries(id, {
          retryCount: 1,
          rpm,
          indexEntry,
        })
        const failures = normalizeFailures(previousMeta.hydrateFailures)
        if (result.ok) {
          delete failures[id]
        } else {
          failures[id] = {
            conversationId: id,
            title: typeof indexEntry.title === 'string' ? indexEntry.title : '',
            error: result.error?.message || String(result.error || 'unknown error'),
            code:
              result.error?.nativeCode ||
              result.error?.details?.nativeCode ||
              result.error?.code ||
              null,
            status: result.error?.status || null,
            attempts: result.attempts,
            skipped: true,
            failedAt: isoNow(),
          }
        }
        return await updateGeminiWebConversationMeta(
          (meta) => ({
            ...meta,
            hydrateFailures: failures,
            lastHydrateError: result.ok ? null : result.error?.message || String(result.error),
            hydrateState: {
              ...(meta.hydrateState || {}),
              currentConversationId: null,
              updatedAt: isoNow(),
            },
          }),
          storage,
        )
      } catch (error) {
        if (isGeminiRateLimitError(error)) {
          await latchRateLimitSafetyLock(error, { target: 'hydrate', reason: 'hydrate_retry' })
          throw createCodedError(
            'GEMINI_HISTORY_RATE_LIMITED',
            error.message || 'HTTP 429: Gemini history hydration was stopped',
            { status: 429, cause: error },
          )
        }
        throw error
      }
    })()

    try {
      return await activeHydrateRetry
    } finally {
      activeHydrateRetry = null
    }
  }

  async function clearHydrateFailures() {
    if (activeHydrateJob || activeHydrateRetry) {
      throw createCodedError(
        'GEMINI_HISTORY_HYDRATE_BUSY',
        'A Gemini conversation hydration job is already running.',
      )
    }
    await reconcileHydrateState()
    const clearedAt = isoNow()
    return updateGeminiWebConversationMeta(
      (meta) => ({
        ...meta,
        hydrateFailures: {},
        lastHydrateError: null,
        hydrateState: {
          ...(meta.hydrateState || {}),
          failed: 0,
          lastError: null,
          updatedAt: clearedAt,
        },
      }),
      storage,
    )
  }

  async function resetHydrateCircuit() {
    await reconcileHydrateState()
    const resetAt = isoNow()
    return updateGeminiWebConversationMeta((meta) => {
      if (meta?.hydrateState?.status !== 'circuit_open') return meta
      return {
        ...meta,
        lastHydrateError: null,
        hydrateState: {
          ...(meta.hydrateState || {}),
          status: 'paused',
          consecutiveFailures: 0,
          lastError: null,
          updatedAt: resetAt,
        },
      }
    }, storage)
  }

  async function reconcileHydrateState() {
    const pausedAt = isoNow()
    return updateGeminiWebConversationMeta((meta) => {
      let changed = false
      const next = { ...meta }
      if (
        !activeListSync &&
        ['running', 'pause_requested'].includes(meta?.syncState?.status)
      ) {
        changed = true
        next.syncState = {
          ...(meta.syncState || {}),
          status: 'paused',
          pausedAt,
          updatedAt: pausedAt,
        }
      }
      if (
        !activeHydrateJob &&
        ['running', 'pause_requested'].includes(meta?.hydrateState?.status)
      ) {
        changed = true
        next.hydrateState = {
          ...(meta.hydrateState || {}),
          status: 'paused',
          pausedAt,
          updatedAt: pausedAt,
        }
      }
      return changed ? next : meta
    }, storage)
  }

  async function readConversationForExport(
    reference,
    { cachedOnly = false, refresh = false, maxPages = DEFAULT_MAX_PAGES_PER_CONVERSATION } = {},
  ) {
    const conversationId = parseGeminiConversationReference(reference)
    const [index, cached] = await Promise.all([
      getGeminiWebConversationIndex(storage),
      getGeminiWebConversationSnapshot(conversationId, storage),
    ])
    const indexEntry = index[conversationId] || null

    const enrichWithIndex = (snapshot) => {
      if (!snapshot) return null
      return {
        ...snapshot,
        title: indexEntry?.title || snapshot.title || '',
        pinned:
          indexEntry && typeof indexEntry.pinned === 'boolean'
            ? indexEntry.pinned
            : snapshot.pinned === true,
      }
    }

    if (cachedOnly === true) {
      return enrichWithIndex(cached)
    }

    const indexUpdatedAt = toGeminiSortableTimestamp(indexEntry?.updatedAt)
    const cachedUpdatedAt = toGeminiSortableTimestamp(
      cached?.updatedAt || cached?.lastHydratedAt,
    )
    const isFreshAndComplete =
      !refresh &&
      cached &&
      cached.completeness === 'complete' &&
      !(indexUpdatedAt > 0 && cachedUpdatedAt > 0 && indexUpdatedAt > cachedUpdatedAt)

    if (isFreshAndComplete) {
      return enrichWithIndex(cached)
    }

    await assertSafetyLockClear()

    try {
      const loaded = await fetchAllConversationPages(conversationId, {
        maxPages,
        pace: false,
        reason: 'export_read',
      })
      const hydratedAt = isoNow()
      const saved = await saveGeminiWebConversationSnapshot(
        {
          ...loaded,
          title: indexEntry?.title || cached?.title || '',
          pinned:
            indexEntry && typeof indexEntry.pinned === 'boolean'
              ? indexEntry.pinned
              : cached?.pinned === true,
          updatedAt: indexEntry?.updatedAt || cached?.updatedAt || hydratedAt,
          source: 'export-read',
          lastHydratedAt: hydratedAt,
          cachedAt: hydratedAt,
        },
        { storage, hydratedAt },
      )
      return {
        ...enrichWithIndex(saved),
        ...(loaded.truncatedReason ? { truncatedReason: loaded.truncatedReason } : {}),
      }
    } catch (error) {
      if (isGeminiRateLimitError(error)) {
        await latchRateLimitSafetyLock(error, { target: 'hydrate', reason: 'export_read' })
        throw createCodedError(
          'GEMINI_HISTORY_RATE_LIMITED',
          error.message || 'HTTP 429: Gemini history read was rate limited',
          { status: 429, cause: error },
        )
      }
      throw error
    }
  }

  return {
    syncConversationList,
    stopConversationSync,
    unlockConversationSync,
    hydrateConversations,
    stopConversationHydrate,
    retryHydrateFailure,
    clearHydrateFailures,
    resetHydrateCircuit,
    reconcileHydrateState,
    readConversationForExport,
  }
}
