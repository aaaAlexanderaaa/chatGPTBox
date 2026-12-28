import { describe, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

import {
  HISTORY_AUTO_SYNC_MODES,
  createHistoryRequestWindow,
  getHistoryRequestIntervalMs,
  getNextAdaptiveSyncIntervalHours,
  normalizeHistoryAutoSyncMode,
  normalizeHistorySyncRpm,
  planHistoryRequestSlot,
  resolveHistorySyncAlarmAction,
} from '../src/services/history/sync-policy.mjs'
import {
  CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES,
  CHATGPT_WEB_HISTORY_SYNC_ALARM,
  createHistoryRequestWindow as createChatgptHistoryRequestWindow,
  getChatgptWebHistoryRequestIntervalMs,
  normalizeChatgptWebHistoryAutoSyncMode,
  normalizeHistorySyncRpm as normalizeChatgptHistorySyncRpm,
  planHistoryRequestSlot as planChatgptHistoryRequestSlot,
  resolveChatgptWebHistorySyncAlarmAction,
} from '../src/services/clients/chatgpt-web/conversation-sync-policy.mjs'
import {
  GEMINI_WEB_HISTORY_AUTO_SYNC_MODES,
  GEMINI_WEB_HISTORY_SYNC_ALARM,
  getGeminiWebHistoryAutoSyncIntervalHours,
  isGeminiWebHistoryAutoSyncAllowed,
  normalizeGeminiHistorySyncRpm,
  normalizeGeminiWebHistoryAutoSyncMode,
  planGeminiHistoryRequestSlot,
  resolveGeminiWebHistorySyncAlarmAction,
} from '../src/services/clients/gemini-web/history-sync-policy.mjs'
import {
  GEMINI_WEB_CONVERSATION_INDEX_KEY,
  GEMINI_WEB_CONVERSATION_META_KEY,
  GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX,
  GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD,
  applyGeminiWebCacheMutation,
  geminiSnapshotStorageKey,
  getGeminiHistoryLibraryStats,
  getGeminiWebConversationIndex,
  getGeminiWebConversationMeta,
  getGeminiWebConversationSnapshot,
  mergeGeminiIndexEntries,
  listCachedGeminiConversations,
  mergeGeminiConversationMessages,
  mutateGeminiWebConversationIndex,
  registerGeminiWebCacheMutationOwner,
  saveGeminiWebConversationSnapshot,
  selectGeminiHydrateCandidates,
  updateGeminiWebConversationMeta,
  upsertGeminiWebConversationIndex,
} from '../src/services/clients/gemini-web/history-cache.mjs'
import {
  DEFAULT_GEMINI_HISTORY_VOLUME_MAX_BYTES,
  GEMINI_WEB_HISTORY_EMPTY_IMPORT_ERROR,
  GEMINI_WEB_HISTORY_EXPORT_FORMAT,
  GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION,
  GEMINI_WEB_HISTORY_EXPORT_SCOPE,
  GEMINI_WEB_HISTORY_MIXED_EXPORT_IDS_ERROR,
  GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE,
  buildGeminiConversationExportFilename,
  buildGeminiConversationUrl,
  exportGeminiHistoryData,
  geminiConversationToJson,
  geminiConversationToMarkdown,
  importGeminiHistoryData,
  parseGeminiConversationReference,
  streamGeminiHistoryExport,
} from '../src/services/clients/gemini-web/history-transfer.mjs'
import {
  createGeminiHistorySyncController,
  isGeminiAccountPauseError,
  isGeminiRateLimitError,
} from '../src/background/gemini-web-history-sync.mjs'
import { EngineError } from '../src/engines/contract.mjs'
import {
  createGeminiWebService,
  GEMINI_WEB_RUNTIME_KEY,
} from '../src/background/gemini-web-service.mjs'
import { createGeminiPageDriver } from '../src/services/clients/gemini-web/page-driver.mjs'
import { runGeminiSameOriginBatchexecute } from '../src/services/clients/gemini-web/dom-driver.mjs'

function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(structuredClone(initial)))
  const getCalls = []
  const setCalls = []
  return {
    data,
    getCalls,
    setCalls,
    async getKeys() {
      return [...data.keys()]
    },
    async get(keys) {
      getCalls.push(keys)
      if (keys == null) {
        return Object.fromEntries([...data.entries()].map(([k, v]) => [k, structuredClone(v)]))
      }
      if (typeof keys === 'string') {
        return data.has(keys) ? { [keys]: structuredClone(data.get(keys)) } : {}
      }
      if (Array.isArray(keys)) {
        const out = {}
        for (const key of keys) {
          if (data.has(key)) out[key] = structuredClone(data.get(key))
        }
        return out
      }
      const out = {}
      for (const [key, fallback] of Object.entries(keys)) {
        out[key] = data.has(key) ? structuredClone(data.get(key)) : fallback
      }
      return out
    },
    async set(patch) {
      setCalls.push(Object.keys(patch))
      for (const [key, value] of Object.entries(patch)) {
        data.set(key, structuredClone(value))
      }
    },
  }
}

function makeTurnMessages(turnId, userText, assistantText, extra = {}) {
  return [
    {
      id: `${turnId}/user`,
      role: 'user',
      content: userText,
      nativeTurnId: turnId,
      nativeResponseId: extra.responseId || `rc_${turnId}`,
    },
    {
      id: `${turnId}/assistant`,
      role: 'assistant',
      content: assistantText,
      format: 'markdown',
      completed: extra.completed !== undefined ? extra.completed : true,
      nativeCompleted: extra.nativeCompleted !== undefined ? extra.nativeCompleted : true,
      supported: true,
      responseTimestamp: extra.responseTimestamp || '2026-12-28T00:00:00.000Z',
      nativeTurnId: turnId,
      nativeResponseId: extra.responseId || `rc_${turnId}`,
    },
  ]
}

describe('Shared history sync policy & Gemini/ChatGPT compatibility', () => {
  it('shares pure primitives cleanly and preserves ChatGPT re-export behavior', () => {
    expect(HISTORY_AUTO_SYNC_MODES).toEqual({ Off: 'off', Adaptive: 'adaptive', Fixed: 'fixed' })
    expect(CHATGPT_WEB_HISTORY_AUTO_SYNC_MODES).toBe(HISTORY_AUTO_SYNC_MODES)
    expect(GEMINI_WEB_HISTORY_AUTO_SYNC_MODES).toBe(HISTORY_AUTO_SYNC_MODES)
    expect(CHATGPT_WEB_HISTORY_SYNC_ALARM).toBe('chatgpt-web-conversation-sync')
    expect(GEMINI_WEB_HISTORY_SYNC_ALARM).toBe('gemini-web-conversation-sync')

    expect(normalizeHistoryAutoSyncMode('adaptive')).toBe('adaptive')
    expect(normalizeHistoryAutoSyncMode('bogus')).toBe('off')
    expect(normalizeChatgptWebHistoryAutoSyncMode('fixed')).toBe('fixed')
    expect(normalizeGeminiWebHistoryAutoSyncMode('invalid')).toBe('off')

    expect(normalizeHistorySyncRpm(99)).toBe(30)
    expect(normalizeChatgptHistorySyncRpm(99)).toBe(30)
    expect(normalizeChatgptHistorySyncRpm(0)).toBe(6)
    expect(getHistoryRequestIntervalMs(6)).toBe(10_000)
    expect(getChatgptWebHistoryRequestIntervalMs(30)).toBe(2_000)

    // Gemini clamps strictly to 1..20 with fallback 6
    expect(normalizeGeminiHistorySyncRpm(99)).toBe(20)
    expect(normalizeGeminiHistorySyncRpm(0)).toBe(6)
    expect(normalizeGeminiHistorySyncRpm(-5)).toBe(1)
    expect(normalizeGeminiHistorySyncRpm(12)).toBe(12)

    const samples = [0.8, 0.2, 0.5]
    let idx = 0
    const rand = () => samples[idx++] ?? 0.5
    const sharedWin = createHistoryRequestWindow(3, { now: 1_000_000, random: rand })
    expect(sharedWin.offsets).toEqual([12_000, 30_000, 48_000])

    idx = 0
    const cgWin = createChatgptHistoryRequestWindow(3, { now: 1_000_000, random: rand })
    expect(cgWin.offsets).toEqual([12_000, 30_000, 48_000])

    const sharedSlot = planHistoryRequestSlot(null, 6, { now: 1_000_000, random: () => 0.1 })
    const chatgptSlot = planChatgptHistoryRequestSlot(null, 6, { now: 1_000_000, random: () => 0.1 })
    const geminiSlot = planGeminiHistoryRequestSlot(null, 25, { now: 1_000_000, random: () => 0.1 })
    expect(sharedSlot.fireAt).toBe(chatgptSlot.fireAt)
    expect(chatgptSlot.schedule.offsets).toHaveLength(6)
    expect(geminiSlot.schedule.offsets).toHaveLength(20)

    expect(getNextAdaptiveSyncIntervalHours(6, false)).toBe(12)
    expect(getNextAdaptiveSyncIntervalHours(12, false)).toBe(24)
    expect(getNextAdaptiveSyncIntervalHours(24, true)).toBe(6)

    expect(
      resolveHistorySyncAlarmAction({ allowed: true, intervalHours: 6, existingAlarm: null }),
    ).toEqual({ action: 'create', delayInMinutes: 360 })
    expect(
      resolveChatgptWebHistorySyncAlarmAction({ allowed: false, intervalHours: 6 }),
    ).toEqual({ action: 'clear' })
    expect(
      resolveGeminiWebHistorySyncAlarmAction({
        allowed: true,
        intervalHours: 12,
        existingAlarm: { name: GEMINI_WEB_HISTORY_SYNC_ALARM },
        replaceExisting: false,
      }),
    ).toEqual({ action: 'keep' })
  })

  it('enforces Gemini opt-in enablement, safety lock, and account pause guards', () => {
    expect(
      getGeminiWebHistoryAutoSyncIntervalHours(
        { geminiWebHistoryAutoSyncMode: 'fixed', geminiWebHistorySyncIntervalHours: 24 },
        {},
      ),
    ).toBe(24)
    expect(
      getGeminiWebHistoryAutoSyncIntervalHours(
        { geminiWebHistoryAutoSyncMode: 'adaptive' },
        { adaptiveSyncIntervalHours: 12 },
      ),
    ).toBe(12)
    expect(
      getGeminiWebHistoryAutoSyncIntervalHours({ geminiWebHistoryAutoSyncMode: 'off' }, {}),
    ).toBeNull()

    const enabledCfg = {
      geminiWebEnabled: true,
      geminiWebHistorySyncEnabled: true,
      geminiWebHistoryAutoSyncMode: 'adaptive',
    }
    expect(isGeminiWebHistoryAutoSyncAllowed(enabledCfg, {})).toBe(true)
    expect(isGeminiWebHistoryAutoSyncAllowed({ ...enabledCfg, geminiWebEnabled: false }, {})).toBe(
      false,
    )
    expect(
      isGeminiWebHistoryAutoSyncAllowed(enabledCfg, { safetyLock: { reason: 'rate_limited' } }),
    ).toBe(false)
    expect(isGeminiWebHistoryAutoSyncAllowed(enabledCfg, {}, { accountPaused: true })).toBe(false)
  })
})

