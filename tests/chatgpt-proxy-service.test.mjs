import { afterEach, describe, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'

// Unit tests for chatgpt-proxy-service (architecture plan step 3).
//
// Focus: the session lock (acquireChatgptWebSessionLock) is the most regression-
// prone piece of the proxy flow — it serializes concurrent requests for the
// same session and must (a) reject a second concurrent caller, (b) dedupe an
// identical retry from the same port, and (c) release on teardown so a
// subsequent request can proceed.
//
// We import the real module. The lock helper touches only the module-private
// activeChatgptWebSessionRequests Map; the only browser API it can reach is
// appendChatgptWebDebugLog (storage.local write), which short-circuits for the
// empty-config {} we pass in, so no storage call fires. vitest's
// webextension-polyfill alias (tests/__stubs__) covers the rest of the import
// graph. The Map is module-scoped, so test isolation relies on each test using
// a unique sessionId.

import {
  acquireChatgptWebSessionLock,
  ensureChatgptProxyTab,
  executeChatgptWebControlRequestViaProxy,
  handleProxyResponsePort,
  registerChatgptProxyTabWatcher,
  sendChatgptProxyRequest,
} from '../src/background/chatgpt-proxy-service.mjs'

let counter = 0
function uniqueSession(question = 'hi') {
  counter += 1
  return { sessionId: `s-${counter}`, question, modelName: 'x' }
}

describe('ChatGPT control errors after loading the content script', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('preserves the upload error after a successful content-script injection', async () => {
    vi.useFakeTimers()
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: 1 })
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: 1,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    })
    const send = vi.spyOn(Browser.tabs, 'sendMessage')
    send.mockRejectedValueOnce(
      new Error('Could not establish connection. Receiving end does not exist.'),
    )
    send.mockResolvedValueOnce({
      ok: false,
      error: 'ChatGPT did not confirm that the image is ready',
    })
    const inject = vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])
    const pending = executeChatgptWebControlRequestViaProxy('chatgpt_web_upload_images', {
      images: [],
    }).catch((error) => error)
    await vi.runAllTimersAsync()
    expect((await pending).message).toBe('ChatGPT did not confirm that the image is ready')
    expect(inject).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('injects chatgpt-proxy.js and retries when sendMessage resolves undefined (shell.mjs present without proxy)', async () => {
    vi.useFakeTimers()
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: 2 })
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: 2,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    })
    const send = vi.spyOn(Browser.tabs, 'sendMessage')
    send.mockResolvedValueOnce(undefined)
    send.mockResolvedValueOnce({ ok: true, data: { items: ['ok'] } })
    const inject = vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    const pending = executeChatgptWebControlRequestViaProxy('chatgpt_web_list_models', {})
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ items: ['ok'] })
    expect(inject).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('refuses to inject chatgpt-proxy.js if the tab navigated away from ?chatgptbox_proxy=1 before injection', async () => {
    vi.useFakeTimers()
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ chatgptTabId: 3 })
    const tabsGet = vi.spyOn(Browser.tabs, 'get')
    tabsGet.mockResolvedValueOnce({ id: 3, url: 'https://chatgpt.com/?chatgptbox_proxy=1' })
    tabsGet.mockResolvedValueOnce({ id: 3, url: 'https://chatgpt.com/c/ordinary-chat' })
    vi.spyOn(Browser.tabs, 'sendMessage').mockResolvedValueOnce(undefined)
    const inject = vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])

    const pending = executeChatgptWebControlRequestViaProxy('chatgpt_web_list_models', {}).catch(
      (error) => error,
    )
    await vi.runAllTimersAsync()
    expect((await pending).message).toMatch(/Content script could not be loaded/)
    expect(inject).not.toHaveBeenCalled()
  })
})

