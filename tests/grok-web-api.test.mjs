import { describe, expect, it } from 'vitest'
import { generateAnswersWithGrokWebApi } from '../src/services/apis/grok-web.mjs'

function silentPort() {
  return {
    postMessage() {},
    onMessage: { addListener() {}, removeListener() {} },
    onDisconnect: { addListener() {} },
  }
}

describe('generateAnswersWithGrokWebApi', () => {
  it('fails fast when signed out and grok.com has no cookies', async () => {
    let queried = false
    await expect(
      generateAnswersWithGrokWebApi(
        {
          port: silentPort(),
          session: { sessionId: 's', question: 'hi', modelName: 'grokWebFast' },
          config: { grokWebSignedIn: false },
        },
        {
          getCookies: async () => [],
          tabs: {
            query: async () => {
              queried = true
              return []
            },
          },
        },
      ),
    ).rejects.toThrow(/Please login at https:\/\/grok\.com first/)
    expect(queried).toBe(false)
  })

  it('hard-confirms via the proxy tab when signed-out but cookies remain', async () => {
    let queried = false
    let sent = false
    await generateAnswersWithGrokWebApi(
      {
        port: silentPort(),
        session: { sessionId: 's', question: 'hi', modelName: 'grokWebFast' },
        config: { grokWebSignedIn: false },
      },
      {
        getCookies: async () => [{ name: 'sso', value: 'x' }],
        tabs: {
          query: async () => {
            queried = true
            return [{ id: 1, url: 'https://grok.com/?chatgptbox_proxy=1' }]
          },
        },
        sendGrokProxyRequest: async () => {
          sent = true
        },
      },
    )
    expect(queried).toBe(true)
    expect(sent).toBe(true)
  })

  it('reloads idle Grok proxy tab once on pre-POST auth error and transparently retries stream (P1-6)', async () => {
    const proxyUrl = 'https://grok.com/?chatgptbox_proxy=1'
    const posts = []
    const port = {
      postMessage: (m) => posts.push(m),
      onMessage: { addListener() {}, removeListener() {} },
      onDisconnect: { addListener() {} },
    }
    const reloads = []
    let sendCalls = 0
    await generateAnswersWithGrokWebApi(
      {
        port,
        session: { sessionId: 'grok-reload-1', question: 'hi', modelName: 'grokWebFast' },
        config: { grokWebSignedIn: true },
      },
      {
        tabs: {
          query: async () => [{ id: 41, url: proxyUrl, status: 'complete' }],
          get: async (id) => ({ id, url: proxyUrl, status: 'complete' }),
          update: async () => ({}),
          reload: async (id) => {
            reloads.push(id)
          },
        },
        injectContentScript: async () => {},
        sendGrokProxyRequest: async (_tabId, _session, sink) => {
          sendCalls += 1
          if (sendCalls === 1) {
            sink.emit({
              error: 'Please login at https://grok.com first',
              errorCode: 'GROK_AUTH_RETRYABLE',
              status: 401,
              dispatched: false,
            })
            return
          }
          sink.emit({ answer: 'Grok recovered', done: true, outcome: 'completed' })
        },
      },
    )
    expect(sendCalls).toBe(2)
    expect(reloads).toEqual([41])
    expect(posts).toEqual([{ answer: 'Grok recovered', done: true, outcome: 'completed' }])
  })

  it('marks pre-send proxy tab creation failures as dispatched: false', async () => {
    await expect(
      generateAnswersWithGrokWebApi(
        {
          port: silentPort(),
          session: { sessionId: 'no-tab', question: 'hi', modelName: 'grokWebFast' },
          config: { grokWebSignedIn: true },
        },
        {
          tabs: { query: async () => [] },
          createTab: async () => null,
        },
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Unable to open a dedicated Grok proxy tab/),
      dispatched: false,
    })

    await expect(
      generateAnswersWithGrokWebApi(
        {
          port: silentPort(),
          session: { sessionId: 'tab-throw', question: 'hi', modelName: 'grokWebFast' },
          config: { grokWebSignedIn: true },
        },
        {
          tabs: { query: async () => [] },
          createTab: async () => {
            throw new Error('Cannot create tab')
          },
        },
      ),
    ).rejects.toMatchObject({
      message: 'Cannot create tab',
      dispatched: false,
    })
  })
})
