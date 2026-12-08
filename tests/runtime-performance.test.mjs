import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import Browser from 'webextension-polyfill'
import {
  CONTENT_UI_CSS_FILES,
  CONTENT_UI_JS_FILES,
  ensureContentUiForSender,
} from '../src/background/content-ui-injector.mjs'
import {
  installContentScriptShell,
  isSelectionUiEnabled,
  isStaticSiteActive,
  matchStaticSiteName,
} from '../src/content-script/shell.mjs'
import {
  installPageLifecycleTeardown,
  setManagedInterval,
} from '../src/content-script/managed-listeners.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'
import { getUserConfig, invalidateUserConfigCache, setUserConfig } from '../src/config/storage.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()()
  invalidateUserConfigCache()
  vi.restoreAllMocks()
})

describe('P2 on-demand content UI injector', () => {
  it('injects CSS before JS in MV3 using documentIds and deduplicates concurrent requests', async () => {
    const calls = []
    let releaseCss
    const browser = {
      runtime: { id: 'ext-1' },
      scripting: {
        insertCSS: vi.fn(async (args) => {
          calls.push(['insertCSS', args])
          await new Promise((resolve) => {
            releaseCss = resolve
          })
        }),
        executeScript: vi.fn(async (args) => {
          calls.push(['executeScript', args])
        }),
      },
    }
    const sender = { id: 'ext-1', tab: { id: 42 }, frameId: 0, documentId: 'doc-abc' }
    const p1 = ensureContentUiForSender(sender, browser)
    const p2 = ensureContentUiForSender(sender, browser)
    releaseCss()
    await Promise.all([p1, p2])

    expect(browser.scripting.insertCSS).toHaveBeenCalledTimes(1)
    expect(browser.scripting.executeScript).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([
      [
        'insertCSS',
        { target: { tabId: 42, documentIds: ['doc-abc'] }, files: [...CONTENT_UI_CSS_FILES] },
      ],
      [
        'executeScript',
        { target: { tabId: 42, documentIds: ['doc-abc'] }, files: [...CONTENT_UI_JS_FILES] },
      ],
    ])
  })

  it('falls back to MV2 tabs.insertCSS and tabs.executeScript in exact order', async () => {
    const order = []
    const browser = {
      runtime: { id: 'ext-1' },
      tabs: {
        insertCSS: vi.fn(async (_tabId, opts) => order.push(['css', opts.file, opts.frameId])),
        executeScript: vi.fn(async (_tabId, opts) => order.push(['js', opts.file, opts.frameId])),
      },
    }
    await ensureContentUiForSender({ id: 'ext-1', tab: { id: 9 }, frameId: 2 }, browser)
    expect(order).toEqual([
      ['css', 'shared.css', 2],
      ['css', 'content-script.css', 2],
      ['js', 'shared.js', 2],
      ['js', 'content-script-ui.js', 2],
    ])
  })

  it('uses MV2 tabs API when manifest_version is 2 even if browser.scripting exists', async () => {
    const order = []
    const browser = {
      runtime: { id: 'ext-1', getManifest: () => ({ manifest_version: 2 }) },
      scripting: {
        insertCSS: vi.fn(),
        executeScript: vi.fn(),
      },
      tabs: {
        insertCSS: vi.fn(async (_tabId, opts) => order.push(['css', opts.file, opts.frameId])),
        executeScript: vi.fn(async (_tabId, opts) => order.push(['js', opts.file, opts.frameId])),
      },
    }
    await ensureContentUiForSender({ id: 'ext-1', tab: { id: 12 }, frameId: 0 }, browser)
    expect(browser.scripting.insertCSS).not.toHaveBeenCalled()
    expect(browser.scripting.executeScript).not.toHaveBeenCalled()
    expect(order).toEqual([
      ['css', 'shared.css', 0],
      ['css', 'content-script.css', 0],
      ['js', 'shared.js', 0],
      ['js', 'content-script-ui.js', 0],
    ])
  })

  it('rejects untrusted or tabless senders', async () => {
    const browser = {
      runtime: { id: 'ext-1' },
      scripting: { insertCSS: vi.fn(), executeScript: vi.fn() },
    }
    await expect(
      ensureContentUiForSender({ id: 'other', tab: { id: 1 } }, browser),
    ).rejects.toThrow()
    await expect(ensureContentUiForSender({ id: 'ext-1' }, browser)).rejects.toThrow()
  })
})