describe('acquireChatgptWebSessionLock', () => {
  it('returns a release function for a fresh session', () => {
    const release = acquireChatgptWebSessionLock(uniqueSession(), { _id: 'p1' }, {})
    expect(typeof release).toBe('function')
    release()
  })

  it('returns null for a no-op when the same port asks the same question again (retry dedupe)', () => {
    const port = { _id: 'p1' }
    const session = uniqueSession('q')
    const release = acquireChatgptWebSessionLock(session, port, {})
    expect(typeof release).toBe('function')
    // identical retry from the same port should NOT throw, should NOT get a
    // second release — it returns null so the caller no-ops.
    const second = acquireChatgptWebSessionLock(session, port, {})
    expect(second).toBeNull()
    release()
  })

  it('throws when a different concurrent request tries to grab a held session', () => {
    const portA = { _id: 'pA' }
    const session = uniqueSession()
    const release = acquireChatgptWebSessionLock({ ...session, question: 'qA' }, portA, {})
    expect(() =>
      acquireChatgptWebSessionLock({ ...session, question: 'qB' }, { _id: 'pB' }, {}),
    ).toThrowError(/already in progress/)
    release()
  })

  it('allows the session to be reused after the previous release runs', () => {
    const session = uniqueSession()
    const release = acquireChatgptWebSessionLock({ ...session, question: 'q1' }, { _id: 'p1' }, {})
    release()
    // Now a different port/question should succeed again.
    const release2 = acquireChatgptWebSessionLock({ ...session, question: 'q2' }, { _id: 'p2' }, {})
    expect(typeof release2).toBe('function')
    release2()
  })

  it('ignores a stale release from a port that no longer owns the session', () => {
    const session = uniqueSession()
    const portA = { _id: 'pA' }
    const releaseA = acquireChatgptWebSessionLock({ ...session, question: 'qA' }, portA, {})
    releaseA()
    // A new owner takes the lock.
    const releaseB = acquireChatgptWebSessionLock({ ...session, question: 'qB' }, { _id: 'pB' }, {})
    releaseA() // stale release — must NOT release B's hold
    // B should still hold: a different concurrent caller must still be blocked.
    expect(() =>
      acquireChatgptWebSessionLock({ ...session, question: 'qC' }, { _id: 'pC' }, {}),
    ).toThrowError(/already in progress/)
    releaseB()
  })

  it('returns an immediate no-op release when the session has no sessionId', () => {
    const release = acquireChatgptWebSessionLock({}, { _id: 'p1' }, {})
    expect(typeof release).toBe('function')
    // no-op release should not throw
    expect(() => release()).not.toThrow()
  })
})

function fakeUiPort() {
  const messageListeners = []
  const disconnectListeners = []
  return {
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
    onDisconnect: {
      addListener(listener) {
        disconnectListeners.push(listener)
      },
      removeListener(listener) {
        const index = disconnectListeners.indexOf(listener)
        if (index >= 0) disconnectListeners.splice(index, 1)
      },
    },
    emit(message) {
      for (const listener of [...messageListeners]) listener(message)
    },
  }
}

