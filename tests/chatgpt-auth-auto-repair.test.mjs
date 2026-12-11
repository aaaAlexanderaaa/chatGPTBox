/* eslint-env node */
import { afterEach, describe, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'
import {
  getJwtExpirationMs,
  isChatgptAccessTokenExpired,
  isChatgptAuthExpiredError,
} from '../src/utils/chatgpt-auth-token.mjs'
import {
  CHATGPT_WEB_INTEGRITY_RUNTIMES,
  getChatgptWebPageIntegrityInPage,
} from '../src/services/clients/chatgpt-web/page-integrity.mjs'
import { createChatgptWebPageTransport } from '../src/services/clients/chatgpt-web/page-transport.mjs'
import { pollConversationResult } from '../src/services/clients/chatgpt-web/client-poll-resume.mjs'
import {
  ensureChatgptProxyTab,
  executeChatgptWebControlRequestViaProxy,
  handleProxyResponsePort,
  runChatgptWebTransport,
  sendChatgptProxyRequest,
  shouldFallbackToChatgptProxy,
} from '../src/background/chatgpt-proxy-service.mjs'
import { refreshOpenApiServerBridgeTabs } from '../src/background/api-bridge-proxy-service.mjs'
import { generateAnswersWithChatgptWebApi } from '../src/services/clients/chatgpt-web/client.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'
import { getChatGptAccessToken } from '../src/services/wrappers.mjs'
import { getChatgptWebConversation } from '../src/services/clients/chatgpt-web/conversation-api.mjs'

function makeJwt(expSeconds) {
  const encode = (obj) =>
    globalThis.Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp: expSeconds })}.sig`
}

function fakePort() {
  const messageListeners = []
  const disconnectListeners = []
  const posts = []
  return {
    posts,
    postMessage(msg) {
      posts.push(msg)
    },
    onMessage: {
      addListener(fn) {
        messageListeners.push(fn)
      },
      removeListener(fn) {
        const idx = messageListeners.indexOf(fn)
        if (idx >= 0) messageListeners.splice(idx, 1)
      },
    },
    onDisconnect: {
      addListener(fn) {
        disconnectListeners.push(fn)
      },
      removeListener(fn) {
        const idx = disconnectListeners.indexOf(fn)
        if (idx >= 0) disconnectListeners.splice(idx, 1)
      },
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ChatGPT JWT expiry and auth error classification', () => {
  it('parses JWT exp accurately without false-positives on opaque tokens', () => {
    const now = 1_700_000_000_000
    const expiredJwt = makeJwt(Math.floor(now / 1000) - 10)
    const expiringSoonJwt = makeJwt(Math.floor(now / 1000) + 30)
    const validJwt = makeJwt(Math.floor(now / 1000) + 3600)

    expect(getJwtExpirationMs(expiredJwt)).toBe((Math.floor(now / 1000) - 10) * 1000)
    expect(getJwtExpirationMs(`Bearer ${validJwt}`)).toBe((Math.floor(now / 1000) + 3600) * 1000)
    expect(getJwtExpirationMs('opaque-test-token')).toBeNull()

    expect(isChatgptAccessTokenExpired(expiredJwt, { now })).toBe(true)
    expect(isChatgptAccessTokenExpired(expiringSoonJwt, { now })).toBe(true)
    expect(isChatgptAccessTokenExpired(validJwt, { now })).toBe(false)
    expect(isChatgptAccessTokenExpired('opaque-test-token', { now })).toBe(false)
    expect(isChatgptAccessTokenExpired('', { now })).toBe(true)
  })

  it('classifies auth expiry errors without false-positives on unrelated expiry messages', () => {
    expect(
      isChatgptAuthExpiredError(
        new Error('Your authentication token has expired. Please try signing in again.'),
      ),
    ).toBe(true)
    expect(
      isChatgptAuthExpiredError(
        '{"detail":{"message":"Your authentication token has expired.","code":"token_expired"}}',
      ),
    ).toBe(true)
    expect(isChatgptAuthExpiredError({ status: 401, message: 'failed' })).toBe(true)
    expect(isChatgptAuthExpiredError({ code: 'CHATGPT_WEB_TOKEN_EXPIRED', message: 'x' })).toBe(
      true,
    )
    expect(isChatgptAuthExpiredError('UNAUTHORIZED')).toBe(true)

    expect(isChatgptAuthExpiredError(new Error("You don't have access to this conversation"))).toBe(
      false,
    )
    expect(isChatgptAuthExpiredError(new Error('conversation_not_found'))).toBe(false)
    expect(isChatgptAuthExpiredError(new Error('Photo has expired; attach it again'))).toBe(false)
    expect(isChatgptAuthExpiredError(new Error('The cursor expired'))).toBe(false)
    expect(isChatgptAuthExpiredError(new Error('This paste review has expired.'))).toBe(false)

    expect(shouldFallbackToChatgptProxy(new Error('Your authentication token has expired.'))).toBe(
      true,
    )
    expect(shouldFallbackToChatgptProxy(new Error('CLOUDFLARE'))).toBe(true)
    expect(shouldFallbackToChatgptProxy(new Error('conversation_not_found'))).toBe(false)
  })
})

describe('getChatGptAccessToken automatic JWT refresh', () => {
  it('refreshes proactively when cached JWT in storage is already expired', async () => {
    const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 60)
    const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 7200)
    const storageState = {
      accessToken: expiredJwt,
      tokenSavedOn: Date.now(),
    }
    vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (defaults) => ({
      ...(typeof defaults === 'object' ? defaults : {}),
      ...storageState,
    }))
    vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
      Object.assign(storageState, patch)
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ accessToken: freshJwt }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const token = await getChatGptAccessToken()
    expect(token).toBe(freshJwt)
    expect(storageState.accessToken).toBe(freshJwt)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://chatgpt.com/api/auth/session',
      expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
    )
  })
})

describe('ChatGPT MAIN page-integrity expired token detection', () => {
  it('detects expired JWT in native auth snapshot before opening transport without leaking the token', async () => {
    const contract = CHATGPT_WEB_INTEGRITY_RUNTIMES.find(
      (entry) => entry.filename === '633146.53d63a0252.js',
    )
    const page = new EventTarget()
    page.top = page
    vi.stubGlobal('window', page)
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' })
    vi.stubGlobal('document', {
      scripts: [{ src: `https://chatgpt.com/cdn/assets/${contract.filename}` }],
      querySelectorAll: () => [],
    })
    vi.stubGlobal('performance', { getEntriesByType: () => [] })

    const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 30)
    const modules = {
      Kwur: { Request: { getRequestTarget: vi.fn(), safePost: vi.fn() } },
      jny9: {
        loadBrowserChatGptAuth: vi.fn(async () => ({
          accessToken: expiredJwt,
          accountId: 'acc',
          userId: 'usr',
        })),
        getBrowserChatGptAuthSnapshot: vi.fn(),
        getBrowserChatGptAuthGeneration: vi.fn(() => 1),
        isBrowserWorkspaceSwitchPending: vi.fn(() => false),
      },
      lXEa: { f: vi.fn(), b: vi.fn() },
      Zclu: { d: vi.fn() },
    }
    const require = Object.assign((id) => modules[id], {
      m: Object.fromEntries(Object.keys(modules).map((id) => [id, () => {}])),
    })
    const result = await getChatgptWebPageIntegrityInPage(
      CHATGPT_WEB_INTEGRITY_RUNTIMES,
      async () => ({
        __webpack_require__: require,
      }),
    )
    expect(result).toMatchObject({
      ok: false,
      code: 'CHATGPT_WEB_TOKEN_EXPIRED',
    })
    expect(JSON.stringify(result)).not.toContain(expiredJwt)
    expect(modules.Zclu.d).not.toHaveBeenCalled()
  })

  it('tags pre-dispatch 401 failures during native verification as CHATGPT_WEB_TOKEN_EXPIRED and unsent', async () => {
    const contract = CHATGPT_WEB_INTEGRITY_RUNTIMES.find(
      (entry) => entry.filename === '633146.53d63a0252.js',
    )
    const page = new EventTarget()
    page.top = page
    page.postMessage = (data) => {
      queueMicrotask(() => {
        const event = new Event('message')
        Object.assign(event, {
          data: structuredClone(data),
          origin: 'https://chatgpt.com',
          source: page,
        })
        page.dispatchEvent(event)
      })
    }
    vi.stubGlobal('window', page)
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' })
    vi.stubGlobal('document', {
      scripts: [{ src: `https://chatgpt.com/cdn/assets/${contract.filename}` }],
      querySelectorAll: () => [],
    })
    vi.stubGlobal('performance', { getEntriesByType: () => [] })

    const validJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600)
    const identity = { accessToken: validJwt, accountId: 'acc', userId: 'usr' }
    const modules = {
      Kwur: {
        Request: {
          getRequestTarget: vi.fn((url, options) => ({ url, headers: options.additionalHeaders })),
          safePost: vi.fn(async () => {
            const err = new Error('401 Unauthorized: token_expired secret-token-body')
            err.status = 401
            throw err
          }),
        },
      },
      jny9: {
        loadBrowserChatGptAuth: vi.fn(async () => ({ ...identity })),
        getBrowserChatGptAuthSnapshot: vi.fn(() => identity),
        getBrowserChatGptAuthGeneration: vi.fn(() => 1),
        isBrowserWorkspaceSwitchPending: vi.fn(() => false),
      },
      lXEa: {
        f: vi.fn(async (cb) => ({ chatRequirements: await cb('p') })),
        b: vi.fn(),
      },
      Zclu: { d: vi.fn() },
    }
    const require = Object.assign((id) => modules[id], {
      m: Object.fromEntries(Object.keys(modules).map((id) => [id, () => {}])),
    })
    const context = await getChatgptWebPageIntegrityInPage(
      CHATGPT_WEB_INTEGRITY_RUNTIMES,
      async () => ({
        __webpack_require__: require,
      }),
    )
    expect(context.ok).toBe(true)
    const transport = createChatgptWebPageTransport(context)
    try {
      const error = await transport
        .fetch('https://chatgpt.com/backend-api/f/conversation', { method: 'POST', body: '{}' })
        .catch((e) => e)
      expect(error).toMatchObject({
        code: 'CHATGPT_WEB_TOKEN_EXPIRED',
        chatgptWebNotDispatched: true,
      })
      expect(error.message).not.toContain('secret-token-body')
      expect(modules.Zclu.d).not.toHaveBeenCalled()
    } finally {
      transport.close()
      page.dispatchEvent(new Event('pagehide'))
    }
  })
})

