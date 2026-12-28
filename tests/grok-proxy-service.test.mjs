import { describe, expect, it } from 'vitest'
import {
  acquireGrokWebSessionLock,
  ensureGrokProxyTab,
  executeGrokWebControlRequest,
  handleGrokProxyResponsePort,
  sendGrokProxyControlRequest,
  sendGrokProxyRequest,
} from '../src/background/grok-proxy-service.mjs'
import {
  handleGrokProxyMessage,
  handleGrokProxyRequest,
} from '../src/content-script/grok-proxy-handlers.mjs'
import { GrokProxyControlAction, RuntimeMessage } from '../src/protocol/messages.mjs'

function grok2apiSse({ token = 'ok', conversationId = 'c1', parentId = 'r1' } = {}) {
  const frames = [
    { result: { conversation: { conversationId } } },
    { result: { response: { userResponse: { responseId: parentId } } } },
    { result: { response: { token, isThinking: false, messageTag: 'final' } } },
  ]
  return frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')
}

function signedInSessionFetch({ postStatus = 200, postBody } = {}) {
  return async (url, init) => {
    if (String(url).includes('/api/auth/session')) {
      return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
    }
    if (String(url).includes('/rest/rate-limits')) {
      return new Response(JSON.stringify({ tier: 'super' }), { status: 200 })
    }
    if (String(url).includes('/conversations/new') || String(url).includes('/responses')) {
      expect(init?.method).toBe('POST')
      return new Response(postBody ?? grok2apiSse(), { status: postStatus })
    }
    throw new Error(`unexpected url ${url}`)
  }
}

describe('acquireGrokWebSessionLock', () => {
  it('serializes one session and rejects a second locker', () => {
    const posts = []
    const port = { postMessage: (m) => posts.push(m) }
    const release = acquireGrokWebSessionLock({ sessionId: 's1' }, port)
    expect(typeof release).toBe('function')
    const second = acquireGrokWebSessionLock({ sessionId: 's1' }, port)
    expect(second).toBeNull()
    expect(posts).toContainEqual(
      expect.objectContaining({
        error: 'Grok Web request already in progress',
        dispatched: false,
      }),
    )
    release()
  })

  it('rejects a second write even for a different session', () => {
    const port = { postMessage: () => {} }
    const release = acquireGrokWebSessionLock({ sessionId: 's1' }, port)
    expect(acquireGrokWebSessionLock({ sessionId: 's2' }, port)).toBeNull()
    release()
  })
})

