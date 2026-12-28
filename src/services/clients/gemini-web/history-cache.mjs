// Isolated local storage cache, index, snapshot normalization, and multi-page
// turn merger for Gemini Web history.

import { RuntimeMessage } from '../../../protocol/messages.mjs'

export const GEMINI_WEB_CONVERSATION_INDEX_KEY = 'geminiWebConversationIndex'
export const GEMINI_WEB_CONVERSATION_META_KEY = 'geminiWebConversationMeta'
export const GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX = 'geminiWebConversationSnapshot:'
export const GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD = 5

const indexWriteQueues = new WeakMap()
const metaWriteQueues = new WeakMap()

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeConversationId(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeOptionalString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

function normalizeNonNegativeInt(value, fallback = 0) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(0, Math.floor(parsed))
}

function normalizeCompleteness(value, fallback = null) {
  if (value === 'complete' || value === 'partial') return value
  return fallback
}

export function toGeminiSortableTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.abs(value) < 100_000_000_000 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return 0
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) {
      return Math.abs(numeric) < 100_000_000_000 ? numeric * 1000 : numeric
    }
    const parsed = Date.parse(trimmed)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function pickMaxTimestamp(...values) {
  let bestValue = null
  let bestScore = 0
  for (const value of values) {
    const score = toGeminiSortableTimestamp(value)
    if (score > bestScore) {
      bestScore = score
      bestValue = value
    }
  }
  return bestValue
}

function pickMinTimestamp(...values) {
  let bestValue = null
  let bestScore = Infinity
  for (const value of values) {
    const score = toGeminiSortableTimestamp(value)
    if (score > 0 && score < bestScore) {
      bestScore = score
      bestValue = value
    }
  }
  return bestValue
}

function pickNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

async function resolveStorage(storage) {
  if (storage) return storage
  const { default: Browser } = await import(/* webpackMode: "eager" */ 'webextension-polyfill')
  return Browser.storage.local
}

async function readStorageKey(storage, key) {
  const data = await storage.get([key])
  return isPlainObject(data) ? data[key] : undefined
}

function runSerialized(queueMap, storage, task) {
  const previous = queueMap.get(storage) || Promise.resolve()
  const run = previous
    .then(
      () => undefined,
      () => undefined,
    )
    .then(task)
  queueMap.set(
    storage,
    run.then(
      () => undefined,
      () => undefined,
    ),
  )
  return run
}

function enqueueGeminiIndexWrite(storage, task) {
  return runSerialized(indexWriteQueues, storage, task)
}

export function createDefaultGeminiConversationMeta() {
  return {
    lastSyncAt: null,
    lastIncrementalSyncAt: null,
    lastSyncError: null,
    lastSyncItemCount: 0,
    lastHydrateError: null,
    adaptiveSyncIntervalHours: 6,
    nextHistoryRequestAt: null,
    historyRequestSchedule: null,
    safetyLock: null,
    syncState: { status: 'idle' },
    hydrateState: { status: 'idle' },
    hydrateFailures: {},
    requestStats: {
      total: 0,
      automatic: 0,
      manual: 0,
      list: 0,
      detail: 0,
      rateLimited: 0,
      hourly: {},
      recent: [],
    },
  }
}

export function geminiSnapshotStorageKey(conversationId) {
  const id = normalizeConversationId(conversationId)
  if (!id) throw new Error('conversationId is required')
  return `${GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX}${id}`
}