describe('ChatGPT proxy tab automatic reload on expired token', () => {
  it('reloads an idle dedicated proxy tab once and transparently retries an unsent request', async () => {
    const tabId = 401
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    const updatedListeners = []
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    const storageSet = vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      status: 'complete',
    })
    Browser.tabs.onUpdated = {
      addListener(fn) {
        updatedListeners.push(fn)
      },
      removeListener(fn) {
        const idx = updatedListeners.indexOf(fn)
        if (idx >= 0) updatedListeners.splice(idx, 1)
      },
    }
    Browser.tabs.onRemoved = {
      addListener() {},
      removeListener() {},
    }
    const reloadSpy = vi.fn(async () => {
      queueMicrotask(() => {
        for (const fn of [...updatedListeners]) {
          fn(tabId, { status: 'complete', url: proxyUrl }, { id: tabId, url: proxyUrl })
        }
      })
    })
    Browser.tabs.reload = reloadSpy
    const injectSpy = vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    let sendAttempt = 0
    vi.spyOn(Browser.tabs, 'sendMessage').mockImplementation(async (_id, msg) => {
      sendAttempt += 1
      const requestId = msg.data.requestId
      const proxyPortListeners = []
      const proxyPort = {
        name: `chatgpt-proxy-response:${requestId}`,
        postMessage() {},
        disconnect() {},
        onMessage: {
          addListener(fn) {
            proxyPortListeners.push(fn)
          },
        },
        onDisconnect: { addListener() {} },
      }
      queueMicrotask(() => {
        handleProxyResponsePort(proxyPort)
        if (sendAttempt === 1) {
          for (const fn of proxyPortListeners) {
            fn({
              error: 'ChatGPT session token expired in the proxy tab.',
              errorCode: 'CHATGPT_WEB_TOKEN_EXPIRED',
              dispatched: false,
            })
          }
        } else {
          for (const fn of proxyPortListeners) {
            fn({ accepted: true, answer: 'Recovered answer', done: true, outcome: 'completed' })
          }
        }
      })
      return { ok: true, accepted: true }
    })

    const uiPort = fakePort()
    await runChatgptWebTransport({
      session: { sessionId: 'auto-reload-1', question: 'Hi', modelName: 'chatgptweb/gpt-6' },
      port: uiPort,
      config: { chatgptTabId: tabId, customChatGptWebApiUrl: 'https://chatgpt.com' },
    })

    expect(sendAttempt).toBe(2)
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    expect(reloadSpy).toHaveBeenCalledWith(tabId)
    expect(injectSpy).toHaveBeenCalledTimes(1)
    expect(storageSet).toHaveBeenCalledWith(expect.objectContaining({ accessToken: '' }))
    expect(uiPort.posts).toEqual([
      { accepted: true, answer: 'Recovered answer', done: true, outcome: 'completed' },
    ])
  })

  it('reloads an idle proxy tab once when a read-only control action hits 401', async () => {
    const tabId = 402
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    const updatedListeners = []
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      status: 'complete',
    })
    Browser.tabs.onUpdated = {
      addListener(fn) {
        updatedListeners.push(fn)
      },
      removeListener(fn) {
        const idx = updatedListeners.indexOf(fn)
        if (idx >= 0) updatedListeners.splice(idx, 1)
      },
    }
    Browser.tabs.onRemoved = { addListener() {}, removeListener() {} }
    Browser.tabs.reload = vi.fn(async () => {
      queueMicrotask(() => {
        for (const fn of [...updatedListeners]) {
          fn(tabId, { status: 'complete', url: proxyUrl }, { id: tabId, url: proxyUrl })
        }
      })
    })
    vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    const sendSpy = vi
      .spyOn(Browser.tabs, 'sendMessage')
      .mockResolvedValueOnce({
        ok: false,
        error: 'Could not list ChatGPT projects (HTTP 401)',
        errorCode: 'CHATGPT_WEB_TOKEN_EXPIRED',
        status: 401,
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { projects: [{ id: 'g-p-1', name: 'Demo' }], cursor: null },
      })

    const result = await executeChatgptWebControlRequestViaProxy('chatgpt_web_list_projects', {})
    expect(result).toEqual({ projects: [{ id: 'g-p-1', name: 'Demo' }], cursor: null })
    expect(Browser.tabs.reload).toHaveBeenCalledTimes(1)
    expect(sendSpy).toHaveBeenCalledTimes(2)
  })

  it('does not reload the proxy tab while another stream is actively running on it', async () => {
    const tabId = 403
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      status: 'complete',
    })
    const reloadSpy = vi.fn()
    Browser.tabs.reload = reloadSpy

    let finishFirstStream
    const firstPort = fakePort()
    const firstPending = sendChatgptProxyRequest(
      tabId,
      { sessionId: 'busy-1', question: 'A' },
      firstPort,
      {
        sendMessage: async (_id, msg) => {
          const listeners = []
          const proxyPort = {
            name: `chatgpt-proxy-response:${msg.data.requestId}`,
            postMessage() {},
            disconnect() {},
            onMessage: { addListener: (fn) => listeners.push(fn) },
            onDisconnect: { addListener() {} },
          }
          queueMicrotask(() => {
            handleProxyResponsePort(proxyPort)
            finishFirstStream = () => {
              for (const fn of listeners) fn({ answer: 'A done', done: true, outcome: 'completed' })
            }
          })
          return { ok: true, accepted: true }
        },
      },
    )
    await vi.waitFor(() => expect(typeof finishFirstStream).toBe('function'))

    // Now run a second request on the same tab that hits pre-dispatch token expiry.
    vi.spyOn(Browser.tabs, 'sendMessage').mockImplementationOnce(async (_id, msg) => {
      const listeners = []
      const proxyPort = {
        name: `chatgpt-proxy-response:${msg.data.requestId}`,
        postMessage() {},
        disconnect() {},
        onMessage: { addListener: (fn) => listeners.push(fn) },
        onDisconnect: { addListener() {} },
      }
      queueMicrotask(() => {
        handleProxyResponsePort(proxyPort)
        for (const fn of listeners) {
          fn({
            error: 'ChatGPT session token expired in the proxy tab.',
            errorCode: 'CHATGPT_WEB_TOKEN_EXPIRED',
            dispatched: false,
          })
        }
      })
      return { ok: true, accepted: true }
    })

    const secondPort = fakePort()
    await runChatgptWebTransport({
      session: { sessionId: 'busy-2', question: 'B', modelName: 'chatgptweb/gpt-6' },
      port: secondPort,
      config: { chatgptTabId: tabId, customChatGptWebApiUrl: 'https://chatgpt.com' },
    })

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(secondPort.posts).toEqual([
      {
        error: 'ChatGPT session token expired in the proxy tab.',
        errorCode: 'CHATGPT_WEB_TOKEN_EXPIRED',
        dispatched: false,
      },
    ])

    finishFirstStream()
    await firstPending
  })

  it('stops after a single reload when the user is genuinely signed out', async () => {
    const tabId = 404
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    const updatedListeners = []
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      status: 'complete',
    })
    Browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.push(fn),
      removeListener: (fn) => {
        const idx = updatedListeners.indexOf(fn)
        if (idx >= 0) updatedListeners.splice(idx, 1)
      },
    }
    Browser.tabs.onRemoved = { addListener() {}, removeListener() {} }
    Browser.tabs.reload = vi.fn(async () => {
      queueMicrotask(() => {
        for (const fn of [...updatedListeners]) {
          fn(tabId, { status: 'complete', url: proxyUrl }, { id: tabId, url: proxyUrl })
        }
      })
    })
    vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    let attempts = 0
    vi.spyOn(Browser.tabs, 'sendMessage').mockImplementation(async (_id, msg) => {
      attempts += 1
      const listeners = []
      const proxyPort = {
        name: `chatgpt-proxy-response:${msg.data.requestId}`,
        postMessage() {},
        disconnect() {},
        onMessage: { addListener: (fn) => listeners.push(fn) },
        onDisconnect: { addListener() {} },
      }
      queueMicrotask(() => {
        handleProxyResponsePort(proxyPort)
        for (const fn of listeners) {
          fn({
            error: 'Sign in to ChatGPT in the proxy tab first.',
            errorCode: 'UNAUTHORIZED',
            dispatched: false,
          })
        }
      })
      return { ok: true, accepted: true }
    })

    const uiPort = fakePort()
    await runChatgptWebTransport({
      session: { sessionId: 'signed-out-1', question: 'Hi', modelName: 'chatgptweb/gpt-6' },
      port: uiPort,
      config: { chatgptTabId: tabId, customChatGptWebApiUrl: 'https://chatgpt.com' },
    })

    expect(Browser.tabs.reload).toHaveBeenCalledTimes(1)
    expect(attempts).toBe(2)
    expect(uiPort.posts).toEqual([
      {
        error: 'Sign in to ChatGPT in the proxy tab first.',
        errorCode: 'UNAUTHORIZED',
        dispatched: false,
      },
    ])
  })
})