describe('Gemini conversation reference parsing, URLs, filenames, and Markdown export', () => {
  it('parses c_ IDs and gemini.google.com /app and /u/N/app links cleanly', () => {
    expect(parseGeminiConversationReference('c_abcdef1234567890')).toBe('c_abcdef1234567890')
    expect(parseGeminiConversationReference('https://gemini.google.com/app/abcdef1234567890')).toBe(
      'c_abcdef1234567890',
    )
    expect(
      parseGeminiConversationReference('https://gemini.google.com/u/0/app/abcdef1234567890?hl=en'),
    ).toBe('c_abcdef1234567890')
    expect(
      parseGeminiConversationReference('https://gemini.google.com/u/2/app/c_abcdef1234567890/'),
    ).toBe('c_abcdef1234567890')

    expect(() => parseGeminiConversationReference('')).toThrow()
    expect(() => parseGeminiConversationReference('https://chatgpt.com/c/abc12345')).toThrow()
    expect(() => parseGeminiConversationReference('https://gemini.google.com/app')).toThrow()
    expect(() => parseGeminiConversationReference('not-a-gemini-id')).toThrow()
  })

  it('builds canonical URLs, sanitized filenames, Markdown with YAML frontmatter, and clean JSON', () => {
    expect(buildGeminiConversationUrl('c_abcdef1234567890')).toBe(
      'https://gemini.google.com/app/abcdef1234567890',
    )
    expect(buildGeminiConversationUrl('')).toBe('https://gemini.google.com/app')

    const record = {
      conversationId: 'c_abcdef1234567890',
      title: 'Design Review: "API/v6.1" Notes',
      pinned: true,
      updatedAt: '2026-12-28T08:00:00.000Z',
      completeness: 'partial',
      nextCursor: 'older-cursor-token',
      accountSalt: 'secret-salt',
      accountFingerprint: 'f'.repeat(64),
      messages: [
        ...makeTurnMessages('r_1', 'Explain batchexecute', 'It batches RPC payloads.'),
        ...makeTurnMessages('r_2', 'How does pagination work?', 'Via `nextCursor`.'),
      ],
    }

    expect(buildGeminiConversationExportFilename(record, 'md')).toBe(
      'gemini-Design-Review-API-v6.1-Notes-abcdef12.md',
    )

    const md = geminiConversationToMarkdown(record)
    expect(md).toContain('---\nsource: gemini-web\nconversation_id: c_abcdef1234567890')
    expect(md).toContain('url: https://gemini.google.com/app/abcdef1234567890')
    expect(md).toContain('title: "Design Review: \\"API/v6.1\\" Notes"')
    expect(md).toContain('pinned: true')
    expect(md).toContain('updated_at: "2026-12-28T08:00:00.000Z"')
    expect(md).toContain('completeness: partial')
    expect(md).toContain('message_count: 4')
    expect(md).toContain('Warning: This Gemini conversation export is partial')
    expect(md).toContain('## User\n\nExplain batchexecute')
    expect(md).toContain('## Gemini\n\nIt batches RPC payloads.')
    expect(md.indexOf('Explain batchexecute')).toBeLessThan(md.indexOf('How does pagination work?'))
    expect(md).not.toContain('secret-salt')

    const jsonDoc = geminiConversationToJson(record)
    const serialized = JSON.stringify(jsonDoc)
    expect(jsonDoc.conversation.url).toBe('https://gemini.google.com/app/abcdef1234567890')
    expect(serialized).not.toContain('accountSalt')
    expect(serialized).not.toContain('accountFingerprint')
  })
})

describe('Multi-page hNvQHb merge & Gemini cache indexing', () => {
  it('merges newest-first pages chronologically oldest -> newest and deduplicates by nativeTurnId preferring completed/richer content', () => {
    // Page 0 (newest): turns r_2 (completed full) and r_3 (newest)
    const newestPage = {
      messages: [
        ...makeTurnMessages('r_2', 'Second prompt', 'Full completed second answer', {
          completed: true,
          responseTimestamp: '2026-12-28T01:02:00.000Z',
        }),
        ...makeTurnMessages('r_3', 'Third prompt', 'Third answer', {
          completed: true,
          responseTimestamp: '2026-12-28T01:03:00.000Z',
        }),
      ],
    }
    // Page 1 (older, overlapping r_2 with incomplete/shorter body): turns r_1 and r_2
    const olderPage = {
      messages: [
        ...makeTurnMessages('r_1', 'First prompt', 'First answer', {
          completed: true,
          responseTimestamp: '2026-12-28T01:01:00.000Z',
        }),
        ...makeTurnMessages('r_2', 'Second prompt', 'Partial...', {
          completed: false,
          nativeCompleted: false,
          responseTimestamp: null,
        }),
      ],
    }

    const merged = mergeGeminiConversationMessages([newestPage, olderPage])
    expect(merged.map((m) => `${m.nativeTurnId}:${m.role}`)).toEqual([
      'r_1:user',
      'r_1:assistant',
      'r_2:user',
      'r_2:assistant',
      'r_3:user',
      'r_3:assistant',
    ])
    const r2Assistant = merged.find((m) => m.nativeTurnId === 'r_2' && m.role === 'assistant')
    expect(r2Assistant.content).toBe('Full completed second answer')
    expect(r2Assistant.completed).toBe(true)
  })

  it('supports serialized meta updates, filtered listing, stats, and hydrate candidate selection', async () => {
    const storage = createMemoryStorage()

    // Concurrent meta updates must serialize without clobbering each other.
    await Promise.all([
      updateGeminiWebConversationMeta(async (meta) => {
        await Promise.resolve()
        return { ...meta, adaptiveSyncIntervalHours: 12 }
      }, storage),
      updateGeminiWebConversationMeta(async (meta) => {
        return { ...meta, lastSyncItemCount: 42 }
      }, storage),
    ])
    const meta = await getGeminiWebConversationMeta(storage)
    expect(meta.adaptiveSyncIntervalHours).toBe(12)
    expect(meta.lastSyncItemCount).toBe(42)

    await upsertGeminiWebConversationIndex(
      [
        { id: 'c_pinned_1', title: 'Alpha Plan', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_partial_2', title: 'Beta Debug', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' },
        { id: 'c_missing_3', title: 'Gamma Notes', pinned: false, updatedAt: '2026-12-28T03:00:00.000Z' },
        { id: 'c_stale_4', title: 'Delta Fresh', pinned: false, updatedAt: '2026-12-28T02:00:00.000Z' },
      ],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_pinned_1',
        title: 'Alpha Plan',
        pinned: true,
        updatedAt: '2026-12-28T05:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_1', 'Q1', 'A1'),
      },
      { storage, hydratedAt: '2026-12-28T05:01:00.000Z' },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_partial_2',
        title: 'Beta Debug',
        updatedAt: '2026-12-28T04:00:00.000Z',
        completeness: 'partial',
        nextCursor: 'cursor-older',
        messages: makeTurnMessages('r_2', 'Q2', 'A2'),
      },
      { storage, hydratedAt: '2026-12-28T04:01:00.000Z' },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_stale_4',
        title: 'Delta Fresh',
        updatedAt: '2026-12-28T02:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_4', 'Q4', 'A4'),
      },
      { storage, hydratedAt: '2026-12-28T02:01:00.000Z' },
    )
    // Now mark c_stale_4 as having a newer updatedAt in the list index.
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_stale_4', title: 'Delta Fresh', pinned: false, updatedAt: '2026-12-28T06:00:00.000Z' }],
      { syncedAt: '2026-12-28T06:00:00.000Z', storage },
    )

    const pinned = await listCachedGeminiConversations({ filter: 'pinned', storage })
    expect(pinned.items.map((x) => x.id)).toEqual(['c_pinned_1'])

    const hydrated = await listCachedGeminiConversations({ filter: 'hydrated', storage })
    expect(hydrated.items.map((x) => x.id)).toEqual(['c_stale_4', 'c_pinned_1', 'c_partial_2'])

    const missing = await listCachedGeminiConversations({ filter: 'missing', storage })
    expect(missing.items.map((x) => x.id)).toEqual(['c_missing_3'])

    const partial = await listCachedGeminiConversations({ filter: 'partial', storage })
    expect(partial.items.map((x) => x.id)).toEqual(['c_partial_2'])

    const searched = await listCachedGeminiConversations({ query: 'beta', storage })
    expect(searched.items.map((x) => x.id)).toEqual(['c_partial_2'])

    const stats = await getGeminiHistoryLibraryStats(storage)
    expect(stats).toEqual({
      conversationCount: 4,
      pinnedCount: 1,
      snapshotCount: 3,
      completeSnapshotCount: 2,
      partialSnapshotCount: 1,
      missingBodyCount: 1,
      totalMessages: 6,
    })

    const index = await getGeminiWebConversationIndex(storage)
    // Candidates: c_stale_4 (stale), c_partial_2 (partial), c_missing_3 (missing); c_pinned_1 is fresh & complete.
    const candidates = selectGeminiHydrateCandidates(index, { failedIds: ['c_missing_3'] })
    expect(candidates.map((c) => c.id)).toEqual(['c_stale_4', 'c_partial_2'])

    const withoutPartial = selectGeminiHydrateCandidates(index, { includePartial: false })
    expect(withoutPartial.map((c) => c.id)).toEqual(['c_stale_4', 'c_missing_3'])
  })
})

