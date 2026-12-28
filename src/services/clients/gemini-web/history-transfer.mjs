// Portable multi-volume streaming JSON export, non-destructive idempotent import,
// and single-conversation Markdown/JSON export for Gemini Web history.

import {
  GEMINI_WEB_CONVERSATION_INDEX_KEY,
  GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX,
  geminiSnapshotStorageKey,
  getGeminiHistoryLibraryStats,
  getGeminiWebConversationIndex,
  normalizeGeminiConversationIndexEntry,
  normalizeGeminiConversationSnapshotRecord,
  toGeminiSortableTimestamp,
} from './history-cache.mjs'

export const GEMINI_WEB_HISTORY_EXPORT_FORMAT = 'chatgptbox.gemini-web-history'
export const GEMINI_WEB_CONVERSATION_EXPORT_FORMAT = 'chatgptbox.gemini-web-conversation'
export const GEMINI_WEB_HISTORY_EXPORT_SCOPE = 'gemini-web-history'
export const GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION = 1
export const DEFAULT_GEMINI_HISTORY_VOLUME_MAX_BYTES = 16 * 1024 * 1024
export const GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE = 40
export const GEMINI_WEB_HISTORY_MIXED_EXPORT_IDS_ERROR =
  'Gemini history volume files are from different exports'
export const GEMINI_WEB_HISTORY_EMPTY_IMPORT_ERROR =
  'No Gemini history data found in import file'

const SENSITIVE_FIELD_NAMES = new Set([
  'accountSalt',
  'accountFingerprint',
  'accessToken',
  'token',
  'cookie',
  'cookies',
  'authorization',
  'tabId',
  'documentId',
  'ownerId',
  'SNlM0e',
  'at',
  'f.sid',
])

const GEMINI_CONVERSATION_ID_RE = /^c_[a-zA-Z0-9_-]{4,120}$/

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function getCompactJsonSize(value) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

function stripSensitiveFields(value) {
  if (Array.isArray(value)) return value.map((item) => stripSensitiveFields(item))
  if (!isPlainObject(value)) return value
  const clean = {}
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_FIELD_NAMES.has(key)) continue
    clean[key] = stripSensitiveFields(entry)
  }
  return clean
}

function sanitizeExportIndexEntry(entry, fallbackId = '') {
  const normalized = normalizeGeminiConversationIndexEntry(
    isPlainObject(entry) ? { ...entry, id: entry.id || fallbackId } : { id: fallbackId },
  )
  return normalized ? stripSensitiveFields(normalized) : null
}

function sanitizeExportSnapshot(record, fallbackId = '') {
  const normalized = normalizeGeminiConversationSnapshotRecord(record, fallbackId)
  return normalized ? stripSensitiveFields(normalized) : null
}

async function resolveStorage(storage) {
  if (storage) return storage
  const { default: Browser } = await import(/* webpackMode: "eager" */ 'webextension-polyfill')
  return Browser.storage.local
}

