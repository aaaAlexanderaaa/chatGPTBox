import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { createEphemeralRestoreMap } from '../src/redaction/ephemeral-restore.mjs'
import {
  evaluateOutboundRedaction,
  isLocalEndpointUrl,
  resolveLocalFallbackEngine,
} from '../src/services/outbound-redaction.mjs'
import { getRequestConversationRecords } from '../src/services/apis/shared.mjs'
import {
  buildPasteScriptMatches,
  createNativePasteActivation,
} from '../src/background/native-paste-activation.mjs'
import {
  isConfiguredRedactionHostUrl,
  nativeChatgptMessageEditEditor,
  resolveGenericEditableTarget,
} from '../src/native-chatgpt/editor.mjs'
import { installNativePaste } from '../src/native-chatgpt/paste-controller.mjs'
import { PASTE_REVIEW_PORT, PasteReviewAction } from '../src/native-chatgpt/review-contract.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'
import { REDACTION_BUILTIN_DEFAULTS } from '../src/config/native-chatgpt.mjs'

describe('WP-3 ephemeral session-memory placeholder restore', () => {
  it('records only non-secret placeholders, restores display text, and clears completely', () => {
    const map = createEphemeralRestoreMap()
    const raw = 'Email alice@example.com key sk-proj-1234567890abcdefghij123456'
    const added = map.recordMatches(raw, [
      { id: 0, start: 6, end: 23, kind: 'email', replacement: '[EMAIL_1]' },
      { id: 1, start: 28, end: 62, kind: 'secret', replacement: '[SECRET REMOVED]' },
    ])
    expect(added).toEqual([
      { placeholder: '[EMAIL_1]', original: 'alice@example.com', kind: 'email' },
    ])
    expect(map.lookup('[EMAIL_1]')).toBe('alice@example.com')
    expect(map.lookup('[SECRET REMOVED]')).toBeNull()
    expect(map.restoreDisplayText('Reply to [EMAIL_1] about [SECRET REMOVED]')).toBe(
      'Reply to alice@example.com about [SECRET REMOVED]',
    )
    map.clear()
    expect(map.size()).toBe(0)
    expect(map.lookup('[EMAIL_1]')).toBeNull()
  })
})