export function normalizeGeminiConversationIndexEntry(entry = {}, existing = null) {
  const id = normalizeConversationId(entry?.id || entry?.conversationId || existing?.id)
  if (!id) return null

  const existingValid = isPlainObject(existing) ? existing : null
  const incomingHasTitle = typeof entry?.title === 'string' && entry.title.trim().length > 0
  const title = incomingHasTitle
    ? entry.title
    : pickNonEmptyString(existingValid?.title, entry?.title)

  const updatedAt =
    pickMaxTimestamp(entry?.updatedAt, existingValid?.updatedAt) ??
    entry?.updatedAt ??
    existingValid?.updatedAt ??
    null

  const hasSnapshot =
    typeof entry?.hasSnapshot === 'boolean'
      ? entry.hasSnapshot
      : existingValid?.hasSnapshot === true

  const completeness = normalizeCompleteness(
    entry?.completeness,
    normalizeCompleteness(existingValid?.completeness, null),
  )

  return {
    id,
    title,
    pinned:
      typeof entry?.pinned === 'boolean' ? entry.pinned : existingValid?.pinned === true,
    updatedAt,
    firstSeenAt:
      pickMinTimestamp(existingValid?.firstSeenAt, entry?.firstSeenAt) ??
      existingValid?.firstSeenAt ??
      entry?.firstSeenAt ??
      null,
    lastSeenAt:
      pickMaxTimestamp(entry?.lastSeenAt, existingValid?.lastSeenAt) ??
      entry?.lastSeenAt ??
      existingValid?.lastSeenAt ??
      null,
    hasSnapshot,
    completeness: hasSnapshot ? completeness || 'complete' : null,
    messageCount:
      entry?.messageCount !== undefined
        ? normalizeNonNegativeInt(entry.messageCount, 0)
        : normalizeNonNegativeInt(existingValid?.messageCount, 0),
    turnCount:
      entry?.turnCount !== undefined
        ? normalizeNonNegativeInt(entry.turnCount, 0)
        : normalizeNonNegativeInt(existingValid?.turnCount, 0),
    lastHydratedAt:
      pickMaxTimestamp(entry?.lastHydratedAt, existingValid?.lastHydratedAt) ??
      entry?.lastHydratedAt ??
      existingValid?.lastHydratedAt ??
      null,
    snapshotUpdatedAt:
      entry?.snapshotUpdatedAt !== undefined
        ? entry.snapshotUpdatedAt
        : existingValid?.snapshotUpdatedAt ?? null,
    serverHead:
      normalizeOptionalString(entry?.serverHead) ??
      normalizeOptionalString(existingValid?.serverHead) ??
      null,
    responseId:
      normalizeOptionalString(entry?.responseId) ??
      normalizeOptionalString(existingValid?.responseId) ??
      null,
    nextCursor:
      entry?.nextCursor !== undefined
        ? normalizeOptionalString(entry.nextCursor)
        : normalizeOptionalString(existingValid?.nextCursor),
  }
}