describe('P2 thin content-script shell', () => {
  it('matches built-in and custom regex site keys without loading adapters', () => {
    expect(matchStaticSiteName({}, 'www.google.com')).toBe('google')
    expect(matchStaticSiteName({}, 'chatgpt.com')).toBeNull()
    expect(matchStaticSiteName({}, 'mail.google.com')).toBe('google')
    expect(
      matchStaticSiteName({ siteRegex: 'example\\.org', useSiteRegexOnly: true }, 'www.google.com'),
    ).toBeNull()
    expect(
      matchStaticSiteName(
        { siteRegex: 'example\\.org', useSiteRegexOnly: true },
        'docs.example.org',
      ),
    ).toBe('example.org')
    expect(isStaticSiteActive({ siteAdapters: ['google'], activeSiteAdapters: [] }, 'google')).toBe(
      false,
    )
    expect(
      isStaticSiteActive({ siteAdapters: ['google'], activeSiteAdapters: ['google'] }, 'google'),
    ).toBe(true)
  })

  it('loads zero UI on idle ordinary pages and loads on demand for CreateChat and Rewrite draft', async () => {
    const dom = new JSDOM('<main><p>Hello world</p></main>', {
      url: 'https://example.com/article',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    const hostGlobal = {}
    const runtimeListeners = new Set()
    const uiApi = {
      handleCreateChat: vi.fn(async () => {}),
      openNativeRewrite: vi.fn(async () => {}),
      mountStaticSite: vi.fn(async () => {}),
      mountJumpBackNotification: vi.fn(async () => {}),
      openSelectionToolbar: vi.fn(async () => {}),
      changeLanguage: vi.fn(),
    }
    const sendMessage = vi.fn(async (msg) => {
      if (msg.type === RuntimeMessage.EnsureContentUi) {
        hostGlobal.__chatgptboxContentUi = uiApi
        return { ok: true }
      }
      return undefined
    })
    const browser = {
      storage: {
        local: { get: vi.fn(async (defaults) => ({ ...defaults })) },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn) => runtimeListeners.add(fn),
          removeListener: (fn) => runtimeListeners.delete(fn),
        },
      },
    }

    const shell = installContentScriptShell({
      doc: dom.window.document,
      win: dom.window,
      browser,
      hostGlobal,
    })
    cleanups.push(shell.dispose)

    await new Promise((r) => setTimeout(r, 20))
    // Ordinary non-adapter page: EnsureContentUi is NEVER called while idle.
    expect(sendMessage).not.toHaveBeenCalled()

    // Triggering native Rewrite draft injects UI once and forwards context.
    await hostGlobal.__chatgptboxOpenNativeRewrite({ selection: 'draft text' })
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledWith({ type: RuntimeMessage.EnsureContentUi, data: {} })
    expect(uiApi.openNativeRewrite).toHaveBeenCalledWith({ selection: 'draft text' }, undefined)

    // Subsequent CreateChat reuses already-loaded UI without re-injecting.
    for (const fn of runtimeListeners) {
      await fn({ type: RuntimeMessage.CreateChat, data: { itemId: 'newChat', selectionText: '' } })
    }
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(uiApi.handleCreateChat).toHaveBeenCalledTimes(1)
  })

  it('recovers cleanly after a transient EnsureContentUi failure so manual retry succeeds', async () => {
    const dom = new JSDOM('<main><p>Article</p></main>', {
      url: 'https://example.com/',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    const hostGlobal = {}
    const uiApi = { openNativeRewrite: vi.fn(async () => {}) }
    let attempts = 0
    const browser = {
      storage: {
        local: { get: vi.fn(async (defaults) => ({ ...defaults })) },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: {
        sendMessage: vi.fn(async () => {
          attempts += 1
          if (attempts === 1) throw new Error('transient failure')
          hostGlobal.__chatgptboxContentUi = uiApi
          return { ok: true }
        }),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    }

    const shell = installContentScriptShell({
      doc: dom.window.document,
      win: dom.window,
      browser,
      hostGlobal,
    })
    cleanups.push(shell.dispose)

    await expect(hostGlobal.__chatgptboxOpenNativeRewrite({ selection: 'a' })).rejects.toThrow(
      'transient failure',
    )
    await hostGlobal.__chatgptboxOpenNativeRewrite({ selection: 'b' })
    expect(uiApi.openNativeRewrite).toHaveBeenCalledWith({ selection: 'b' }, undefined)
  })

  it('respects disabled browserAssistantEnabled + disabled selection tools without loading heavy UI', () => {
    expect(isSelectionUiEnabled({ browserAssistantEnabled: true })).toBe(true)
    expect(
      isSelectionUiEnabled({
        browserAssistantEnabled: false,
        activeSelectionTools: [],
        customSelectionTools: [],
        browserAssistantFunctions: [],
        browserFunctionOverrides: {
          'preset.page-overview': { enabled: false },
          'preset.link': { enabled: false },
          'preset.annotations': { enabled: false },
          'preset.rewrite': { enabled: false },
        },
      }),
    ).toBe(false)
    expect(
      isSelectionUiEnabled({
        browserAssistantEnabled: false,
        activeSelectionTools: ['translate'],
        browserFunctionOverrides: {
          'preset.page-overview': { enabled: false },
          'preset.link': { enabled: false },
          'preset.annotations': { enabled: false },
          'preset.rewrite': { enabled: false },
        },
      }),
    ).toBe(true)
  })

  it('cancels a pending selection toolbar open when mousedown occurs while EnsureContentUi is in flight', async () => {
    const dom = new JSDOM('<main><p id="txt">Selectable text</p></main>', {
      url: 'https://example.com/post',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    let releaseInject
    const hostGlobal = {}
    const uiApi = {
      openSelectionToolbar: vi.fn(async () => {}),
      handlePointerDownOutside: vi.fn(),
      deleteToolbar: vi.fn(),
      containsTarget: () => false,
      hasToolbar: () => false,
    }
    const browser = {
      storage: {
        local: { get: vi.fn(async (defaults) => ({ ...defaults })) },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: {
        sendMessage: vi.fn(
          () =>
            new Promise((resolve) => {
              releaseInject = () => {
                hostGlobal.__chatgptboxContentUi = uiApi
                resolve({ ok: true })
              }
            }),
        ),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    }

    const shell = installContentScriptShell({
      doc: dom.window.document,
      win: dom.window,
      browser,
      hostGlobal,
    })
    cleanups.push(shell.dispose)

    // Stub non-empty selection
    vi.spyOn(dom.window, 'getSelection').mockReturnValue({
      rangeCount: 1,
      isCollapsed: false,
      toString: () => 'Selectable text',
      getRangeAt: () => ({
        endContainer: dom.window.document.getElementById('txt').firstChild,
        cloneRange: () => ({
          startContainer: null,
          startOffset: 0,
          endContainer: null,
          endOffset: 0,
        }),
      }),
    })

    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }))
    await vi.waitFor(() => {
      expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1)
    })

    // User clicks away before EnsureContentUi finishes
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }))
    releaseInject()
    await new Promise((r) => setTimeout(r, 20))
    expect(uiApi.openSelectionToolbar).not.toHaveBeenCalled()
  })

  it('does not cache stale shell config if storage.onChanged fires while readShellConfig is in flight', async () => {
    const dom = new JSDOM('<main><p id="txt">Selectable text</p></main>', {
      url: 'https://example.com/race',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    let releaseFirstRead
    let getCount = 0
    const changeListeners = new Set()
    const hostGlobal = {}
    const sendMessage = vi.fn(async () => ({ ok: true }))
    const browser = {
      storage: {
        local: {
          get: vi.fn(async (defaults) => {
            getCount += 1
            if (getCount === 1) {
              return new Promise((resolve) => {
                releaseFirstRead = () =>
                  resolve({ ...defaults, browserAssistantEnabled: false, activeSelectionTools: [] })
              })
            }
            return { ...defaults, browserAssistantEnabled: true }
          }),
        },
        onChanged: {
          addListener: (fn) => changeListeners.add(fn),
          removeListener: (fn) => changeListeners.delete(fn),
        },
      },
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    }

    const shell = installContentScriptShell({
      doc: dom.window.document,
      win: dom.window,
      browser,
      hostGlobal,
    })
    cleanups.push(shell.dispose)

    // First read starts during mount; storage changes before it resolves.
    await vi.waitFor(() => expect(releaseFirstRead).toBeTypeOf('function'))
    for (const fn of changeListeners) fn({ browserAssistantEnabled: { newValue: true } }, 'local')
    releaseFirstRead()
    await new Promise((r) => setTimeout(r, 20))

    // Next selection event must re-read fresh config instead of using stale in-flight result.
    vi.spyOn(dom.window, 'getSelection').mockReturnValue({
      rangeCount: 1,
      isCollapsed: false,
      toString: () => 'Selectable text',
      getRangeAt: () => ({
        endContainer: dom.window.document.getElementById('txt').firstChild,
        cloneRange: () => ({
          startContainer: null,
          startOffset: 0,
          endContainer: null,
          endOffset: 0,
        }),
      }),
    })
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }))
    await vi.waitFor(() => {
      expect(getCount).toBe(2)
      expect(sendMessage).toHaveBeenCalledTimes(1)
    })
  })

  it('tears down managed intervals registered via shared global registry on non-persisted pagehide', () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' })
    cleanups.push(() => dom.window.close())
    const origWindow = globalThis.window
    const origRegistry = globalThis.__chatgptboxManagedListeners
    delete globalThis.__chatgptboxManagedListeners
    globalThis.window = dom.window
    try {
      installPageLifecycleTeardown()
      const ticks = vi.fn()
      setManagedInterval(ticks, 10000)
      expect(globalThis.__chatgptboxManagedListeners.intervals.size).toBe(1)
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pagehide', { persisted: false }))
      expect(globalThis.__chatgptboxManagedListeners.intervals.size).toBe(0)
    } finally {
      globalThis.window = origWindow
      globalThis.__chatgptboxManagedListeners = origRegistry
    }
  })
})

