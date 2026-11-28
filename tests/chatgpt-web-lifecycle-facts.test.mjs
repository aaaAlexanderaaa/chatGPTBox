import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'

const { storageData, storageListeners, storageLocal } = vi.hoisted(() => {
  const storageData = {}
  const storageListeners = new Set()
  const storageLocal = {
    async get(defaults = {}) {
      const result = {}
      for (const [key, fallback] of Object.entries(defaults)) {
        result[key] = key in storageData ? storageData[key] : fallback
      }
      return result
    },
    async set(values = {}) {
      const changes = {}
      for (const [key, value] of Object.entries(values)) {
        changes[key] = { oldValue: storageData[key], newValue: value }
        storageData[key] = value
      }
      storageListeners.forEach((listener) => listener(changes, 'local'))
    },
  }
  return { storageData, storageListeners, storageLocal }
})

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: storageLocal,
      onChanged: {
        addListener: (listener) => storageListeners.add(listener),
        removeListener: (listener) => storageListeners.delete(listener),
      },
    },
    cookies: {
      getAll: vi.fn(async () => []),
      get: vi.fn(async () => null),
    },
    alarms: { clear: vi.fn(async () => true) },
    action: {
      setBadgeText: vi.fn(async () => {}),
      setBadgeBackgroundColor: vi.fn(async () => {}),
    },
  },
}))

vi.mock('../src/config/storage.mjs', () => ({
  getUserConfig: vi.fn(async () => ({
    accessToken: 'test-token',
    chatgptWebHistorySyncEnabled: true,
    chatgptWebHistorySyncRpm: 30,
    customChatGptWebApiUrl: 'https://chatgpt.com',
    apiServerKeepHistory: false,
  })),
  setUserConfig: vi.fn(async () => {}),
}))

vi.mock('../src/services/wrappers.mjs', () => ({
  getChatGptAccessToken: vi.fn(async () => 'test-token'),
}))

vi.mock('../src/services/clients/chatgpt-web/client.mjs', () => ({
  generateAnswersWithChatgptWebApi: vi.fn(),
}))

const { shouldFallbackToChatgptProxy } = await import('../src/background/chatgpt-proxy-service.mjs')
const {
  CHATGPT_WEB_CONVERSATION_INDEX_KEY,
  clearInvalidation,
  getChatgptWebConversationIndex,
  getCachedChatgptWebConversationRecord,
  invalidateConversation,
  isChatgptWebConversationSnapshotStale,
  rememberChatgptWebCreatedConversationIndexEntry,
  saveChatgptWebConversationSnapshot,
  upsertChatgptWebCreatedConversationIndexEntry,
  updateChatgptWebConversationTurnIndex,
} = await import('../src/services/clients/chatgpt-web/conversation-cache.mjs')
const { getChatgptWebConversation, refreshChatgptWebConversation, listChatgptWebConversations } =
  await import('../src/services/clients/chatgpt-web/conversation-api.mjs')

const ACCESS_DENIED =
  'You don’t have access to this conversation. Make sure you’re logged in to the right account, or ask the conversation owner to send you a share link.'

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Error',
    json: vi.fn(async () => payload),
    text: vi.fn(async () => JSON.stringify(payload)),
  }
}

const stalledWrites = []
const originalStorageSet = storageLocal.set
// Lazy imports made by queued background callbacks can resolve the polyfill
// alias directly. Keep those reads on the same storage fixture as static imports.
const { default: browserAlias } = await vi.importActual('webextension-polyfill')
const originalAliasStorage = browserAlias.storage.local

async function seedLocalCreateStub(conversationId) {
  await rememberChatgptWebCreatedConversationIndexEntry(conversationId, {
    createdAt: new Date().toISOString(),
  })
  await upsertChatgptWebCreatedConversationIndexEntry(conversationId, {
    createdAt: new Date().toISOString(),
  })
}