export function mergeGeminiIndexEntries(existing, incoming, winningSnapshot = null) {
  const cleanExisting = existing ? normalizeGeminiConversationIndexEntry(existing) : null
  const cleanIncoming = incoming ? normalizeGeminiConversationIndexEntry(incoming) : null
  const cleanSnapshot = isPlainObject(winningSnapshot) ? winningSnapshot : null
  if (!cleanExisting && !cleanIncoming && !cleanSnapshot) return null

  const existingTs = toGeminiSortableTimestamp(cleanExisting?.updatedAt)
  const incomingTs = toGeminiSortableTimestamp(cleanIncoming?.updatedAt)
  const incomingNewer = !cleanExisting || incomingTs > existingTs
  const preferred = incomingNewer ? cleanIncoming || cleanExisting : cleanExisting
  const fallback = incomingNewer ? cleanExisting : cleanIncoming

  const snapshotTs = toGeminiSortableTimestamp(cleanSnapshot?.updatedAt)
  const latestTs = Math.max(existingTs, incomingTs, snapshotTs)
  const latestUpdatedAt =
    latestTs === 0
      ? cleanExisting?.updatedAt ?? cleanIncoming?.updatedAt ?? cleanSnapshot?.updatedAt ?? null
      : snapshotTs === latestTs && snapshotTs > Math.max(existingTs, incomingTs)
      ? cleanSnapshot?.updatedAt
      : incomingTs === latestTs && incomingTs > existingTs
      ? cleanIncoming?.updatedAt
      : cleanExisting?.updatedAt ?? cleanIncoming?.updatedAt ?? cleanSnapshot?.updatedAt ?? null

  const existingHasSnapshot = cleanExisting?.hasSnapshot === true
  const hasSnapshot = Boolean(cleanSnapshot || existingHasSnapshot)

  const existingCompleteness = existingHasSnapshot
    ? normalizeCompleteness(cleanExisting.completeness, 'complete')
    : null
  const snapshotCompleteness = cleanSnapshot
    ? normalizeCompleteness(cleanSnapshot.completeness, 'complete')
    : null

  let useCleanSnapshot = Boolean(cleanSnapshot)
  if (cleanSnapshot && existingHasSnapshot) {
    const existingRank = existingCompleteness === 'complete' ? 1 : 0
    const snapshotRank = snapshotCompleteness === 'complete' ? 1 : 0
    const existingSnapTs = toGeminiSortableTimestamp(
      cleanExisting.snapshotUpdatedAt || cleanExisting.updatedAt || cleanExisting.lastHydratedAt,
    )
    const snapshotSnapTs = toGeminiSortableTimestamp(
      cleanSnapshot.updatedAt || cleanSnapshot.lastHydratedAt,
    )
    const existingMsgCount = normalizeNonNegativeInt(cleanExisting.messageCount, 0)
    const snapshotMsgCount = normalizeNonNegativeInt(cleanSnapshot.messageCount, 0)

    if (snapshotRank < existingRank) {
      useCleanSnapshot = false
    } else if (snapshotRank === existingRank) {
      if (snapshotSnapTs < existingSnapTs) {
        useCleanSnapshot = false
      } else if (snapshotSnapTs === existingSnapTs && snapshotMsgCount < existingMsgCount) {
        useCleanSnapshot = false
      }
    }
  }

  const completeness = useCleanSnapshot
    ? snapshotCompleteness
    : existingHasSnapshot
    ? existingCompleteness
    : null
  const messageCount = useCleanSnapshot
    ? normalizeNonNegativeInt(cleanSnapshot.messageCount, 0)
    : existingHasSnapshot
    ? normalizeNonNegativeInt(cleanExisting.messageCount, 0)
    : 0
  const turnCount = useCleanSnapshot
    ? normalizeNonNegativeInt(cleanSnapshot.turnCount, 0)
    : existingHasSnapshot
    ? normalizeNonNegativeInt(cleanExisting.turnCount, 0)
    : 0
  const lastHydratedAt = hasSnapshot
    ? pickMaxTimestamp(
        existingHasSnapshot ? cleanExisting.lastHydratedAt : null,
        cleanSnapshot?.lastHydratedAt || null,
      ) ??
      (useCleanSnapshot ? cleanSnapshot.lastHydratedAt : cleanExisting?.lastHydratedAt) ??
      null
    : null
  const snapshotUpdatedAt = useCleanSnapshot
    ? cleanSnapshot.updatedAt || null
    : existingHasSnapshot
    ? cleanExisting.snapshotUpdatedAt || null
    : null
  const serverHead = useCleanSnapshot
    ? normalizeOptionalString(cleanSnapshot.serverHead)
    : existingHasSnapshot
    ? normalizeOptionalString(cleanExisting.serverHead)
    : null
  const responseId = useCleanSnapshot
    ? normalizeOptionalString(cleanSnapshot.responseId)
    : existingHasSnapshot
    ? normalizeOptionalString(cleanExisting.responseId)
    : null
  const nextCursor = useCleanSnapshot
    ? normalizeOptionalString(cleanSnapshot.nextCursor)
    : existingHasSnapshot
    ? normalizeOptionalString(cleanExisting.nextCursor)
    : null

  return normalizeGeminiConversationIndexEntry({
    id: preferred?.id || fallback?.id || cleanSnapshot?.conversationId || cleanSnapshot?.id,
    title: preferred?.title || fallback?.title || cleanSnapshot?.title || '',
    pinned:
      preferred && typeof preferred.pinned === 'boolean'
        ? preferred.pinned
        : fallback?.pinned === true,
    updatedAt: latestUpdatedAt,
    firstSeenAt:
      pickMinTimestamp(cleanExisting?.firstSeenAt, cleanIncoming?.firstSeenAt) ??
      cleanExisting?.firstSeenAt ??
      cleanIncoming?.firstSeenAt ??
      null,
    lastSeenAt:
      pickMaxTimestamp(cleanExisting?.lastSeenAt, cleanIncoming?.lastSeenAt) ??
      cleanExisting?.lastSeenAt ??
      cleanIncoming?.lastSeenAt ??
      null,
    hasSnapshot,
    completeness,
    messageCount,
    turnCount,
    lastHydratedAt,
    snapshotUpdatedAt,
    serverHead,
    responseId,
    nextCursor,
  })
}