describe('WP-3 unified outbound redaction guard', () => {
  const baseConfig = {
    outboundRedactionMode: 'warn',
    chatgptNativePasteBuiltins: { ...REDACTION_BUILTIN_DEFAULTS, privateIp: true },
    chatgptNativePasteTerms: [],
    chatgptNativePasteGlossary: [{ term: 'AcmeCorp', replacement: '[CLIENT_A]', enabled: true }],
    chatgptNativePasteScanLimit: 100000,
    l1Providers: [
      {
        id: 'ollama',
        name: 'Ollama',
        format: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        models: [{ id: 'qwen2.5:14b', enabled: true }],
      },
    ],
  }

  it('skips scanning when mode is off or target engine is local Ollama', () => {
    expect(
      evaluateOutboundRedaction('alice@example.com', {
        config: { ...baseConfig, outboundRedactionMode: 'off' },
      }).action,
    ).toBe('allow')

    const localTarget = evaluateOutboundRedaction('alice@example.com', {
      config: baseConfig,
      engineSelection: 'ollama/qwen2.5:14b',
    })
    expect(localTarget.action).toBe('allow')
    expect(localTarget.localTarget).toBe(true)
  })

  it('auto-redacts non-secret matches in redact mode and forces confirmation or Ollama on secrets', () => {
    const auto = evaluateOutboundRedaction('Contact alice@example.com at AcmeCorp', {
      config: { ...baseConfig, outboundRedactionMode: 'redact' },
    })
    expect(auto.action).toBe('redacted')
    expect(auto.hasSecrets).toBe(false)
    expect(auto.text).toContain('[EMAIL_1]')
    expect(auto.text).toContain('[CLIENT_A]')
    expect(auto.reversibleEntries.length).toBe(2)

    const withSecret = evaluateOutboundRedaction('token ghp_1234567890abcdef1234567890abcdef1234', {
      config: { ...baseConfig, outboundRedactionMode: 'redact' },
    })
    expect(withSecret.action).toBe('confirm')
    expect(withSecret.hasSecrets).toBe(true)
    expect(withSecret.localFallbackEngine).toBe('ollama/qwen2.5:14b')

    const localOnly = evaluateOutboundRedaction('internal 10.20.30.40', {
      config: { ...baseConfig, outboundRedactionMode: 'local_only' },
    })
    expect(localOnly.action).toBe('switch_local')
    expect(localOnly.localFallbackEngine).toBe('ollama/qwen2.5:14b')
  })

  it('validates local/LAN endpoints and rejects hosted Ollama or cloud explicit fallbacks', () => {
    expect(isLocalEndpointUrl('http://127.0.0.1:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://localhost:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://[::1]:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://192.168.1.50:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://10.0.0.8:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://172.16.4.2:11434')).toBe(true)
    expect(isLocalEndpointUrl('http://homelab.local:11434')).toBe(true)

    expect(isLocalEndpointUrl('https://ollama.example.com')).toBe(false)
    expect(isLocalEndpointUrl('https://api.openai.com/v1')).toBe(false)
    expect(isLocalEndpointUrl('http://8.8.8.8:11434')).toBe(false)
    expect(isLocalEndpointUrl('http://172.32.0.1:11434')).toBe(false)

    const hostedConfig = {
      ...baseConfig,
      outboundRedactionMode: 'local_only',
      localFallbackEngine: 'openai/gpt-4o',
      l1Providers: [
        {
          id: 'hosted-ollama',
          name: 'Remote Ollama',
          format: 'ollama',
          baseUrl: 'https://ollama.example.com',
          models: [{ id: 'llama3', enabled: true }],
        },
        {
          id: 'openai',
          name: 'OpenAI',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test',
          models: [{ id: 'gpt-4o', enabled: true }],
        },
      ],
    }

    expect(resolveLocalFallbackEngine(hostedConfig)).toBe('')
    const hostedCheck = evaluateOutboundRedaction('Contact alice@example.com', {
      config: hostedConfig,
      engineSelection: 'hosted-ollama/llama3',
    })
    expect(hostedCheck.action).toBe('block')
    expect(hostedCheck.localTarget).not.toBe(true)

    const lanConfig = {
      ...baseConfig,
      l1Providers: [
        {
          id: 'lan-ollama',
          name: 'Homelab Ollama',
          format: 'ollama',
          baseUrl: 'http://192.168.1.88:11434',
          models: [{ id: 'qwen2.5:14b', enabled: true }],
        },
      ],
    }
    expect(resolveLocalFallbackEngine(lanConfig)).toBe('lan-ollama/qwen2.5:14b')
    expect(
      evaluateOutboundRedaction('Contact alice@example.com', {
        config: lanConfig,
        engineSelection: 'lan-ollama/qwen2.5:14b',
      }).localTarget,
    ).toBe(true)
  })

  it('scans retained conversation history when switching from local Ollama to a cloud API', () => {
    const cloudConfig = {
      ...baseConfig,
      outboundRedactionMode: 'local_only',
      maxConversationContextLength: 6,
      l1Providers: [
        ...baseConfig.l1Providers,
        {
          id: 'openai',
          name: 'OpenAI',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test',
          models: [{ id: 'gpt-4o', enabled: true }],
        },
      ],
    }
    const history = [
      {
        question: 'My private contact is alice@example.com at AcmeCorp',
        answer: 'Noted for alice@example.com.',
      },
    ]

    const localOnly = evaluateOutboundRedaction('Summarize our previous turn', {
      config: cloudConfig,
      engineSelection: 'openai/gpt-4o',
      conversationRecords: history,
    })
    expect(localOnly.action).toBe('switch_local')
    expect(localOnly.localFallbackEngine).toBe('ollama/qwen2.5:14b')
    expect(localOnly.historyMatchCount).toBeGreaterThan(0)

    const redacted = evaluateOutboundRedaction('Summarize our previous turn', {
      config: { ...cloudConfig, outboundRedactionMode: 'redact' },
      engineSelection: 'openai/gpt-4o',
      conversationRecords: history,
    })
    expect(redacted.action).toBe('redacted')
    expect(redacted.redactedConversationRecords[0].question).not.toContain('alice@example.com')
    expect(redacted.redactedConversationRecords[0].answer).not.toContain('alice@example.com')
    expect(
      getRequestConversationRecords({
        conversationRecords: history,
        outboundConversationRecords: redacted.redactedConversationRecords,
      })[0].question,
    ).not.toContain('alice@example.com')

    // Web engines do not replay local conversationRecords on cross-provider switch
    const webTarget = evaluateOutboundRedaction('Summarize our previous turn', {
      config: cloudConfig,
      engineSelection: 'chatgptweb/gpt-5-2',
      conversationRecords: history,
    })
    expect(webTarget.action).toBe('allow')
  })
})

