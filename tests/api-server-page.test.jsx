// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { resources } from '../src/_locales/resources.mjs'

const mocks = vi.hoisted(() => {
  const storageListeners = new Set()
  const connectCalls = []
  return {
    storageListeners,
    connectCalls,
    config: {
      apiServerEnabled: true,
      apiServerPort: 18080,
      apiServerBridgeToken: 'initial-bridge-token',
      apiServerApiToken: 'initial-api-token',
      themeMode: 'light',
    },
  }
})

vi.mock('webextension-polyfill', () => {
  const makePort = () => ({
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
  })
  return {
    default: {
      runtime: {
        connect: vi.fn((opts) => {
          mocks.connectCalls.push(opts)
          return makePort()
        }),
        sendMessage: vi.fn(async () => ({
          ok: true,
          value: { protocol: 'v1', installationId: 'id' },
        })),
        getURL: (p) => `chrome-extension://test/${p}`,
      },
      storage: {
        onChanged: {
          addListener: (fn) => mocks.storageListeners.add(fn),
          removeListener: (fn) => mocks.storageListeners.delete(fn),
        },
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {}),
          onChanged: {
            addListener: (fn) => mocks.storageListeners.add(fn),
            removeListener: (fn) => mocks.storageListeners.delete(fn),
          },
        },
      },
      tabs: {
        create: vi.fn(async () => ({})),
      },
    },
  }
})

vi.mock('../src/config/storage.mjs', () => ({
  getUserConfig: vi.fn(async () => ({ ...mocks.config })),
  setUserConfig: vi.fn(async () => {}),
}))

vi.mock('../src/hooks/use-config.mjs', () => ({
  useConfig: () => ({ ...mocks.config }),
}))

vi.mock('../src/hooks/use-window-theme.mjs', () => ({
  useWindowTheme: () => 'light',
}))

vi.mock('../src/utils/appearance.mjs', () => ({
  applyDocumentAppearance: vi.fn(),
}))

import Browser from 'webextension-polyfill'
import App from '../src/pages/ApiServer/App.jsx'

let root

beforeEach(async () => {
  vi.useFakeTimers()
  mocks.storageListeners.clear()
  mocks.connectCalls.length = 0
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  act(() => render(null, root))
  vi.useRealTimers()
})

describe('ApiServer bridge page lifecycle & storage sync', () => {
  it('mounts cleanly without TDZ errors, ignores non-local storage areas, and skips reconnect when bridge token is cleared', async () => {
    await act(async () => {
      render(<App />, root)
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const initialConnects = mocks.connectCalls.length
    expect(initialConnects).toBe(1)

    // Non-local storage area updates must be ignored
    await act(async () => {
      for (const listener of mocks.storageListeners) {
        listener({ apiServerPort: { oldValue: 18080, newValue: 19999 } }, 'sync')
      }
      vi.advanceTimersByTime(600)
    })
    expect(mocks.connectCalls.length).toBe(initialConnects)

    // Clearing the Bridge Token in local storage must disconnect without scheduling a reconnect
    await act(async () => {
      for (const listener of mocks.storageListeners) {
        listener(
          { apiServerBridgeToken: { oldValue: 'initial-bridge-token', newValue: '' } },
          'local',
        )
      }
      vi.advanceTimersByTime(600)
    })
    expect(mocks.connectCalls.length).toBe(initialConnects)

    // Setting a new non-empty Bridge Token in local storage schedules a single reconnect
    await act(async () => {
      for (const listener of mocks.storageListeners) {
        listener({ apiServerBridgeToken: { oldValue: '', newValue: 'fresh-token-xyz' } }, 'local')
      }
      vi.advanceTimersByTime(600)
    })
    expect(mocks.connectCalls.length).toBe(initialConnects + 1)
  })

  it('stays focused on bridge ops without duplicated history library UI and links directly to Settings history library', async () => {
    Browser.tabs.create.mockClear()

    await act(async () => {
      render(<App />, root)
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const text = root.textContent || ''
    expect(text).not.toContain('Export Cache')
    expect(text).not.toContain('Import Cache')
    expect(text).not.toContain('Refresh List')
    expect(text).not.toContain('Refresh Conversation')
    expect(text).toContain('ChatGPT Web')
    expect(text).toContain('Gemini Web')

    const historyBtn = [...root.querySelectorAll('button')].find((btn) =>
      btn.textContent.includes('Open History Library'),
    )
    expect(historyBtn).toBeTruthy()

    await act(async () => {
      historyBtn.click()
    })

    expect(Browser.tabs.create).toHaveBeenCalledWith({
      url: 'chrome-extension://test/options.html?tab=data&section=chatgpt-history-library#chatgpt-history-library',
    })
  })
})