function normalizeGeminiMessage(raw = {}, fallbackIndex = 0) {
  if (!isPlainObject(raw)) return null
  const role = raw.role === 'user' ? 'user' : 'assistant'
  const nativeTurnId = normalizeOptionalString(raw.nativeTurnId)
  const nativeResponseId = normalizeOptionalString(raw.nativeResponseId)
  const id =
    normalizeOptionalString(raw.id) ||
    (nativeTurnId ? `${nativeTurnId}/${role}` : `msg-${fallbackIndex}/${role}`)
  const content =
    typeof raw.content === 'string'
      ? raw.content
      : typeof raw.text === 'string'
      ? raw.text
      : ''

  const normalized = {
    id,
    role,
    content,
    ...(nativeTurnId ? { nativeTurnId } : {}),
    nativeResponseId,
  }
  if (role === 'assistant') {
    normalized.format = typeof raw.format === 'string' && raw.format ? raw.format : 'markdown'
    normalized.completed = raw.completed === true
    if (typeof raw.nativeCompleted === 'boolean') normalized.nativeCompleted = raw.nativeCompleted
    if (typeof raw.supported === 'boolean') normalized.supported = raw.supported
    if (raw.responseTimestamp) normalized.responseTimestamp = raw.responseTimestamp
  } else if (raw.responseTimestamp) {
    normalized.responseTimestamp = raw.responseTimestamp
  }
  return normalized
}

function scoreGeminiMessage(message) {
  const completedScore = message.completed === true ? 100_000 : 0
  const nativeCompletedScore = message.nativeCompleted === true ? 10_000 : 0
  const contentScore = (message.content || '').trim().length
  const metaScore = (message.nativeResponseId ? 2 : 0) + (message.responseTimestamp ? 1 : 0)
  return completedScore + nativeCompletedScore + contentScore + metaScore
}

function mergeDuplicateMessage(existing, incoming) {
  const incomingBetter = scoreGeminiMessage(incoming) > scoreGeminiMessage(existing)
  const preferred = incomingBetter ? incoming : existing
  const fallback = incomingBetter ? existing : incoming
  const merged = {
    ...fallback,
    ...preferred,
    content: preferred.content || fallback.content || '',
    nativeResponseId: preferred.nativeResponseId || fallback.nativeResponseId || null,
  }
  if (preferred.nativeTurnId || fallback.nativeTurnId) {
    merged.nativeTurnId = preferred.nativeTurnId || fallback.nativeTurnId
  }
  if (preferred.responseTimestamp || fallback.responseTimestamp) {
    merged.responseTimestamp = preferred.responseTimestamp || fallback.responseTimestamp
  }
  if (merged.role === 'assistant') {
    merged.completed = preferred.completed === true || fallback.completed === true
  }
  return merged
}

/**
 * Merge multi-page `hNvQHb` results (`[newestPage, olderPage, ...]`) into a
 * single chronological oldest -> newest message list, deduplicating by
 * `nativeTurnId` + role (or `id`) and preserving the richer/completed version.
 */
export function mergeGeminiConversationMessages(pages = []) {
  if (!Array.isArray(pages) || pages.length === 0) return []
  const chronologicalPages = [...pages].reverse()
  const ordered = []
  const indexByKey = new Map()
  let sequence = 0

  for (const page of chronologicalPages) {
    const rawMessages = Array.isArray(page)
      ? page
      : Array.isArray(page?.messages)
      ? page.messages
      : []
    for (const raw of rawMessages) {
      const message = normalizeGeminiMessage(raw, sequence)
      sequence += 1
      if (!message) continue
      const dedupeKey = message.nativeTurnId
        ? `turn:${message.nativeTurnId}:${message.role}`
        : message.id
        ? `id:${message.id}`
        : `seq:${sequence}`
      if (indexByKey.has(dedupeKey)) {
        const slot = indexByKey.get(dedupeKey)
        ordered[slot] = mergeDuplicateMessage(ordered[slot], message)
      } else {
        indexByKey.set(dedupeKey, ordered.length)
        ordered.push(message)
      }
    }
  }

  return ordered
}