describe('handleGrokProxyRequest', () => {
  it('refuses a switched account on a later engine append before its chat POST', async () => {
    const session = {
      question: 'First request',
      modelName: 'grokweb/grok-chat-expert',
      engineAccountSalt: 'synthetic-engine-salt',
    }
    await handleGrokProxyRequest({
      session,
      hostname: 'grok.com',
      fetch: signedInSessionFetch(),
      setUserConfig: async () => {},
    })
    expect(session.engineAccountFingerprint).toMatch(/^[a-f0-9]{64}$/)
    let writes = 0
    await expect(
      handleGrokProxyRequest({
        session: { ...session, question: 'Follow up' },
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: async (url) => {
          if (String(url).includes('/api/auth/session'))
            return Response.json({ user: { userId: 'different-user' } })
          writes++
          throw new Error('A switched identity must not reach another request')
        },
      }),
    ).rejects.toMatchObject({ code: 'BINDING_CHANGED', dispatched: false })
    expect(writes).toBe(0)
  })
  it('hard-confirms session then POSTs once and returns folded text', async () => {
    let chatPosts = 0
    const configs = []
    const messages = []
    const result = await handleGrokProxyRequest({
      session: { question: 'hi', modelName: 'grokWebExpert' },
      hostname: 'grok.com',
      fetch: async (url, init) => {
        if (String(url).includes('/conversations/new')) chatPosts += 1
        return signedInSessionFetch()(url, init)
      },
      post: (m) => messages.push(m),
      setUserConfig: async (value) => {
        configs.push(value)
      },
    })
    expect(chatPosts).toBe(1)
    expect(result.answer).toBe('ok')
    expect(messages.some((m) => m.done)).toBe(true)
    expect(configs.at(-1)).toMatchObject({
      grokWebSignedIn: true,
      grokWebAccountTier: 'super',
    })
  })

  it('posts Expert when the session uses grokweb/<slug>', async () => {
    let modeId
    await handleGrokProxyRequest({
      session: { question: 'hi', modelName: 'grokweb/grok-chat-expert' },
      hostname: 'grok.com',
      fetch: async (url, init) => {
        if (String(url).includes('/conversations/new')) {
          modeId = JSON.parse(init.body).modeId
        }
        return signedInSessionFetch()(url, init)
      },
      post: () => {},
      setUserConfig: async () => {},
    })
    expect(modeId).toBe('expert')
  })

  it('does not POST when session GET is unauthenticated and clears signed-in', async () => {
    let chatPosts = 0
    const configs = []
    await expect(
      handleGrokProxyRequest({
        session: { question: 'hi', modelName: 'grokWebFast' },
        hostname: 'grok.com',
        fetch: async (url) => {
          if (String(url).includes('/conversations/new')) chatPosts += 1
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ status: 'unauthenticated' }), { status: 200 })
          }
          throw new Error(`unexpected url ${url}`)
        },
        setUserConfig: async (value) => {
          configs.push(value)
        },
      }),
    ).rejects.toThrow(/Please login at https:\/\/grok\.com first/)
    expect(chatPosts).toBe(0)
    expect(configs).toEqual([
      {
        grokWebSignedIn: false,
        grokWebAccountTier: '',
        grokWebAccountModels: [],
      },
    ])
  })

  it('does not POST when session GET fails and clears signed-in', async () => {
    let chatPosts = 0
    const configs = []
    await expect(
      handleGrokProxyRequest({
        session: { question: 'hi', modelName: 'grokWebFast' },
        hostname: 'grok.com',
        fetch: async (url) => {
          if (String(url).includes('/conversations/new')) chatPosts += 1
          if (String(url).includes('/api/auth/session')) {
            return new Response('nope', { status: 500 })
          }
          throw new Error(`unexpected url ${url}`)
        },
        setUserConfig: async (value) => {
          configs.push(value)
        },
      }),
    ).rejects.toThrow(/Please login at https:\/\/grok\.com first/)
    expect(chatPosts).toBe(0)
    expect(configs.at(-1)).toMatchObject({ grokWebSignedIn: false })
  })

  it('clears signed-in on 401 from writer.send without retrying POST', async () => {
    let chatPosts = 0
    const configs = []
    await expect(
      handleGrokProxyRequest({
        session: { question: 'hi', modelName: 'grokWebFast' },
        hostname: 'grok.com',
        fetch: async (url, init) => {
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
          }
          if (String(url).includes('/rest/rate-limits')) {
            return new Response(JSON.stringify({ tier: 'basic' }), { status: 200 })
          }
          if (String(url).includes('/conversations/new')) {
            chatPosts += 1
            return new Response('unauthorized', { status: 401 })
          }
          throw new Error(`unexpected ${url} ${init?.method}`)
        },
        setUserConfig: async (value) => {
          configs.push(value)
        },
      }),
    ).rejects.toThrow(/401/)
    expect(chatPosts).toBe(1)
    expect(configs.at(-1)).toMatchObject({ grokWebSignedIn: false })
  })

  it('does not POST when rate-limits returns 429', async () => {
    let chatPosts = 0
    await expect(
      handleGrokProxyRequest({
        session: { question: 'hi', modelName: 'grokWebFast' },
        hostname: 'grok.com',
        fetch: async (url) => {
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
          }
          if (String(url).includes('/rest/rate-limits')) {
            return new Response('rate limited', { status: 429 })
          }
          if (String(url).includes('/conversations/new')) {
            chatPosts += 1
            return new Response('nope', { status: 200 })
          }
          throw new Error(`unexpected url ${url}`)
        },
        setUserConfig: async () => {},
      }),
    ).rejects.toThrow(/429/)
    expect(chatPosts).toBe(0)
  })

  it('aborts the in-flight POST when signal is aborted', async () => {
    const controller = new AbortController()
    let sawAbort = false
    const pending = handleGrokProxyRequest({
      session: { question: 'hi', modelName: 'grokWebFast' },
      hostname: 'grok.com',
      signal: controller.signal,
      fetch: async (url, init) => {
        if (String(url).includes('/api/auth/session')) {
          return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
        }
        if (String(url).includes('/rest/rate-limits')) {
          return new Response(JSON.stringify({ tier: 'basic' }), { status: 200 })
        }
        if (String(url).includes('/conversations/new')) {
          return await new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => {
              sawAbort = true
              reject(new DOMException('aborted', 'AbortError'))
            })
          })
        }
        throw new Error(`unexpected ${url}`)
      },
      setUserConfig: async () => {},
    })
    await new Promise((r) => setTimeout(r, 10))
    controller.abort()
    await expect(pending).rejects.toThrow(/aborted|AbortError/)
    expect(sawAbort).toBe(true)
  })

  it('aborts hard-confirm GETs when the signal is aborted', async () => {
    const controller = new AbortController()
    let sessionFetchSawAbort = false
    const pending = handleGrokProxyRequest({
      session: { question: 'hi', modelName: 'grokWebFast' },
      hostname: 'grok.com',
      signal: controller.signal,
      fetch: async (url, init) => {
        if (String(url).includes('/api/auth/session')) {
          return await new Promise((_, reject) => {
            const onAbort = () => {
              sessionFetchSawAbort = true
              reject(new DOMException('aborted', 'AbortError'))
            }
            if (init?.signal?.aborted) return onAbort()
            init?.signal?.addEventListener?.('abort', onAbort)
          })
        }
        throw new Error(`unexpected ${url}`)
      },
      setUserConfig: async () => {},
    })
    await new Promise((r) => setTimeout(r, 10))
    controller.abort()
    await expect(pending).rejects.toThrow(/aborted|AbortError/)
    expect(sessionFetchSawAbort).toBe(true)
  })
})