describe('Gemini history background sync controller', () => {
  const enabledConfig = {
    geminiWebEnabled: true,
    geminiWebHistorySyncEnabled: true,
    geminiWebHistorySyncRpm: 12,
    geminiWebHistorySyncOnlyWhenIdle: true,
  }

  it('syncs full pinned + unpinned pagination and paces requests within RPM window', async () => {
    const storage = createMemoryStorage()
    let clock = 1_700_000_000_000
    const delays = []
    const delay = vi.fn(async (ms) => {
      delays.push(ms)
      clock += ms
    })

    const listConversations = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'c_pin_1', title: 'Pinned', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: '' }),
      })
      .mockResolvedValueOnce({
        items: [
          { id: 'c_reg_1', title: 'Recent 1', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' },
          { id: 'c_reg_2', title: 'Recent 2', pinned: false, updatedAt: '2026-12-28T03:00:00.000Z' },
        ],
        nextCursor: JSON.stringify({ pinned: false, token: 'tok-2' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_reg_3', title: 'Older 3', pinned: false, updatedAt: '2026-12-28T02:00:00.000Z' }],
        nextCursor: null,
      })

    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      now: () => clock,
      delay,
      random: () => 0.2,
    })

    const result = await controller.syncConversationList({ mode: 'full', reason: 'manual_full' })
    expect(result.pagesCompleted).toBe(3)
    expect(result.itemsFetched).toBe(4)
    expect(result.newIds).toEqual(['c_pin_1', 'c_reg_1', 'c_reg_2', 'c_reg_3'])
    expect(result.meta.syncState.status).toBe('complete')
    expect(result.meta.requestStats.list).toBe(3)
    expect(delays.length).toBeGreaterThan(0)
    expect(listConversations).toHaveBeenNthCalledWith(1, { limit: 50 })
    expect(listConversations).toHaveBeenNthCalledWith(2, {
      cursor: JSON.stringify({ pinned: false, token: '' }),
      limit: 50,
    })
    expect(listConversations).toHaveBeenNthCalledWith(3, {
      cursor: JSON.stringify({ pinned: false, token: 'tok-2' }),
      limit: 50,
    })
  })

  it('stops incremental sync early once an unpinned page is unchanged and updates adaptive interval', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [
        { id: 'c_pin_1', title: 'Pinned', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_reg_1', title: 'Recent 1', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' },
      ],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    const listConversations = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'c_pin_1', title: 'Pinned', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: '' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_reg_1', title: 'Recent 1', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'older-page' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_should_not_read', title: 'Older', pinned: false, updatedAt: '2026-12-27T00:00:00.000Z' }],
        nextCursor: null,
      })

    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const res = await controller.syncConversationList({
      mode: 'incremental',
      automatic: true,
      reason: 'scheduled',
    })
    expect(listConversations).toHaveBeenCalledTimes(2)
    expect(res.pagesCompleted).toBe(2)
    expect(res.newIds).toEqual([])
    expect(res.updatedIds).toEqual([])
    expect(res.meta.adaptiveSyncIntervalHours).toBe(12)
  })

  it('defers automatic sync cleanly when Gemini has active runs (onlyWhenIdle)', async () => {
    const storage = createMemoryStorage()
    const listConversations = vi.fn()
    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, hasActiveRuns: () => true },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
    })

    const result = await controller.syncConversationList({
      mode: 'incremental',
      automatic: true,
      reason: 'scheduled',
    })
    expect(result).toMatchObject({ skipped: true, reason: 'busy' })
    expect(listConversations).not.toHaveBeenCalled()
  })

  it('pauses mid-sync and resumes cleanly from persisted nextCursor', async () => {
    const storage = createMemoryStorage()
    let controller
    const listConversations = vi
      .fn()
      .mockImplementationOnce(async () => {
        await controller.stopConversationSync()
        return {
          items: [{ id: 'c_page_1', title: 'Page 1', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' }],
          nextCursor: JSON.stringify({ pinned: false, token: 'cursor-page-2' }),
        }
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_page_2', title: 'Page 2', pinned: false, updatedAt: '2026-12-28T03:00:00.000Z' }],
        nextCursor: null,
      })

    controller = createGeminiHistorySyncController({
      geminiService: { listConversations, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const paused = await controller.syncConversationList({ mode: 'full' })
    expect(paused.paused).toBe(true)
    expect(paused.meta.syncState.status).toBe('paused')
    expect(paused.meta.syncState.nextCursor).toBe(
      JSON.stringify({ pinned: false, token: 'cursor-page-2' }),
    )
    expect(listConversations).toHaveBeenCalledTimes(1)

    const resumed = await controller.syncConversationList({ mode: 'full', resume: true })
    expect(resumed.paused).toBe(false)
    expect(resumed.meta.syncState.status).toBe('complete')
    expect(resumed.pagesCompleted).toBe(2)
    expect(listConversations).toHaveBeenNthCalledWith(2, {
      cursor: JSON.stringify({ pinned: false, token: 'cursor-page-2' }),
      limit: 50,
    })
    const index = await getGeminiWebConversationIndex(storage)
    expect(Object.keys(index).sort()).toEqual(['c_page_1', 'c_page_2'])
  })

  it('hydrates multi-page conversations chronologically and marks partial when capped', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [
        { id: 'c_long_1', title: 'Long Thread', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_capped_2', title: 'Huge Thread', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' },
      ],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    const readConversation = vi.fn(async ({ conversationId, cursor }) => {
      if (conversationId === 'c_long_1') {
        if (!cursor) {
          return {
            conversationId,
            messages: makeTurnMessages('r_2', 'Second', 'Answer 2'),
            serverHead: 'r_2',
            responseId: 'rc_r_2',
            headCompleted: true,
            nextCursor: 'c1-older',
          }
        }
        return {
          conversationId,
          messages: makeTurnMessages('r_1', 'First', 'Answer 1'),
          serverHead: 'r_2',
          responseId: 'rc_r_2',
          headCompleted: true,
          nextCursor: null,
        }
      }
      // c_capped_2 keeps returning nextCursor beyond cap (maxPagesPerConversation = 2)
      return {
        conversationId,
        messages: makeTurnMessages(cursor ? 'r_old' : 'r_new', 'Q', 'A'),
        serverHead: 'r_new',
        responseId: 'rc_r_new',
        headCompleted: true,
        nextCursor: cursor ? 'c2-even-older' : 'c2-older',
      }
    })

    const controller = createGeminiHistorySyncController({
      geminiService: { readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const meta = await controller.hydrateConversations({
      maxPagesPerConversation: 2,
      retryCount: 0,
    })
    expect(meta.hydrateState.status).toBe('complete')
    expect(meta.hydrateState.hydrated).toBe(2)

    const longSnap = await getGeminiWebConversationSnapshot('c_long_1', storage)
    expect(longSnap.completeness).toBe('complete')
    expect(longSnap.nextCursor).toBeNull()
    expect(longSnap.messages.map((m) => m.id)).toEqual([
      'r_1/user',
      'r_1/assistant',
      'r_2/user',
      'r_2/assistant',
    ])

    const cappedSnap = await getGeminiWebConversationSnapshot('c_capped_2', storage)
    expect(cappedSnap.completeness).toBe('partial')
    expect(cappedSnap.nextCursor).toBe('c2-even-older')
    expect(cappedSnap.pagesLoaded).toBe(2)
  })

  it('latches 429 safetyLock, blocks further reads until unlockConversationSync, and does NOT latch on accountPause', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_one_1', title: 'One', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )
    const clearAlarm = vi.fn(async () => true)

    // 1) Account pause / sign-in required MUST NOT trip 429 safetyLock.
    const accountPauseErr = Object.assign(new Error('Sign in to Gemini in this browser.'), {
      code: 'GEMINI_SIGN_IN_REQUIRED',
      accountBlocked: true,
    })
    const listConversations = vi.fn().mockRejectedValueOnce(accountPauseErr)
    const readConversation = vi.fn().mockRejectedValueOnce(accountPauseErr)

    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      browser: { alarms: { clear: clearAlarm } },
      delay: async () => {},
      random: () => 0,
    })

    await expect(controller.syncConversationList({ mode: 'full' })).rejects.toThrow(
      'Sign in to Gemini',
    )
    let meta = await getGeminiWebConversationMeta(storage)
    expect(meta.safetyLock).toBeNull()
    expect(meta.syncState.status).toBe('paused')
    expect(meta.syncState.pauseReason).toBe('account_paused')

    await expect(controller.hydrateConversations({ retryCount: 0 })).rejects.toThrow(
      'Sign in to Gemini',
    )
    meta = await getGeminiWebConversationMeta(storage)
    expect(meta.safetyLock).toBeNull()
    expect(meta.hydrateState.status).toBe('paused')
    expect(meta.hydrateState.pauseReason).toBe('account_paused')

    // 2) HTTP 429 MUST latch safetyLock, clear alarm, and reject further reads until manual unlock.
    readConversation.mockRejectedValueOnce(
      Object.assign(new Error('Gemini history request failed (HTTP 429).'), {
        code: 'ENGINE_NOT_READY',
      }),
    )
    await expect(controller.hydrateConversations({ retryCount: 0 })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_RATE_LIMITED',
      status: 429,
    })
    meta = await getGeminiWebConversationMeta(storage)
    expect(meta.safetyLock).toMatchObject({ reason: 'rate_limited', status: 429 })
    expect(meta.hydrateState.status).toBe('rate_limited')
    expect(clearAlarm).toHaveBeenCalledWith(GEMINI_WEB_HISTORY_SYNC_ALARM)

    await expect(controller.syncConversationList({ mode: 'incremental', automatic: true })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_RATE_LIMITED',
    })
    expect(listConversations).toHaveBeenCalledTimes(1)

    // Manual unlock clears safetyLock and permits reads again.
    const unlocked = await controller.unlockConversationSync()
    expect(unlocked.safetyLock).toBeNull()
    expect(unlocked.hydrateState.status).toBe('paused')

    readConversation.mockResolvedValueOnce({
      conversationId: 'c_one_1',
      messages: makeTurnMessages('r_1', 'Hello', 'World'),
      serverHead: 'r_1',
      responseId: 'rc_r_1',
      headCompleted: true,
      nextCursor: null,
    })
    const afterUnlock = await controller.hydrateConversations({ retryCount: 0 })
    expect(afterUnlock.hydrateState.status).toBe('complete')
    expect(afterUnlock.hydrateState.hydrated).toBe(1)
  })

  it('opens circuit breaker after 5 consecutive failures, supports reset/retry/clear and startup reconciliation', async () => {
    const storage = createMemoryStorage()
    const items = Array.from({ length: 7 }, (_, i) => ({
      id: `c_fail_${i + 1}`,
      title: `Chat ${i + 1}`,
      pinned: false,
      updatedAt: `2026-12-28T0${7 - i}:00:00.000Z`,
    }))
    await upsertGeminiWebConversationIndex(items, {
      syncedAt: '2026-12-28T08:00:00.000Z',
      storage,
    })

    const readConversation = vi.fn().mockRejectedValue(new Error('Transient network error'))
    const controller = createGeminiHistorySyncController({
      geminiService: { readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const meta = await controller.hydrateConversations({ retryCount: 0 })
    expect(GEMINI_WEB_HISTORY_HYDRATE_CIRCUIT_THRESHOLD).toBe(5)
    expect(readConversation).toHaveBeenCalledTimes(5)
    expect(meta.hydrateState.status).toBe('circuit_open')
    expect(meta.hydrateState.failed).toBe(5)
    expect(meta.hydrateState.nextIndex).toBe(5)
    expect(meta.safetyLock).toBeNull()

    // New un-resumed run is rejected while circuit is open.
    await expect(controller.hydrateConversations({ resume: false })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_HYDRATE_CIRCUIT_OPEN',
    })

    // Resetting circuit transitions to paused with consecutiveFailures = 0.
    const resetMeta = await controller.resetHydrateCircuit()
    expect(resetMeta.hydrateState.status).toBe('paused')
    expect(resetMeta.hydrateState.consecutiveFailures).toBe(0)

    // Retry single failed conversation succeeds and removes it from failures list.
    readConversation.mockResolvedValueOnce({
      conversationId: 'c_fail_1',
      messages: makeTurnMessages('r_1', 'Q', 'Recovered'),
      serverHead: 'r_1',
      responseId: 'rc_r_1',
      headCompleted: true,
      nextCursor: null,
    })
    const retried = await controller.retryHydrateFailure('c_fail_1')
    expect(retried.hydrateFailures.c_fail_1).toBeUndefined()
    expect(Object.keys(retried.hydrateFailures)).toHaveLength(4)

    const cleared = await controller.clearHydrateFailures()
    expect(cleared.hydrateFailures).toEqual({})

    // Simulate SW restart with stale running / pause_requested states.
    await updateGeminiWebConversationMeta(
      (current) => ({
        ...current,
        syncState: { status: 'running', nextCursor: 'abc' },
        hydrateState: { status: 'pause_requested', nextIndex: 2 },
      }),
      storage,
    )
    const reconciled = await controller.reconcileHydrateState()
    expect(reconciled.syncState.status).toBe('paused')
    expect(reconciled.hydrateState.status).toBe('paused')
  })

  it('reads conversations for export from cache or live multi-page fetch', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_exp_1234', title: 'Exportable Chat', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' }],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    const readConversation = vi
      .fn()
      .mockResolvedValueOnce({
        conversationId: 'c_exp_1234',
        messages: makeTurnMessages('r_2', 'Q2', 'A2'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: 'older-page',
      })
      .mockResolvedValueOnce({
        conversationId: 'c_exp_1234',
        messages: makeTurnMessages('r_1', 'Q1', 'A1'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: null,
      })

    const controller = createGeminiHistorySyncController({
      geminiService: { readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
    })

    // cachedOnly returns null on cache miss without calling network.
    expect(
      await controller.readConversationForExport('https://gemini.google.com/u/0/app/exp_1234', {
        cachedOnly: true,
      }),
    ).toBeNull()
    expect(readConversation).not.toHaveBeenCalled()

    // Live fetch merges all pages chronologically and caches snapshot.
    const fetched = await controller.readConversationForExport(
      'https://gemini.google.com/app/exp_1234',
    )
    expect(readConversation).toHaveBeenCalledTimes(2)
    expect(fetched.completeness).toBe('complete')
    expect(fetched.title).toBe('Exportable Chat')
    expect(fetched.messages.map((m) => m.id)).toEqual([
      'r_1/user',
      'r_1/assistant',
      'r_2/user',
      'r_2/assistant',
    ])

    // Subsequent non-refresh call uses complete fresh cache with zero network calls.
    const fromCache = await controller.readConversationForExport('c_exp_1234')
    expect(readConversation).toHaveBeenCalledTimes(2)
    expect(fromCache.messageCount).toBe(4)

    // refresh: true forces a fresh network read even when cache is complete.
    readConversation.mockResolvedValueOnce({
      conversationId: 'c_exp_1234',
      messages: [
        ...makeTurnMessages('r_1', 'Q1', 'A1'),
        ...makeTurnMessages('r_2', 'Q2', 'A2'),
        ...makeTurnMessages('r_3', 'Q3', 'A3'),
      ],
      serverHead: 'r_3',
      responseId: 'rc_3',
      headCompleted: true,
      nextCursor: null,
    })
    const refreshed = await controller.readConversationForExport('c_exp_1234', { refresh: true })
    expect(readConversation).toHaveBeenCalledTimes(3)
    expect(refreshed.messageCount).toBe(6)
  })

  it('supports refreshListFirst, cooperative hydrate pause/resume, ENGINE_BUSY pause, and isIdle deferral', async () => {
    const storage = createMemoryStorage()
    const listConversations = vi.fn().mockResolvedValueOnce({
      items: [
        { id: 'c_hr_1', title: 'First', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_hr_2', title: 'Second', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' },
      ],
      nextCursor: null,
    })
    let controller
    const readConversation = vi
      .fn()
      .mockImplementationOnce(async ({ conversationId }) => {
        await controller.stopConversationHydrate()
        return {
          conversationId,
          messages: makeTurnMessages('r_1', 'Q1', 'A1'),
          serverHead: 'r_1',
          responseId: 'rc_1',
          headCompleted: true,
          nextCursor: null,
        }
      })
      .mockRejectedValueOnce(
        Object.assign(new Error('Wait for the active Gemini history check.'), {
          code: 'ENGINE_BUSY',
        }),
      )
      .mockResolvedValueOnce({
        conversationId: 'c_hr_2',
        messages: makeTurnMessages('r_2', 'Q2', 'A2'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: null,
      })

    let idle = false
    controller = createGeminiHistorySyncController({
      geminiService: { listConversations, readConversation, isIdle: () => idle },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    // isIdle() === false defers automatic sync cleanly.
    const deferred = await controller.syncConversationList({
      mode: 'incremental',
      automatic: true,
    })
    expect(deferred).toMatchObject({ skipped: true, reason: 'busy' })
    expect(listConversations).not.toHaveBeenCalled()

    idle = true
    // Hydrate with refreshListFirst fetches list, completes c_hr_1, then pauses before c_hr_2.
    const pausedMeta = await controller.hydrateConversations({
      refreshListFirst: true,
      retryCount: 0,
    })
    expect(listConversations).toHaveBeenCalledTimes(1)
    expect(readConversation).toHaveBeenCalledTimes(1)
    expect(pausedMeta.hydrateState.status).toBe('paused')
    expect(pausedMeta.hydrateState.hydrated).toBe(1)
    expect(pausedMeta.hydrateState.nextIndex).toBe(1)

    // Resume hits ENGINE_BUSY on c_hr_2 -> pauses cleanly without tripping 429 lock or failing permanently.
    await expect(controller.hydrateConversations({ resume: true, retryCount: 0 })).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    const busyMeta = await getGeminiWebConversationMeta(storage)
    expect(busyMeta.safetyLock).toBeNull()
    expect(busyMeta.hydrateState.status).toBe('paused')
    expect(busyMeta.hydrateState.pauseReason).toBe('busy')
    expect(busyMeta.hydrateFailures.c_hr_2).toBeUndefined()

    // Resume again succeeds on c_hr_2 and finishes.
    const finalMeta = await controller.hydrateConversations({ resume: true, retryCount: 0 })
    expect(finalMeta.hydrateState.status).toBe('complete')
    expect(finalMeta.hydrateState.hydrated).toBe(2)
  })
})

describe('Multi-volume streaming export & non-destructive idempotent import', () => {
  it('splits into multiple volumes under byte cap, chunks reads at 40 keys, and strips secrets', async () => {
    expect(DEFAULT_GEMINI_HISTORY_VOLUME_MAX_BYTES).toBe(16 * 1024 * 1024)
    expect(GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE).toBe(40)

    const storage = createMemoryStorage()
    const index = {}
    // Seed 45 conversations (> 40 chunk size) including poisoned secret fields on raw storage objects.
    for (let i = 1; i <= 45; i += 1) {
      const id = `c_conv_${String(i).padStart(4, '0')}`
      index[id] = {
        id,
        title: `Conversation ${i}`,
        pinned: i <= 2,
        updatedAt: `2026-12-28T00:${String(i).padStart(2, '0')}:00.000Z`,
        hasSnapshot: true,
        completeness: i === 45 ? 'partial' : 'complete',
        messageCount: 2,
        turnCount: 1,
        accountSalt: 'LEAKED_SALT',
        accountFingerprint: 'b'.repeat(64),
        tabId: 99,
      }
      storage.data.set(geminiSnapshotStorageKey(id), {
        conversationId: id,
        title: `Conversation ${i}`,
        pinned: i <= 2,
        updatedAt: `2026-12-28T00:${String(i).padStart(2, '0')}:00.000Z`,
        completeness: i === 45 ? 'partial' : 'complete',
        nextCursor: i === 45 ? 'older-cursor' : null,
        messages: makeTurnMessages(`r_${i}`, `Question ${i}`, 'A'.repeat(300)),
        accountSalt: 'LEAKED_SALT',
        accountFingerprint: 'b'.repeat(64),
        accessToken: 'LEAKED_TOKEN',
      })
    }
    storage.data.set(GEMINI_WEB_CONVERSATION_INDEX_KEY, index)

    const streamedVolumes = []
    storage.getCalls.length = 0
    const streamed = await streamGeminiHistoryExport({
      storage,
      maxVolumeBytes: 8_000,
      async writeVolume(vol) {
        streamedVolumes.push(vol)
      },
    })

    // Chunked storage.get calls never exceed 40 keys per call.
    const arrayReads = storage.getCalls.filter((arg) => Array.isArray(arg))
    expect(arrayReads.some((chunk) => chunk.length === 40)).toBe(true)
    expect(arrayReads.every((chunk) => chunk.length <= 40)).toBe(true)

    expect(streamed.summary).toEqual({
      conversationCount: 45,
      snapshotCount: 45,
      completeSnapshotCount: 44,
      partialSnapshotCount: 1,
      messageCount: 90,
      volumeCount: streamedVolumes.length,
    })
    expect(streamedVolumes.length).toBeGreaterThan(2)

    const seenSnapshotIds = new Set()
    for (let i = 0; i < streamedVolumes.length; i += 1) {
      const vol = streamedVolumes[i]
      expect(vol.format).toBe(GEMINI_WEB_HISTORY_EXPORT_FORMAT)
      expect(vol.scope).toBe(GEMINI_WEB_HISTORY_EXPORT_SCOPE)
      expect(vol.schemaVersion).toBe(GEMINI_WEB_HISTORY_EXPORT_SCHEMA_VERSION)
      expect(vol.exportId).toBe(streamed.exportId)
      expect(vol.volume).toEqual({ index: i + 1, count: streamedVolumes.length })
      if (i === 0) expect(Object.keys(vol.index)).toHaveLength(45)
      else expect(vol.index).toEqual({})
      for (const id of Object.keys(vol.snapshots)) seenSnapshotIds.add(id)

      const rawJson = JSON.stringify(vol)
      expect(rawJson).not.toContain('accountSalt')
      expect(rawJson).not.toContain('accountFingerprint')
      expect(rawJson).not.toContain('LEAKED_SALT')
      expect(rawJson).not.toContain('LEAKED_TOKEN')
      expect(rawJson).not.toContain('tabId')
    }
    expect(seenSnapshotIds.size).toBe(45)
  })

  it('rejects mixed exportIds and empty/unrelated imports', async () => {
    const storage = createMemoryStorage()
    const volA = {
      format: GEMINI_WEB_HISTORY_EXPORT_FORMAT,
      scope: GEMINI_WEB_HISTORY_EXPORT_SCOPE,
      schemaVersion: 1,
      exportId: 'exp-1',
      index: { c_a_1234: { id: 'c_a_1234', title: 'A' } },
      snapshots: {},
    }
    const volB = {
      format: GEMINI_WEB_HISTORY_EXPORT_FORMAT,
      scope: GEMINI_WEB_HISTORY_EXPORT_SCOPE,
      schemaVersion: 1,
      exportId: 'exp-2',
      index: { c_b_1234: { id: 'c_b_1234', title: 'B' } },
      snapshots: {},
    }

    await expect(importGeminiHistoryData([volA, volB], { storage })).rejects.toThrow(
      GEMINI_WEB_HISTORY_MIXED_EXPORT_IDS_ERROR,
    )
    await expect(
      importGeminiHistoryData({ scope: 'chatgpt-web-history', storage: {} }, { storage }),
    ).rejects.toThrow(GEMINI_WEB_HISTORY_EMPTY_IMPORT_ERROR)
  })

  it('merges non-destructively & idempotently, preferring newer/complete/richer while preserving local-only chats & safetyLock', async () => {
    const sourceStorage = createMemoryStorage()
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_newer_wins',
        title: 'Updated From Backup',
        updatedAt: '2026-12-28T10:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_new', 'New Q', 'New A'),
      },
      { storage: sourceStorage },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_complete_wins',
        title: 'Complete Backup',
        updatedAt: '2026-12-28T05:00:00.000Z',
        completeness: 'complete',
        messages: [
          ...makeTurnMessages('r_1', 'Q1', 'A1'),
          ...makeTurnMessages('r_2', 'Q2', 'A2'),
        ],
      },
      { storage: sourceStorage },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_stale_ignored',
        title: 'Old Backup Copy',
        updatedAt: '2026-12-28T01:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_old', 'Old Q', 'Old A'),
      },
      { storage: sourceStorage },
    )

    const exported = await exportGeminiHistoryData({ storage: sourceStorage })
    expect(exported.volumes).toHaveLength(1)

    // Target storage has:
    // - c_local_only (must NOT be deleted!)
    // - c_newer_wins (older version)
    // - c_complete_wins (same updatedAt, but partial!)
    // - c_stale_ignored (newer local copy that must win over older import!)
    // - Existing safetyLock and syncState in meta (must NOT be overwritten!)
    const targetStorage = createMemoryStorage({
      [GEMINI_WEB_CONVERSATION_META_KEY]: {
        safetyLock: { reason: 'rate_limited', status: 429, triggeredAt: '2026-12-28T09:00:00.000Z' },
        syncState: { status: 'rate_limited' },
        adaptiveSyncIntervalHours: 24,
      },
    })
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_local_only',
        title: 'Local Exclusive',
        updatedAt: '2026-12-28T06:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_local', 'Local Q', 'Local A'),
      },
      { storage: targetStorage },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_newer_wins',
        title: 'Older Local',
        updatedAt: '2026-12-28T04:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_old', 'Old Q', 'Old A'),
      },
      { storage: targetStorage },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_complete_wins',
        title: 'Partial Local',
        updatedAt: '2026-12-28T05:00:00.000Z',
        completeness: 'partial',
        nextCursor: 'missing-older',
        messages: makeTurnMessages('r_2', 'Q2', 'A2'),
      },
      { storage: targetStorage },
    )
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: 'c_stale_ignored',
        title: 'Newer Local Copy',
        updatedAt: '2026-12-28T09:00:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_fresh', 'Fresh Q', 'Fresh A'),
      },
      { storage: targetStorage },
    )

    const firstImport = await importGeminiHistoryData(exported.volumes, { storage: targetStorage })
    expect(firstImport.importedSnapshots).toBe(2) // c_newer_wins + c_complete_wins
    expect(firstImport.keysWritten).toBe(3) // 2 snapshots + index
    expect(firstImport.after).toEqual({
      conversationCount: 4,
      pinnedCount: 0,
      snapshotCount: 4,
      completeSnapshotCount: 4,
      partialSnapshotCount: 0,
      missingBodyCount: 0,
      totalMessages: 10,
    })

    // Local-only preserved
    expect((await getGeminiWebConversationSnapshot('c_local_only', targetStorage)).title).toBe(
      'Local Exclusive',
    )
    // Newer import won
    expect((await getGeminiWebConversationSnapshot('c_newer_wins', targetStorage)).title).toBe(
      'Updated From Backup',
    )
    // Complete beat partial
    const completeMerged = await getGeminiWebConversationSnapshot('c_complete_wins', targetStorage)
    expect(completeMerged.completeness).toBe('complete')
    expect(completeMerged.messageCount).toBe(4)
    // Newer local beat stale import
    expect((await getGeminiWebConversationSnapshot('c_stale_ignored', targetStorage)).title).toBe(
      'Newer Local Copy',
    )
    // Meta safetyLock & sync bookkeeping preserved untouched
    const targetMeta = await getGeminiWebConversationMeta(targetStorage)
    expect(targetMeta.safetyLock).toMatchObject({ reason: 'rate_limited', status: 429 })
    expect(targetMeta.syncState.status).toBe('rate_limited')
    expect(targetMeta.adaptiveSyncIntervalHours).toBe(24)

    // Exact prefix check
    expect(
      targetStorage.data.has(`${GEMINI_WEB_CONVERSATION_SNAPSHOT_KEY_PREFIX}c_local_only`),
    ).toBe(true)

    // Re-importing the exact same archive is strictly idempotent (zero keys written).
    const secondImport = await importGeminiHistoryData(exported.volumes, { storage: targetStorage })
    expect(secondImport.keysWritten).toBe(0)
    expect(secondImport.importedSnapshots).toBe(0)
    expect(secondImport.importedConversations).toBe(0)

    // Higher messageCount wins when updatedAt and completeness tie, and selected export filters IDs.
    const richerExport = await exportGeminiHistoryData({
      storage: targetStorage,
      conversationIds: ['c_local_only'],
    })
    expect(richerExport.summary.conversationCount).toBe(1)
    expect(Object.keys(richerExport.volumes[0].snapshots)).toEqual(['c_local_only'])
    richerExport.volumes[0].snapshots.c_local_only.messages.push(
      ...makeTurnMessages('r_extra', 'Extra Q', 'Extra A'),
    )
    richerExport.volumes[0].snapshots.c_local_only.messageCount = 4
    const tieImport = await importGeminiHistoryData(richerExport.volumes, { storage: targetStorage })
    expect(tieImport.importedSnapshots).toBe(1)
    expect((await getGeminiWebConversationSnapshot('c_local_only', targetStorage)).messageCount).toBe(
      4,
    )
  })

  it('roundtrips a multi-volume 45-conversation archive with 40-key chunked writes', async () => {
    const src = createMemoryStorage()
    for (let i = 1; i <= 45; i += 1) {
      const id = `c_mv_${String(i).padStart(4, '0')}`
      await saveGeminiWebConversationSnapshot(
        {
          conversationId: id,
          title: `Multi ${i}`,
          updatedAt: `2026-12-28T01:${String(i).padStart(2, '0')}:00.000Z`,
          completeness: 'complete',
          messages: makeTurnMessages(`r_${i}`, `Prompt ${i}`, 'X'.repeat(250)),
        },
        { storage: src },
      )
    }

    const exported = await exportGeminiHistoryData({ storage: src, maxVolumeBytes: 8_000 })
    expect(exported.volumes.length).toBeGreaterThan(2)

    const dst = createMemoryStorage()
    const imported = await importGeminiHistoryData(exported.volumes, { storage: dst })
    expect(imported.importedConversations).toBe(45)
    expect(imported.importedSnapshots).toBe(45)
    expect(imported.after.conversationCount).toBe(45)
    expect(imported.after.snapshotCount).toBe(45)
    expect(dst.setCalls.every((keys) => keys.length <= GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE)).toBe(
      true,
    )
    expect(dst.setCalls.some((keys) => keys.length === GEMINI_WEB_HISTORY_STORAGE_CHUNK_SIZE)).toBe(
      true,
    )
  })

  it('prevents ghost snapshots on partial-volume import, reports missingVolumes, and keeps missing bodies hydratable (P1-4)', async () => {
    const src = createMemoryStorage()
    for (let i = 1; i <= 12; i += 1) {
      const id = `c_part_${String(i).padStart(4, '0')}`
      await saveGeminiWebConversationSnapshot(
        {
          conversationId: id,
          title: `Partial Vol Chat ${i}`,
          updatedAt: `2026-12-28T01:${String(i).padStart(2, '0')}:00.000Z`,
          completeness: 'complete',
          messages: makeTurnMessages(`r_${i}`, `Prompt ${i}`, 'Z'.repeat(500)),
        },
        { storage: src },
      )
    }

    const exported = await exportGeminiHistoryData({ storage: src, maxVolumeBytes: 4_000 })
    expect(exported.volumes.length).toBeGreaterThanOrEqual(2)

    const vol1 = exported.volumes[0]
    const vol1SnapIds = new Set(Object.keys(vol1.snapshots))
    const missingFromVol1Ids = Object.keys(vol1.index).filter((id) => !vol1SnapIds.has(id))
    expect(missingFromVol1Ids.length).toBeGreaterThan(0)

    const dst = createMemoryStorage()
    // Pre-seed one local verified snapshot whose backup snapshot lives in volume 2:
    // partial import of volume 1 must preserve this existing local snapshot.
    const preservedId = missingFromVol1Ids[0]
    await saveGeminiWebConversationSnapshot(
      {
        conversationId: preservedId,
        title: 'Local Verified Copy',
        updatedAt: '2026-12-28T00:01:00.000Z',
        completeness: 'complete',
        messages: makeTurnMessages('r_local', 'Local Q', 'Local A'),
      },
      { storage: dst },
    )

    const partialImport = await importGeminiHistoryData([vol1], { storage: dst })
    expect(partialImport.expectedVolumeCount).toBe(exported.volumes.length)
    expect(partialImport.missingVolumes).toEqual(
      Array.from({ length: exported.volumes.length - 1 }, (_, i) => i + 2),
    )

    const index = await getGeminiWebConversationIndex(dst)
    // Entries whose snapshots were NOT in volume 1 and NOT local must have hasSnapshot:false!
    for (const missingId of missingFromVol1Ids.slice(1)) {
      expect(index[missingId]).toMatchObject({
        id: missingId,
        hasSnapshot: false,
        completeness: null,
        messageCount: 0,
        turnCount: 0,
        lastHydratedAt: null,
        snapshotUpdatedAt: null,
      })
    }
    // Pre-existing local verified snapshot is preserved.
    expect(index[preservedId].hasSnapshot).toBe(true)
    expect(index[preservedId].messageCount).toBe(2)

    // Hydrate candidate selection MUST pick up the missing-volume entries!
    const candidates = selectGeminiHydrateCandidates(index)
    const candidateIds = new Set(candidates.map((c) => c.id))
    for (const missingId of missingFromVol1Ids.slice(1)) {
      expect(candidateIds.has(missingId)).toBe(true)
    }

    // Importing the remaining volumes later populates those bodies cleanly with missingVolumes: [].
    const fullImport = await importGeminiHistoryData(exported.volumes, { storage: dst })
    expect(fullImport.missingVolumes).toEqual([])
    expect(fullImport.expectedVolumeCount).toBe(exported.volumes.length)
    expect(fullImport.after.missingBodyCount).toBe(0)
    expect(fullImport.after.snapshotCount).toBe(12)
  })

  it('serializes applyGeminiWebCacheMutation mergeImport against concurrent index writes without clobbering (P1-4)', async () => {
    const storage = createMemoryStorage()
    await Promise.all([
      upsertGeminiWebConversationIndex(
        [{ id: 'c_live_sync', title: 'Live Sync', updatedAt: '2026-12-28T05:00:00.000Z' }],
        { syncedAt: '2026-12-28T05:00:00.000Z', storage },
      ),
      applyGeminiWebCacheMutation(
        'mergeImport',
        {
          entries: {
            c_imported_only: {
              id: 'c_imported_only',
              title: 'Imported Meta Only',
              updatedAt: '2026-12-28T04:00:00.000Z',
              hasSnapshot: true,
              completeness: 'complete',
              messageCount: 10,
            },
          },
          snapshotsById: {},
        },
        { storage },
      ),
    ])

    const index = await getGeminiWebConversationIndex(storage)
    expect(Object.keys(index).sort()).toEqual(['c_imported_only', 'c_live_sync'])
    // Without snapshotsById, mergeImport must NOT fabricate a ghost snapshot.
    expect(index.c_imported_only).toMatchObject({
      hasSnapshot: false,
      completeness: null,
      messageCount: 0,
      turnCount: 0,
    })

    // Registering local owner keeps mutateGeminiWebConversationIndex local when storage is provided.
    registerGeminiWebCacheMutationOwner()
    const res = await mutateGeminiWebConversationIndex(
      'mergeImport',
      {
        entries: {
          c_imported_2: { id: 'c_imported_2', title: 'Second', updatedAt: '2026-12-28T03:00:00.000Z' },
        },
      },
      { storage },
    )
    expect(res.indexWritten).toBe(true)
    expect((await getGeminiWebConversationIndex(storage)).c_imported_2).toBeTruthy()

    // In a UI document context without local owner or custom storage, delegate via runtime.sendMessage.
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValueOnce({
      entries: {},
      importedConversations: 1,
      indexWritten: true,
    })
    vi.stubGlobal('document', {})
    try {
      const { mutateGeminiWebConversationIndex: uiMutate } = await import(
        '../src/services/clients/gemini-web/history-cache.mjs?ui-context'
      )
      await uiMutate('mergeImport', { entries: { c_ui: { id: 'c_ui', title: 'From UI' } } })
      expect(sendSpy).toHaveBeenCalledWith({
        type: RuntimeMessage.GeminiWebCacheMutation,
        data: {
          method: 'mergeImport',
          payload: { entries: { c_ui: { id: 'c_ui', title: 'From UI' } } },
        },
      })
    } finally {
      vi.unstubAllGlobals()
      sendSpy.mockRestore()
    }
  })
})