function countTurns(messages = []) {
  const turnIds = new Set()
  let untaggedUsers = 0
  let untaggedAssistants = 0
  for (const message of messages) {
    if (message?.nativeTurnId) turnIds.add(message.nativeTurnId)
    else if (message?.role === 'user') untaggedUsers += 1
    else if (message?.role === 'assistant') untaggedAssistants += 1
  }
  return turnIds.size + Math.max(untaggedUsers, untaggedAssistants)
}

export function normalizeGeminiConversationSnapshotRecord(record = {}, fallbackId = '') {
  if (!isPlainObject(record) && !fallbackId) return null
  const conversationId = normalizeConversationId(
    record?.conversationId || record?.id || fallbackId,
  )
  if (!conversationId) return null

  const messages = Array.isArray(record?.messages)
    ? mergeGeminiConversationMessages([record.messages])
    : []
  const nextCursor = normalizeOptionalString(record?.nextCursor)
  const completeness =
    record?.completeness === 'partial' || nextCursor ? 'partial' : 'complete'

  let lastTurnId = null
  let lastResponseId = null
  let lastAssistant = null
  let lastTimestamp = null
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (!lastTurnId && msg.nativeTurnId) lastTurnId = msg.nativeTurnId
    if (!lastResponseId && msg.nativeResponseId) lastResponseId = msg.nativeResponseId
    if (!lastAssistant && msg.role === 'assistant') lastAssistant = msg
    if (!lastTimestamp && msg.responseTimestamp) lastTimestamp = msg.responseTimestamp
  }

  const cachedAt = record?.cachedAt || record?.lastHydratedAt || null
  const lastHydratedAt = record?.lastHydratedAt || record?.cachedAt || null
  const updatedAt = record?.updatedAt || lastTimestamp || lastHydratedAt || cachedAt || null
  const pagesLoaded =
    record?.pagesLoaded !== undefined
      ? normalizeNonNegativeInt(record.pagesLoaded, messages.length ? 1 : 0)
      : messages.length
      ? 1
      : 0

  return {
    conversationId,
    title: typeof record?.title === 'string' ? record.title : '',
    pinned: record?.pinned === true,
    updatedAt,
    completeness,
    nextCursor,
    serverHead: normalizeOptionalString(record?.serverHead) || lastTurnId || null,
    responseId: normalizeOptionalString(record?.responseId) || lastResponseId || null,
    headCompleted:
      typeof record?.headCompleted === 'boolean'
        ? record.headCompleted
        : Boolean(lastAssistant?.completed),
    messages,
    messageCount: messages.length,
    turnCount: countTurns(messages),
    pagesLoaded,
    source:
      typeof record?.source === 'string' && record.source.trim()
        ? record.source.trim()
        : 'native-history',
    cachedAt,
    lastHydratedAt,
  }
}

export async function getGeminiWebConversationIndex(storage) {
  const resolved = await resolveStorage(storage)
  const raw = await readStorageKey(resolved, GEMINI_WEB_CONVERSATION_INDEX_KEY)
  return isPlainObject(raw) ? { ...raw } : {}
}

export async function getGeminiWebConversationMeta(storage) {
  const resolved = await resolveStorage(storage)
  const raw = await readStorageKey(resolved, GEMINI_WEB_CONVERSATION_META_KEY)
  const defaults = createDefaultGeminiConversationMeta()
  if (!isPlainObject(raw)) return defaults
  return {
    ...defaults,
    ...raw,
    syncState: isPlainObject(raw.syncState) ? { ...raw.syncState } : defaults.syncState,
    hydrateState: isPlainObject(raw.hydrateState) ? { ...raw.hydrateState } : defaults.hydrateState,
    hydrateFailures: isPlainObject(raw.hydrateFailures) ? { ...raw.hydrateFailures } : {},
    requestStats: {
      ...defaults.requestStats,
      ...(isPlainObject(raw.requestStats) ? raw.requestStats : {}),
    },
  }
}

export async function updateGeminiWebConversationMeta(updater, storage) {
  const resolved = await resolveStorage(storage)
  return runSerialized(metaWriteQueues, resolved, async () => {
    const current = await getGeminiWebConversationMeta(resolved)
    const next = await updater(current)
    const persisted = isPlainObject(next) ? next : current
    await resolved.set({ [GEMINI_WEB_CONVERSATION_META_KEY]: persisted })
    return persisted
  })
}