describe('handleGrokProxyMessage abort', () => {
  it('posts done instead of error when the chat request is aborted', async () => {
    const posts = []
    const messageListeners = []
    const port = {
      postMessage(message) {
        posts.push(message)
      },
      disconnect() {},
      onMessage: {
        addListener(listener) {
          messageListeners.push(listener)
        },
      },
      onDisconnect: { addListener() {} },
    }
    const pending = handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyRequest,
        data: { session: { question: 'hi', modelName: 'grokWebFast' }, requestId: 'r-abort' },
      },
      {
        hostname: 'grok.com',
        connect: () => port,
        setUserConfig: async () => {},
        fetch: async (url, init) => {
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
          }
          if (String(url).includes('/rest/rate-limits')) {
            return new Response(JSON.stringify({ tier: 'basic' }), { status: 200 })
          }
          if (String(url).includes('/conversations/new')) {
            return await new Promise((_, reject) => {
              init.signal.addEventListener('abort', () => {
                reject(new DOMException('aborted', 'AbortError'))
              })
            })
          }
          throw new Error(`unexpected ${url}`)
        },
      },
    )
    await new Promise((r) => setTimeout(r, 10))
    for (const listener of messageListeners) listener({ stop: true })
    await pending
    expect(posts.some((msg) => msg?.done === true)).toBe(true)
    expect(posts.some((msg) => msg?.error)).toBe(false)
  })
})