describe('v6.1.0 blind-review fixes (P1-1, P1-2, P1-3, P1-5, P2-2, P2-3)', () => {
  const enabledConfig = {
    geminiWebEnabled: true,
    geminiWebHistorySyncEnabled: true,
    geminiWebHistorySyncRpm: 12,
    geminiWebHistorySyncOnlyWhenIdle: true,
  }

  it('retries EngineError ENGINE_NOT_READY 5xx/unavailable reads, records hydrateFailures, and trips circuit_open after 5 failures (P1-1)', async () => {
    const storage = createMemoryStorage()
    const items = Array.from({ length: 6 }, (_, i) => ({
      id: `c_err_${i + 1}`,
      title: `Chat ${i + 1}`,
      pinned: false,
      updatedAt: `2026-12-28T0${6 - i}:00:00.000Z`,
    }))
    await upsertGeminiWebConversationIndex(items, {
      syncedAt: '2026-12-28T08:00:00.000Z',
      storage,
    })

    const makeUnavailableErr = () => {
      const details = {
        status: 500,
        nativeCode: 'GEMINI_HISTORY_UNAVAILABLE',
        accountBlocked: false,
      }
      const err = new EngineError('ENGINE_NOT_READY', 'Gemini history request failed (HTTP 500).', details)
      err.nativeCode = 'GEMINI_HISTORY_UNAVAILABLE'
      err.accountBlocked = false
      err.details = details
      return err
    }

    expect(isGeminiAccountPauseError(makeUnavailableErr())).toBe(false)
    expect(
      isGeminiAccountPauseError(
        Object.assign(new EngineError('ENGINE_NOT_READY', 'Auth failed'), {
          nativeCode: 'GEMINI_SIGN_IN_REQUIRED',
        }),
      ),
    ).toBe(true)

    const readConversation = vi.fn().mockImplementation(async () => {
      throw makeUnavailableErr()
    })
    const controller = createGeminiHistorySyncController({
      geminiService: { readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    // retryCount: 1 => 2 attempts per conversation * 5 consecutive failures = 10 reads before circuit_open.
    const meta = await controller.hydrateConversations({ retryCount: 1 })
    expect(readConversation).toHaveBeenCalledTimes(10)
    expect(meta.hydrateState.status).toBe('circuit_open')
    expect(meta.hydrateState.failed).toBe(5)
    expect(Object.keys(meta.hydrateFailures)).toHaveLength(5)
    expect(meta.safetyLock).toBeNull()
  })

  it('latches safetyLock on batchexecute wrb 8/1037 without pausing the Gemini chat account and ignores storage QUOTA_BYTES errors (P1-2)', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_wrb_rate_1234', title: 'Rate Test', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    // Wire real page-driver + real geminiWebService returning wrb error 1037 on hNvQHb.
    const runtimeStored = {
      [GEMINI_WEB_RUNTIME_KEY]: {
        version: 2,
        tabs: [],
        holds: {},
        accountSalt: 'salt',
        accountFingerprint: 'a'.repeat(64),
      },
    }
    const config = { ...enabledConfig, geminiWebReady: true }
    const tabs = new Map()
    let tabSeq = 10
    const browser = {
      storage: {
        local: {
          async get(key) {
            return runtimeStored[key] === undefined
              ? {}
              : { [key]: structuredClone(runtimeStored[key]) }
          },
          async set(patch) {
            Object.assign(runtimeStored, structuredClone(patch))
          },
        },
      },
      tabs: {
        async create({ url, active }) {
          const tab = { id: ++tabSeq, url, active, status: 'complete' }
          tabs.set(tab.id, tab)
          return tab
        },
        async get(id) {
          return tabs.get(id)
        },
        async update(id, patch) {
          Object.assign(tabs.get(id), patch)
          return tabs.get(id)
        },
      },
      scripting: {
        async executeScript({ func }) {
          if (func === runGeminiSameOriginBatchexecute) {
            const payload = JSON.stringify([['wrb.fr', 'hNvQHb', null, null, null, [1037]]])
            const raw = `)]}'\n\n${payload.length}\n${payload}\n`
            return [{ frameId: 0, documentId: 'doc-read-1', result: { ok: true, raw, accountFingerprint: 'a'.repeat(64) } }]
          }
          return [{ frameId: 0, documentId: 'doc-read-1', result: { ok: true } }]
        },
      },
    }
    const driver = createGeminiPageDriver({ browser, now: () => 1000, delay: async () => {} })
    const geminiService = createGeminiWebService({
      browser,
      driver,
      getConfig: async () => config,
      setConfig: async (patch) => Object.assign(config, patch),
      now: () => 1000,
      delay: async () => {},
      hydrationTimeoutMs: 500,
    })

    const controller = createGeminiHistorySyncController({
      geminiService,
      getConfig: async () => config,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    await expect(controller.hydrateConversations({ retryCount: 0 })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_RATE_LIMITED',
      status: 429,
    })
    const meta = await getGeminiWebConversationMeta(storage)
    expect(meta.safetyLock).toMatchObject({ reason: 'rate_limited', status: 429 })
    // Crucial: normal Gemini chat account MUST remain unblocked!
    expect(runtimeStored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
    expect(config.geminiWebReady).toBe(true)
    expect(geminiService.isAccountPaused()).toBe(false)

    // Storage QUOTA_BYTES / QuotaExceededError / bare 429 must NOT trigger 429 safetyLock.
    expect(isGeminiRateLimitError(new Error('QUOTA_BYTES quota exceeded'))).toBe(false)
    expect(
      isGeminiRateLimitError(
        Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' }),
      ),
    ).toBe(false)
    expect(isGeminiRateLimitError(new Error('storage.local set failed: quota exceeded'))).toBe(false)
    expect(isGeminiRateLimitError(new Error('Conversation 429 not found'))).toBe(false)
    expect(isGeminiRateLimitError(new Error('Gemini history request failed (HTTP 429).'))).toBe(true)

    const quotaStorage = createMemoryStorage()
    const origSet = quotaStorage.set.bind(quotaStorage)
    quotaStorage.set = async (patch) => {
      if (patch[GEMINI_WEB_CONVERSATION_INDEX_KEY]) {
        throw new Error('QUOTA_BYTES quota exceeded')
      }
      return origSet(patch)
    }
    const quotaController = createGeminiHistorySyncController({
      geminiService: {
        listConversations: vi.fn().mockResolvedValueOnce({
          items: [{ id: 'c_q_1', title: 'Q', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
          nextCursor: null,
        }),
        hasActiveRuns: () => false,
      },
      getConfig: async () => enabledConfig,
      storage: quotaStorage,
      delay: async () => {},
      random: () => 0,
    })
    await expect(quotaController.syncConversationList({ mode: 'full' })).rejects.toThrow(
      'QUOTA_BYTES',
    )
    const quotaMeta = await getGeminiWebConversationMeta(quotaStorage)
    expect(quotaMeta.safetyLock).toBeNull()
    expect(quotaMeta.syncState.status).toBe('failed')
  })

  it('detects pagination cursor cycles, scans unpinned chats after >50 pinned chats, and pauses full sync on maxPages (P1-3)', async () => {
    // 1) >50 pinned chats where pinned page 1 & 2 have NO changes still scans unpinned page 1.
    const pinnedStorage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [
        { id: 'c_pin_1', title: 'Pinned 1', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_pin_2', title: 'Pinned 2', pinned: true, updatedAt: '2026-12-28T04:00:00.000Z' },
      ],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage: pinnedStorage },
    )
    const listPinned = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'c_pin_1', title: 'Pinned 1', pinned: true, updatedAt: '2026-12-28T05:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: true, token: 'pin-page-2' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_pin_2', title: 'Pinned 2', pinned: true, updatedAt: '2026-12-28T04:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: '' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_unpin_new', title: 'New Unpinned', pinned: false, updatedAt: '2026-12-28T06:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'unpin-page-2' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_pin_2', title: 'Pinned 2', pinned: true, updatedAt: '2026-12-28T04:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'unpin-page-3' }),
      })
    const pinnedCtrl = createGeminiHistorySyncController({
      geminiService: { listConversations: listPinned, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage: pinnedStorage,
      delay: async () => {},
      random: () => 0,
    })
    const incRes = await pinnedCtrl.syncConversationList({ mode: 'incremental' })
    expect(incRes.newIds).toEqual(['c_unpin_new'])
    expect(listPinned).toHaveBeenCalledTimes(4)

    // 2) Cursor cycle in syncConversationList pauses safely instead of looping forever.
    const cycleStorage = createMemoryStorage()
    const listCycle = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'c_cy_1', title: 'Cy 1', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'loop-tok' }),
      })
      .mockResolvedValue({
        items: [{ id: 'c_cy_2', title: 'Cy 2', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'loop-tok' }),
      })
    const cycleCtrl = createGeminiHistorySyncController({
      geminiService: { listConversations: listCycle, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage: cycleStorage,
      delay: async () => {},
      random: () => 0,
    })
    const cycleRes = await cycleCtrl.syncConversationList({ mode: 'full', maxPages: 20 })
    expect(listCycle).toHaveBeenCalledTimes(2)
    expect(cycleRes.paused).toBe(true)
    expect(cycleRes.reason).toBe('cursor_cycle')
    expect(cycleRes.meta.syncState.status).toBe('paused')
    expect(cycleRes.meta.syncState.pauseReason).toBe('cursor_cycle')
    expect(cycleRes.meta.syncState.nextCursor).toBeNull()

    // 3) Cursor cycle in fetchAllConversationPages stops cleanly as partial with truncatedReason:'cursor_cycle'.
    const readCycle = vi
      .fn()
      .mockResolvedValueOnce({
        conversationId: 'c_read_cy_1234',
        messages: makeTurnMessages('r_2', 'Q2', 'A2'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: 'tok-loop',
      })
      .mockResolvedValue({
        conversationId: 'c_read_cy_1234',
        messages: makeTurnMessages('r_1', 'Q1', 'A1'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: 'tok-loop',
      })
    const readCycleCtrl = createGeminiHistorySyncController({
      geminiService: { readConversation: readCycle, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage: createMemoryStorage(),
      delay: async () => {},
    })
    const exportCycle = await readCycleCtrl.readConversationForExport('c_read_cy_1234', { maxPages: 20 })
    expect(readCycle).toHaveBeenCalledTimes(2)
    expect(exportCycle.completeness).toBe('partial')
    expect(exportCycle.truncatedReason).toBe('cursor_cycle')
    expect(exportCycle.pagesLoaded).toBe(2)

    // 4) Full-sync hitting maxPages preserves nextCursor and sets paused / max_pages (resumable!).
    const maxPagesStorage = createMemoryStorage()
    const listMaxPages = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'c_mp_1', title: 'MP 1', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'mp-2' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_mp_2', title: 'MP 2', pinned: false, updatedAt: '2026-12-28T04:00:00.000Z' }],
        nextCursor: JSON.stringify({ pinned: false, token: 'mp-3' }),
      })
      .mockResolvedValueOnce({
        items: [{ id: 'c_mp_3', title: 'MP 3', pinned: false, updatedAt: '2026-12-28T03:00:00.000Z' }],
        nextCursor: null,
      })
    const mpCtrl = createGeminiHistorySyncController({
      geminiService: { listConversations: listMaxPages, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage: maxPagesStorage,
      delay: async () => {},
      random: () => 0,
    })
    const truncated = await mpCtrl.syncConversationList({ mode: 'full', maxPages: 2 })
    expect(truncated.paused).toBe(true)
    expect(truncated.reason).toBe('max_pages')
    expect(truncated.meta.syncState.status).toBe('paused')
    expect(truncated.meta.syncState.pauseReason).toBe('max_pages')
    expect(truncated.meta.syncState.nextCursor).toBe(
      JSON.stringify({ pinned: false, token: 'mp-3' }),
    )

    const resumed = await mpCtrl.syncConversationList({ mode: 'full', resume: true, maxPages: 5 })
    expect(resumed.paused).toBe(false)
    expect(resumed.meta.syncState.status).toBe('complete')
    expect(resumed.meta.syncState.nextCursor).toBeNull()
    expect(Object.keys(resumed.index).sort()).toEqual(['c_mp_1', 'c_mp_2', 'c_mp_3'])
  })

  it('guards sync vs hydrate concurrency, passes verifyHeadOnPaginated:false on page 2+, and enforces safetyLock in readConversationForExport (P1-5)', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_guard_1234', title: 'Guard', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )

    let releaseHydrate
    const hydrateGate = new Promise((resolve) => {
      releaseHydrate = resolve
    })
    let hydrateEntered
    const hydrateStarted = new Promise((resolve) => {
      hydrateEntered = resolve
    })
    const readArgs = []
    const readConversation = vi.fn(async (args) => {
      readArgs.push(args)
      if (!args.cursor) {
        hydrateEntered()
        await hydrateGate
        return {
          conversationId: args.conversationId,
          messages: makeTurnMessages('r_2', 'Q2', 'A2'),
          serverHead: 'r_2',
          responseId: 'rc_2',
          headCompleted: true,
          nextCursor: 'page-2-cursor',
        }
      }
      return {
        conversationId: args.conversationId,
        messages: makeTurnMessages('r_1', 'Q1', 'A1'),
        serverHead: 'r_2',
        responseId: 'rc_2',
        headCompleted: true,
        nextCursor: null,
      }
    })
    const listConversations = vi.fn()
    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, readConversation, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const hydratePromise = controller.hydrateConversations({ retryCount: 0 })
    await hydrateStarted

    // Alarm / automatic sync skips cleanly while hydrate runs without calling listConversations.
    const alarmSkip = await controller.syncConversationList({
      mode: 'incremental',
      trigger: 'alarm',
      onlyWhenIdle: true,
    })
    expect(alarmSkip).toMatchObject({ ok: true, skipped: true, reason: 'busy' })
    expect(listConversations).not.toHaveBeenCalled()

    // Manual list sync rejects with GEMINI_HISTORY_OPERATION_BUSY while hydrate runs.
    await expect(controller.syncConversationList({ mode: 'full' })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_OPERATION_BUSY',
      message: 'Another Gemini history sync or hydration task is already running.',
    })

    releaseHydrate()
    await hydratePromise

    // Page 0 omitted verifyHeadOnPaginated; page 1 passed verifyHeadOnPaginated: false.
    expect(readArgs).toHaveLength(2)
    expect(readArgs[0].verifyHeadOnPaginated).toBeUndefined()
    expect(readArgs[1]).toMatchObject({
      cursor: 'page-2-cursor',
      verifyHeadOnPaginated: false,
    })

    // While list sync runs, manual hydrate rejects with GEMINI_HISTORY_OPERATION_BUSY.
    let releaseList
    const listGate = new Promise((resolve) => {
      releaseList = resolve
    })
    let listEntered
    const listStarted = new Promise((resolve) => {
      listEntered = resolve
    })
    listConversations.mockImplementationOnce(async () => {
      listEntered()
      await listGate
      return { items: [], nextCursor: null }
    })
    const listPromise = controller.syncConversationList({ mode: 'full' })
    await listStarted
    await expect(controller.hydrateConversations({ retryCount: 0 })).rejects.toMatchObject({
      code: 'GEMINI_HISTORY_OPERATION_BUSY',
      message: 'Another Gemini history sync or hydration task is already running.',
    })
    releaseList()
    await listPromise

    // Latch 429 safetyLock and test readConversationForExport guards.
    await updateGeminiWebConversationMeta(
      (meta) => ({
        ...meta,
        safetyLock: { reason: 'rate_limited', status: 429, triggeredAt: '2026-12-28T06:00:00.000Z' },
      }),
      storage,
    )
    readConversation.mockClear()

    // Cached complete hit and cachedOnly still succeed under 429 lock with 0 network calls.
    const cachedHit = await controller.readConversationForExport('c_guard_1234')
    expect(cachedHit.completeness).toBe('complete')
    const cachedOnlyHit = await controller.readConversationForExport('c_guard_1234', { cachedOnly: true })
    expect(cachedOnlyHit.completeness).toBe('complete')
    expect(readConversation).not.toHaveBeenCalled()

    // Remote refresh OR uncached conversation rejects BEFORE calling network.
    await expect(
      controller.readConversationForExport('c_guard_1234', { refresh: true }),
    ).rejects.toMatchObject({ code: 'GEMINI_HISTORY_RATE_LIMITED', status: 429 })
    await expect(
      controller.readConversationForExport('c_uncached_9999'),
    ).rejects.toMatchObject({ code: 'GEMINI_HISTORY_RATE_LIMITED', status: 429 })
    expect(readConversation).not.toHaveBeenCalled()
  })

  it('reconciles stale syncState at syncConversationList start and never calls setBadgeText directly on unlock (P2-2)', async () => {
    const storage = createMemoryStorage({
      [GEMINI_WEB_CONVERSATION_META_KEY]: {
        safetyLock: { reason: 'rate_limited', status: 429, triggeredAt: '2026-12-28T05:00:00.000Z' },
        syncState: {
          status: 'running',
          mode: 'full',
          nextCursor: JSON.stringify({ pinned: false, token: 'resumed-tok' }),
          pagesCompleted: 2,
          itemsFetched: 80,
        },
      },
    })
    const setBadgeText = vi.fn(async () => {})
    const listConversations = vi.fn().mockResolvedValueOnce({
      items: [{ id: 'c_after_reconcile', title: 'After Restart', pinned: false, updatedAt: '2026-12-28T06:00:00.000Z' }],
      nextCursor: null,
    })

    const controller = createGeminiHistorySyncController({
      geminiService: { listConversations, hasActiveRuns: () => false },
      getConfig: async () => enabledConfig,
      storage,
      browser: { action: { setBadgeText } },
      delay: async () => {},
      random: () => 0,
    })

    await controller.unlockConversationSync()
    expect(setBadgeText).not.toHaveBeenCalled()

    // Stale syncState.status === 'running' is reconciled to 'paused' before canResume is evaluated.
    const resumed = await controller.syncConversationList({ mode: 'full', resume: true })
    expect(listConversations).toHaveBeenCalledWith({
      cursor: JSON.stringify({ pinned: false, token: 'resumed-tok' }),
      limit: 50,
    })
    expect(resumed.pagesCompleted).toBe(3)
    expect(resumed.meta.syncState.status).toBe('complete')
  })

  it('supports oldest order in selectGeminiHydrateCandidates and defaults hydrateConversations order from config (P2-3)', async () => {
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [
        { id: 'c_newest', title: 'Newest', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' },
        { id: 'c_middle', title: 'Middle', pinned: false, updatedAt: '2026-12-28T03:00:00.000Z' },
        { id: 'c_oldest', title: 'Oldest', pinned: false, updatedAt: '2026-12-28T01:00:00.000Z' },
      ],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )
    const index = await getGeminiWebConversationIndex(storage)
    expect(selectGeminiHydrateCandidates(index, { order: 'oldest' }).map((c) => c.id)).toEqual([
      'c_oldest',
      'c_middle',
      'c_newest',
    ])
    expect(selectGeminiHydrateCandidates(index, { order: 'updated_asc' }).map((c) => c.id)).toEqual([
      'c_oldest',
      'c_middle',
      'c_newest',
    ])

    const hydratedOrder = []
    const readConversation = vi.fn(async ({ conversationId }) => {
      hydratedOrder.push(conversationId)
      return {
        conversationId,
        messages: makeTurnMessages(`r_${conversationId}`, 'Q', 'A'),
        serverHead: `r_${conversationId}`,
        responseId: `rc_${conversationId}`,
        headCompleted: true,
        nextCursor: null,
      }
    })
    const controller = createGeminiHistorySyncController({
      geminiService: { readConversation, hasActiveRuns: () => false },
      getConfig: async () => ({ ...enabledConfig, geminiWebHistoryHydrateOrder: 'oldest' }),
      storage,
      delay: async () => {},
      random: () => 0,
    })

    const meta = await controller.hydrateConversations({ retryCount: 0 })
    expect(meta.hydrateState.order).toBe('oldest')
    expect(hydratedOrder).toEqual(['c_oldest', 'c_middle', 'c_newest'])
  })

  it('never downgrades richer or newer local index snapshot metadata during mergeGeminiIndexEntries and records nativeCode in hydrateFailures (Round 2)', async () => {
    const existingComplete = {
      id: 'c_fresh',
      title: 'Fresh Complete',
      pinned: false,
      updatedAt: '2026-12-28T09:00:00.000Z',
      firstSeenAt: '2026-12-27T01:00:00.000Z',
      lastSeenAt: '2026-12-28T09:00:00.000Z',
      hasSnapshot: true,
      completeness: 'complete',
      messageCount: 24,
      turnCount: 12,
      lastHydratedAt: '2026-12-28T09:01:00.000Z',
      snapshotUpdatedAt: '2026-12-28T09:00:00.000Z',
      serverHead: 'r_head_new',
      responseId: 'rc_new',
      nextCursor: null,
    }
    const olderPartialSnapshot = {
      conversationId: 'c_fresh',
      updatedAt: '2026-12-28T06:00:00.000Z',
      completeness: 'partial',
      messageCount: 10,
      turnCount: 5,
      lastHydratedAt: '2026-12-28T06:01:00.000Z',
      serverHead: 'r_head_old',
      responseId: 'rc_old',
      nextCursor: 'cursor_old',
    }
    const merged = mergeGeminiIndexEntries(existingComplete, null, olderPartialSnapshot)
    expect(merged.completeness).toBe('complete')
    expect(merged.messageCount).toBe(24)
    expect(merged.turnCount).toBe(12)
    expect(merged.serverHead).toBe('r_head_new')
    expect(merged.snapshotUpdatedAt).toBe('2026-12-28T09:00:00.000Z')
    expect(merged.lastHydratedAt).toBe('2026-12-28T09:01:00.000Z')
    expect(merged.nextCursor).toBeNull()

    // Records nativeCode (e.g. GEMINI_HISTORY_UNAVAILABLE) in hydrateFailures instead of generic ENGINE_NOT_READY.
    const storage = createMemoryStorage()
    await upsertGeminiWebConversationIndex(
      [{ id: 'c_unavail', title: 'Deleted Chat', pinned: false, updatedAt: '2026-12-28T05:00:00.000Z' }],
      { syncedAt: '2026-12-28T05:00:00.000Z', storage },
    )
    const err = Object.assign(new Error('Conversation history is unavailable'), {
      code: 'ENGINE_NOT_READY',
      nativeCode: 'GEMINI_HISTORY_UNAVAILABLE',
      status: 404,
      accountBlocked: false,
    })
    const controller = createGeminiHistorySyncController({
      geminiService: {
        readConversation: vi.fn().mockRejectedValue(err),
        hasActiveRuns: () => false,
      },
      getConfig: async () => enabledConfig,
      storage,
      delay: async () => {},
      random: () => 0,
    })
    const meta = await controller.hydrateConversations({ retryCount: 0 })
    expect(meta.hydrateFailures.c_unavail).toMatchObject({
      conversationId: 'c_unavail',
      code: 'GEMINI_HISTORY_UNAVAILABLE',
      status: 404,
    })
  })
})