function createExportId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `gemini-export-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

async function readStorageEntriesInChunks(
  storage,
  keys = [],
  chunkSize = GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE,
) {
  const uniqueKeys = [...new Set(keys.filter((key) => typeof key === 'string' && key))]
  const result = {}
  for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
    const chunk = uniqueKeys.slice(i, i + chunkSize)
    if (chunk.length === 0) continue
    const data = await storage.get(chunk)
    if (isPlainObject(data)) Object.assign(result, data)
  }
  return result
}

async function writeStorageEntriesInChunks(
  storage,
  entries = [],
  chunkSize = GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE,
) {
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize)
    if (chunk.length === 0) continue
    await storage.set(Object.fromEntries(chunk))
  }
}

export function parseGeminiConversationReference(input) {
  const text = typeof input === 'string' ? input.trim() : ''
  if (!text) {
    throw new Error('Enter a Gemini conversation ID (c_...) or Gemini conversation link')
  }
  if (/^https?:\/\//i.test(text)) {
    let url
    try {
      url = new URL(text)
    } catch {
      throw new Error('Enter a valid Gemini conversation link (https://gemini.google.com/app/...)')
    }
    if (url.hostname.toLowerCase() !== 'gemini.google.com') {
      throw new Error('Use a Gemini conversation link on gemini.google.com')
    }
    const match = url.pathname.match(/^(?:\/u\/\d+)?\/app\/([a-zA-Z0-9_-]+)\/?$/)
    if (!match) {
      throw new Error('Use a Gemini conversation link containing /app/<id>')
    }
    const segment = decodeURIComponent(match[1])
    const normalizedId = segment.startsWith('c_') ? segment : `c_${segment}`
    if (!GEMINI_CONVERSATION_ID_RE.test(normalizedId)) {
      throw new Error('Invalid Gemini conversation ID in link')
    }
    return normalizedId
  }
  if (/[\s/?#]/.test(text) || !GEMINI_CONVERSATION_ID_RE.test(text)) {
    throw new Error('Enter a Gemini conversation ID (c_...) or Gemini conversation link')
  }
  return text
}

export function buildGeminiConversationUrl(conversationId) {
  const id = typeof conversationId === 'string' ? conversationId.trim() : ''
  if (!id) return 'https://gemini.google.com/app'
  const suffix = id.startsWith('c_') ? id.slice(2) : id
  if (!suffix || !/^[a-zA-Z0-9_-]+$/.test(suffix)) return 'https://gemini.google.com/app'
  return `https://gemini.google.com/app/${suffix}`
}

export function buildGeminiConversationExportFilename(record, ext = 'md') {
  const rawTitle = String(record?.title || 'conversation')
    // Strip control characters and forbidden filesystem path characters.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
  const slug = rawTitle || 'conversation'
  const rawId = String(record?.conversationId || record?.id || '').trim()
  const bareId = (rawId.startsWith('c_') ? rawId.slice(2) : rawId)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 8)
  const cleanExt =
    String(ext || 'md')
      .replace(/^\.+/, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase() || 'md'
  return `gemini-${slug}${bareId ? `-${bareId}` : ''}.${cleanExt}`
}