describe('conversation-api automatic 401 token refresh', () => {
  it('refreshes an expired token and retries read-only GET once on HTTP 401', async () => {
    const staleToken = 'stale-token-1'
    const freshToken = 'fresh-token-2'
    const stored = {
      accessToken: staleToken,
      tokenSavedOn: Date.now(),
      customChatGptWebApiUrl: 'https://chatgpt.com',
      chatgptWebHistorySyncRpm: 120,
    }
    vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (defaults) => {
      if (typeof defaults === 'string') return { [defaults]: stored[defaults] }
      if (Array.isArray(defaults)) {
        return Object.fromEntries(defaults.map((k) => [k, stored[k]]))
      }
      return { ...(defaults || {}), ...stored }
    })
    vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
      Object.assign(stored, patch)
    })
    if (Browser.cookies?.getAll) vi.spyOn(Browser.cookies, 'getAll').mockResolvedValue([])
    if (Browser.cookies?.get) vi.spyOn(Browser.cookies, 'get').mockResolvedValue(null)

    let detailCalls = 0
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: freshToken }) }
      }
      detailCalls += 1
      if (detailCalls === 1) {
        expect(init.headers.Authorization).toBe(`Bearer ${staleToken}`)
        return {
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
          text: async () =>
            JSON.stringify({
              detail: {
                message: 'Your authentication token has expired. Please try signing in again.',
                code: 'token_expired',
              },
            }),
        }
      }
      expect(init.headers.Authorization).toBe(`Bearer ${freshToken}`)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversation_id: 'conv-refreshed',
          title: 'Recovered conversation',
          current_node: 'asst-1',
          mapping: {
            'user-1': {
              id: 'user-1',
              message: { id: 'user-1', author: { role: 'user' }, content: { parts: ['Hi'] } },
              children: ['asst-1'],
            },
            'asst-1': {
              id: 'asst-1',
              parent: 'user-1',
              message: {
                id: 'asst-1',
                author: { role: 'assistant' },
                status: 'finished_successfully',
                end_turn: true,
                content: { content_type: 'text', parts: ['Recovered body'] },
              },
              children: [],
            },
          },
        }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await getChatgptWebConversation({
      conversationId: 'conv-refreshed',
      forceRefresh: true,
      latestOnly: true,
    })
    expect(detailCalls).toBe(2)
    expect(stored.accessToken).toBe(freshToken)
    expect(result).toMatchObject({
      conversationId: 'conv-refreshed',
      title: 'Recovered conversation',
    })
  })
})