describe('sendChatgptProxyRequest pending stop', () => {
  it('resolves without sending when the UI port is already stopped', async () => {
    let sends = 0
    const uiPort = fakeUiPort()
    uiPort.__stopRequested = true
    await sendChatgptProxyRequest(1, { sessionId: 'stopped' }, uiPort, {
      sendMessage: async () => {
        sends += 1
      },
    })
    expect(sends).toBe(0)
  })

  it('resolves on UI stop before the proxy response port connects', async () => {
    const uiPort = fakeUiPort()
    const pending = sendChatgptProxyRequest(1, { sessionId: 's' }, uiPort, {
      sendMessage: () => new Promise(() => {}),
    })
    uiPort.emit({ stop: true })
    await pending
  })

  it('forwards stop if the response port connects after cancel', async () => {
    const uiPort = fakeUiPort()
    let requestId
    const pending = sendChatgptProxyRequest(1, { sessionId: 's' }, uiPort, {
      sendMessage: async (_id, message) => {
        requestId = message.data.requestId
      },
    })
    await Promise.resolve()
    uiPort.emit({ stop: true })
    await pending
    expect(requestId).toBeTruthy()

    const stops = []
    let disconnected = 0
    const proxyPort = {
      name: `chatgpt-proxy-response:${requestId}`,
      postMessage(msg) {
        stops.push(msg)
      },
      disconnect() {
        disconnected += 1
      },
      onMessage: { addListener() {} },
      onDisconnect: { addListener() {} },
    }
    expect(handleProxyResponsePort(proxyPort)).toBe(true)
    expect(stops.some((msg) => msg?.stop)).toBe(true)
    expect(disconnected).toBe(1)
  })

  it('injects and retries when sendChatgptProxyRequest receives undefined (no proxy ack), and times out instead of hanging forever', async () => {
    vi.useFakeTimers()
    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: 4,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    })
    const inject = vi.spyOn(Browser.scripting, 'executeScript').mockResolvedValue([])
    const uiPort = fakeUiPort()
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ok: true, accepted: true })

    const pending = sendChatgptProxyRequest(4, { sessionId: 'timeout-case' }, uiPort, {
      sendMessage,
      requireAck: true,
      connectTimeoutMs: 500,
      retryDelayMs: 50,
    }).catch((err) => err)

    await vi.advanceTimersByTimeAsync(600)
    const err = await pending
    expect(inject).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(2)
    // Attempt 2 returned { ok: true, accepted: true }, so timing out while waiting
    // for the reverse stream is an uncertain write — never mark notDispatched.
    expect(err.chatgptWebNotDispatched).toBeUndefined()
    expect(err.message).toMatch(/did not open the response stream in time/i)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('marks pre-delivery tab errors and unsent injection timeouts as chatgptWebNotDispatched', async () => {
    vi.useFakeTimers()
    const uiPort = fakeUiPort()
    const noTabErr = await sendChatgptProxyRequest(99, { sessionId: 'no-tab' }, uiPort, {
      sendMessage: vi.fn().mockRejectedValue(new Error('No tab with id: 99.')),
    }).catch((err) => err)
    expect(noTabErr.chatgptWebNotDispatched).toBe(true)

    vi.spyOn(Browser.tabs, 'get').mockResolvedValue({
      id: 5,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    })
    vi.spyOn(Browser.scripting, 'executeScript').mockImplementation(() => new Promise(() => {}))
    const unsentPending = sendChatgptProxyRequest(5, { sessionId: 'unsent-timeout' }, uiPort, {
      sendMessage: vi.fn().mockResolvedValueOnce(undefined),
      requireAck: true,
      connectTimeoutMs: 200,
    }).catch((err) => err)
    await vi.advanceTimersByTimeAsync(250)
    const unsentErr = await unsentPending
    expect(unsentErr.chatgptWebNotDispatched).toBe(true)
    expect(unsentErr.message).toMatch(/did not accept the request in time/i)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('ignores about:blank completion during cold proxy tab creation and returns null if closed', async () => {
    const updatedListeners = new Set()
    const removedListeners = new Set()
    const origOnUpdated = Browser.tabs.onUpdated
    const origOnRemoved = Browser.tabs.onRemoved
    const origCreate = Browser.tabs.create
    const origQuery = Browser.tabs.query
    const origScripting = Browser.scripting
    Browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.add(fn),
      removeListener: (fn) => updatedListeners.delete(fn),
    }
    Browser.tabs.onRemoved = {
      addListener: (fn) => removedListeners.add(fn),
      removeListener: (fn) => removedListeners.delete(fn),
    }
    Browser.tabs.create = vi.fn()
    Browser.tabs.query = vi.fn().mockResolvedValue([])
    Browser.scripting = { executeScript: vi.fn().mockResolvedValue([]) }
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      providerSchemaVersion: 2,
      customScriptMigrationDone: true,
    })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)

    try {
      // Case 1: about:blank completes first, then real proxy URL completes.
      let tabUrl = 'about:blank'
      Browser.tabs.create.mockResolvedValueOnce({
        id: 71,
        url: 'https://chatgpt.com/?chatgptbox_proxy=1',
        status: 'loading',
      })
      vi.spyOn(Browser.tabs, 'get').mockImplementation(async (id) => ({
        id,
        url: tabUrl,
        status: 'complete',
      }))
      const promise = ensureChatgptProxyTab()
      await vi.waitFor(() => expect(updatedListeners.size).toBe(1))
      for (const fn of updatedListeners)
        fn(71, { status: 'complete' }, { id: 71, url: 'about:blank' })
      await new Promise((r) => setTimeout(r, 15))
      expect(Browser.scripting.executeScript).not.toHaveBeenCalled()

      tabUrl = 'https://chatgpt.com/?chatgptbox_proxy=1'
      for (const fn of updatedListeners) fn(71, { status: 'complete' }, { id: 71, url: tabUrl })
      const tab = await promise
      expect(tab?.id).toBe(71)
      expect(Browser.scripting.executeScript).toHaveBeenCalledTimes(1)

      // Case 2: tab is closed while loading -> must return null, never the closed createdTab.
      Browser.tabs.create.mockResolvedValueOnce({
        id: 72,
        url: 'https://chatgpt.com/?chatgptbox_proxy=1',
        status: 'loading',
      })
      vi.spyOn(Browser.tabs, 'get').mockRejectedValue(new Error('No tab with id: 72'))
      const closedTab = await ensureChatgptProxyTab()
      expect(closedTab).toBeNull()
    } finally {
      Browser.tabs.onUpdated = origOnUpdated
      Browser.tabs.onRemoved = origOnRemoved
      Browser.tabs.create = origCreate
      Browser.tabs.query = origQuery
      Browser.scripting = origScripting
      vi.restoreAllMocks()
    }
  })

  it('does not overwrite an existing live dedicated proxy tab ID when a second proxy tab loads', async () => {
    let listener = null
    const origOnUpdated = Browser.tabs.onUpdated
    Browser.tabs.onUpdated = {
      addListener: vi.fn((fn) => {
        listener = fn
      }),
    }
    const origScripting = Browser.scripting
    Browser.scripting = { executeScript: vi.fn().mockResolvedValue([]) }
    const setSpy = vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.storage.local, 'get').mockImplementation(async () => ({
      providerSchemaVersion: 2,
      customScriptMigrationDone: true,
      chatgptWebEnabled: true,
      chatgptTabId: 11,
    }))
    vi.spyOn(Browser.tabs, 'get').mockImplementation(async (id) => ({
      id,
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    }))
    try {
      registerChatgptProxyTabWatcher()
      listener(
        22,
        { status: 'complete' },
        { id: 22, url: 'https://chatgpt.com/?chatgptbox_proxy=1' },
      )
      await vi.waitFor(() => {
        expect(Browser.scripting.executeScript).toHaveBeenCalledWith({
          target: { tabId: 22 },
          files: ['chatgpt-proxy.js'],
        })
      })
      expect(setSpy).not.toHaveBeenCalledWith({ chatgptTabId: 22 })
    } finally {
      Browser.scripting = origScripting
      Browser.tabs.onUpdated = origOnUpdated
      vi.restoreAllMocks()
    }
  })
})