export function geminiConversationToMarkdown(record) {
  const normalized = normalizeGeminiConversationSnapshotRecord(record || {}) || {
    conversationId: String(record?.conversationId || record?.id || ''),
    title: typeof record?.title === 'string' ? record.title : '',
    pinned: record?.pinned === true,
    updatedAt: record?.updatedAt || null,
    completeness: record?.completeness === 'partial' ? 'partial' : 'complete',
    messages: [],
    messageCount: 0,
  }
  const title = normalized.title || 'Untitled'
  const url = buildGeminiConversationUrl(normalized.conversationId)
  const updatedAtYaml = normalized.updatedAt ? JSON.stringify(String(normalized.updatedAt)) : 'null'

  const lines = [
    '---',
    'source: gemini-web',
    `conversation_id: ${normalized.conversationId || 'unknown'}`,
    `url: ${url}`,
    `title: ${JSON.stringify(title)}`,
    `pinned: ${normalized.pinned === true ? 'true' : 'false'}`,
    `updated_at: ${updatedAtYaml}`,
    `completeness: ${normalized.completeness}`,
    `message_count: ${normalized.messageCount}`,
    '---',
    '',
    `# ${title}`,
    '',
  ]

  if (normalized.completeness === 'partial') {
    lines.push(
      '> Warning: This Gemini conversation export is partial; earlier turns were not loaded.',
      '',
    )
  }

  for (const message of normalized.messages) {
    const heading = message.role === 'user' ? 'User' : 'Gemini'
    lines.push(`## ${heading}`, '', message.content || '', '')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

export function geminiConversationToJson(record, { exportedAt = new Date().toISOString() } = {}) {
  const normalized = sanitizeExportSnapshot(record || {})
  if (!normalized) throw new Error('conversationId is required')
  return {
    format: GEMINI_WEB_CONVERSATION_EXPORT_FORMAT,
    scope: GEMINI_WEB_HISTORY_EXPORT_SCOPE,
    schemaVersion: GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION,
    exportedAt,
    conversation: {
      ...normalized,
      url: buildGeminiConversationUrl(normalized.conversationId),
    },
  }
}

async function listGeminiSnapshotKeys(storage, index, conversationIds) {
  if (conversationIds !== null && conversationIds !== undefined) {
    if (
      !Array.isArray(conversationIds) ||
      conversationIds.length === 0 ||
      conversationIds.some((id) => typeof id !== 'string' || !id.trim())
    ) {
      throw new Error('Select at least one Gemini conversation to export')
    }
    const uniqueIds = [...new Set(conversationIds.map((id) => id.trim()))]
    return {
      selectedIds: new Set(uniqueIds),
      snapshotKeys: uniqueIds.map((id) => geminiSnapshotStorageKey(id)).sort(),
    }
  }

  const keySet = new Set()
  if (typeof storage.getKeys === 'function') {
    const allKeys = await storage.getKeys()
    for (const key of Array.isArray(allKeys) ? allKeys : []) {
      if (typeof key === 'string' && key.startsWith(GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX)) {
        keySet.add(key)
      }
    }
  }
  for (const id of Object.keys(index)) {
    if (id.trim()) keySet.add(geminiSnapshotStorageKey(id))
  }
  return {
    selectedIds: null,
    snapshotKeys: [...keySet].sort(),
  }
}

function estimateEnvelopeBaseBytes({ exportId, exportedAt }) {
  return getCompactJsonSize({
    format: GEMINI_WEB_HISTORY_EXPORT_FORMAT,
    scope: GEMINI_WEB_HISTORY_EXPORT_SCOPE,
    schemaVersion: GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION,
    exportId,
    exportedAt,
    volume: { index: 9999, count: 9999 },
    index: {},
    snapshots: {},
  })
}

export async function streamGeminiHistoryExport({
  writeVolume,
  conversationIds = null,
  maxVolumeBytes = DEFAULT_GEMINI_HISTORY_VOLUME_MAX_BYTES,
  storage,
} = {}) {
  if (typeof writeVolume !== 'function') {
    throw new Error('A volume writer callback is required')
  }
  const resolved = await resolveStorage(storage)
  const rawIndex = await getGeminiWebConversationIndex(resolved)
  const { selectedIds, snapshotKeys } = await listGeminiSnapshotKeys(
    resolved,
    rawIndex,
    conversationIds,
  )

  const sanitizedIndex = {}
  for (const [id, entry] of Object.entries(rawIndex)) {
    if (selectedIds && !selectedIds.has(id)) continue
    const clean = sanitizeExportIndexEntry(entry, id)
    if (clean) sanitizedIndex[clean.id] = clean
  }

  // Pass 1: chunked storage reads to measure snapshots without keeping all bodies in memory.
  const measuredSnapshots = []
  let completeSnapshotCount = 0
  let partialSnapshotCount = 0
  let messageCount = 0

  for (let i = 0; i < snapshotKeys.length; i += GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE) {
    const chunk = snapshotKeys.slice(i, i + GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE)
    const data = await resolved.get(chunk)
    if (!isPlainObject(data)) continue
    for (const key of chunk) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) continue
      const fallbackId = key.slice(GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX.length)
      const cleanSnapshot = sanitizeExportSnapshot(data[key], fallbackId)
      if (!cleanSnapshot) continue
      const snapshotId = cleanSnapshot.conversationId
      if (!sanitizedIndex[snapshotId]) {
        sanitizedIndex[snapshotId] = sanitizeExportIndexEntry(
          {
            id: snapshotId,
            title: cleanSnapshot.title,
            pinned: cleanSnapshot.pinned,
            updatedAt: cleanSnapshot.updatedAt,
            hasSnapshot: true,
            completeness: cleanSnapshot.completeness,
            messageCount: cleanSnapshot.messageCount,
            turnCount: cleanSnapshot.turnCount,
            lastHydratedAt: cleanSnapshot.lastHydratedAt,
            snapshotUpdatedAt: cleanSnapshot.updatedAt,
            serverHead: cleanSnapshot.serverHead,
            responseId: cleanSnapshot.responseId,
            nextCursor: cleanSnapshot.nextCursor,
          },
          snapshotId,
        )
      }
      if (cleanSnapshot.completeness === 'partial') partialSnapshotCount += 1
      else completeSnapshotCount += 1
      messageCount += cleanSnapshot.messageCount
      measuredSnapshots.push({
        id: snapshotId,
        key,
        entryBytes: getCompactJsonSize(snapshotId) + 1 + getCompactJsonSize(cleanSnapshot),
      })
    }
  }

  const exportId = createExportId()
  const exportedAt = new Date().toISOString()
  const budget = Math.max(256, Number(maxVolumeBytes) || DEFAULT_GEMINI_HISTORY_VOLUME_MAX_BYTES)
  const envelopeBaseBytes = estimateEnvelopeBaseBytes({ exportId, exportedAt })
  const indexBytes = getCompactJsonSize(sanitizedIndex)

  // Pack snapshot references into byte-bounded volumes.
  const volumeGroups = []
  let currentGroup = []
  let currentIsFirst = true
  let currentBytes = envelopeBaseBytes + Math.max(0, indexBytes - 2)
  const hasIndex = Object.keys(sanitizedIndex).length > 0

  for (const item of measuredSnapshots) {
    const separator = currentGroup.length > 0 ? 1 : 0
    const nextBytes = currentBytes + separator + item.entryBytes
    if (nextBytes > budget && (currentGroup.length > 0 || (currentIsFirst && hasIndex))) {
      volumeGroups.push({ includeIndex: currentIsFirst, items: currentGroup })
      currentIsFirst = false
      currentGroup = [item]
      currentBytes = envelopeBaseBytes + item.entryBytes
    } else {
      currentGroup.push(item)
      currentBytes = nextBytes
    }
  }
  if (currentGroup.length > 0 || volumeGroups.length === 0) {
    volumeGroups.push({ includeIndex: currentIsFirst, items: currentGroup })
  }

  const volumeCount = volumeGroups.length

  // Pass 2: stream one volume at a time with chunked storage reads.
  for (let volIndex = 0; volIndex < volumeCount; volIndex += 1) {
    const group = volumeGroups[volIndex]
    const snapshots = {}
    const groupKeys = group.items.map((item) => item.key)
    const loaded = await readStorageEntriesInChunks(
      resolved,
      groupKeys,
      GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE,
    )
    for (const item of group.items) {
      if (!Object.prototype.hasOwnProperty.call(loaded, item.key)) continue
      const cleanSnapshot = sanitizeExportSnapshot(loaded[item.key], item.id)
      if (cleanSnapshot) snapshots[cleanSnapshot.conversationId] = cleanSnapshot
    }
    await writeVolume({
      format: GEMINI_WEB_HISTORY_EXPORT_FORMAT,
      scope: GEMINI_WEB_HISTORY_EXPORT_SCOPE,
      schemaVersion: GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION,
      exportId,
      exportedAt,
      volume: { index: volIndex + 1, count: volumeCount },
      index: group.includeIndex ? sanitizedIndex : {},
      snapshots,
    })
  }

  const summary = {
    conversationCount: Object.keys(sanitizedIndex).length,
    snapshotCount: measuredSnapshots.length,
    completeSnapshotCount,
    partialSnapshotCount,
    messageCount,
    volumeCount,
  }
  return { exportId, exportedAt, summary }
}