describe('P0 getUserConfig single-IPC and cache invalidation', () => {
  it('coalesces concurrent reads into one storage.local.get call and invalidates on setUserConfig and storage.onChanged', async () => {
    const store = new Map([
      ['providerSchemaVersion', 2],
      ['customScriptMigrationDone', true],
      ['themeMode', 'light'],
    ])
    const originalGet = Browser.storage.local.get
    const originalSet = Browser.storage.local.set
    const originalOnChanged = Browser.storage.onChanged
    const listeners = new Set()
    cleanups.push(() => {
      Browser.storage.local.get = originalGet
      Browser.storage.local.set = originalSet
      Browser.storage.onChanged = originalOnChanged
    })

    Browser.storage.onChanged = {
      addListener: (fn) => listeners.add(fn),
      removeListener: (fn) => listeners.delete(fn),
    }
    const getSpy = vi.fn(async (keys) => {
      const out = {}
      for (const k of keys) if (store.has(k)) out[k] = store.get(k)
      return out
    })
    Browser.storage.local.get = getSpy
    Browser.storage.local.set = vi.fn(async (patch) => {
      for (const [k, v] of Object.entries(patch)) store.set(k, v)
    })

    const [a, b, c] = await Promise.all([getUserConfig(), getUserConfig(), getUserConfig()])
    expect(getSpy).toHaveBeenCalledTimes(1)
    expect(a.themeMode).toBe('light')
    expect(b.themeMode).toBe('light')
    expect(c.themeMode).toBe('light')

    // Mutating top-level AND nested arrays/objects does not poison cached value.
    a.themeMode = 'mutated'
    a.activeSiteAdapters.push('poisoned-site')
    a.siteEngineOverrides.poisoned = { modelName: 'bad' }
    const cached = await getUserConfig()
    expect(cached.themeMode).toBe('light')
    expect(cached.activeSiteAdapters).not.toContain('poisoned-site')
    expect(cached.siteEngineOverrides.poisoned).toBeUndefined()
    expect(getSpy).toHaveBeenCalledTimes(1)

    // Unrelated storage key changes (e.g. history snapshots) do not bust config cache.
    for (const fn of listeners)
      fn({ 'chatgptWebConversationSnapshot:1': { newValue: {} } }, 'local')
    await getUserConfig()
    expect(getSpy).toHaveBeenCalledTimes(1)

    // setUserConfig invalidates immediately.
    await setUserConfig({ themeMode: 'dark' })
    const refreshed = await getUserConfig()
    expect(refreshed.themeMode).toBe('dark')
    expect(getSpy).toHaveBeenCalledTimes(2)

    // External storage.onChanged for a declared config key invalidates immediately.
    store.set('themeMode', 'auto')
    for (const fn of listeners) fn({ themeMode: { newValue: 'auto' } }, 'local')
    const external = await getUserConfig()
    expect(external.themeMode).toBe('auto')
    expect(getSpy).toHaveBeenCalledTimes(3)
  })
})
