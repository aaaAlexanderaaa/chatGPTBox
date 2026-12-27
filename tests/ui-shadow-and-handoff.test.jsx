// @vitest-environment jsdom
/* eslint-env node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { resources } from '../src/_locales/resources.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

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

vi.mock('../src/browser-assistant/Assistant.jsx', () => ({
  BrowserAssistant: () => <div data-testid="mock-assistant" />,
}))

import { ModelPicker } from '../src/components/ConversationCard/ModelPicker.jsx'
import { CardHeader } from '../src/components/ConversationCard/CardHeader.jsx'
import { openBrowserAssistant } from '../src/browser-assistant/launch.jsx'
import { katexShadowCss } from '../src/components/MarkdownRender/markdown.jsx'

beforeEach(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
  document.body.innerHTML = ''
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

  it('mounts BrowserAssistant via createShadowOverlay with popover="manual", active dialog parenting, and clean hidePopover teardown', () => {
    const showPopover = vi.fn()
    const hidePopover = vi.fn()
    const prevShow = HTMLElement.prototype.showPopover
    const prevHide = HTMLElement.prototype.hidePopover
    HTMLElement.prototype.showPopover = showPopover
    HTMLElement.prototype.hidePopover = hidePopover

    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)

    try {
      openBrowserAssistant({
        context: { document },
        config: { themeMode: 'light' },
        siteEngine: '',
        functionId: 'preset.page-overview',
        autoRun: false,
      })

      const host = document.querySelector('[data-chatgptbox-assistant]')
      expect(host).not.toBeNull()
      expect(host.hasAttribute('data-chatgptbox-shadow-host')).toBe(true)
      expect(host.getAttribute('popover')).toBe('manual')
      expect(host.parentElement).toBe(dialog)
      expect(showPopover).toHaveBeenCalledTimes(1)
      expect(host.shadowRoot.querySelector('style')?.textContent || '').toContain('--cb-bg')

      // Trigger unmount via stored teardown hook
      host.__chatgptboxUnmount({ restoreFocus: false })
      expect(hidePopover).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[data-chatgptbox-assistant]')).toBeNull()
    } finally {
      if (prevShow === undefined) delete HTMLElement.prototype.showPopover
      else HTMLElement.prototype.showPopover = prevShow
      if (prevHide === undefined) delete HTMLElement.prototype.hidePopover
      else HTMLElement.prototype.hidePopover = prevHide
      dialog.remove()
    }
  })
})

describe('CardHeader Side Panel handoff (FloatingToolbar retired)', () => {
  it('retires Float the Window and offers Open in Side Panel when rendered outside page mode', () => {
    const sendMessageSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue(undefined)
    const root = document.createElement('div')
    document.body.append(root)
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

    expect(root.querySelector('button[aria-label="Float the Window"]')).toBeNull()
    const sidePanelBtn = root.querySelector('button[aria-label="Open in Side Panel"]')
    expect(sidePanelBtn).not.toBeNull()
    act(() => sidePanelBtn.click())
    expect(sendMessageSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.OpenSidePanel,
      data: {},
    })
  })
})