describe('grok proxy control create/send', () => {
  it('hard-confirms then creates with a single POST', async () => {
    const methods = []
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.CreateConversation,
          payload: { query: 'hi', model: 'grok-chat-fast' },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: async (url, init) => {
          methods.push(init?.method || 'GET')
          return signedInSessionFetch()(url, init)
        },
      },
    )
    expect(methods.filter((m) => m === 'POST')).toHaveLength(1)
    expect(methods[0]).not.toBe('POST')
    expect(result.handled).toBe(true)
    expect(result.data).toMatchObject({
      conversationId: 'c1',
      previousResponseID: 'r1',
      answer: 'ok',
      query: 'hi',
    })
  })

  it('does not POST create when session GET is unauthenticated', async () => {
    let posts = 0
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.CreateConversation,
          payload: { query: 'hi', model: 'grok-chat-fast' },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: async (url, init) => {
          if (init?.method === 'POST') posts += 1
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ status: 'unauthenticated' }), { status: 200 })
          }
          throw new Error(`unexpected url ${url}`)
        },
      },
    )
    expect(posts).toBe(0)
    expect(result).toMatchObject({
      handled: true,
      data: { dispatched: false },
    })
    expect(result.data.error).toMatch(/Please login at https:\/\/grok\.com first/)
  })

  it('sends a follow-up on /responses with responseId', async () => {
    let posts = 0
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.SendConversationMessage,
          payload: {
            conversationId: 'c1',
            query: 'again',
            model: 'grok-chat-expert',
            previousResponseID: 'r1',
          },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: async (url, init) => {
          if (
            String(url).includes('/api/auth/session') ||
            String(url).includes('/rest/rate-limits')
          ) {
            return signedInSessionFetch()(url, init)
          }
          posts += 1
          expect(init?.method).toBe('POST')
          expect(url).toBe('https://grok.com/rest/app-chat/conversations/c1/responses')
          const body = JSON.parse(init.body)
          expect(body.responseId).toBe('r1')
          expect(body.modeId).toBe('expert')
          return new Response(grok2apiSse({ token: 'yo', conversationId: 'c1', parentId: 'r2' }), {
            status: 200,
          })
        },
      },
    )
    expect(posts).toBe(1)
    expect(result.data).toMatchObject({
      conversationId: 'c1',
      previousResponseID: 'r2',
      answer: 'yo',
    })
  })

  it('omitted model uses the hard-confirmed account default', async () => {
    let config = { grokWebAccountTier: '' }
    let postedBody
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.CreateConversation,
          payload: { query: 'hi' },
        },
      },
      {
        hostname: 'grok.com',
        getUserConfig: async () => config,
        setUserConfig: async (value) => {
          config = { ...config, ...value }
        },
        fetch: async (url, init) => {
          if (String(url).includes('/api/auth/session')) {
            return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
          }
          if (String(url).includes('/rest/rate-limits')) {
            return new Response(JSON.stringify({ tier: 'heavy' }), { status: 200 })
          }
          if (String(url).includes('/conversations/new')) {
            postedBody = JSON.parse(init.body)
            return new Response(grok2apiSse(), { status: 200 })
          }
          throw new Error(`unexpected url ${url}`)
        },
      },
    )
    expect(postedBody.modeId).toBe('heavy')
    expect(result.data.defaultModel).toBe('grok-chat-heavy')
  })

  it('refuses a follow-up without previousResponseID and does not POST', async () => {
    let posts = 0
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.SendConversationMessage,
          payload: { conversationId: 'c1', query: 'again', model: 'grok-chat-fast' },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: async (url, init) => {
          if (init?.method === 'POST') posts += 1
          return signedInSessionFetch()(url, init)
        },
      },
    )
    expect(posts).toBe(0)
    expect(result).toMatchObject({
      handled: true,
      data: { dispatched: false },
    })
    expect(result.data.error).toMatch(/previousResponseID/)
  })

  it('aborts a hung hard-confirm before POST and reports dispatched false', async () => {
    let posts = 0
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.CreateConversation,
          payload: { query: 'hi', model: 'grok-chat-fast', timeoutMs: 20 },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: (_url, init) =>
          new Promise((_resolve, reject) => {
            if (init?.method === 'POST') posts += 1
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted')
              err.name = 'AbortError'
              reject(err)
            })
          }),
      },
    )
    expect(posts).toBe(0)
    expect(result).toMatchObject({
      handled: true,
      data: { dispatched: false },
    })
  }, 1000)

  it('rejects a non-Grok model slug without dispatching', async () => {
    const result = await handleGrokProxyMessage(
      {
        type: RuntimeMessage.GrokProxyControlRequest,
        data: {
          action: GrokProxyControlAction.CreateConversation,
          payload: { query: 'hi', model: 'gpt-5-6-thinking' },
        },
      },
      {
        hostname: 'grok.com',
        setUserConfig: async () => {},
        fetch: signedInSessionFetch(),
      },
    )
    expect(result).toMatchObject({
      handled: true,
      data: { dispatched: false },
    })
    expect(result.data.error).toMatch(/Unsupported Grok model/)
  })

  it('refuses control writes off grok.com', async () => {
    await expect(
      handleGrokProxyMessage(
        {
          type: RuntimeMessage.GrokProxyControlRequest,
          data: {
            action: GrokProxyControlAction.CreateConversation,
            payload: { query: 'hi', model: 'grok-chat-fast' },
          },
        },
        { hostname: 'example.com', fetch: async () => new Response('nope') },
      ),
    ).rejects.toThrow(/grok\.com/)
  })
})