describe('Mid-poll 401 token refresh during long ChatGPT runs', () => {
  it('refreshes the session token and completes polling when pageFetch returns 401', async () => {
    const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600)
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    const globalFetch = vi.fn(async (url, init) => {
      if (String(url).includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: freshJwt }) }
      }
      expect(init.headers.authorization || init.headers.Authorization).toBe(`Bearer ${freshJwt}`)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          conversation_id: 'conv-1',
          current_node: 'asst-1',
          mapping: {
            'user-1': {
              id: 'user-1',
              message: { id: 'user-1', author: { role: 'user' }, content: { parts: ['Q'] } },
              children: ['asst-1'],
            },
            'asst-1': {
              id: 'asst-1',
              parent: 'user-1',
              message: {
                id: 'asst-1',
                author: { role: 'assistant' },
                status: 'finished_successfully',
                end_turn: true,
                content: { content_type: 'text', parts: ['Final recovered answer'] },
              },
              children: [],
            },
          },
        }),
      }
    })
    vi.stubGlobal('fetch', globalFetch)

    const pageFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => '{"detail":{"message":"Your authentication token has expired."}}',
    }))
    const state = {
      lastAssistantMessageId: null,
      lastAssistantStatus: '',
      answer: '',
      answerIsGenui: false,
      answerRendering: null,
    }
    const controller = new AbortController()
    await pollConversationResult({
      reason: 'sse_end',
      config: { customChatGptWebApiUrl: 'https://chatgpt.com' },
      session: { conversationId: 'conv-1', messageId: 'user-1' },
      pageContext: { profile: 'codex-webview', baseHeaders: {} },
      pageFetch,
      controller,
      isExtendedThinkingRequest: false,
      conversationPollTimeoutMs: 10_000,
      conversationPollIntervalMs: 10,
      conversationNotFoundGraceMs: 1000,
      state,
      withRichContent: (text) => text,
      emitSessionUpdate: () => {},
      emitIntermediateAnswerSnapshot: () => {},
    })

    expect(pageFetch).toHaveBeenCalledTimes(1)
    expect(state.answer).toBe('Final recovered answer')
  })
})

