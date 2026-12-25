import { afterEach, describe, expect, it, vi } from 'vitest'
import Browser from 'webextension-polyfill'
import {
  isExtensionPageSender,
  isExtensionSender,
  requireExtensionPageSender,
} from '../src/background/sender-trust.mjs'
import { createMessageRouter } from '../src/background/message-router.mjs'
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
})