export async function upsertGeminiWebConversationIndex(
  items = [],
  { syncedAt = new Date().toISOString(), storage } = {},
) {
  const resolved = await resolveStorage(storage)
  return enqueueGeminiIndexWrite(resolved, async () => {
    const entries = await getGeminiWebConversationIndex(resolved)
    const newIds = []
    const updatedIds = []

    for (const rawItem of Array.isArray(items) ? items : []) {
      const itemId = normalizeConversationId(rawItem?.id || rawItem?.conversationId)
      if (!itemId) continue
      const existing = isPlainObject(entries[itemId]) ? entries[itemId] : null
      const normalized = normalizeGeminiConversationIndexEntry(
        {
          ...rawItem,
          id: itemId,
          firstSeenAt: existing?.firstSeenAt || syncedAt,
          lastSeenAt: syncedAt,
        },
        existing,
      )
      if (!normalized) continue
      entries[itemId] = normalized
      if (!existing) {
        newIds.push(itemId)
      } else if (
        existing.title !== normalized.title ||
        existing.pinned !== normalized.pinned ||
        toGeminiSortableTimestamp(existing.updatedAt) !==
          toGeminiSortableTimestamp(normalized.updatedAt)
      ) {
        updatedIds.push(itemId)
      }
    }

    await resolved.set({ [GEMINI_WEB_CONVERSATION_INDEX_KEY]: entries })
    return { entries, newIds, updatedIds }
  })
}

export async function getGeminiWebConversationSnapshot(conversationId, storage) {
  const resolved = await resolveStorage(storage)
  const key = geminiSnapshotStorageKey(conversationId)
  const raw = await readStorageKey(resolved, key)
  if (!isPlainObject(raw)) return null
  return normalizeGeminiConversationSnapshotRecord(raw, conversationId)
}

export async function saveGeminiWebConversationSnapshot(record, { storage, hydratedAt } = {}) {
  const resolved = await resolveStorage(storage)
  const timestamp = hydratedAt || record?.lastHydratedAt || record?.cachedAt || new Date().toISOString()
  const normalized = normalizeGeminiConversationSnapshotRecord({
    ...record,
    cachedAt: record?.cachedAt || timestamp,
    lastHydratedAt: timestamp,
  })
  if (!normalized) throw new Error('conversationId is required')

  const key = geminiSnapshotStorageKey(normalized.conversationId)
  await resolved.set({ [key]: normalized })

  await enqueueGeminiIndexWrite(resolved, async () => {
    const entries = await getGeminiWebConversationIndex(resolved)
    const existing = isPlainObject(entries[normalized.conversationId])
      ? entries[normalized.conversationId]
      : null
    const mergedUpdatedAt =
      pickMaxTimestamp(existing?.updatedAt, normalized.updatedAt) ??
      existing?.updatedAt ??
      normalized.updatedAt ??
      timestamp
    const nextEntry = normalizeGeminiConversationIndexEntry(
      {
        id: normalized.conversationId,
        title: pickNonEmptyString(existing?.title, normalized.title),
        pinned:
          existing && typeof existing.pinned === 'boolean'
            ? existing.pinned
            : normalized.pinned === true,
        updatedAt: mergedUpdatedAt,
        firstSeenAt: existing?.firstSeenAt || timestamp,
        lastSeenAt: existing?.lastSeenAt || timestamp,
        hasSnapshot: true,
        completeness: normalized.completeness,
        messageCount: normalized.messageCount,
        turnCount: normalized.turnCount,
        lastHydratedAt: timestamp,
        snapshotUpdatedAt: mergedUpdatedAt,
        serverHead: normalized.serverHead,
        responseId: normalized.responseId,
        nextCursor: normalized.nextCursor,
      },
      existing,
    )
    entries[normalized.conversationId] = nextEntry
    await resolved.set({ [GEMINI_WEB_CONVERSATION_INDEX_KEY]: entries })
  })

  return normalized
}

let localIndexMutationOwner = false

export function registerGeminiWebCacheMutationOwner() {
  localIndexMutationOwner = true
}

export async function mutateGeminiWebConversationIndex(method, payload, { storage } = {}) {
  if (!localIndexMutationOwner && typeof document !== 'undefined' && !storage) {
    const { default: Browser } = await import(/* webpackMode: "eager" */ 'webextension-polyfill')
    return Browser.runtime.sendMessage({
      type: RuntimeMessage.GeminiWebCacheMutation,
      data: { method, payload },
    })
  }
  return applyGeminiWebCacheMutation(method, payload, { storage })
}