describe('Proxy tab discard protection and ApiServer bridge auto-reload (P0-1 / P0-2)', () => {
  it('pins ChatGPT proxy tab autoDiscardable=false and reloads discarded tabs without clearing token', async () => {
    const tabId = 410
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    const updatedListeners = []
    vi.spyOn(Browser.tabs, 'query').mockResolvedValue([
      { id: tabId, url: proxyUrl, discarded: true, status: 'unloaded' },
    ])
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      discarded: false,
      status: 'complete',
    })
    const updateSpy = vi.fn(async () => ({ id: tabId, autoDiscardable: false }))
    Browser.tabs.update = updateSpy
    Browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.push(fn),
      removeListener: (fn) => {
        const idx = updatedListeners.indexOf(fn)
        if (idx >= 0) updatedListeners.splice(idx, 1)
      },
    }
    Browser.tabs.onRemoved = { addListener() {}, removeListener() {} }
    const reloadSpy = vi.fn(async () => {
      queueMicrotask(() => {
        for (const fn of [...updatedListeners]) {
          fn(tabId, { status: 'complete', url: proxyUrl }, { id: tabId, url: proxyUrl })
        }
      })
    })
    Browser.tabs.reload = reloadSpy
    const storageSet = vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    const live = await ensureChatgptProxyTab()
    expect(live).toMatchObject({ id: tabId, url: proxyUrl })
    expect(updateSpy).toHaveBeenCalledWith(tabId, { autoDiscardable: false })
    expect(reloadSpy).toHaveBeenCalledWith(tabId)
    expect(storageSet).not.toHaveBeenCalledWith(expect.objectContaining({ accessToken: '' }))
  })

  it('auto-reloads ApiServer bridge tabs on extension update and wakes discarded tabs on startup', async () => {
    const bridgeUrl = 'chrome-extension://ext-id/ApiServer.html'
    const updates = []
    const reloads = []
    const tabsApi = {
      query: vi.fn(async ({ url }) =>
        url
          ? [
              { id: 11, url: bridgeUrl, discarded: false },
              { id: 12, url: `${bridgeUrl}?mode=auto`, discarded: true },
            ]
          : [],
      ),
      update: vi.fn(async (id, patch) => {
        updates.push({ id, patch })
      }),
      reload: vi.fn(async (id) => {
        reloads.push(id)
      }),
    }

    // Disabled API server: do nothing.
    const disabled = await refreshOpenApiServerBridgeTabs({
      forceReload: true,
      getConfig: async () => ({ apiServerEnabled: false }),
      tabsApi,
      getURL: () => bridgeUrl,
    })
    expect(disabled).toEqual({ refreshed: 0, pinned: 0 })
    expect(reloads).toEqual([])

    // Startup (forceReload: false): pins both, only reloads discarded tab 12.
    const startup = await refreshOpenApiServerBridgeTabs({
      forceReload: false,
      getConfig: async () => ({ apiServerEnabled: true }),
      tabsApi,
      getURL: () => bridgeUrl,
    })
    expect(startup).toEqual({ refreshed: 1, pinned: 2 })
    expect(updates).toEqual([
      { id: 11, patch: { autoDiscardable: false } },
      { id: 12, patch: { autoDiscardable: false } },
    ])
    expect(reloads).toEqual([12])

    // Extension update (forceReload: true): reloads both open bridge tabs.
    reloads.length = 0
    const updated = await refreshOpenApiServerBridgeTabs({
      forceReload: true,
      getConfig: async () => ({ apiServerEnabled: true }),
      tabsApi,
      getURL: () => bridgeUrl,
    })
    expect(updated).toEqual({ refreshed: 2, pinned: 2 })
    expect(reloads).toEqual([11, 12])
  })
})

