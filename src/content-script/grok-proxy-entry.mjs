import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { handleGrokProxyMessage, isGrokProxyMessage } from './grok-proxy-handlers.mjs'

function run() {
  if (window.__chatgptbox_grok_proxy_loaded) return
  window.__chatgptbox_grok_proxy_loaded = true

  Browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isGrokProxyMessage(message)) return undefined
    if (message.type === RuntimeMessage.GrokProxyRequest) {
      void handleGrokProxyMessage(message, { hostname: location.hostname })
      return false
    }
    void handleGrokProxyMessage(message, { hostname: location.hostname })
      .then((result) =>
        sendResponse(
          result?.handled ? { ok: true, data: result.data } : { error: 'not implemented' },
        ),
      )
      .catch((error) => sendResponse({ error: error?.message || String(error) }))
    return true
  })
}

run()