// Called locally by the background router; never accepts arbitrary keys/updaters.
export async function applyGeminiWebCacheMutation(method, payload = {}, { storage } = {}) {
  if (method === 'mergeImport') {
    const incomingEntries = payload?.entries
    const snapshotsById = isPlainObject(payload?.snapshotsById) ? payload.snapshotsById : {}
    if (!isPlainObject(incomingEntries)) {
      throw new Error('Invalid imported Gemini conversation index')
    }
    const resolved = await resolveStorage(storage)
    return enqueueGeminiIndexWrite(resolved, async () => {
      const existingIndex = await getGeminiWebConversationIndex(resolved)
      const mergedIndex = { ...existingIndex }
      const incomingIds = new Set([
        ...Object.keys(incomingEntries),
        ...Object.keys(snapshotsById),
      ])
      let importedConversations = 0

      for (const id of incomingIds) {
        const incomingEntry = isPlainObject(incomingEntries[id]) ? incomingEntries[id] : null
        const winningSnapshot = isPlainObject(snapshotsById[id]) ? snapshotsById[id] : null
        const mergedEntry = mergeGeminiIndexEntries(
          mergedIndex[id] || null,
          incomingEntry,
          winningSnapshot,
        )
        if (!mergedEntry) continue
        mergedIndex[id] = mergedEntry
        const beforeJson = existingIndex[id] ? JSON.stringify(existingIndex[id]) : null
        const afterJson = JSON.stringify(mergedEntry)
        if (beforeJson !== afterJson) {
          importedConversations += 1
        }
      }

      const indexWritten = JSON.stringify(existingIndex) !== JSON.stringify(mergedIndex)
      if (indexWritten) {
        await resolved.set({ [GEMINI_WEB_CONVERSATION_INDEX_KEY]: mergedIndex })
      }
      return { entries: mergedIndex, importedConversations, indexWritten }
    })
  }
  throw new Error('Unsupported Gemini conversation index mutation')
}

async function discoverSnapshotIds(storage, index) {
  const ids = new Set()
  if (typeof storage.getKeys === 'function') {
    const keys = await storage.getKeys()
    for (const key of Array.isArray(keys) ? keys : []) {
      if (typeof key === 'string' && key.startsWith(GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX)) {
        const id = key.slice(GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX.length)
        if (id) ids.add(id)
      }
    }
  }
  for (const [id, entry] of Object.entries(index)) {
    if (entry?.hasSnapshot === true) ids.add(id)
  }
  return ids
}

export async function listCachedGeminiConversations({
  query = '',
  filter = 'all',
  offset = 0,
  limit = 20,
  storage,
} = {}) {
  const resolved = await resolveStorage(storage)
  const index = await getGeminiWebConversationIndex(resolved)
  const snapshotIds = await discoverSnapshotIds(resolved, index)
  const search = typeof query === 'string' ? query.trim().toLowerCase() : ''

  const items = Object.values(index)
    .filter((entry) => isPlainObject(entry) && typeof entry.id === 'string' && entry.id)
    .map((entry) => {
      const hasSnapshot = entry.hasSnapshot === true || snapshotIds.has(entry.id)
      return {
        ...entry,
        hasSnapshot,
        completeness: hasSnapshot ? entry.completeness || 'complete' : entry.completeness ?? null,
      }
    })
    .filter((entry) => {
      if (filter === 'pinned') return entry.pinned === true
      if (filter === 'hydrated') return entry.hasSnapshot === true
      if (filter === 'missing') return entry.hasSnapshot !== true
      if (filter === 'partial') return entry.hasSnapshot === true && entry.completeness === 'partial'
      return true
    })
    .filter((entry) => !search || `${entry.title || ''}\n${entry.id}`.toLowerCase().includes(search))
    .sort((left, right) => {
      const diff =
        toGeminiSortableTimestamp(right.updatedAt) - toGeminiSortableTimestamp(left.updatedAt)
      if (diff !== 0) return diff
      return String(left.id).localeCompare(String(right.id))
    })

  const start = Math.max(0, parseInt(offset, 10) || 0)
  const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 20))
  return {
    items: items.slice(start, start + pageSize),
    total: items.length,
    offset: start,
    limit: pageSize,
  }
}