describe('lifecycle claims — current behavior', () => {
  beforeEach(() => {
    browserAlias.storage.local = storageLocal
    Object.keys(storageData).forEach((key) => delete storageData[key])
    clearInvalidation()
    storageLocal.set = originalStorageSet
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(async () => {
    storageLocal.set = originalStorageSet
    for (const resolve of stalledWrites.splice(0)) resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    browserAlias.storage.local = originalAliasStorage
    storageLocal.set = originalStorageSet
    vi.unstubAllGlobals()
    clearInvalidation()
  })

  describe('shouldFallbackToChatgptProxy', () => {
    it('falls back on Failed to fetch and NetworkError only', () => {
      expect(shouldFallbackToChatgptProxy(new TypeError('Failed to fetch'))).toBe(true)
      expect(shouldFallbackToChatgptProxy(new Error('NetworkError when attempting to fetch'))).toBe(
        true,
      )
      expect(shouldFallbackToChatgptProxy(new Error(ACCESS_DENIED))).toBe(false)
      expect(shouldFallbackToChatgptProxy(new Error('conversation_not_found'))).toBe(false)
    })
  })

  describe('invalidateConversation', () => {
    it('does not change staleness when there is no index row and no snapshot', () => {
      const before = isChatgptWebConversationSnapshotStale(null, null)
      invalidateConversation('brand-new-id')
      const after = isChatgptWebConversationSnapshotStale(null, null)
      expect(before).toBe(true)
      expect(after).toBe(true)
    })
  })

  describe('saveChatgptWebConversationSnapshot', () => {
    it('does not publish a new list row for an arbitrary snapshot id', async () => {
      await saveChatgptWebConversationSnapshot(
        {
          conversation_id: 'created-1',
          title: 'Hello',
          update_time: 10,
          current_node: 'n1',
          mapping: {},
        },
        { cachedAt: '2026-01-01T00:00:00.000Z', source: 'explicit_refresh' },
      )

      const index = await getChatgptWebConversationIndex()
      const snapshot = await getCachedChatgptWebConversationRecord('created-1')
      expect(snapshot?.conversationId).toBe('created-1')
      expect(index['created-1']).toBeUndefined()
    })

    it('clears a create-stub pending flag after a finished snapshot is saved', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'created-1': {
          id: 'created-1',
          title: 'new chat',
          pending: true,
          localCreateAck: true,
          firstSeenAt: '2026-01-01T00:00:00.000Z',
        },
      }
      await saveChatgptWebConversationSnapshot(
        {
          conversation_id: 'created-1',
          title: 'Hello',
          update_time: 10,
          current_node: 'n1',
          mapping: {},
        },
        { cachedAt: '2026-01-01T00:00:01.000Z', source: 'explicit_refresh' },
      )
      const index = await getChatgptWebConversationIndex()
      const record = await getCachedChatgptWebConversationRecord('created-1')
      expect(index['created-1'].pending).toBe(false)
      expect(isChatgptWebConversationSnapshotStale(index['created-1'], record)).toBe(false)
    })

    it('updates snapshot metadata when the index row already exists', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'created-1': {
          id: 'created-1',
          title: 'Hello',
          firstSeenAt: '2026-01-01T00:00:00.000Z',
        },
      }
      await saveChatgptWebConversationSnapshot(
        {
          conversation_id: 'created-1',
          title: 'Hello',
          update_time: 10,
          current_node: 'n1',
          mapping: {},
        },
        { cachedAt: '2026-01-01T00:00:01.000Z', source: 'explicit_refresh' },
      )
      const index = await getChatgptWebConversationIndex()
      expect(index['created-1'].snapshotCachedAt).toBe('2026-01-01T00:00:01.000Z')
    })

    it('publishes finished snapshot status through a previously pending raw list item', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'finished-list': {
          id: 'finished-list',
          title: 'Named conversation',
          isArchived: false,
          isStarred: false,
          updateTime: 10,
          pending: true,
          asyncStatus: 'in_progress',
          rawItem: {
            id: 'finished-list',
            title: 'Named conversation',
            update_time: 10,
            async_status: 'in_progress',
          },
        },
      }
      await saveChatgptWebConversationSnapshot({
        conversation_id: 'finished-list',
        title: 'Named conversation',
        update_time: 20,
        async_status: null,
        mapping: {},
      })

      const list = await listChatgptWebConversations()
      expect(list.items[0]).toMatchObject({ async_status: null, update_time: 20, pending: false })
      expect(fetch).not.toHaveBeenCalled()
    })

    it('uses the freshly fetched completion instead of the pre-fetch pending index', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'fresh-completion': {
          id: 'fresh-completion',
          title: 'Named conversation',
          updateTime: 10,
          pending: true,
          asyncStatus: 'in_progress',
        },
      }
      fetch.mockResolvedValue(
        jsonResponse(200, {
          conversation_id: 'fresh-completion',
          title: 'Named conversation',
          update_time: 20,
          async_status: null,
          current_node: 'answer',
          mapping: {
            question: {
              id: 'question',
              parent: null,
              message: {
                id: 'question',
                author: { role: 'user' },
                content: { parts: ['Question'] },
              },
            },
            answer: {
              id: 'answer',
              parent: 'question',
              message: {
                id: 'answer',
                author: { role: 'assistant' },
                content: { parts: ['Complete answer'] },
                status: 'finished_successfully',
                end_turn: true,
              },
            },
          },
        }),
      )
      const result = await getChatgptWebConversation({ conversationId: 'fresh-completion' })
      expect(result).toMatchObject({
        pending: false,
        asyncStatus: null,
        updateTime: 20,
        message: { isFinal: true, text: 'Complete answer' },
        cache: { source: 'network', stale: false },
      })
    })
  })

  describe('updateChatgptWebConversationTurnIndex', () => {
    it('does not let an earlier completion clear a newer running turn', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'overlapping-turns': { id: 'overlapping-turns', isArchived: false, isStarred: false },
      }
      await updateChatgptWebConversationTurnIndex({
        conversationId: 'overlapping-turns',
        messageId: 'old',
        status: 'running',
      })
      await updateChatgptWebConversationTurnIndex({
        conversationId: 'overlapping-turns',
        messageId: 'new',
        status: 'running',
      })
      await updateChatgptWebConversationTurnIndex({
        conversationId: 'overlapping-turns',
        messageId: 'old',
        status: 'completed',
      })
      expect((await listChatgptWebConversations()).items[0]).toMatchObject({ pending: true })
      await updateChatgptWebConversationTurnIndex({
        conversationId: 'overlapping-turns',
        messageId: 'new',
        status: 'completed',
      })
      expect((await listChatgptWebConversations()).items[0]).toMatchObject({ pending: false })
    })

    it('retains simultaneous status updates for different conversations', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        left: { id: 'left', isArchived: false, isStarred: false },
        right: { id: 'right', isArchived: false, isStarred: false },
      }
      await Promise.all(
        ['left', 'right'].map((conversationId) =>
          updateChatgptWebConversationTurnIndex({
            conversationId,
            messageId: conversationId,
            status: 'running',
          }),
        ),
      )
      await Promise.all(
        ['left', 'right'].map((conversationId) =>
          updateChatgptWebConversationTurnIndex({
            conversationId,
            messageId: conversationId,
            status: 'completed',
          }),
        ),
      )
      expect(
        (await listChatgptWebConversations()).items.every((item) => item.pending === false),
      ).toBe(true)
    })
  })

  describe('refreshChatgptWebConversation', () => {
    it('throws access-denied for an unknown id', async () => {
      fetch.mockResolvedValue(
        jsonResponse(403, {
          detail: { message: ACCESS_DENIED, code: 'access_denied' },
        }),
      )

      await expect(refreshChatgptWebConversation({ conversationId: 'foreign-id' })).rejects.toThrow(
        ACCESS_DENIED,
      )
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(String(fetch.mock.calls[0][0])).toContain('/backend-api/conversations/foreign-id?')
    })

    it('returns pending instead of throwing when a locally created stub is not readable yet', async () => {
      await seedLocalCreateStub('streamed-id')
      fetch.mockClear()
      fetch.mockResolvedValue(
        jsonResponse(403, {
          detail: { message: ACCESS_DENIED, code: 'access_denied' },
        }),
      )

      const result = await refreshChatgptWebConversation({ conversationId: 'streamed-id' })
      expect(result.conversationId).toBe('streamed-id')
      expect(result.pending).toBe(true)
      expect(result.source).toBe('local_create_stub')
      expect(result.readError?.retryable).toBe(true)
      expect(result.readError?.message).toBe(ACCESS_DENIED)
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('still throws a generic 403 on a local create stub', async () => {
      await seedLocalCreateStub('streamed-id')
      fetch.mockClear()
      fetch.mockResolvedValue(
        jsonResponse(403, {
          detail: { message: 'Forbidden', code: 'forbidden' },
        }),
      )
      await expect(
        refreshChatgptWebConversation({ conversationId: 'streamed-id' }),
      ).rejects.toThrow(/Forbidden/)
    })

    it('still throws access-denied for a synced pending row we did not create', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'synced-pending': {
          id: 'synced-pending',
          title: 'new chat',
          pending: true,
        },
      }
      fetch.mockResolvedValue(
        jsonResponse(403, {
          detail: { message: ACCESS_DENIED, code: 'access_denied' },
        }),
      )
      await expect(
        refreshChatgptWebConversation({ conversationId: 'synced-pending' }),
      ).rejects.toThrow(ACCESS_DENIED)
    })

    it('uses the list title when the conversation snapshot is still New Chat', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'listed-1': {
          id: 'listed-1',
          title: 'Plan the weekend',
          rawItem: { id: 'listed-1', title: 'Plan the weekend' },
          updateTime: 20,
          asyncStatus: null,
        },
      }
      fetch.mockResolvedValue(
        jsonResponse(200, {
          conversation_id: 'listed-1',
          title: 'New chat',
          update_time: 20,
          current_node: 'n1',
          mapping: {},
          async_status: null,
        }),
      )

      const result = await getChatgptWebConversation({
        conversationId: 'listed-1',
        forceRefresh: true,
      })

      expect(result.title).toBe('Plan the weekend')
    })

    it('repairs an old list placeholder from a cached detail title without contacting ChatGPT', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'old-title': {
          id: 'old-title',
          title: 'new chat',
          rawItem: { id: 'old-title', title: 'new chat' },
          isArchived: false,
          isStarred: false,
        },
      }
      storageData['chatgptWebConversationSnapshot:old-title'] = {
        conversationId: 'old-title',
        snapshot: { conversation_id: 'old-title', title: 'Generated title', mapping: {} },
      }
      const result = await listChatgptWebConversations({ limit: 2 })
      expect(result.items[0].title).toBe('Generated title')
      expect(fetch).not.toHaveBeenCalled()
    })

    it('saves generated detail titles into both list title fields and preserves them against placeholders', async () => {
      storageData[CHATGPT_WEB_CONVERSATION_INDEX_KEY] = {
        'new-title': {
          id: 'new-title',
          title: 'new chat',
          rawItem: { id: 'new-title', title: 'new chat' },
          isArchived: false,
          isStarred: false,
        },
      }
      await saveChatgptWebConversationSnapshot({
        conversation_id: 'new-title',
        title: 'Generated title',
        mapping: {},
        async_status: null,
      })
      const entry = (await getChatgptWebConversationIndex())['new-title']
      expect(entry.title).toBe('Generated title')
      expect(entry.rawItem.title).toBe('Generated title')
      await saveChatgptWebConversationSnapshot({
        conversation_id: 'new-title',
        title: 'New Chat',
        mapping: {},
        async_status: null,
      })
      expect((await listChatgptWebConversations()).items[0].title).toBe('Generated title')
    })

    it('softens access-denied on get the same way as refresh', async () => {
      await seedLocalCreateStub('streamed-id')
      fetch.mockClear()
      fetch.mockResolvedValue(
        jsonResponse(403, {
          detail: { message: ACCESS_DENIED, code: 'access_denied' },
        }),
      )
      const result = await getChatgptWebConversation({ conversationId: 'streamed-id' })
      expect(result.conversationId).toBe('streamed-id')
      expect(result.pending).toBe(true)
      expect(result.readError?.retryable).toBe(true)
      expect(result.cache?.source).toBe('local_create_stub')
    })

    it('throws on the first conversation_not_found GET and does not retry', async () => {
      fetch.mockResolvedValue(
        jsonResponse(404, {
          detail: { message: 'Conversation not found', code: 'conversation_not_found' },
        }),
      )

      await expect(
        refreshChatgptWebConversation({ conversationId: 'streamed-id' }),
      ).rejects.toThrow(/Conversation not found/)
      expect(fetch).toHaveBeenCalledTimes(1)
    })
  })
})

