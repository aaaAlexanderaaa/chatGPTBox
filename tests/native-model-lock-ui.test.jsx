// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { JSDOM } from 'jsdom'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { resources } from '../src/_locales/resources.mjs'
import { NativeChatgptSettings } from '../src/popup/components/NativeChatgptSettings.jsx'
import { installNativeModelLockLifecycle } from '../src/native-chatgpt/model-lock-lifecycle.mjs'

let root
const cleanups = []

beforeEach(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'zh', fallbackLng: 'en', interpolation: { escapeValue: false } })
  Browser.runtime.getManifest = () => ({ manifest_version: 3 })
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')
})

afterEach(() => {
  while (cleanups.length) cleanups.pop()()
  act(() => render(null, root))
  vi.restoreAllMocks()
})

describe('Sites settings: NativeModelLockSettings', () => {
  it('toggles model lock, shows follow summary, and switches to custom model/effort', async () => {
    const updateConfig = vi.fn()
    const baseConfig = {
      chatgptWebEnabled: false,
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebThinkingEffort: 'xhigh',
      chatgptWebAccountModels: ['gpt-6-thinking', 'gpt-6-2-thinking', 'gpt-6-2-instant'],
    }
    act(() =>
      render(<NativeChatgptSettings config={baseConfig} updateConfig={updateConfig} />, root),
    )
    const section = root.querySelector('[data-native-model-lock-settings]')
    expect(section).not.toBeNull()
    expect(section.textContent).toContain('锁定 chatgpt.com 默认模型')

    await act(async () => section.querySelector('[role="switch"]').click())
    expect(updateConfig).toHaveBeenCalledWith({ chatgptNativeModelLockEnabled: true })

    act(() =>
      render(
        <NativeChatgptSettings
          config={{ ...baseConfig, chatgptNativeModelLockEnabled: true }}
          updateConfig={updateConfig}
        />,
        root,
      ),
    )
    expect(root.querySelector('[data-native-model-lock-summary]').textContent).toContain(
      'gpt-6-thinking',
    )
    expect(root.querySelector('[data-native-model-lock-summary]').textContent).toContain('max')

    const sourceSelect = root.querySelector('#native-model-lock-source')
    act(() => {
      sourceSelect.value = 'custom'
      sourceSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(updateConfig).toHaveBeenCalledWith({
      chatgptNativeModelLockSource: 'custom',
      chatgptNativeModelLockSlug: 'gpt-6-thinking',
      chatgptNativeModelLockEffort: 'xhigh',
    })

    act(() =>
      render(
        <NativeChatgptSettings
          config={{
            ...baseConfig,
            chatgptNativeModelLockEnabled: true,
            chatgptNativeModelLockSource: 'custom',
            chatgptNativeModelLockSlug: 'gpt-6-thinking',
            chatgptNativeModelLockEffort: 'xhigh',
          }}
          updateConfig={updateConfig}
        />,
        root,
      ),
    )
    const modelSelect = root.querySelector('#native-model-lock-model')
    act(() => {
      modelSelect.value = '__custom__'
      modelSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const slugInput = root.querySelector('#native-model-lock-custom-slug')
    expect(slugInput).not.toBeNull()
    act(() => {
      slugInput.value = 'invalid slug'
      slugInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => slugInput.parentElement.querySelector('button').click())
    expect(root.querySelector('[role="alert"]').textContent).toContain('模型标识')
  })
})

describe('On-page Enhancement Dock & Model Lock popover lifecycle', () => {
  it('mounts nothing when disabled, adapts to dark theme, and keeps popover usable when toggled off locally', async () => {
    const dom = new JSDOM(
      `<!doctype html><html class="dark"><body>
        <header>
          <button type="button" aria-haspopup="menu" aria-label="Model selector, current model is GPT-6 Thinking">GPT-6 Thinking</button>
        </header>
        <main>
          <form>
            <textarea id="prompt-textarea"></textarea>
            <button type="button" class="__composer-pill" aria-haspopup="menu">Extra High</button>
          </form>
        </main>
      </body></html>`,
      { url: 'https://chatgpt.com/', pretendToBeVisual: true },
    )
    cleanups.push(() => dom.window.close())

    const listeners = new Set()
    const browser = {
      storage: {
        onChanged: {
          addListener: (fn) => listeners.add(fn),
          removeListener: (fn) => listeners.delete(fn),
        },
      },
    }
    let stored = {
      chatgptNativeModelLockEnabled: false,
      chatgptNativeModelLockSource: 'follow',
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebThinkingEffort: 'xhigh',
      chatgptWebAccountModels: ['gpt-6-thinking', 'gpt-6-2'],
    }
    const openSettings = vi.fn()

    const dispose = installNativeModelLockLifecycle({
      doc: dom.window.document,
      browser,
      getConfig: async () => ({ ...stored }),
      setConfig: async (patch) => {
        stored = { ...stored, ...patch }
      },
      t: (s) => s,
      onOpenSettings: openSettings,
    })
    cleanups.push(dispose)

    await Promise.resolve()
    expect(dom.window.document.querySelector('[data-chatgptbox-native-dock]')).toBeNull()

    // Enable remotely from Settings -> dock mounts with dark theme.
    stored.chatgptNativeModelLockEnabled = true
    for (const fn of listeners) {
      fn({ chatgptNativeModelLockEnabled: { newValue: true } }, 'local')
    }
    await vi.waitFor(() => {
      expect(dom.window.document.querySelector('[data-chatgptbox-native-dock]')).not.toBeNull()
    })
    const dock = dom.window.document.querySelector('[data-chatgptbox-native-dock]')
    expect(dock.dataset.theme).toBe('dark')

    // Open popover, toggle switch OFF locally -> popover stays open so user isn't abandoned mid-click.
    const trigger = dom.window.document.querySelector('[data-chatgptbox-model-lock-trigger]')
    trigger.click()
    const popover = dom.window.document.querySelector('[data-chatgptbox-model-lock-popover]')
    expect(popover.hidden).toBe(false)
    expect(popover.dataset.theme).toBe('dark')

    const sw = popover.querySelector('[role="switch"]')
    sw.click()
    await vi.waitFor(() => {
      expect(stored.chatgptNativeModelLockEnabled).toBe(false)
      expect(sw.getAttribute('aria-checked')).toBe('false')
    })
    expect(popover.hidden).toBe(false)

    // Escape closes popover and restores focus to trigger.
    dom.window.document.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    expect(popover.hidden).toBe(true)
    expect(dom.window.document.activeElement).toBe(trigger)

    // BFCache pagehide tears down cleanly.
    dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pagehide', { persisted: true }))
    expect(dom.window.document.querySelector('[data-chatgptbox-native-dock]')).toBeNull()
  })

  it('activates after SPA transition from custom GPT into /, keeps lock icon stable, and closes popover on leave', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <main>
          <form><textarea id="prompt-textarea"></textarea></form>
        </main>
      </body></html>`,
      { url: 'https://chatgpt.com/g/g-custom-gpt', pretendToBeVisual: true },
    )
    cleanups.push(() => dom.window.close())

    const listeners = new Set()
    const browser = {
      storage: {
        onChanged: {
          addListener: (fn) => listeners.add(fn),
          removeListener: (fn) => listeners.delete(fn),
        },
      },
    }
    const stored = {
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'follow',
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebThinkingEffort: 'xhigh',
      chatgptWebAccountModels: ['gpt-6-thinking', 'gpt-6-2'],
    }

    const dispose = installNativeModelLockLifecycle({
      doc: dom.window.document,
      browser,
      getConfig: async () => ({ ...stored }),
      setConfig: vi.fn(),
      t: (s) => s,
      onOpenSettings: vi.fn(),
    })
    cleanups.push(dispose)

    await Promise.resolve()
    expect(dom.window.document.querySelector('[data-chatgptbox-native-dock]')).toBeNull()

    // SPA navigation onto '/' renders the main chat composer + model picker -> dock appears & locks.
    dom.window.history.pushState({}, '', '/')
    dom.window.document.body.innerHTML = `
      <header>
        <button type="button" aria-haspopup="menu" aria-label="Model selector, current model is GPT-6 Thinking">GPT-6 Thinking</button>
      </header>
      <main>
        <form>
          <textarea id="prompt-textarea"></textarea>
          <button type="button" class="__composer-pill" aria-haspopup="menu">Extra High</button>
        </form>
      </main>
    `

    await vi.waitFor(() => {
      const trigger = dom.window.document.querySelector('[data-chatgptbox-model-lock-trigger]')
      expect(trigger).not.toBeNull()
      expect(trigger.dataset.status).toBe('locked')
    })

    // Repeated settled DOM noise must preserve the existing SVG icon node (no DOM churn).
    const initialSvg = dom.window.document.querySelector('[data-chatgptbox-model-lock-trigger] svg')
    const trigger = dom.window.document.querySelector('[data-chatgptbox-model-lock-trigger]')
    trigger.click()
    const popover = dom.window.document.querySelector('[data-chatgptbox-model-lock-popover]')
    expect(popover.hidden).toBe(false)
    expect(popover.textContent).toContain('GPT-6 Thinking')
    expect(dom.window.document.querySelector('[data-chatgptbox-model-lock-trigger] svg')).toBe(
      initialSvg,
    )

    // Navigating away via SPA closes the open popover and removes the dock cleanly.
    dom.window.history.pushState({}, '', '/g/g-custom-gpt')
    dom.window.document.body.innerHTML =
      '<main><form><textarea id="prompt-textarea"></textarea></form></main>'
    await vi.waitFor(() => {
      expect(dom.window.document.querySelector('[data-chatgptbox-native-dock]')).toBeNull()
      expect(popover.hidden).toBe(true)
    })
  })
})