describe('sendGrokProxyRequest', () => {
  it('rejects when the response port never connects', async () => {
    await expect(
      sendGrokProxyRequest(
        1,
        { sessionId: 'timeout' },
        { postMessage() {} },
        { sendMessage: async () => undefined, connectTimeoutMs: 20 },
      ),
    ).rejects.toThrow(/did not accept the request in time/)
  }, 1000)

  it('releases the write lock after a connect timeout', async () => {
    const port = { postMessage() {} }
    const release = acquireGrokWebSessionLock({ sessionId: 's1' }, port)
    const pending = sendGrokProxyRequest(1, { sessionId: 's1' }, port, {
      sendMessage: async () => undefined,
      connectTimeoutMs: 20,
    })
    await expect(pending).rejects.toThrow(/did not accept the request in time/)
    release()
    const next = acquireGrokWebSessionLock({ sessionId: 's2' }, port)
    expect(typeof next).toBe('function')
    next()
  }, 1000)
})

describe('executeGrokWebControlRequest', () => {
  it('takes the write lock so a second control write is refused', async () => {
    let releaseControl
    const first = executeGrokWebControlRequest(
      GrokProxyControlAction.CreateConversation,
      { query: 'hi' },
      {
        tabs: { query: async () => [{ id: 1, url: 'https://grok.com/?chatgptbox_proxy=1' }] },
        sendMessage: () =>
          new Promise((resolve) => {
            releaseControl = resolve
          }),
      },
    )
    await expect(
      executeGrokWebControlRequest(
        GrokProxyControlAction.CreateConversation,
        { query: 'other' },
        {
          tabs: { query: async () => [{ id: 1, url: 'https://grok.com/?chatgptbox_proxy=1' }] },
          sendMessage: async () => ({ ok: true, data: {} }),
        },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      error: expect.stringMatching(/already in progress/),
    })
    releaseControl({ ok: true, data: { conversationId: 'c1' } })
    await first
  })

  it('returns dispatched false when the proxy tab cannot be opened', async () => {
    await expect(
      executeGrokWebControlRequest(
        GrokProxyControlAction.CreateConversation,
        { query: 'hi' },
        {
          tabs: { query: async () => [] },
          createTab: async () => null,
        },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      error: expect.stringMatching(/proxy tab is unavailable/),
    })
    const next = acquireGrokWebSessionLock({ sessionId: 'after-missing-tab' }, { postMessage() {} })
    expect(typeof next).toBe('function')
    next()
  })

  it('returns dispatched false when the content script cannot be injected', async () => {
    await expect(
      executeGrokWebControlRequest(
        GrokProxyControlAction.SendConversationMessage,
        { conversationId: 'c1', query: 'again', previousResponseID: 'r1' },
        {
          tabs: { query: async () => [{ id: 1, url: 'https://grok.com/?chatgptbox_proxy=1' }] },
          sendMessage: async () => {
            throw new Error('Could not establish connection. Receiving end does not exist.')
          },
        },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      error: expect.stringMatching(/Content script could not be loaded/),
    })
    const next = acquireGrokWebSessionLock({ sessionId: 'after-inject' }, { postMessage() {} })
    expect(typeof next).toBe('function')
    next()
  })

  it('does not take the write lock for list or get', async () => {
    const port = { postMessage() {} }
    const release = acquireGrokWebSessionLock({ sessionId: 's1' }, port)
    await expect(
      executeGrokWebControlRequest(
        GrokProxyControlAction.ListConversations,
        {},
        {
          tabs: { query: async () => [{ id: 1, url: 'https://grok.com/?chatgptbox_proxy=1' }] },
          sendMessage: async () => ({ ok: true, data: { items: [] } }),
        },
      ),
    ).resolves.toEqual({ items: [] })
    release()
  })
})

