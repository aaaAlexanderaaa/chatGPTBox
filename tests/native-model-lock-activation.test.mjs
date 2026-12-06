import { describe, expect, it, vi } from 'vitest'
import {
  LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID,
  createNativeModelLockActivation,
} from '../src/background/native-model-lock-activation.mjs'

function mockBrowser({ mv = 3, legacyRegistered = false } = {}) {
  const registered = new Map()
  if (legacyRegistered) {
    registered.set(LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID, {
      id: LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID,
      js: ['native-chatgpt-model-early.js'],
      runAt: 'document_start',
      persistAcrossSessions: true,
    })
  }
  return {
    registered,
    browser: {
      runtime: { getManifest: () => ({ manifest_version: mv }) },
      scripting: {
        getRegisteredContentScripts: vi.fn(async ({ ids }) =>
          ids.map((id) => registered.get(id)).filter(Boolean),
        ),
        registerContentScripts: vi.fn(async (items) => {
          for (const item of items) registered.set(item.id, item)
        }),
        unregisterContentScripts: vi.fn(async ({ ids }) => {
          for (const id of ids) registered.delete(id)
        }),
      },
    },
  }
}

describe('native model-lock legacy MV3 script cleanup', () => {
  it('actively unregisters any previously persisted ?model= early script and never registers one', async () => {
    const state = mockBrowser({ mv: 3, legacyRegistered: true })
    const activation = createNativeModelLockActivation(state.browser)
    expect(await activation.sync()).toBe(true)
    expect(state.registered.size).toBe(0)
    expect(state.browser.scripting.unregisterContentScripts).toHaveBeenCalledWith({
      ids: [LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID],
    })
    expect(state.browser.scripting.registerContentScripts).not.toHaveBeenCalled()

    // Subsequent sync is an idempotent no-op.
    expect(await activation.sync()).toBe(false)
    expect(state.browser.scripting.unregisterContentScripts).toHaveBeenCalledTimes(1)
  })

  it('triggers cleanup on start() and skips cleanly on MV2 Firefox', async () => {
    const mv3 = mockBrowser({ mv: 3, legacyRegistered: true })
    const stop = createNativeModelLockActivation(mv3.browser).start()
    await vi.waitFor(() => {
      expect(mv3.registered.size).toBe(0)
    })
    stop()

    const mv2 = mockBrowser({ mv: 2, legacyRegistered: true })
    const mv2Activation = createNativeModelLockActivation(mv2.browser)
    expect(await mv2Activation.sync()).toBe(false)
    expect(mv2.browser.scripting.unregisterContentScripts).not.toHaveBeenCalled()
    expect(mv2.browser.scripting.registerContentScripts).not.toHaveBeenCalled()
  })
})