describe('WP-3 all-site paste activation and generic editable target resolution', () => {
  it('builds dynamic match patterns for ChatGPT + custom domains and updates registration', async () => {
    expect(buildPasteScriptMatches(true, ['claude.ai', 'github.com'])).toEqual([
      'https://chatgpt.com/*',
      'https://claude.ai/*',
      'https://github.com/*',
    ])
    expect(isConfiguredRedactionHostUrl('https://claude.ai/chat/1', ['claude.ai'], false)).toBe(
      true,
    )
    expect(isConfiguredRedactionHostUrl('https://evil.com/', ['claude.ai'], false)).toBe(false)

    let registered = []
    const store = { chatgptNativePasteEnabled: false, redactionEnabledSites: [] }
    const browser = {
      runtime: {
        id: 'ext-1',
        getManifest: () => ({ manifest_version: 3 }),
        getURL: (p) => `chrome-extension://ext-1/${p}`,
      },
      storage: {
        local: {
          get: vi.fn(async (defaults) => ({ ...defaults, ...store })),
          set: vi.fn(async (patch) => Object.assign(store, patch)),
        },
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => registered),
        registerContentScripts: vi.fn(async (list) => {
          registered = list
        }),
        unregisterContentScripts: vi.fn(async () => {
          registered = []
        }),
      },
    }
    const activation = createNativePasteActivation(browser)
    const sender = {
      id: 'ext-1',
      frameId: 0,
      url: 'chrome-extension://ext-1/options.html',
    }
    const res = await activation.setSites(
      { data: { sites: ['claude.ai', 'gemini.google.com'] } },
      sender,
    )
    expect(res.sites).toEqual(['claude.ai', 'gemini.google.com'])
    expect(registered[0].matches).toEqual(['https://claude.ai/*', 'https://gemini.google.com/*'])
  })

  it('resolves generic textarea/contenteditable while ignoring password and search inputs', () => {
    const dom = new JSDOM(
      `<body>
        <input id="pwd" type="password" />
        <input id="srch" type="search" />
        <textarea id="ta"></textarea>
        <div id="ce" contenteditable="true"><p id="inner">hi</p></div>
      </body>`,
      { url: 'https://claude.ai/new' },
    )
    const doc = dom.window.document
    expect(resolveGenericEditableTarget(doc, doc.getElementById('pwd'))).toBeNull()
    expect(resolveGenericEditableTarget(doc, doc.getElementById('srch'))).toBeNull()
    expect(resolveGenericEditableTarget(doc, doc.getElementById('ta'))).toBe(
      doc.getElementById('ta'),
    )
    expect(resolveGenericEditableTarget(doc, doc.getElementById('inner'))).toBe(
      doc.getElementById('ce'),
    )
    dom.window.close()
  })

  it('allows clean and reviewed plain-text pastes on configured non-ChatGPT textarea, input, and contenteditable editors', async () => {
    const dom = new JSDOM(
      `<body>
        <textarea id="ta"></textarea>
        <input id="inp" type="text" />
        <div id="ce" contenteditable="true"><p>draft</p></div>
      </body>`,
      { url: 'https://claude.ai/new', pretendToBeVisual: true },
    )
    const { document: doc, window: win } = dom.window
    const add = vi.spyOn(win, 'addEventListener')
    const expected = {
      proof: '22222222-2222-4222-8222-222222222222',
      reviewTabId: 9,
      reviewUrl: 'chrome-extension://ext-1/PasteReview.html?job=claude',
    }
    const connectListeners = new Set()
    const browser = {
      runtime: {
        id: 'ext-1',
        onConnect: {
          addListener: (fn) => connectListeners.add(fn),
          removeListener: (fn) => connectListeners.delete(fn),
        },
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue(expected),
      },
    }
    const insert = vi.fn()
    const controller = installNativePaste({ doc, browser, insert })
    controller.configure({ redactionEnabledSites: ['claude.ai'], chatgptNativePasteTerms: [] })
    const onPaste = add.mock.calls.find(([name]) => name === 'paste')[1]

    const makePaste = (target, text) => ({
      isTrusted: true,
      cancelable: true,
      target,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
      clipboardData: { types: ['text/plain'], files: [], getData: () => text },
    })

    // Clean paste into textarea succeeds
    const ta = doc.getElementById('ta')
    ta.focus()
    onPaste(makePaste(ta, 'ordinary note'))
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ element: ta }), 'ordinary note')

    // Clean paste into <input type="text"> succeeds
    const inp = doc.getElementById('inp')
    inp.focus()
    onPaste(makePaste(inp, 'short prompt'))
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ element: inp }), 'short prompt')

    // Sensitive paste into contenteditable opens review and inserts redacted text
    const ce = doc.getElementById('ce')
    ce.focus()
    const range = doc.createRange()
    range.selectNodeContents(ce)
    range.collapse(false)
    win.getSelection().removeAllRanges()
    win.getSelection().addRange(range)
    onPaste(makePaste(ce, 'email alice@example.com'))
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: RuntimeMessage.OpenNativePasteReview }),
    )
    const msgListeners = new Set()
    const port = {
      name: PASTE_REVIEW_PORT,
      sender: { id: 'ext-1', tab: { id: 9 }, documentId: 'doc-9', url: expected.reviewUrl },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
      onMessage: {
        addListener: (fn) => msgListeners.add(fn),
        removeListener: (fn) => msgListeners.delete(fn),
      },
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
    }
    for (const fn of connectListeners) fn(port)
    const jobId = browser.runtime.sendMessage.mock.calls.findLast(
      ([m]) => m.type === RuntimeMessage.OpenNativePasteReview,
    )[0].data.jobId
    for (const fn of msgListeners) {
      fn({ action: PasteReviewAction.Authenticate, proof: expected.proof, jobId })
    }
    await Promise.resolve()
    await Promise.resolve()
    for (const fn of msgListeners) {
      fn({ action: PasteReviewAction.Apply, selected: [0] })
    }
    expect(insert).toHaveBeenLastCalledWith(
      expect.objectContaining({ element: ce }),
      expect.stringMatching(/^email \[EMAIL_/),
    )

    controller.dispose()
    dom.window.close()
  })

  it('intercepts paste into ChatGPT Web sent-message edit textareas while ignoring unrelated textareas', () => {
    const dom = new JSDOM(
      `<main>
        <article data-testid="conversation-turn-1">
          <div data-message-author-role="user">
            <textarea id="edit-turn">original prompt</textarea>
          </div>
        </article>
        <textarea id="unrelated"></textarea>
        <form><div id="prompt-textarea" contenteditable="true"><p>draft</p></div></form>
      </main>`,
      { url: 'https://chatgpt.com/c/demo', pretendToBeVisual: true },
    )
    const { document: doc, window: win } = dom.window
    const editBox = doc.getElementById('edit-turn')
    const unrelated = doc.getElementById('unrelated')

    expect(nativeChatgptMessageEditEditor(doc, editBox)).toBe(editBox)
    expect(nativeChatgptMessageEditEditor(doc, unrelated)).toBeNull()

    const add = vi.spyOn(win, 'addEventListener')
    const browser = {
      runtime: {
        id: 'ext-1',
        onConnect: { addListener: vi.fn(), removeListener: vi.fn() },
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({}),
      },
    }
    const insert = vi.fn()
    const controller = installNativePaste({ doc, browser, insert })
    controller.configure({ chatgptNativePasteEnabled: true, chatgptNativePasteTerms: [] })
    const onPaste = add.mock.calls.find(([name]) => name === 'paste')[1]

    const makePaste = (target, text) => ({
      isTrusted: true,
      cancelable: true,
      target,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
      clipboardData: { types: ['text/plain'], files: [], getData: () => text },
    })

    // Unrelated textarea stays native
    const unrelatedEvt = makePaste(unrelated, 'alice@example.com')
    onPaste(unrelatedEvt)
    expect(unrelatedEvt.preventDefault).not.toHaveBeenCalled()

    // Clean paste into sent-message edit box succeeds via local check
    editBox.focus()
    const cleanEditEvt = makePaste(editBox, 'refined question')
    onPaste(cleanEditEvt)
    expect(cleanEditEvt.preventDefault).toHaveBeenCalled()
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ element: editBox }),
      'refined question',
    )

    // Sensitive paste into sent-message edit box triggers review instead of bypassing
    const secretEditEvt = makePaste(editBox, 'contact alice@example.com')
    onPaste(secretEditEvt)
    expect(secretEditEvt.preventDefault).toHaveBeenCalled()
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: RuntimeMessage.OpenNativePasteReview }),
    )

    controller.dispose()
    dom.window.close()
  })
})
