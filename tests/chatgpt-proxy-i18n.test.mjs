import { afterEach, expect, it, vi } from 'vitest'
import { RuntimeMessage } from '../src/protocol/messages.mjs'
import { DEFAULT_ENGINE_SELECTION } from '../src/config/engine-selection.mjs'

const state = vi.hoisted(() => ({ messages: [], listeners: [], translated: [], preference: null }))
vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      onMessage: { addListener: (fn) => state.messages.push(fn) },
      connect: () => ({ disconnect() {} }),
    },
    storage: { local: { onChanged: { addListener: (fn) => state.listeners.push(fn) } } },
  },
}))
vi.mock('../src/config/storage.mjs', () => ({
  getNavigatorLanguage: () => 'en',
  getPreferredLanguageKey: () => state.preference,
  getUserConfig: async () => ({ chatgptWebEnabled: false }),
  setAccessToken: vi.fn(),
}))
vi.mock('../src/services/wrappers.mjs', () => ({
  getChatGptAccessToken: async () => 'synthetic',
  handlePortError: vi.fn(),
  registerPortListener: vi.fn(),
}))
vi.mock('../src/services/apis/chatgpt-web.mjs', () => ({
  generateAnswersWithChatgptWebApi: async () => {
    const { t } = await import('i18next')
    state.translated.push([t('Generating...'), t('Rate limit')])
  },
}))
vi.mock('../src/services/model-lists.mjs', () => ({ refreshChatGptWebModelList: vi.fn() }))
vi.mock('../src/services/clients/chatgpt-web/conversation-api.mjs', () => ({}))
vi.mock('../src/services/clients/chatgpt-web/image-upload.mjs', () => ({}))
vi.mock('../src/content-script/protocol-probe.mjs', () => ({}))

afterEach(() => vi.unstubAllGlobals())

it('initializes the standalone proxy language before its first request and follows preference changes', async () => {
  vi.resetModules()
  let chooseLanguage
  state.preference = new Promise((resolve) => {
    chooseLanguage = resolve
  })
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { hostname: 'chatgpt.com', pathname: '/', protocol: 'https:' })
  await import('../src/content-script/chatgpt-proxy-entry.mjs')
  const request = {
    type: RuntimeMessage.ChatgptProxyRequest,
    data: {
      requestId: 'synthetic',
      session: { modelName: DEFAULT_ENGINE_SELECTION },
    },
  }
  state.messages[0](request)
  await Promise.resolve()
  expect(state.translated).toEqual([])
  chooseLanguage('zh')
  await vi.waitFor(() => expect(state.translated).toHaveLength(1))
  const { default: i18n } = await import('i18next')
  expect(i18n.isInitialized).toBe(true)
  expect(state.translated[0]).toEqual([i18n.t('Generating...'), i18n.t('Rate limit')])
  expect(
    state.translated[0].every((value) => typeof value === 'string' && !value.includes('undefined')),
  ).toBe(true)
  expect(i18n.language).toBe('zh')
  state.preference = Promise.resolve('en')
  for (const listener of state.listeners) listener({ preferredLanguage: { newValue: 'en' } })
  await vi.waitFor(() => expect(i18n.language).toBe('en'))
  state.messages[0](request)
  await vi.waitFor(() => expect(state.translated).toHaveLength(2))
  expect(state.translated[1][0]).toBe('Generating...')
})