describe('handleGrokProxyResponsePort', () => {
  it('settles and disconnects the proxy port when the UI port drops', async () => {
    let requestId
    const uiDisconnectListeners = []
    const uiPort = {
      postMessage() {},
      onMessage: { addListener() {}, removeListener() {} },
      onDisconnect: { addListener: (fn) => uiDisconnectListeners.push(fn) },
    }
    const pending = sendGrokProxyRequest(1, { sessionId: 's' }, uiPort, {
      sendMessage: async (_id, message) => {
        requestId = message.data.requestId
      },
      connectTimeoutMs: 5_000,
    })
    expect(requestId).toBeTruthy()

    let disconnected = 0
    const stops = []
    const proxyPort = {
      name: `grok-proxy-response:${requestId}`,
      postMessage(msg) {
        stops.push(msg)
      },
      disconnect() {
        disconnected += 1
      },
      onMessage: { addListener() {} },
      onDisconnect: { addListener() {} },
    }
    handleGrokProxyResponsePort(proxyPort)
    for (const fn of uiDisconnectListeners) fn()
    await pending
    expect(stops.some((msg) => msg?.stop)).toBe(true)
    expect(disconnected).toBe(1)
  })

  it('resolves on UI stop before the proxy response port connects', async () => {
    const messageListeners = []
    const uiPort = {
      postMessage() {},
      onMessage: {
        addListener(listener) {
          messageListeners.push(listener)
        },
        removeListener(listener) {
          const index = messageListeners.indexOf(listener)
          if (index >= 0) messageListeners.splice(index, 1)
        },
      },
      onDisconnect: { addListener() {}, removeListener() {} },
    }
    const pending = sendGrokProxyRequest(1, { sessionId: 's' }, uiPort, {
      sendMessage: () => new Promise(() => {}),
      connectTimeoutMs: 5_000,
    })
    for (const listener of messageListeners) listener({ stop: true })
    await pending
  })

  it('forwards stop if the response port connects after cancel', async () => {
    const messageListeners = []
    const uiPort = {
      postMessage() {},
      onMessage: {
        addListener(listener) {
          messageListeners.push(listener)
        },
        removeListener(listener) {
          const index = messageListeners.indexOf(listener)
          if (index >= 0) messageListeners.splice(index, 1)
        },
      },
      onDisconnect: { addListener() {}, removeListener() {} },
    }
    let requestId
    const pending = sendGrokProxyRequest(1, { sessionId: 's' }, uiPort, {
      sendMessage: async (_id, message) => {
        requestId = message.data.requestId
      },
      connectTimeoutMs: 5_000,
    })
    await Promise.resolve()
    for (const listener of messageListeners) listener({ stop: true })
    await pending

    const stops = []
    let disconnected = 0
    const proxyPort = {
      name: `grok-proxy-response:${requestId}`,
      postMessage(msg) {
        stops.push(msg)
      },
      disconnect() {
        disconnected += 1
      },
      onMessage: { addListener() {} },
      onDisconnect: { addListener() {} },
    }
    expect(handleGrokProxyResponsePort(proxyPort)).toBe(true)
    expect(stops.some((msg) => msg?.stop)).toBe(true)
    expect(disconnected).toBe(1)
  })
})

