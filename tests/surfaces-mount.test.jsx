// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import Browser from 'webextension-polyfill'
import { ASSISTANT_TASK_PORT, RuntimeMessage } from '../src/protocol/messages.mjs'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (value) => value, i18n: { language: 'en' } }),
}))

import { InlineBubble } from '../src/browser-assistant/InlineBubble.jsx'
import { PageContextBar } from '../src/pages/IndependentPanel/PageContextBar.jsx'
import { QuickHubBar } from '../src/popup/QuickHubBar.jsx'
import IndependentPanelApp from '../src/pages/IndependentPanel/App.jsx'
import ConversationCard from '../src/components/ConversationCard/index.jsx'
import { createShadowOverlay } from '../src/content-script/shadow-host.mjs'
import { ensureKatexHostFonts } from '../src/components/MarkdownRender/markdown.jsx'

const root = document.createElement('div')
document.body.append(root)
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollTo !== 'function') {
  Element.prototype.scrollTo = () => {}
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  act(() => render(null, root))
  root.innerHTML = ''
  vi.restoreAllMocks()
})

function createMockPort() {
  const listeners = new Set()
  const disconnectListeners = new Set()
  const posted = []
  return {
    posted,
    emit(msg) {
      for (const fn of listeners) fn(msg)
    },
    port: {
      name: ASSISTANT_TASK_PORT,
      postMessage: vi.fn((msg) => posted.push(msg)),
      disconnect: vi.fn(),
      onMessage: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
      },
      onDisconnect: {
        addListener: (fn) => disconnectListeners.add(fn),
        removeListener: (fn) => disconnectListeners.delete(fn),
      },
    },
  }
}