export async function exportGeminiHistoryData(options = {}) {
  const volumes = []
  const result = await streamGeminiHistoryExport({
    ...options,
    async writeVolume(volume) {
      volumes.push(volume)
    },
  })
  return {
    exportId: result.exportId,
    exportedAt: result.exportedAt,
    volumes,
    summary: result.summary,
  }
}

function compareGeminiSnapshots(existing, incoming) {
  const existingTs = toGeminiSortableTimestamp(existing?.updatedAt)
  const incomingTs = toGeminiSortableTimestamp(incoming?.updatedAt)
  if (incomingTs !== existingTs) return incomingTs - existingTs

  const existingComplete = existing?.completeness === 'complete' ? 1 : 0
  const incomingComplete = incoming?.completeness === 'complete' ? 1 : 0
  if (incomingComplete !== existingComplete) return incomingComplete - existingComplete

  const existingCount = Number(existing?.messageCount) || 0
  const incomingCount = Number(incoming?.messageCount) || 0
  if (incomingCount !== existingCount) return incomingCount - existingCount

  // Tie: prefer existing to keep repeated imports strictly idempotent.
  return -1
}

function mergeGeminiSnapshotRecords(existing, incoming) {
  const cleanExisting = existing ? sanitizeExportSnapshot(existing) : null
  const cleanIncoming = incoming ? sanitizeExportSnapshot(incoming) : null
  if (!cleanExisting) return cleanIncoming
  if (!cleanIncoming) return cleanExisting

  const incomingWins = compareGeminiSnapshots(cleanExisting, cleanIncoming) > 0
  const winner = incomingWins ? cleanIncoming : cleanExisting
  const fallback = incomingWins ? cleanExisting : cleanIncoming

  return sanitizeExportSnapshot({
    ...winner,
    title: winner.title || fallback.title || '',
    pinned: incomingWins ? cleanIncoming.pinned : cleanExisting.pinned,
  })
}

