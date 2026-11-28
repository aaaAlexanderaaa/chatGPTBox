import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'

const state = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('../src/config/storage.mjs', async (original) => ({
  ...(await original()),
  getUserConfig: async () => ({ chatgptWebEnabled: true, chatgptTabId: 1 }),
}))
vi.mock('../src/services/clients/chatgpt-web/conversation-api.mjs', async (original) => ({
  ...(await original()),
  getChatgptWebConversation: state.read,
}))
import { getChatgptWebConversationWithFallback } from '../src/background/chatgpt-proxy-service.mjs'
import { ChatgptProxyControlAction, RuntimeMessage } from '../src/protocol/messages.mjs'

beforeEach(() => {
  state.read.mockReset()
  vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (defaults) =>
    Array.isArray(defaults) ? {} : defaults || {},
  )
  vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

const fresh = () => ({
  conversationId: 'thread',
  currentNode: 'newest-parent',
  defaultModel: 'synthetic-model',
  cache: { source: 'network', stale: false, refreshError: null },
})

it.each(['Failed to fetch', 'NetworkError when attempting to fetch'])(
  'falls back to the proxy tab when a forced refresh absorbs a background %s',
  async (refreshError) => {
    state.read.mockResolvedValue({
      ...fresh(),
      currentNode: 'old-parent',
      cache: { source: 'cache', stale: true, refreshError },
    })
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: 1,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    })
    const proxy = vi
      .spyOn(Browser.tabs, 'sendMessage')
      .mockResolvedValue({ ok: true, data: fresh() })
    await expect(
      getChatgptWebConversationWithFallback({
        conversationId: 'thread',
        forceRefresh: true,
        latestOnly: true,
        requestTimeoutMs: 10_000,
      }),
    ).resolves.toMatchObject({ currentNode: 'newest-parent' })
    expect(proxy).toHaveBeenCalledExactlyOnceWith(1, {
      type: RuntimeMessage.ChatgptProxyControlRequest,
      data: {
        action: ChatgptProxyControlAction.GetConversation,
        payload: {
          conversationId: 'thread',
          forceRefresh: true,
          latestOnly: true,
          requestTimeoutMs: 10_000,
        },
      },
    })
  },
)

it('keeps ordinary cached reads available without forcing a proxy refresh', async () => {
  const cached = {
    ...fresh(),
    cache: { source: 'cache', stale: true, refreshError: 'Failed to fetch' },
  }
  state.read.mockResolvedValue(cached)
  const proxy = vi.spyOn(Browser.tabs, 'sendMessage')
  expect(await getChatgptWebConversationWithFallback({ conversationId: 'thread' })).toBe(cached)
  expect(proxy).not.toHaveBeenCalled()
})