describe('ChatGPT runtime-unsupported reload and same-account token rotation (P1-7)', () => {
  it('reloads idle proxy tab once on pre-dispatch CHATGPT_WEB_RUNTIME_UNSUPPORTED without clearing token', async () => {
    const tabId = 411
    const proxyUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
    const updatedListeners = []
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: tabId })
    const storageSet = vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: tabId,
      url: proxyUrl,
      status: 'complete',
    })
    Browser.tabs.update = vi.fn(async () => ({ id: tabId }))
    Browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.push(fn),
      removeListener: (fn) => {
        const idx = updatedListeners.indexOf(fn)
        if (idx >= 0) updatedListeners.splice(idx, 1)
      },
    }
    Browser.tabs.onRemoved = { addListener() {}, removeListener() {} }
    Browser.tabs.reload = vi.fn(async () => {
      queueMicrotask(() => {
        for (const fn of [...updatedListeners]) {
          fn(tabId, { status: 'complete', url: proxyUrl }, { id: tabId, url: proxyUrl })
        }
      })
    })
    vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    let attempt = 0
    vi.spyOn(Browser.tabs, 'sendMessage').mockImplementation(async (_id, msg) => {
      attempt += 1
      const listeners = []
      const proxyPort = {
        name: `chatgpt-proxy-response:${msg.data.requestId}`,
        postMessage() {},
        disconnect() {},
        onMessage: { addListener: (fn) => listeners.push(fn) },
        onDisconnect: { addListener() {} },
      }
      queueMicrotask(() => {
        handleProxyResponsePort(proxyPort)
        for (const fn of listeners) {
          if (attempt === 1) {
            fn({
              error: 'Unsupported ChatGPT runtime bundle.',
              errorCode: 'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
              dispatched: false,
            })
          } else {
            fn({ answer: 'Bundle reloaded ok', done: true, outcome: 'completed' })
          }
        }
      })
      return { ok: true, accepted: true }
    })

    const uiPort = fakePort()
    await runChatgptWebTransport({
      session: { sessionId: 'runtime-reload-1', question: 'Hi', modelName: 'chatgptweb/gpt-6' },
      port: uiPort,
      config: { chatgptTabId: tabId, customChatGptWebApiUrl: 'https://chatgpt.com' },
    })

    expect(attempt).toBe(2)
    expect(Browser.tabs.reload).toHaveBeenCalledTimes(1)
    expect(storageSet).not.toHaveBeenCalledWith(expect.objectContaining({ accessToken: '' }))
    expect(uiPort.posts).toEqual([
      { answer: 'Bundle reloaded ok', done: true, outcome: 'completed' },
    ])
  })

  it('reconnects once on same-account pre-dispatch CHATGPT_WEB_TOKEN_ROTATED and still fails closed on BINDING_CHANGED', async () => {
    const contract = CHATGPT_WEB_INTEGRITY_RUNTIMES.find(
      (entry) => entry.filename === '633146.53d63a0252.js',
    )
    const page = new EventTarget()
    page.top = page
    page.postMessage = (data) => {
      queueMicrotask(() => {
        const event = new Event('message')
        Object.assign(event, {
          data: structuredClone(data),
          origin: 'https://chatgpt.com',
          source: page,
        })
        page.dispatchEvent(event)
      })
    }
    vi.stubGlobal('window', page)
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' })
    vi.stubGlobal('document', {
      scripts: [{ src: `https://chatgpt.com/cdn/assets/${contract.filename}` }],
      querySelectorAll: () => [],
    })
    vi.stubGlobal('performance', { getEntriesByType: () => [] })
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      customChatGptWebApiUrl: 'https://chatgpt.com',
      customChatGptWebApiPath: '/backend-api/f/conversation',
      disableWebModeHistory: false,
    })

    let generation = 1
    let currentIdentity = {
      accessToken: makeJwt(Math.floor(Date.now() / 1000) + 3600),
      accountId: 'acc-1',
      userId: 'usr-1',
    }
    let conversationPostCalls = 0
    let prepareCalls = 0
    const modules = {
      Kwur: {
        Request: {
          getRequestTarget: vi.fn((url, options) => ({
            url,
            headers: options?.additionalHeaders || {},
          })),
          safePost: vi.fn(async (url) => {
            if (url === '/sentinel/chat-requirements/prepare') {
              return { prepare_token: 'prep-tok' }
            }
            return { token: 'final-tok' }
          }),
        },
      },
      jny9: {
        loadBrowserChatGptAuth: vi.fn(async () => ({ ...currentIdentity })),
        getBrowserChatGptAuthSnapshot: vi.fn(() => ({ ...currentIdentity })),
        getBrowserChatGptAuthGeneration: vi.fn(() => generation),
        isBrowserWorkspaceSwitchPending: vi.fn(() => false),
      },
      lXEa: {
        f: vi.fn(async (cb) => {
          // Rotate generation silently on the FIRST verification attempt for the same account.
          prepareCalls += 1
          if (prepareCalls === 1) {
            generation = 2
            currentIdentity = {
              ...currentIdentity,
              accessToken: makeJwt(Math.floor(Date.now() / 1000) + 7200),
            }
          }
          return { chatRequirements: await cb('p') }
        }),
        b: vi.fn(() => ({ 'OpenAI-Sentinel-Chat-Requirements-Token': 'final-tok' })),
      },
      Zclu: {
        d: vi.fn(async (url) => {
          if (url === '/f/conversation/prepare') {
            return new Response(JSON.stringify({ conduit_token: 'cond-1' }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (url === '/f/conversation') {
            conversationPostCalls += 1
            const sse = [
              `data: ${JSON.stringify({
                conversation_id: 'conv-rot-1',
                message: {
                  id: 'asst-1',
                  author: { role: 'assistant' },
                  status: 'finished_successfully',
                  end_turn: true,
                  content: { content_type: 'text', parts: ['Reconnected smoothly'] },
                },
              })}\n\n`,
              'event: done\ndata: [DONE]\n\n',
            ].join('')
            return new Response(sse, {
              status: 200,
              headers: { 'content-type': 'text/event-stream' },
            })
          }
          return new Response(JSON.stringify({ models: [{ slug: 'gpt-5-2' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }),
      },
    }
    const require = Object.assign((id) => modules[id], {
      m: Object.fromEntries(Object.keys(modules).map((id) => [id, () => {}])),
    })
    let integrityCalls = 0
    vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
      if (msg?.type === RuntimeMessage.ChatgptWebPageIntegrity) {
        integrityCalls += 1
        return await getChatgptWebPageIntegrityInPage(
          CHATGPT_WEB_INTEGRITY_RUNTIMES,
          async () => ({ __webpack_require__: require }),
          msg.data?.binding || {},
        )
      }
      return undefined
    })

    const uiPort = fakePort()
    const session = {
      sessionId: 'rot-1',
      modelName: 'chatgptweb/gpt-5-2',
      chatgptWebModelSlugOverride: 'gpt-5-2',
      conversationRecords: [],
    }
    await generateAnswersWithChatgptWebApi(uiPort, 'Hello after rotation', session, 'unused')
    expect(integrityCalls).toBe(2)
    expect(conversationPostCalls).toBe(1)
    expect(uiPort.posts.at(-1)).toMatchObject({
      answer: 'Reconnected smoothly',
      done: true,
      outcome: 'completed',
    })

    // Now simulate an actual account switch before POST -> must fail closed WITHOUT reconnecting.
    integrityCalls = 0
    conversationPostCalls = 0
    modules.lXEa.f.mockImplementationOnce(async (cb) => {
      currentIdentity = { ...currentIdentity, accountId: 'acc-different' }
      return { chatRequirements: await cb('p') }
    })
    await expect(
      generateAnswersWithChatgptWebApi(
        fakePort(),
        'Must fail on account switch',
        {
          sessionId: 'rot-2',
          modelName: 'chatgptweb/gpt-5-2',
          chatgptWebModelSlugOverride: 'gpt-5-2',
          conversationRecords: [],
        },
        'unused',
      ),
    ).rejects.toMatchObject({ code: 'BINDING_CHANGED', chatgptWebNotDispatched: true })
    expect(integrityCalls).toBe(1)
    expect(conversationPostCalls).toBe(0)
  })
})
