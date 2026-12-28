import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { handleGrokProxyMessage, isGrokProxyMessage } from './grok-proxy-handlers.mjs'

function run() {
  if (window.__chatgptbox_grok_proxy_loaded) return
  window.__chatgptbox_grok_proxy_loaded = true

  Browser.runtime.onMessage.addListener((message) => {
    if (!isGrokProxyMessage(message)) return undefined
    if (message.type === RuntimeMessage.GrokProxyRequest) {
      void handleGrokProxyMessage(message, { hostname: location.hostname })
      return Promise.resolve({ ok: true, accepted: true })
    }
    return handleGrokProxyMessage(message, { hostname: location.hostname })
      .then((result) =>
        result?.handled ? { ok: true, data: result.data } : { ok: false, error: 'not implemented' },
      )
      .catch((error) => ({
        ok: false,
        error: error?.message || String(error),
        ...(error?.code ? { errorCode: error.code } : {}),
        ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
        ...(error?.dispatched === false ? { dispatched: false } : {}),
      }))
  })
}

run()