function mergeGeminiIndexEntries(existing, incoming, winningSnapshot = null) {
  const cleanExisting = existing ? sanitizeExportIndexEntry(existing) : null
  const cleanIncoming = incoming ? sanitizeExportIndexEntry(incoming) : null
  if (!cleanExisting && !cleanIncoming && !winningSnapshot) return null

  const existingTs = toGeminiSortableTimestamp(cleanExisting?.updatedAt)
  const incomingTs = toGeminiSortableTimestamp(cleanIncoming?.updatedAt)
  const incomingNewer = !cleanExisting || incomingTs > existingTs
  const preferred = incomingNewer ? cleanIncoming || cleanExisting : cleanExisting
  const fallback = incomingNewer ? cleanExisting : cleanIncoming

  const snapshotTs = toGeminiSortableTimestamp(winningSnapshot?.updatedAt)
  const latestTs = Math.max(existingTs, incomingTs, snapshotTs)
  const latestUpdatedAt =
    latestTs === 0
      ? cleanExisting?.updatedAt ?? cleanIncoming?.updatedAt ?? winningSnapshot?.updatedAt ?? null
      : snapshotTs === latestTs && snapshotTs > Math.max(existingTs, incomingTs)
      ? winningSnapshot?.updatedAt
      : incomingTs === latestTs && incomingTs > existingTs
      ? cleanIncoming?.updatedAt
      : cleanExisting?.updatedAt ?? cleanIncoming?.updatedAt ?? winningSnapshot?.updatedAt ?? null

  const mergedBase = normalizeGeminiConversationIndexEntry(
    {
      id: preferred?.id || fallback?.id || winningSnapshot?.conversationId,
      title: preferred?.title || fallback?.title || winningSnapshot?.title || '',
      pinned:
        preferred && typeof preferred.pinned === 'boolean'
          ? preferred.pinned
          : fallback?.pinned === true,
      updatedAt: latestUpdatedAt,
      firstSeenAt: cleanIncoming?.firstSeenAt || cleanExisting?.firstSeenAt || null,
      lastSeenAt: cleanIncoming?.lastSeenAt || cleanExisting?.lastSeenAt || null,
      hasSnapshot: Boolean(
        winningSnapshot || cleanExisting?.hasSnapshot || cleanIncoming?.hasSnapshot,
      ),
      completeness:
        winningSnapshot?.completeness ||
        (cleanExisting?.completeness === 'complete' || cleanIncoming?.completeness === 'complete'
          ? 'complete'
          : cleanExisting?.completeness || cleanIncoming?.completeness || null),
      messageCount: winningSnapshot
        ? winningSnapshot.messageCount
        : Math.max(cleanExisting?.messageCount || 0, cleanIncoming?.messageCount || 0),
      turnCount: winningSnapshot
        ? winningSnapshot.turnCount
        : Math.max(cleanExisting?.turnCount || 0, cleanIncoming?.turnCount || 0),
      lastHydratedAt:
        winningSnapshot?.lastHydratedAt ||
        cleanExisting?.lastHydratedAt ||
        cleanIncoming?.lastHydratedAt ||
        null,
      snapshotUpdatedAt:
        winningSnapshot?.updatedAt ||
        cleanExisting?.snapshotUpdatedAt ||
        cleanIncoming?.snapshotUpdatedAt ||
        null,
      serverHead:
        winningSnapshot?.serverHead ||
        preferred?.serverHead ||
        fallback?.serverHead ||
        null,
      responseId:
        winningSnapshot?.responseId ||
        preferred?.responseId ||
        fallback?.responseId ||
        null,
      nextCursor: winningSnapshot
        ? winningSnapshot.nextCursor
        : preferred?.nextCursor ?? fallback?.nextCursor ?? null,
    },
    cleanExisting,
  )

  return mergedBase ? stripSensitiveFields(mergedBase) : null
}

