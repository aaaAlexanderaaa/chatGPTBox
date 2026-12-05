import { describe, expect, it } from 'vitest'
import Browser from 'webextension-polyfill'
import {
  isExtensionPageSender,
  isExtensionSender,
  requireExtensionPageSender,
} from '../src/background/sender-trust.mjs'
import { createMessageRouter } from '../src/background/message-router.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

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

  it('rejects DshModuleDiagnose from non-extension-page content scripts via the message router', async () => {
    const router = createMessageRouter()
    const contentScriptSender = {
      id: Browser.runtime.id,
      url: 'https://untrusted.example/article',
    }

    await expect(
      Promise.resolve().then(() =>
        router({ type: RuntimeMessage.DshModuleDiagnose, data: {} }, contentScriptSender),
      ),
    ).rejects.toThrow(/extension page/i)
  })
})
