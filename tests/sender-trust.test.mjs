import { afterEach, describe, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'
import {
  isExtensionPageSender,
  isExtensionSender,
  requireExtensionPageSender,
} from '../src/background/sender-trust.mjs'
import { createMessageRouter } from '../src/background/message-router.mjs'
import { defaultConfig } from '../src/config/storage.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sender trust boundary', () => {
  it('accepts extension-page senders and rejects web content scripts', () => {
    const extSender = {
      id: Browser.runtime.id,
      url: Browser.runtime.getURL('options.html'),
    }
    const contentScriptSender = {
      id: Browser.runtime.id,
      url: 'https://example.com/page',
    }
    const foreignExtensionSender = {
      id: 'other-extension-id',
      url: 'chrome-extension://other-extension-id/options.html',
    }
    const missingIdSender = {
      url: Browser.runtime.getURL('options.html'),
    }

    expect(isExtensionSender(extSender)).toBe(true)
    expect(isExtensionSender(contentScriptSender)).toBe(true)
    expect(isExtensionSender(foreignExtensionSender)).toBe(false)
    expect(isExtensionSender(missingIdSender)).toBe(false)

    expect(isExtensionPageSender(extSender)).toBe(true)
    expect(isExtensionPageSender(contentScriptSender)).toBe(false)
    expect(isExtensionPageSender(foreignExtensionSender)).toBe(false)
    expect(isExtensionPageSender(missingIdSender)).toBe(false)
    expect(() => requireExtensionPageSender(contentScriptSender, 'Extension page only')).toThrow(
      'Extension page only',
    )
  })

  it('enforces extension-page and owning-tab boundaries for assistant task controls', async () => {
    const tasks = new Map([
      ['task-tab-1', { taskId: 'task-tab-1', tabId: 101 }],
      ['task-tab-2', { taskId: 'task-tab-2', tabId: 202 }],
    ])
    const assistantTaskService = {
      store: { get: vi.fn(async (id) => tasks.get(id) || null) },
      cancelTask: vi.fn(async (id) => ({ ok: true, id })),
      markRead: vi.fn(async (id) => [{ taskId: id }]),
      handoffTaskToSession: vi.fn(async (id) => ({ sessionId: `sess-${id}` })),
    }
    const router = createMessageRouter({ assistantTaskService })

    const extSender = {
      id: Browser.runtime.id,
      url: Browser.runtime.getURL('IndependentPanel.html'),
    }
    const tab1Sender = {
      id: Browser.runtime.id,
      url: 'https://example.com/a',
      tab: { id: 101, windowId: 1 },
    }
    const tab2Sender = {
      id: Browser.runtime.id,
      url: 'https://untrusted.example/b',
      tab: { id: 202, windowId: 1 },
    }

    // Null-taskId MarkRead requires an extension page
    await expect(
      router({ type: RuntimeMessage.AssistantTaskMarkRead, data: {} }, tab1Sender),
    ).rejects.toThrow(/extension page/i)
    await expect(
      router({ type: RuntimeMessage.AssistantTaskMarkRead, data: {} }, extSender),
    ).resolves.toBeTruthy()

    // Non-owning content script tab cannot cancel or handoff another tab's task
    await expect(
      router({ type: RuntimeMessage.AssistantTaskCancel, data: { taskId: 'task-tab-1' } }, tab2Sender),
    ).rejects.toThrow(/owning tab/i)
    await expect(
      router(
        { type: RuntimeMessage.AssistantTaskHandoff, data: { taskId: 'task-tab-1' } },
        tab2Sender,
      ),
    ).rejects.toThrow(/owning tab/i)

    // Owning tab and extension page are allowed
    await expect(
      router({ type: RuntimeMessage.AssistantTaskCancel, data: { taskId: 'task-tab-1' } }, tab1Sender),
    ).resolves.toEqual({ ok: true, id: 'task-tab-1' })
    await expect(
      router(
        { type: RuntimeMessage.AssistantTaskHandoff, data: { taskId: 'task-tab-1' } },
        tab1Sender,
      ),
    ).resolves.toEqual({ sessionId: 'sess-task-tab-1' })
    await expect(
      router({ type: RuntimeMessage.AssistantTaskCancel, data: { taskId: 'task-tab-2' } }, extSender),
    ).resolves.toEqual({ ok: true, id: 'task-tab-2' })
  })

  it('restricts NewUrl, OpenUrl, and ActivateUrl from untrusted content scripts', async () => {
    const router = createMessageRouter()
    const originalTabs = Browser.tabs
    const createSpy = vi.fn(async () => ({ id: 55 }))
    const querySpy = vi.fn(async () => [])
    const updateSpy = vi.fn(async () => ({}))
    Browser.tabs = {
      ...(originalTabs || {}),
      create: createSpy,
      query: querySpy,
      update: updateSpy,
    }

    try {
      const extSender = {
        id: Browser.runtime.id,
        url: Browser.runtime.getURL('popup.html'),
      }
      const contentSender = {
        id: Browser.runtime.id,
        url: 'https://untrusted.example/page',
        tab: { id: 12, url: 'https://untrusted.example/page' },
      }

      // Content script cannot open chrome-extension:// or javascript: via OpenUrl/NewUrl
      await expect(
        router(
          {
            type: RuntimeMessage.OpenUrl,
            data: { url: Browser.runtime.getURL('ApiServer.html') },
          },
          contentSender,
        ),
      ).rejects.toThrow(/extension page/i)
      await expect(
        router(
          {
            type: RuntimeMessage.NewUrl,
            data: { url: 'javascript:alert(1)' },
          },
          contentSender,
        ),
      ).rejects.toThrow(/extension page/i)

      // Content script CAN open safe https:// URLs
      await expect(
        router(
          { type: RuntimeMessage.NewUrl, data: { url: 'https://chatgpt.com', pinned: true } },
          contentSender,
        ),
      ).resolves.toBeUndefined()
      expect(createSpy).toHaveBeenLastCalledWith({ url: 'https://chatgpt.com/', pinned: false })

      // Extension page CAN open its own chrome-extension:// pages
      await expect(
        router(
          {
            type: RuntimeMessage.OpenUrl,
            data: { url: Browser.runtime.getURL('IndependentPanel.html') },
          },
          extSender,
        ),
      ).resolves.toBeUndefined()
      expect(querySpy).toHaveBeenCalled()

      // Content script cannot arbitrarily activate another tab
      await expect(
        router({ type: RuntimeMessage.ActivateUrl, data: { tabId: 99 } }, contentSender),
      ).rejects.toThrow(/extension page/i)
      expect(updateSpy).not.toHaveBeenCalled()

      // Extension page CAN activate a tab
      await expect(
        router({ type: RuntimeMessage.ActivateUrl, data: { tabId: 99 } }, extSender),
      ).resolves.toBeUndefined()
      expect(updateSpy).toHaveBeenCalledWith(99, { active: true })
    } finally {
      Browser.tabs = originalTabs
    }
  })

  it('scopes InputDraftSave/InputDraftClear to sender origin and ignores explicit tabId/windowId on OpenSidePanel from content scripts', async () => {
    const saveDraft = vi.fn(async (data) => ({ ok: true, saved: true, data }))
    const clearDraft = vi.fn(async (data) => ({ ok: true, data }))
    const router = createMessageRouter({
      inputDraftService: { saveDraft, clearDraft },
    })

    const contentSender = {
      id: Browser.runtime.id,
      url: 'https://example.com/editor',
      tab: { id: 42, windowId: 7, url: 'https://example.com/editor' },
    }
    const extSender = {
      id: Browser.runtime.id,
      url: Browser.runtime.getURL('popup.html'),
    }

    // Cross-origin key, prefix-spoofed key, and mismatched url are rejected
    await expect(
      router(
        {
          type: RuntimeMessage.InputDraftSave,
          data: {
            key: 'https://bank.example/form::textarea::memo',
            text: 'long draft content exceeding thirty chars',
            url: 'https://example.com/editor',
          },
        },
        contentSender,
      ),
    ).rejects.toThrow(/origin/i)
    await expect(
      router(
        {
          type: RuntimeMessage.InputDraftSave,
          data: {
            key: 'https://example.com.evil.test/form::textarea::memo',
            text: 'long draft content exceeding thirty chars',
            url: 'https://example.com/editor',
          },
        },
        contentSender,
      ),
    ).rejects.toThrow(/origin/i)
    await expect(
      router(
        {
          type: RuntimeMessage.InputDraftSave,
          data: {
            key: 'https://example.com/editor::textarea::memo',
            text: 'long draft content exceeding thirty chars',
            url: 'https://other.example/spoof',
          },
        },
        contentSender,
      ),
    ).rejects.toThrow(/origin/i)
    await expect(
      router(
        {
          type: RuntimeMessage.InputDraftClear,
          data: { key: 'https://bank.example/form::textarea::memo' },
        },
        contentSender,
      ),
    ).rejects.toThrow(/origin/i)
    expect(saveDraft).not.toHaveBeenCalled()
    expect(clearDraft).not.toHaveBeenCalled()

    // Same-origin save (with derived fallback url) and clear succeed
    await router(
      {
        type: RuntimeMessage.InputDraftSave,
        data: {
          key: 'https://example.com/editor::textarea::memo',
          text: 'long draft content exceeding thirty chars',
        },
      },
      contentSender,
    )
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'https://example.com/editor::textarea::memo',
        url: 'https://example.com/editor',
      }),
    )
    await router(
      {
        type: RuntimeMessage.InputDraftClear,
        data: { key: 'https://example.com/editor::textarea::memo' },
      },
      contentSender,
    )
    expect(clearDraft).toHaveBeenCalledTimes(1)

    // OpenSidePanel ignores explicit tabId/windowId from content scripts, honors them for extension pages
    const prevChrome = globalThis.chrome
    const setOptions = vi.fn(async () => {})
    const open = vi.fn(async () => {})
    globalThis.chrome = { sidePanel: { setOptions, open } }
    try {
      await router(
        {
          type: RuntimeMessage.OpenSidePanel,
          data: { tabId: 999, windowId: 888 },
        },
        contentSender,
      )
      expect(setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: 42 }))
      expect(open).toHaveBeenLastCalledWith({ windowId: 7, tabId: 42 })

      await router(
        {
          type: RuntimeMessage.OpenSidePanel,
          data: { tabId: 999, windowId: 888 },
        },
        extSender,
      )
      expect(setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: 999 }))
      expect(open).toHaveBeenLastCalledWith({ windowId: 888, tabId: 999 })
    } finally {
      if (prevChrome === undefined) delete globalThis.chrome
      else globalThis.chrome = prevChrome
    }
  })

  it('requires an extension page for GrokWebProbe', () => {
    const router = createMessageRouter()
    const contentSender = {
      id: Browser.runtime.id,
      url: 'https://grok.com/',
      tab: { id: 18, url: 'https://grok.com/' },
    }
    expect(() => router({ type: RuntimeMessage.GrokWebProbe }, contentSender)).toThrow(
      /extension page/i,
    )
  })

  it('rejects webpage content scripts for all 6 GrokWeb legacy controls, privileged ChatGPT/Gemini legacy controls, and EngineRequest while allowing extension pages and page-card DeleteConversation', async () => {
    const router = createMessageRouter()
    const contentSender = {
      id: Browser.runtime.id,
      url: 'https://untrusted.example/article',
      tab: { id: 33, url: 'https://untrusted.example/article' },
      frameId: 0,
    }
    const extSender = {
      id: Browser.runtime.id,
      url: Browser.runtime.getURL('options.html'),
    }

    const grokControls = [
      RuntimeMessage.GrokWebCreateConversation,
      RuntimeMessage.GrokWebSendConversationMessage,
      RuntimeMessage.GrokWebListConversations,
      RuntimeMessage.GrokWebGetConversation,
      RuntimeMessage.GrokWebRefreshConversation,
      RuntimeMessage.GrokWebListModels,
    ]
    const otherPrivilegedLegacyControls = [
      RuntimeMessage.ChatgptWebCreateConversation,
      RuntimeMessage.ChatgptWebSendConversationMessage,
      RuntimeMessage.ChatgptWebListConversations,
      RuntimeMessage.ChatgptWebGetConversation,
      RuntimeMessage.ChatgptWebRefreshConversation,
      RuntimeMessage.ChatgptWebGetTurnStatus,
      RuntimeMessage.ChatgptWebListModels,
      RuntimeMessage.ChatgptWebListProjects,
      RuntimeMessage.ChatgptWebUploadImages,
      RuntimeMessage.ChatgptWebSyncConversations,
      RuntimeMessage.GeminiWebListModels,
    ]

    for (const type of [...grokControls, ...otherPrivilegedLegacyControls]) {
      expect(
        () => router({ type, data: {} }, contentSender),
        `${type} must reject content scripts`,
      ).toThrow(/extension page/i)
    }

    for (const method of [
      'engines.list',
      'engines.models',
      'engines.invoke',
      'conversations.list',
      'conversations.read',
      'exposure.set',
    ]) {
      expect(
        () => router({ type: RuntimeMessage.EngineRequest, data: { method, payload: {} } }, contentSender),
        `EngineRequest(${method}) must reject content scripts`,
      ).toThrow(/extension page/i)
    }

    // Set up an in-memory storage mock so real engineRuntime can execute for trusted callers
    const storageData = {
      ...structuredClone(defaultConfig),
      grokWebEnabled: true,
      grokWebSignedIn: true,
      grokWebAccountModels: ['grok-chat-fast'],
    }
    vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (query) => {
      if (typeof query === 'string') return { [query]: storageData[query] }
      if (Array.isArray(query)) {
        return Object.fromEntries(query.filter((k) => k in storageData).map((k) => [k, storageData[k]]))
      }
      if (query && typeof query === 'object') {
        return {
          ...query,
          ...Object.fromEntries(
            Object.keys(query)
              .filter((k) => k in storageData)
              .map((k) => [k, storageData[k]]),
          ),
        }
      }
      return { ...storageData }
    })
    vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
      Object.assign(storageData, structuredClone(patch))
    })

    // Extension pages succeed on EngineRequest
    const listReply = await router(
      { type: RuntimeMessage.EngineRequest, data: { method: 'engines.list', payload: {} } },
      extSender,
    )
    expect(listReply.ok).toBe(true)
    expect(Array.isArray(listReply.value)).toBe(true)

    // Extension pages pass the router trust check on GrokWeb legacy controls
    await expect(
      router({ type: RuntimeMessage.GrokWebListModels, data: {} }, extSender),
    ).resolves.toEqual(['grok-chat-fast'])

    // Legitimate page-card DeleteConversation from a content script still passes sender trust
    // (fails downstream on missing conversationId rather than extension-page rejection).
    await expect(
      router({ type: RuntimeMessage.DeleteConversation, data: {} }, contentSender),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  })

  it('restricts every Gemini history sync, hydrate, and export message to extension pages and translates hydrate order', async () => {
    const controller = {
      syncConversationList: vi.fn(async () => ({ ok: true })),
      stopConversationSync: vi.fn(async () => ({ ok: true })),
      unlockConversationSync: vi.fn(async () => ({ ok: true })),
      hydrateConversations: vi.fn(async () => ({ ok: true })),
      stopConversationHydrate: vi.fn(async () => ({ ok: true })),
      retryHydrateFailure: vi.fn(async () => ({ ok: true })),
      clearHydrateFailures: vi.fn(async () => ({ ok: true })),
      resetHydrateCircuit: vi.fn(async () => ({ ok: true })),
      reconcileHydrateState: vi.fn(async () => ({ ok: true })),
      readConversationForExport: vi.fn(async () => ({ conversationId: 'c_test1234', messages: [] })),
    }
    const router = createMessageRouter({ geminiHistorySyncController: controller })
    const contentSender = {
      id: Browser.runtime.id,
      url: 'https://gemini.google.com/app',
      tab: { id: 22, url: 'https://gemini.google.com/app' },
    }
    const extSender = {
      id: Browser.runtime.id,
      url: Browser.runtime.getURL('options.html'),
    }

    const geminiHistoryMessages = [
      RuntimeMessage.GeminiWebSyncConversations,
      RuntimeMessage.GeminiWebStopConversationSync,
      RuntimeMessage.GeminiWebUnlockConversationSync,
      RuntimeMessage.GeminiWebHydrateConversations,
      RuntimeMessage.GeminiWebStopConversationHydrate,
      RuntimeMessage.GeminiWebRetryHydrateFailure,
      RuntimeMessage.GeminiWebClearHydrateFailures,
      RuntimeMessage.GeminiWebResetHydrateCircuit,
      RuntimeMessage.GeminiWebReconcileHydrate,
      RuntimeMessage.GeminiWebReadConversationForExport,
      RuntimeMessage.GeminiWebCacheMutation,
    ]

    for (const type of geminiHistoryMessages) {
      expect(() => router({ type, data: {} }, contentSender), `${type} must reject web pages`).toThrow(
        /extension page/i,
      )
    }

    await router(
      {
        type: RuntimeMessage.GeminiWebHydrateConversations,
        data: { order: 'oldest', limit: 10 },
      },
      extSender,
    )
    expect(controller.hydrateConversations).toHaveBeenCalledWith({
      order: 'updated_asc',
      limit: 10,
    })

    await router(
      {
        type: RuntimeMessage.GeminiWebRetryHydrateFailure,
        data: { conversationId: 'c_fail1234' },
      },
      extSender,
    )
    expect(controller.retryHydrateFailure).toHaveBeenCalledWith('c_fail1234')

    await router(
      {
        type: RuntimeMessage.GeminiWebReadConversationForExport,
        data: { reference: 'c_test1234', cachedOnly: true },
      },
      extSender,
    )
    expect(controller.readConversationForExport).toHaveBeenCalledWith('c_test1234', {
      cachedOnly: true,
    })
  })
})