describe('lifecycle claims — source facts', () => {
  const clientSource = fs.readFileSync(
    new URL('../src/services/clients/chatgpt-web/client.mjs', import.meta.url),
    'utf8',
  )
  const gatewaySource = fs.readFileSync(
    new URL('../scripts/api-server.mjs', import.meta.url),
    'utf8',
  )

  it('poll retries conversation_not_found only, not access denied', () => {
    expect(clientSource).toContain(
      "error?.chatgptWebConversationFetchCode === 'conversation_not_found'",
    )
    expect(clientSource).toContain('conversationNotFoundGraceMs')
    const graceBlock = clientSource.slice(
      clientSource.indexOf('const isConversationNotFound'),
      clientSource.indexOf('throw error', clientSource.indexOf('const isConversationNotFound')),
    )
    expect(graceBlock).toContain('conversation_not_found')
    expect(graceBlock).not.toMatch(/access_denied|don’t have access|don't have access/)
  })

  it('rejects an empty ChatGPT create query before opening an idempotency record', () => {
    const start = gatewaySource.indexOf('async function handleChatgptConversationCreate')
    const end = gatewaySource.indexOf('async function handleChatgptConversationGet')
    const handler = gatewaySource.slice(start, end)
    expect(handler.indexOf('query is required')).toBeGreaterThan(-1)
    expect(handler.indexOf('query is required')).toBeLessThan(
      handler.indexOf('beginWriteOperation'),
    )
    expect(handler).toContain('retryable: false')
  })

  it('rejects an empty ChatGPT follow-up query before opening an idempotency record', () => {
    const start = gatewaySource.indexOf('async function handleChatgptConversationMessage')
    const end = gatewaySource.indexOf('async function handleGrokConversationList')
    const handler = gatewaySource.slice(start, end)
    expect(handler.indexOf('query is required')).toBeGreaterThan(-1)
    expect(handler.indexOf('query is required')).toBeLessThan(
      handler.indexOf('beginWriteOperation'),
    )
  })

  it('API Server /v1 path can disable history while engine control keeps history setting explicit', () => {
    expect(
      fs.readFileSync(new URL('../src/engines/adapters.mjs', import.meta.url), 'utf8'),
    ).toContain(
      'converted.session.chatgptWebHistoryDisabledOverride = config.apiServerKeepHistory !== true',
    )
  })
})