export async function getGeminiHistoryLibraryStats(storage) {
  const resolved = await resolveStorage(storage)
  const index = await getGeminiWebConversationIndex(resolved)
  const snapshotIds = await discoverSnapshotIds(resolved, index)
  const entries = Object.values(index).filter(
    (entry) => isPlainObject(entry) && typeof entry.id === 'string' && entry.id,
  )

  let pinnedCount = 0
  let snapshotCount = 0
  let completeSnapshotCount = 0
  let partialSnapshotCount = 0
  let missingBodyCount = 0
  let totalMessages = 0
  const countedIds = new Set()

  for (const entry of entries) {
    countedIds.add(entry.id)
    if (entry.pinned === true) pinnedCount += 1
    const hasSnapshot = entry.hasSnapshot === true || snapshotIds.has(entry.id)
    if (!hasSnapshot) {
      missingBodyCount += 1
      continue
    }
    snapshotCount += 1
    if (entry.completeness === 'partial') partialSnapshotCount += 1
    else completeSnapshotCount += 1
    totalMessages += normalizeNonNegativeInt(entry.messageCount, 0)
  }

  for (const id of snapshotIds) {
    if (countedIds.has(id)) continue
    snapshotCount += 1
    completeSnapshotCount += 1
  }

  return {
    conversationCount: entries.length,
    pinnedCount,
    snapshotCount,
    completeSnapshotCount,
    partialSnapshotCount,
    missingBodyCount,
    totalMessages,
  }
}

function normalizeFailedIdSet(failedIds) {
  const set = new Set()
  if (Array.isArray(failedIds) || failedIds instanceof Set) {
    for (const id of failedIds) {
      const normalized = normalizeConversationId(id)
      if (normalized) set.add(normalized)
    }
    return set
  }
  if (isPlainObject(failedIds)) {
    for (const [id, detail] of Object.entries(failedIds)) {
      if (detail === true || detail?.skipped === true) {
        const normalized = normalizeConversationId(detail?.conversationId || id)
        if (normalized) set.add(normalized)
      }
    }
  }
  return set
}

export function isGeminiIndexEntryHydrateNeeded(entry, { includePartial = true } = {}) {
  if (!isPlainObject(entry) || !entry.id) return false
  if (entry.hasSnapshot !== true) return true
  if (includePartial !== false && entry.completeness === 'partial') return true
  const indexUpdatedAt = toGeminiSortableTimestamp(entry.updatedAt)
  const snapshotUpdatedAt = toGeminiSortableTimestamp(
    entry.snapshotUpdatedAt ?? entry.lastHydratedAt,
  )
  if (indexUpdatedAt > 0 && snapshotUpdatedAt > 0 && indexUpdatedAt > snapshotUpdatedAt) {
    return true
  }
  return false
}

export function selectGeminiHydrateCandidates(
  indexMap = {},
  { order = 'updated', limit = 0, failedIds = [], includePartial = true } = {},
) {
  const skippedIds = normalizeFailedIdSet(failedIds)
  const entries = isPlainObject(indexMap) ? Object.values(indexMap) : []
  const ascending = order === 'updated_asc' || order === 'oldest'
  const pinnedFirst = order === 'pinned'

  const filtered = entries
    .filter((entry) => isPlainObject(entry) && typeof entry.id === 'string' && entry.id)
    .filter((entry) => !skippedIds.has(entry.id))
    .filter((entry) => isGeminiIndexEntryHydrateNeeded(entry, { includePartial }))
    .sort((left, right) => {
      if (pinnedFirst && left.pinned !== right.pinned) {
        return left.pinned ? -1 : 1
      }
      const leftTs = toGeminiSortableTimestamp(left.updatedAt)
      const rightTs = toGeminiSortableTimestamp(right.updatedAt)
      if (leftTs !== rightTs) {
        return ascending ? leftTs - rightTs : rightTs - leftTs
      }
      return String(left.id).localeCompare(String(right.id))
    })

  const maxCount = Math.max(0, parseInt(limit, 10) || 0)
  return maxCount > 0 ? filtered.slice(0, maxCount) : filtered
}