function extractIncomingVolume(item) {
  if (!isPlainObject(item)) return null
  if (
    item.format === GEMINI_WEB_CONVERSATION_EXPORT_FORMAT &&
    isPlainObject(item.conversation) &&
    item.conversation.conversationId
  ) {
    if (
      item.schemaVersion !== undefined &&
      item.schemaVersion !== GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION
    ) {
      throw new Error(`Unsupported Gemini history schema version: ${item.schemaVersion}`)
    }
    const snap = sanitizeExportSnapshot(item.conversation)
    if (!snap) return null
    return {
      exportId: typeof item.exportId === 'string' ? item.exportId.trim() : '',
      index: {
        [snap.conversationId]: sanitizeExportIndexEntry({
          id: snap.conversationId,
          title: snap.title,
          pinned: snap.pinned,
          updatedAt: snap.updatedAt,
          hasSnapshot: true,
          completeness: snap.completeness,
          messageCount: snap.messageCount,
          turnCount: snap.turnCount,
          lastHydratedAt: snap.lastHydratedAt,
          snapshotUpdatedAt: snap.updatedAt,
          serverHead: snap.serverHead,
          responseId: snap.responseId,
          nextCursor: snap.nextCursor,
        }),
      },
      snapshots: { [snap.conversationId]: snap },
    }
  }

  const matchesArchive =
    item.scope === GEMINI_WEB_HISTORY_EXPORT_SCOPE ||
    item.format === GEMINI_WEB_HISTORY_EXPORT_FORMAT
  if (!matchesArchive) return null
  if (
    item.schemaVersion !== undefined &&
    item.schemaVersion !== GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION
  ) {
    throw new Error(`Unsupported Gemini history schema version: ${item.schemaVersion}`)
  }

  const index = isPlainObject(item.index) ? item.index : {}
  const snapshots = isPlainObject(item.snapshots) ? item.snapshots : {}
  return {
    exportId: typeof item.exportId === 'string' ? item.exportId.trim() : '',
    index,
    snapshots,
  }
}