describe('Grok proxy startup, discard wake, and idle 401 reload (P1-6)', () => {
  it('pins autoDiscardable=false, wakes discarded proxy tabs, and waits for newly created tabs to finish loading', async () => {
    const proxyUrl = 'https://grok.com/?chatgptbox_proxy=1'
    const updates = []
    const reloads = []
    const injected = []
    const updatedListeners = []
    const tabsApi = {
      query: async () => [{ id: 10, url: proxyUrl, discarded: true, status: 'unloaded' }],
      get: async (id) => ({ id, url: proxyUrl, discarded: false, status: 'complete' }),
      update: async (id, patch) => {
        updates.push({ id, patch })
        return { id, ...patch }
      },
      reload: async (id) => {
        reloads.push(id)
        queueMicrotask(() => {
          for (const fn of [...updatedListeners]) {
            fn(id, { status: 'complete', url: proxyUrl }, { id, url: proxyUrl, status: 'complete' })
          }
        })
      },
      onUpdated: {
        addListener: (fn) => updatedListeners.push(fn),
        removeListener: (fn) => {
          const idx = updatedListeners.indexOf(fn)
          if (idx >= 0) updatedListeners.splice(idx, 1)
        },
      },
      onRemoved: { addListener() {}, removeListener() {} },
    }
    const woke = await ensureGrokProxyTab({
      tabs: tabsApi,
      injectContentScript: async (id) => injected.push(id),
    })
    expect(woke).toMatchObject({ id: 10, url: proxyUrl })
    expect(updates).toContainEqual({ id: 10, patch: { autoDiscardable: false } })
    expect(reloads).toEqual([10])
    expect(injected).toEqual([10])

    // Cold-start creation waits for status === 'complete' and injects grok-proxy.js.
    injected.length = 0
    let createdStatus = 'loading'
    const coldTabsApi = {
      query: async () => [],
      get: async (id) => ({ id, url: proxyUrl, status: createdStatus }),
      update: async (id, patch) => {
        updates.push({ id, patch })
        return { id, ...patch }
      },
      onUpdated: {
        addListener: (fn) => updatedListeners.push(fn),
        removeListener: (fn) => {
          const idx = updatedListeners.indexOf(fn)
          if (idx >= 0) updatedListeners.splice(idx, 1)
        },
      },
      onRemoved: { addListener() {}, removeListener() {} },
    }
    const created = await ensureGrokProxyTab({
      tabs: coldTabsApi,
      createTab: async () => {
        queueMicrotask(() => {
          createdStatus = 'complete'
          for (const fn of [...updatedListeners]) {
            fn(
              11,
              { status: 'complete', url: proxyUrl },
              { id: 11, url: proxyUrl, status: 'complete' },
            )
          }
        })
        return { id: 11, url: proxyUrl, status: 'loading' }
      },
      injectContentScript: async (id) => injected.push(id),
    })
    expect(created).toMatchObject({ id: 11, status: 'complete' })
    expect(injected).toEqual([11])
  })

  it('injects grok-proxy.js and retries once when sendMessage resolves undefined', async () => {
    let controlCalls = 0
    const injected = []
    const data = await sendGrokProxyControlRequest(
      20,
      GrokProxyControlAction.ListConversations,
      {},
      {
        retryDelayMs: 0,
        injectContentScript: async (id) => injected.push(id),
        sendMessage: async () => {
          controlCalls += 1
          if (controlCalls === 1) return undefined
          return { ok: true, data: { items: [{ id: 'g1' }] } }
        },
      },
    )
    expect(controlCalls).toBe(2)
    expect(injected).toEqual([20])
    expect(data).toEqual({ items: [{ id: 'g1' }] })

    // Streaming sendGrokProxyRequest with requireAck: true also injects on undefined ack.
    let streamCalls = 0
    injected.length = 0
    const pending = sendGrokProxyRequest(
      21,
      { sessionId: 'ack-test' },
      { postMessage() {} },
      {
        requireAck: true,
        retryDelayMs: 0,
        connectTimeoutMs: 5_000,
        injectContentScript: async (id) => injected.push(id),
        sendMessage: async (_id, msg) => {
          streamCalls += 1
          if (streamCalls === 1) return undefined
          const listeners = []
          const proxyPort = {
            name: `grok-proxy-response:${msg.data.requestId}`,
            postMessage() {},
            disconnect() {},
            onMessage: { addListener: (fn) => listeners.push(fn) },
            onDisconnect: { addListener() {} },
          }
          queueMicrotask(() => {
            handleGrokProxyResponsePort(proxyPort)
            for (const fn of listeners) fn({ answer: 'ok', done: true })
          })
          return { ok: true, accepted: true }
        },
      },
    )
    await pending
    expect(streamCalls).toBe(2)
    expect(injected).toEqual([21])
  })

  it('reloads idle Grok proxy tab once on read-only 401 and pre-POST login failure, never on BINDING_CHANGED', async () => {
    const proxyUrl = 'https://grok.com/?chatgptbox_proxy=1'
    const reloads = []
    const tabsApi = {
      query: async () => [{ id: 30, url: proxyUrl, status: 'complete' }],
      get: async (id) => ({ id, url: proxyUrl, status: 'complete' }),
      update: async () => ({}),
      reload: async (id) => {
        reloads.push(id)
      },
    }

    // Read-only ListConversations 401 -> reload once and succeed.
    let readCalls = 0
    const listed = await executeGrokWebControlRequest(
      GrokProxyControlAction.ListConversations,
      {},
      {
        tabs: tabsApi,
        injectContentScript: async () => {},
        sendMessage: async () => {
          readCalls += 1
          if (readCalls === 1) {
            return { ok: false, error: 'Grok request failed (401)', status: 401 }
          }
          return { ok: true, data: { items: [{ id: 'recovered' }] } }
        },
      },
    )
    expect(readCalls).toBe(2)
    expect(reloads).toEqual([30])
    expect(listed).toEqual({ items: [{ id: 'recovered' }] })

    // Pre-POST write control login failure -> reload once and succeed.
    reloads.length = 0
    let writeCalls = 0
    const created = await executeGrokWebControlRequest(
      GrokProxyControlAction.CreateConversation,
      { query: 'hello' },
      {
        tabs: tabsApi,
        injectContentScript: async () => {},
        sendMessage: async () => {
          writeCalls += 1
          if (writeCalls === 1) {
            return {
              ok: true,
              data: {
                dispatched: false,
                error: 'Please login at https://grok.com first',
                errorCode: 'GROK_AUTH_RETRYABLE',
                status: 401,
              },
            }
          }
          return { ok: true, data: { dispatched: true, conversationId: 'c-new', answer: 'hi' } }
        },
      },
    )
    expect(writeCalls).toBe(2)
    expect(reloads).toEqual([30])
    expect(created).toMatchObject({ dispatched: true, conversationId: 'c-new' })

    // Account switch (BINDING_CHANGED) -> must NOT reload.
    reloads.length = 0
    let bindingCalls = 0
    const blocked = await executeGrokWebControlRequest(
      GrokProxyControlAction.CreateConversation,
      { query: 'hello' },
      {
        tabs: tabsApi,
        injectContentScript: async () => {},
        sendMessage: async () => {
          bindingCalls += 1
          return {
            ok: true,
            data: {
              dispatched: false,
              error: 'The original Grok account changed. No message was sent.',
              errorCode: 'BINDING_CHANGED',
            },
          }
        },
      },
    )
    expect(bindingCalls).toBe(1)
    expect(reloads).toEqual([])
    expect(blocked).toMatchObject({ dispatched: false, errorCode: 'BINDING_CHANGED' })
  })

  it('tags un-dispatched content-script injection failures with dispatched: false', async () => {
    await expect(
      sendGrokProxyControlRequest(55, GrokProxyControlAction.CreateConversation, {}, {
        retryDelayMs: 0,
        sendMessage: async () => undefined,
        injectContentScript: async () => {
          throw new Error('scripting permission denied')
        },
      }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Content script could not be loaded/),
      dispatched: false,
    })

    await expect(
      sendGrokProxyControlRequest(56, GrokProxyControlAction.CreateConversation, {}, {
        retryDelayMs: 0,
        sendMessage: async () => undefined,
        injectContentScript: async () => {},
      }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Content script could not be loaded/),
      dispatched: false,
    })

    await expect(
      sendGrokProxyRequest(
        57,
        { sessionId: 'missing-script' },
        { postMessage() {} },
        {
          requireAck: true,
          retryDelayMs: 0,
          connectTimeoutMs: 5_000,
          sendMessage: async () => undefined,
          injectContentScript: async () => {
            throw new Error('inject failed')
          },
        },
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Content script could not be loaded/),
      dispatched: false,
    })

    await expect(
      sendGrokProxyRequest(
        58,
        { sessionId: 'missing-ack' },
        { postMessage() {} },
        {
          requireAck: true,
          retryDelayMs: 0,
          connectTimeoutMs: 5_000,
          sendMessage: async () => undefined,
          injectContentScript: async () => {},
        },
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Content script could not be loaded/),
      dispatched: false,
    })
  })
})