describe('WP-8 component mount integration tests', () => {
  it('mounts InlineBubble, streams task_packet updates over ASSISTANT_TASK_PORT, and unwraps dual-track engine', async () => {
    const mockPort = createMockPort()
    vi.spyOn(Browser.runtime, 'connect').mockReturnValue(mockPort.port)
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      modelName: 'chatgptWeb',
      fastEngineSelection: 'openai/gpt-4o-mini',
      deepEngineSelection: 'openai/o3-mini',
      l1Providers: [
        {
          id: 'openai',
          format: 'openai',
          apiKey: 'sk-test-123456',
          models: [
            { id: 'gpt-4o-mini', enabled: true },
            { id: 'o3-mini', enabled: true },
          ],
        },
      ],
      outboundRedactionMode: 'off',
    })
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
      if (msg.type === RuntimeMessage.AssistantTaskCreate) {
        return {
          taskId: 'task-1',
          status: 'streaming',
          engine: msg.data.engine,
          functionName: msg.data.functionName,
          displayPrompt: msg.data.displayPrompt,
          answer: '',
        }
      }
      return { ok: true }
    })

    const initialConfig = {
      modelName: 'chatgptWeb',
      fastEngineSelection: 'openai/gpt-4o-mini',
      deepEngineSelection: 'openai/o3-mini',
      l1Providers: [
        {
          id: 'openai',
          format: 'openai',
          apiKey: 'sk-test-123456',
          models: [
            { id: 'gpt-4o-mini', enabled: true },
            { id: 'o3-mini', enabled: true },
          ],
        },
      ],
      outboundRedactionMode: 'off',
    }

    await act(async () => {
      render(
        <InlineBubble
          title="Explain"
          prompt="Explain quantum tunneling"
          instruction="Explain selection"
          scope="selection"
          intent="fast"
          sourceUrl="https://example.com/physics"
          sourceTitle="Physics Notes"
          initialConfig={initialConfig}
          onClose={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: RuntimeMessage.AssistantTaskCreate,
        data: expect.objectContaining({
          engine: 'openai/gpt-4o-mini',
          functionName: 'Explain',
        }),
      }),
    )

    await act(async () => {
      mockPort.emit({
        type: 'task_packet',
        taskId: 'task-1',
        packet: { answer: '**Tunneling** allows particles to cross barriers.', done: false },
      })
      mockPort.emit({
        type: 'task_update',
        task: {
          taskId: 'task-1',
          status: 'completed',
          engine: 'openai/gpt-4o-mini',
          answer: '**Tunneling** allows particles to cross barriers.',
        },
      })
    })
    await act(tick)

    expect(root.querySelector('.chatgptbox-container')).not.toBeNull()
    expect(root.textContent).toContain('Tunneling')
    expect(root.textContent).toContain('Deep thinking')
  })

  it('mounts PageContextBar, renders background task inbox overflow, and allows expanding tasks', async () => {
    const mockPort = createMockPort()
    vi.spyOn(Browser.runtime, 'connect').mockReturnValue(mockPort.port)
    vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
      if (msg.type === RuntimeMessage.AssistantTaskList) {
        return [
          { taskId: 't1', status: 'completed', functionName: 'Task 1', unread: true },
          { taskId: 't2', status: 'completed', functionName: 'Task 2', unread: true },
          { taskId: 't3', status: 'streaming', functionName: 'Task 3', unread: false },
          { taskId: 't4', status: 'completed', functionName: 'Task 4', unread: true },
        ]
      }
      if (msg.type === RuntimeMessage.QueryUrlSessions) {
        return []
      }
      return { ok: true }
    })

    await act(async () => {
      render(
        <PageContextBar
          activeTab={{ id: 10, url: 'https://docs.example.com/guide', title: 'Guide' }}
          attachedContext={null}
          onAttachContext={() => {}}
          onClearContext={() => {}}
          onSelectSession={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    expect(root.textContent).toContain('Attach page')
    expect(root.textContent).toContain('Task 1')
    expect(root.textContent).not.toContain('Task 4')
    expect(root.textContent).toContain('+{{count}} more tasks')

    const expandBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('+{{count}} more tasks'),
    )
    expect(expandBtn).toBeTruthy()
    await act(async () => {
      expandBtn.click()
    })
    await act(tick)
    expect(root.textContent).toContain('Task 4')
  })

  it('mounts QuickHubBar and awaits SetRedactionEnabledSites fail-closed with reload notice', async () => {
    const prevGetManifest = Browser.runtime.getManifest
    Browser.runtime.getManifest = () => ({ manifest_version: 3 })
    try {
      vi.spyOn(Browser.tabs, 'query').mockResolvedValue([
        { id: 7, url: 'https://claude.ai/new', title: 'Claude' },
      ])
      const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
        if (msg.type === RuntimeMessage.QueryUrlSessions) return []
        if (msg.type === RuntimeMessage.SetRedactionEnabledSites) {
          return { enabled: false, sites: ['claude.ai'], reloadRequired: true }
        }
        return { ok: true }
      })
      const updateConfig = vi.fn(async () => {})

      await act(async () => {
        render(
          <QuickHubBar
            config={{ mutedSites: [], redactionEnabledSites: [], chatgptNativePasteEnabled: false }}
            updateConfig={updateConfig}
          />,
          root,
        )
      })
      await act(tick)
      await act(tick)

      expect(root.textContent).toContain('Side Panel')
      expect(root.textContent).toContain('Command Bar')
      const pasteBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent.includes('Site redaction'),
      )
      expect(pasteBtn).toBeTruthy()

      await act(async () => {
        pasteBtn.click()
      })
      await act(tick)
      await act(tick)

      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: RuntimeMessage.SetRedactionEnabledSites,
          data: { sites: ['claude.ai'] },
        }),
      )
      expect(root.textContent).toContain(
        'Reload this page for paste redaction changes to take effect.',
      )
    } finally {
      Browser.runtime.getManifest = prevGetManifest
    }
  })

  it('syncs shadow mount data-theme and injects extension-hosted katex-fonts.css without /node_modules/ URLs', () => {
    const overlay = createShadowOverlay({ doc: document, theme: 'dark' })
    expect(overlay.host.dataset.theme).toBe('dark')
    expect(overlay.mount.dataset.theme).toBe('dark')
    overlay.setTheme('light')
    expect(overlay.host.dataset.theme).toBe('light')
    expect(overlay.mount.dataset.theme).toBe('light')
    overlay.destroy()

    document.head.querySelectorAll('[data-chatgptbox-katex-fonts]').forEach((el) => el.remove())
    ensureKatexHostFonts(document)
    const link = document.head.querySelector('link[data-chatgptbox-katex-fonts]')
    expect(link).not.toBeNull()
    expect(link.getAttribute('href')).toContain('katex-fonts.css')
    expect(link.getAttribute('href')).not.toContain('/node_modules/')
    link.remove()
  })

  it('honors fnEngine in InlineBubble over dual-track defaults when no explicit site override exists', async () => {
    const mockPort = createMockPort()
    vi.spyOn(Browser.runtime, 'connect').mockReturnValue(mockPort.port)
    const cfg = {
      modelName: 'openai/gpt-4o-mini',
      fastEngineSelection: 'openai/gpt-4o-mini',
      deepEngineSelection: 'openai/o3-mini',
      l1Providers: [
        {
          id: 'openai',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test-123456',
          models: [
            { id: 'gpt-4o-mini', enabled: true },
            { id: 'o3-mini', enabled: true },
          ],
        },
        {
          id: 'ollama',
          format: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          models: [{ id: 'qwen2.5:14b', enabled: true }],
        },
      ],
      outboundRedactionMode: 'off',
    }
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue(cfg)
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({
      taskId: 'task-fn',
      status: 'streaming',
      answer: '',
    })

    await act(async () => {
      render(
        <InlineBubble
          title="Local Audit"
          prompt="Audit text"
          instruction="Audit"
          scope="selection"
          intent="fast"
          fnEngine="ollama/qwen2.5:14b"
          siteEngine=""
          sourceUrl="https://example.com/doc"
          initialConfig={cfg}
          onClose={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: RuntimeMessage.AssistantTaskCreate,
        data: expect.objectContaining({
          engine: 'ollama/qwen2.5:14b',
          fnEngine: 'ollama/qwen2.5:14b',
        }),
      }),
    )
  })

  it('blocks "Send original once" in InlineBubble whenever hasSecrets is true, while allowing it for non-secret PII warnings', async () => {
    const warnCfg = {
      modelName: 'openai/gpt-4o-mini',
      fastEngineSelection: 'openai/gpt-4o-mini',
      outboundRedactionMode: 'warn',
      chatgptNativePasteBuiltins: { apiKeys: true, email: true },
      chatgptNativePasteTerms: [],
      chatgptNativePasteGlossary: [],
      l1Providers: [
        {
          id: 'openai',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test-123456',
          models: [{ id: 'gpt-4o-mini', enabled: true }],
        },
      ],
    }
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue(warnCfg)
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({ ok: true })

    // 1. Secret detected (OpenAI-style API key) -> must NOT render "Send original once"
    await act(async () => {
      render(
        <InlineBubble
          title="Explain"
          prompt="Debug token sk-proj-abcdefghijklmnopqrstuvwxyz123456"
          instruction="Explain"
          scope="selection"
          intent="fast"
          sourceUrl="https://example.com/doc"
          initialConfig={warnCfg}
          onClose={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    expect(sendSpy).not.toHaveBeenCalled()
    expect(root.textContent).toContain('Send redacted')
    expect(root.textContent).not.toContain('Send original once')

    // 2. Non-secret PII only (email) -> "Send original once" remains available in warn mode
    act(() => render(null, root))
    await act(async () => {
      render(
        <InlineBubble
          title="Explain"
          prompt="Contact alice@example.com for details"
          instruction="Explain"
          scope="selection"
          intent="fast"
          sourceUrl="https://example.com/doc"
          initialConfig={warnCfg}
          onClose={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    expect(root.textContent).toContain('Send redacted')
    expect(root.textContent).toContain('Send original once')
  })

  it('routes ConversationCard initial question through beforeSend and clears inherited ChatGPT Web image pointers on follow-up', async () => {
    const prevStorageOnChanged = Browser.storage.local.onChanged
    Browser.storage.local.onChanged = { addListener: vi.fn(), removeListener: vi.fn() }
    try {
      const posted = []
      const listeners = new Set()
      const fakePort = {
        name: 'conversation-chat',
        postMessage: vi.fn((msg) => {
          posted.push(msg)
          if (msg.session) {
            for (const fn of listeners) {
              fn({
                requestToken: msg.requestToken,
                started: true,
                accepted: true,
                done: true,
                outcome: 'completed',
                answer: 'Done',
                finalContent: 'Done',
                session: {
                  ...msg.session,
                  chatgptWebImagePointers: [{ assetPointer: 'sediment://old-image' }],
                },
              })
            }
          }
        }),
        disconnect: vi.fn(),
        onMessage: {
          addListener: (fn) => listeners.add(fn),
          removeListener: (fn) => listeners.delete(fn),
        },
        onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
      }
      vi.spyOn(Browser.runtime, 'connect').mockReturnValue(fakePort)
      vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
        modelName: 'chatgptweb/gpt-5-2',
        chatgptWebEnabled: true,
        chatgptWebEnabledModels: ['gpt-5-2'],
      })

      const beforeSend = vi.fn(async ({ question }) => ({
        question: question.replace('secret@example.com', '[EMAIL_1]'),
        displayQuestion: question.replace('secret@example.com', '[EMAIL_1]'),
        attachments: [],
      }))

      await act(async () => {
        render(
          <ConversationCard
            session={{
              sessionId: 's-img-1',
              modelName: 'chatgptweb/gpt-5-2',
              conversationRecords: [],
              attachments: [],
            }}
            question="Inspect screenshot for secret@example.com"
            beforeSend={beforeSend}
          />,
          root,
        )
      })
      await act(tick)
      await act(tick)

      expect(beforeSend).toHaveBeenCalledWith(
        expect.objectContaining({
          question: 'Inspect screenshot for secret@example.com',
          isInitial: true,
        }),
      )
      expect(posted[0].session.question).toBe('Inspect screenshot for [EMAIL_1]')

      // Submit a text-only follow-up — inherited chatgptWebImagePointers must be cleared
      const textarea = root.querySelector('textarea')
      expect(textarea).not.toBeNull()
      await act(async () => {
        textarea.value = 'Follow-up text only'
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(tick)
      await act(async () => {
        textarea.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })
      await act(tick)
      await act(tick)

      expect(posted).toHaveLength(2)
      expect(posted[1].session.chatgptWebImagePointers).toBeNull()
      expect(posted[1].session.attachments).toEqual([])
    } finally {
      act(() => render(null, root))
      Browser.storage.local.onChanged = prevStorageOnChanged
    }
  })

  it('scopes Side Panel active-tab updates to its own window and keeps Markdown export redacted when display restore is enabled', async () => {
    const prevStorageOnChanged = Browser.storage.local.onChanged
    const prevWindows = Browser.windows
    const prevOnActivated = Browser.tabs.onActivated
    const prevOnUpdated = Browser.tabs.onUpdated
    const prevClipboard = navigator.clipboard
    const prevMatchMedia = window.matchMedia
    const activatedListeners = new Set()
    const updatedListeners = new Set()
    let copiedText = ''

    Browser.storage.local.onChanged = { addListener: vi.fn(), removeListener: vi.fn() }
    Browser.windows = { getCurrent: vi.fn(async () => ({ id: 101 })) }
    Browser.tabs.onActivated = {
      addListener: (fn) => activatedListeners.add(fn),
      removeListener: (fn) => activatedListeners.delete(fn),
    }
    Browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.add(fn),
      removeListener: (fn) => updatedListeners.delete(fn),
    }
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async (text) => {
          copiedText = text
        }),
      },
    })

    try {
      const mockTaskPort = createMockPort()
      const chatListeners = new Set()
      const chatPort = {
        name: 'conversation-chat',
        postMessage: vi.fn((msg) => {
          if (msg.session) {
            for (const fn of chatListeners) {
              fn({
                requestToken: msg.requestToken,
                started: true,
                accepted: true,
                done: true,
                outcome: 'completed',
                answer: 'Reply for [EMAIL_1]',
                finalContent: 'Reply for [EMAIL_1]',
                session: {
                  ...msg.session,
                  conversationRecords: [
                    ...(msg.session.conversationRecords || []),
                    {
                      question: msg.session.displayQuestion || msg.session.question,
                      answer: 'Reply for [EMAIL_1]',
                    },
                  ],
                },
              })
            }
          }
        }),
        disconnect: vi.fn(),
        onMessage: {
          addListener: (fn) => chatListeners.add(fn),
          removeListener: (fn) => chatListeners.delete(fn),
        },
        onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
      }
      vi.spyOn(Browser.runtime, 'connect').mockImplementation(({ name }) =>
        name === ASSISTANT_TASK_PORT ? mockTaskPort.port : chatPort,
      )
      vi.spyOn(Browser.tabs, 'query').mockResolvedValue([
        {
          id: 11,
          windowId: 101,
          active: true,
          title: 'Window A Tab',
          url: 'https://a.example/page',
        },
      ])

      const storedSessions = [
        {
          sessionId: 'sess-a',
          sessionName: 'Chat A',
          modelName: 'openai/gpt-4o',
          conversationRecords: [],
          autoClean: false,
        },
      ]
      vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (keys) => {
        if (keys === 'sessions') return { sessions: storedSessions }
        return {
          modelName: 'openai/gpt-4o',
          outboundRedactionMode: 'redact',
          chatgptNativePasteBuiltins: { email: true },
          chatgptNativePasteTerms: [],
          chatgptNativePasteGlossary: [],
          l1Providers: [
            {
              id: 'openai',
              format: 'openai-compat',
              baseUrl: 'https://api.openai.com/v1',
              apiKey: 'sk-test',
              models: [{ id: 'gpt-4o', enabled: true }],
            },
          ],
          sessions: storedSessions,
        }
      })
      vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
        if (msg.type === RuntimeMessage.LocalSessionMutation) {
          if (msg.data?.method === 'update' && msg.data.payload?.session) {
            storedSessions[0] = msg.data.payload.session
          }
          return { ok: true, value: storedSessions }
        }
        if (msg.type === RuntimeMessage.AssistantTaskList) return []
        if (msg.type === RuntimeMessage.QueryUrlSessions) return []
        return { ok: true }
      })

      await act(async () => {
        render(<IndependentPanelApp />, root)
      })
      await act(tick)
      await act(tick)

      // Window B active tab update must NOT overwrite Window A's Attach page target
      for (const fn of updatedListeners) {
        fn(
          22,
          { url: 'https://secret-b.example/private', status: 'complete' },
          {
            id: 22,
            windowId: 202,
            active: true,
            title: 'Window B Private',
            url: 'https://secret-b.example/private',
          },
        )
      }
      await act(tick)
      const attachBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent.includes('Attach page'),
      )
      expect(attachBtn?.getAttribute('title')).toBe('https://a.example/page')

      // Send a message with an email in redact mode so ephemeral restore map records [EMAIL_1]
      const textarea = root.querySelector('textarea')
      expect(textarea).not.toBeNull()
      await act(async () => {
        textarea.value = 'Email alice@example.com please'
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(tick)
      await act(async () => {
        textarea.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })
      await act(tick)
      await act(tick)

      // Enable local display restore toggle
      const restoreBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent.includes('Restore'),
      )
      expect(restoreBtn).toBeTruthy()
      await act(async () => {
        restoreBtn.click()
      })
      await act(tick)
      // Rendered answer restores placeholder locally
      expect(root.textContent).toContain('Reply for alice@example.com')

      // Copy conversation as Markdown MUST still export stored redacted text
      const copyMdBtn = root.querySelector('button[aria-label="Copy conversation as Markdown"]')
      expect(copyMdBtn).toBeTruthy()
      await act(async () => {
        copyMdBtn.click()
      })
      await act(tick)
      expect(copiedText).toContain('Reply for [EMAIL_1]')
      expect(copiedText).not.toContain('alice@example.com')
    } finally {
      act(() => render(null, root))
      Browser.storage.local.onChanged = prevStorageOnChanged
      Browser.windows = prevWindows
      Browser.tabs.onActivated = prevOnActivated
      Browser.tabs.onUpdated = prevOnUpdated
      window.matchMedia = prevMatchMedia
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard })
    }
  })
})