export async function importGeminiHistoryData(input, { storage } = {}) {
  const volumes = Array.isArray(input) ? input : [input]
  const exportIds = new Set()
  const incomingIndex = {}
  const incomingSnapshots = {}
  let validVolumeCount = 0

  for (const rawVolume of volumes) {
    const parsed = extractIncomingVolume(rawVolume)
    if (!parsed) continue
    validVolumeCount += 1
    if (parsed.exportId) exportIds.add(parsed.exportId)

    for (const [id, entry] of Object.entries(parsed.index)) {
      const clean = sanitizeExportIndexEntry(entry, id)
      if (!clean) continue
      incomingIndex[clean.id] = mergeGeminiIndexEntries(incomingIndex[clean.id], clean)
    }

    for (const [id, record] of Object.entries(parsed.snapshots)) {
      const clean = sanitizeExportSnapshot(record, id)
      if (!clean) continue
      incomingSnapshots[clean.conversationId] = mergeGeminiSnapshotRecords(
        incomingSnapshots[clean.conversationId],
        clean,
      )
    }
  }

  if (exportIds.size > 1) {
    throw new Error(GEMINI_WEB_HISTORY_MIXED_EXPORT_IDS_ERROR)
  }

  const incomingIds = new Set([...Object.keys(incomingIndex), ...Object.keys(incomingSnapshots)])
  if (validVolumeCount === 0 || incomingIds.size === 0) {
    throw new Error(GEMINI_WEB_HISTORY_EMPTY_IMPORT_ERROR)
  }

  const resolved = await resolveStorage(storage)
  const existingIndex = await getGeminiWebConversationIndex(resolved)
  const incomingSnapshotIds = Object.keys(incomingSnapshots)
  const existingSnapshotsByKey = await readStorageEntriesInChunks(
    resolved,
    incomingSnapshotIds.map((id) => geminiSnapshotStorageKey(id)),
    GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE,
  )

  // Non-destructive merge: keep every existing local conversation untouched unless
  // explicitly merged with a newer/richer incoming record.
  const mergedIndex = { ...existingIndex }
  const writes = []
  let importedSnapshots = 0

  for (const id of incomingSnapshotIds) {
    const key = geminiSnapshotStorageKey(id)
    const existingSnap = isPlainObject(existingSnapshotsByKey[key])
      ? sanitizeExportSnapshot(existingSnapshotsByKey[key], id)
      : null
    const mergedSnap = mergeGeminiSnapshotRecords(existingSnap, incomingSnapshots[id])
    if (!mergedSnap) continue
    const existingJson = existingSnap ? JSON.stringify(existingSnap) : null
    const mergedJson = JSON.stringify(mergedSnap)
    if (existingJson !== mergedJson) {
      writes.push([key, mergedSnap])
      importedSnapshots += 1
    }
    mergedIndex[id] = mergeGeminiIndexEntries(
      mergedIndex[id],
      incomingIndex[id],
      mergedSnap,
    )
  }

  let importedConversations = 0
  for (const id of incomingIds) {
    if (!incomingSnapshots[id]) {
      mergedIndex[id] = mergeGeminiIndexEntries(mergedIndex[id], incomingIndex[id], null)
    }
    const beforeJson = existingIndex[id] ? JSON.stringify(existingIndex[id]) : null
    const afterJson = mergedIndex[id] ? JSON.stringify(mergedIndex[id]) : null
    if (beforeJson !== afterJson) {
      importedConversations += 1
    }
  }

  if (JSON.stringify(existingIndex) !== JSON.stringify(mergedIndex)) {
    writes.push([GEMINI_WEB_CONVERSATION_INDEX_KEY, mergedIndex])
  }

  if (writes.length > 0) {
    await writeStorageEntriesInChunks(resolved, writes, GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE)
  }

  const after = await getGeminiHistoryLibraryStats(resolved)
  return {
    importedAt: new Date().toISOString(),
    keysWritten: writes.length,
    importedConversations,
    importedSnapshots,
    after,
  }
}
