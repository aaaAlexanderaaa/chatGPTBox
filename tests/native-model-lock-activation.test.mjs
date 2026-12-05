import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import {
  NATIVE_MODEL_LOCK_SCRIPT,
  createNativeModelLockActivation,
} from '../src/background/native-model-lock-activation.mjs'
import {
  applyEarlyNativeModelHint,
  shouldSeedModelParam,
} from '../src/native-chatgpt/model-lock-early.mjs'

function mockBrowser({ mv = 3, initialEnabled = false } = {}) {
  const registered = new Map()
  const listeners = new Set()
  const values = { chatgptNativeModelLockEnabled: initialEnabled }
  return {
    values,
    registered,
    listeners,
    browser: {
      runtime: { getManifest: () => ({ manifest_version: mv }) },
      scripting: {
        getRegisteredContentScripts: vi.fn(async ({ ids }) =>
          ids.map((id) => registered.get(id)).filter(Boolean),
        ),
        registerContentScripts: vi.fn(async (items) => {
          for (const item of items) registered.set(item.id, item)
        }),
        updateContentScripts: vi.fn(async (items) => {
          for (const item of items) registered.set(item.id, item)
        }),
        unregisterContentScripts: vi.fn(async ({ ids }) => {
          for (const id of ids) registered.delete(id)
        }),
      },
      storage: {
        local: {
          get: vi.fn(async (defaults) => ({ ...defaults, ...values })),
        },
        onChanged: {
          addListener: (fn) => listeners.add(fn),
          removeListener: (fn) => listeners.delete(fn),
        },
      },
    },
  }
}

describe('native model-lock MV3 dynamic activation', () => {
  it('registers early URL hint only when enabled and unregisters when disabled', async () => {
    const state = mockBrowser({ mv: 3, initialEnabled: false })
    const activation = createNativeModelLockActivation(state.browser)
    const stop = activation.start()
    await activation.sync()
    expect(state.registered.size).toBe(0)

    state.values.chatgptNativeModelLockEnabled = true
    for (const fn of state.listeners) {
      fn({ chatgptNativeModelLockEnabled: { newValue: true } }, 'local')
    }
    await activation.sync()
    expect(state.registered.get(NATIVE_MODEL_LOCK_SCRIPT.id)).toEqual(NATIVE_MODEL_LOCK_SCRIPT)

    state.values.chatgptNativeModelLockEnabled = false
    for (const fn of state.listeners) {
      fn({ chatgptNativeModelLockEnabled: { newValue: false } }, 'local')
    }
    await activation.sync()
    expect(state.registered.size).toBe(0)
    stop()
  })

  it('skips dynamic registration cleanly on MV2 Firefox', async () => {
    const state = mockBrowser({ mv: 2, initialEnabled: true })
    const activation = createNativeModelLockActivation(state.browser)
    await activation.sync()
    expect(state.browser.scripting.registerContentScripts).not.toHaveBeenCalled()
  })
})

describe('early document_start URL model hint', () => {
  it('seeds ?model= via history.replaceState on blank chatgpt.com/ when enabled', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://chatgpt.com/?temporary-chat=true',
    })
    const applied = await applyEarlyNativeModelHint({
      win: dom.window,
      browser: {
        storage: {
          local: {
            get: async () => ({
              chatgptNativeModelLockEnabled: true,
              chatgptNativeModelLockSource: 'follow',
              chatgptNativeModelLockSlug: '',
              modelName: 'chatgptweb/gpt-6-thinking',
            }),
          },
        },
      },
    })
    expect(applied).toBe(true)
    expect(dom.window.location.href).toBe(
      'https://chatgpt.com/?temporary-chat=true&model=gpt-6-thinking',
    )
    dom.window.close()
  })

  it('never touches /c/, proxy pages, iframes, existing ?model=, or disabled configs', async () => {
    expect(shouldSeedModelParam('https://chatgpt.com/c/123', true)).toBe(false)
    expect(shouldSeedModelParam('https://chatgpt.com/?model=gpt-6-2', true)).toBe(false)
    expect(shouldSeedModelParam('https://chatgpt.com/?chatgptbox_proxy=1', true)).toBe(false)
    expect(shouldSeedModelParam('https://chatgpt.com/', false)).toBe(false)

    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://chatgpt.com/',
    })
    const applied = await applyEarlyNativeModelHint({
      win: dom.window,
      browser: {
        storage: {
          local: {
            get: async () => ({
              chatgptNativeModelLockEnabled: false,
              chatgptNativeModelLockSource: 'follow',
              chatgptNativeModelLockSlug: '',
              modelName: 'chatgptweb/gpt-6-thinking',
            }),
          },
        },
      },
    })
    expect(applied).toBe(false)
    expect(dom.window.location.href).toBe('https://chatgpt.com/')
    dom.window.close()
  })
})
