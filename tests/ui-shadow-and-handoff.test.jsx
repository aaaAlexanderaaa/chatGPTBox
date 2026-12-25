// @vitest-environment jsdom
/* eslint-env node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { resources } from '../src/_locales/resources.mjs'

vi.mock('../src/components/MarkdownRender/mykatex.min.css?raw', async () => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  return {
    default: fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MarkdownRender/mykatex.min.css'),
      'utf8',
    ),
  }
})

const mocks = vi.hoisted(() => ({
  onUpdate: null,
  createSession: vi.fn(async () => {}),
  readInputDraft: vi.fn(async () => ''),
  writeInputDraft: vi.fn(async () => {}),
  removeInputDraft: vi.fn(async () => {}),
}))

vi.mock('../src/hooks/use-config.mjs', () => ({
  useConfig: () => ({
    modelName: 'chatgptweb/gpt-6-2-thinking',
    apiMode: null,
    customModelName: '',
  }),
}))

vi.mock('../src/services/local-session.mjs', () => ({
  createSession: mocks.createSession,
}))

vi.mock('../src/services/input-drafts.mjs', () => ({
  readInputDraft: mocks.readInputDraft,
  writeInputDraft: mocks.writeInputDraft,
  removeInputDraft: mocks.removeInputDraft,
}))

vi.mock('../src/components/ConversationCard', () => ({
  default: ({ onUpdate, session }) => {
    mocks.onUpdate = (nextSession, items) => onUpdate?.({}, nextSession || session, items)
    return <div data-testid="mock-conversation-card" />
  },
}))

vi.mock('../src/browser-assistant/Assistant.jsx', () => ({
  BrowserAssistant: () => <div data-testid="mock-assistant" />,
}))

import { ModelPicker } from '../src/components/ConversationCard/ModelPicker.jsx'
import {
  CardHeader,
  registerGuardedFloatingToolbar,
} from '../src/components/ConversationCard/CardHeader.jsx'
import { ChatPanel } from '../src/popup/ChatPanel.jsx'
import { openBrowserAssistant } from '../src/browser-assistant/launch.jsx'
import { katexShadowCss } from '../src/components/MarkdownRender/markdown.jsx'

beforeEach(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
  document.body.innerHTML = ''
  mocks.onUpdate = null
  mocks.createSession.mockClear()
  mocks.readInputDraft.mockReset().mockResolvedValue('')
  mocks.writeInputDraft.mockClear()
  mocks.removeInputDraft.mockClear()
})

afterEach(() => {
  for (const el of [...document.body.children]) {
    const mount =
      el.shadowRoot?.querySelector('[data-chatgptbox-shadow-mount]') || el.shadowRoot || el
    act(() => render(null, mount))
    el.remove()
  }
  vi.restoreAllMocks()
})

describe('Shadow DOM ModelPicker interaction', () => {
  it('keeps the picker open for clicks inside an open shadow root and closes on outside clicks', () => {
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'open' })
    const mount = document.createElement('div')
    shadow.append(mount)
    document.body.append(host)

    const onSelectModel = vi.fn()
    act(() => {
      render(
        <ModelPicker
          apiModes={[
            { engineSelection: 'chatgptweb/gpt-6-2-thinking', displayName: 'GPT Thinking' },
            { engineSelection: 'geminiweb/default', displayName: 'Gemini Web' },
          ]}
          session={{ modelName: 'chatgptweb/gpt-6-2-thinking' }}
          disabled={false}
          isReady={true}
          notClampSize={true}
          autoRegenAfterSwitchModel={false}
          onSelectModel={onSelectModel}
        />,
        mount,
      )
    })

    const trigger = shadow.querySelector('button[aria-haspopup="listbox"]')
    act(() => trigger.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    const searchInput = shadow.querySelector('input[aria-label="Search models"]')
    expect(searchInput).not.toBeNull()
    act(() => {
      searchInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }))
    })
    expect(shadow.querySelector('[role="listbox"]')).not.toBeNull()

    const geminiOption = [...shadow.querySelectorAll('[role="option"]')].find((el) =>
      el.textContent.includes('Gemini Web'),
    )
    expect(geminiOption).not.toBeUndefined()
    act(() => {
      geminiOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }))
      geminiOption.click()
    })
    expect(onSelectModel).toHaveBeenCalledWith(
      expect.objectContaining({ modelName: 'geminiweb/default' }),
    )
    expect(shadow.querySelector('[role="listbox"]')).toBeNull()

    // Outside click still closes the menu.
    act(() => trigger.click())
    expect(shadow.querySelector('[role="listbox"]')).not.toBeNull()
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }))
    })
    expect(shadow.querySelector('[role="listbox"]')).toBeNull()
  })
})

describe('Browser Assistant Shadow DOM KaTeX styles', () => {
  it('injects KaTeX layout rules without raw /node_modules @font-face URLs', () => {
    openBrowserAssistant({
      context: { document },
      config: { themeMode: 'light' },
      siteEngine: '',
      functionId: 'preset.page-overview',
      autoRun: false,
    })

    const host = document.querySelector('[data-chatgptbox-assistant]')
    expect(host?.shadowRoot).not.toBeNull()
    const css = host.shadowRoot.querySelector('style')?.textContent || ''
    expect(css).toContain('.katex')
    expect(css).toContain('.mfrac')
    expect(css).toContain('.sqrt')
    expect(css).toContain('.vlist')
    expect(css).not.toContain('@font-face')
    expect(css).not.toContain('/node_modules/katex/')
    expect(katexShadowCss.length).toBeGreaterThan(1000)
  })
})

describe('CardHeader Float the Window outbound redaction guard', () => {
  it('mounts the registered GuardedFloatingToolbar instead of unguarded FloatingToolbar', () => {
    const received = []
    const FakeGuarded = (props) => {
      received.push(props)
      return <div data-testid="guarded-floating-toolbar" />
    }
    registerGuardedFloatingToolbar(FakeGuarded)
    const root = document.createElement('div')
    document.body.append(root)
    try {
      act(() => {
        render(
          <CardHeader
            config={{ themeMode: 'light', outboundRedactionMode: 'warn' }}
            session={{ modelName: 'chatgptweb/gpt-6-thinking', conversationRecords: [] }}
            apiModes={[]}
            isReady={true}
            pageMode={false}
            onSelectModel={() => {}}
            onClearConversation={() => {}}
            onStoreToPanel={() => {}}
            onJumpToBottom={() => {}}
          />,
          root,
        )
      })
      const floatBtn = root.querySelector('button[aria-label="Float the Window"]')
      expect(floatBtn).not.toBeNull()
      act(() => floatBtn.click())
      expect(received).toHaveLength(1)
      expect(received[0].triggered).toBe(true)
      expect(received[0].closeable).toBe(true)
    } finally {
      registerGuardedFloatingToolbar(null)
    }
  })
})

describe('Popup ChatPanel handoff during active requests', () => {
  it('disables Continue in Panel while a first or follow-up response is streaming', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const sendMessageSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue(undefined)

    act(() => {
      render(<ChatPanel />, root)
    })

    const getButton = () =>
      [...root.querySelectorAll('button')].find((el) =>
        el.textContent.includes('Continue in Panel'),
      )

    expect(getButton().disabled).toBe(false)

    // First question accepted: draft cleared, conversationRecords still empty, answer pending.
    act(() => {
      mocks.onUpdate({ modelName: 'chatgptweb/gpt-6-2-thinking', conversationRecords: [] }, [
        { type: 'question', content: 'First question', done: true },
        { type: 'answer', content: 'Streaming...', done: false },
      ])
    })
    expect(getButton().disabled).toBe(true)
    expect(getButton().title).toBe(
      'Wait for or stop the current response before continuing in Panel',
    )
    await act(async () => {
      getButton().click()
    })
    expect(mocks.createSession).not.toHaveBeenCalled()
    expect(sendMessageSpy).not.toHaveBeenCalled()

    // Completed first turn re-enables handoff.
    const completedSession = {
      modelName: 'chatgptweb/gpt-6-2-thinking',
      conversationRecords: [{ question: 'First question', answer: 'Done answer' }],
    }
    act(() => {
      mocks.onUpdate(completedSession, [
        { type: 'question', content: 'First question', done: true },
        { type: 'answer', content: 'Done answer', done: true },
      ])
    })
    expect(getButton().disabled).toBe(false)

    // Follow-up streaming turn also disables handoff until settled.
    act(() => {
      mocks.onUpdate(completedSession, [
        { type: 'question', content: 'First question', done: true },
        { type: 'answer', content: 'Done answer', done: true },
        { type: 'question', content: 'Second question', done: true },
        { type: 'answer', content: 'Working...', done: false },
      ])
    })
    expect(getButton().disabled).toBe(true)

    // Once stopped/done, handoff saves session and opens IndependentPanel?from=store.
    act(() => {
      mocks.onUpdate(completedSession, [
        { type: 'question', content: 'First question', done: true },
        { type: 'answer', content: 'Done answer', done: true },
      ])
    })
    await act(async () => {
      getButton().click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationRecords: completedSession.conversationRecords,
      }),
    )
    expect(sendMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          url: expect.stringContaining('IndependentPanel.html?from=store'),
        }),
      }),
    )
  })
})