describe('registerChatgptProxyTabWatcher', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('injects chatgpt-proxy.js only on dedicated ?chatgptbox_proxy=1 tabs when enabled', async () => {
    let listener = null
    const origOnUpdated = Browser.tabs.onUpdated
    Browser.tabs.onUpdated = {
      addListener: vi.fn((fn) => {
        listener = fn
      }),
    }
    const executeScript = vi.fn().mockResolvedValue([])
    const origScripting = Browser.scripting
    Browser.scripting = { executeScript }
    const setSpy = vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.storage.local, 'get').mockImplementation(async () => ({
      providerSchemaVersion: 2,
      customScriptMigrationDone: true,
      chatgptWebEnabled: true,
    }))

    try {
      registerChatgptProxyTabWatcher()
      expect(typeof listener).toBe('function')

      // Ordinary chatgpt.com browsing tab must NOT be injected, and when accessToken is empty
      // refreshes the session token via background fetch without injecting chatgpt-proxy.js.
      const origFetch = globalThis.fetch
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ accessToken: 'fresh-token-from-bg' }),
      })
      try {
        listener(10, { status: 'complete' }, { id: 10, url: 'https://chatgpt.com/' })
        await vi.waitFor(() => {
          expect(setSpy).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: 'fresh-token-from-bg' }),
          )
        })
        expect(executeScript).not.toHaveBeenCalled()
      } finally {
        globalThis.fetch = origFetch
      }
      setSpy.mockClear()

      // Dedicated proxy tab while enabled gets chatgpt-proxy.js injected and saved.
      listener(
        11,
        { status: 'complete' },
        { id: 11, url: 'https://chatgpt.com/?chatgptbox_proxy=1' },
      )
      await vi.waitFor(() => {
        expect(executeScript).toHaveBeenCalledWith({
          target: { tabId: 11 },
          files: ['chatgpt-proxy.js'],
        })
      })
      expect(setSpy).toHaveBeenCalledWith({ chatgptTabId: 11 })

      // Dedicated proxy tab when ChatGPT Web engine is disabled is left untouched.
      executeScript.mockClear()
      vi.spyOn(Browser.storage.local, 'get').mockImplementation(async () => ({
        providerSchemaVersion: 2,
        customScriptMigrationDone: true,
        chatgptWebEnabled: false,
      }))
      listener(
        12,
        { status: 'complete' },
        { id: 12, url: 'https://chatgpt.com/?chatgptbox_proxy=1' },
      )
      await new Promise((r) => setTimeout(r, 20))
      expect(executeScript).not.toHaveBeenCalled()
    } finally {
      Browser.scripting = origScripting
      Browser.tabs.onUpdated = origOnUpdated
    }
  })
})
