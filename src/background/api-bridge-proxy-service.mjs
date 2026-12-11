// API bridge WebSocket proxy.
//
// Routes the localhost WebSocket connection from the ApiServer extension page
// through the service worker so it works in browsers (e.g. Brave) that block
// outbound network requests from extension pages.
//
// MV3 service workers are terminated after ~30 s of inactivity. To prevent
// this we send an application-level ping on the WebSocket every 20 s
// (Chrome 116+ treats active WebSocket sends as "activity") and accept
// keepalive pings from the bridge page on the port.

import Browser from 'webextension-polyfill'
import { getUserConfig } from '../config/storage.mjs'
import { isApiBridgeUrlAllowed } from '../utils/api-bridge-url.mjs'
import { isExtensionPageSender } from './fetch-proxy-service.mjs'

const WS_KEEPALIVE_MS = 20_000
const BRIDGE_PORT_NAME = 'api-bridge-proxy'

// Handle an onConnect port. Returns true if this port belongs to the API
// bridge proxy (and the background entry should stop checking other handlers),
// false otherwise.
export function handleApiBridgeProxyPort(port) {
  if (port.name !== BRIDGE_PORT_NAME) return false

  // This port opens a WebSocket with extension privileges. Only extension
  // pages may use it, and connect requests are limited to the local gateway.
  if (!isExtensionPageSender(port.sender)) {
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
    return true
  }

  let ws = null
  let keepaliveTimer = null
  let portClosed = false

  function safePost(msg) {
    if (portClosed) return
    try {
      port.postMessage(msg)
    } catch {
      portClosed = true
    }
  }

  function startKeepalive() {
    stopKeepalive()
    keepaliveTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }))
      }
    }, WS_KEEPALIVE_MS)
  }

  function stopKeepalive() {
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer)
      keepaliveTimer = null
    }
  }

  port.onMessage.addListener((msg) => {
    if (msg.action === 'keepalive') return

    if (msg.action === 'connect') {
      stopKeepalive()
      if (ws) {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        ws = null
      }
      if (!isApiBridgeUrlAllowed(msg.url)) {
        safePost({ type: 'error', message: 'Bridge target not permitted' })
        return
      }
      try {
        ws = new WebSocket(msg.url)
        ws.onopen = () => {
          safePost({ type: 'open' })
          startKeepalive()
        }
        ws.onclose = (e) => {
          stopKeepalive()
          ws = null
          safePost({ type: 'close', code: e.code, reason: e.reason })
        }
        ws.onerror = () => {
          safePost({ type: 'error', message: 'WebSocket connection failed' })
        }
        ws.onmessage = (e) => {
          safePost({ type: 'message', data: e.data })
        }
      } catch (err) {
        safePost({ type: 'error', message: err.message })
      }
    } else if (msg.action === 'send') {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(msg.payload)
      }
    } else if (msg.action === 'close') {
      stopKeepalive()
      if (ws) {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        ws = null
      }
    }
  })

  port.onDisconnect.addListener(() => {
    portClosed = true
    stopKeepalive()
    if (ws) {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      ws = null
    }
  })

  return true
}

// Reconnect open ApiServer.html bridge tabs after extension reload or browser
// startup, and protect them from Chromium automatic tab discarding.
export async function refreshOpenApiServerBridgeTabs({
  forceReload = false,
  getConfig = getUserConfig,
  tabsApi = Browser.tabs,
  getURL = (path) => Browser.runtime.getURL(path),
} = {}) {
  try {
    const config = await getConfig()
    if (config?.apiServerEnabled !== true) return { refreshed: 0, pinned: 0 }
    if (typeof tabsApi?.query !== 'function') return { refreshed: 0, pinned: 0 }
    const bridgeUrl = getURL('ApiServer.html')
    let tabs = await tabsApi.query({ url: `${bridgeUrl}*` }).catch(() => [])
    if (!Array.isArray(tabs) || tabs.length === 0) {
      const all = await tabsApi.query({}).catch(() => [])
      tabs = (all || []).filter(
        (tab) => typeof tab?.url === 'string' && tab.url.startsWith(bridgeUrl),
      )
    }
    let refreshed = 0
    let pinned = 0
    for (const tab of tabs) {
      if (!Number.isInteger(tab?.id)) continue
      if (typeof tabsApi.update === 'function') {
        await Promise.resolve(tabsApi.update(tab.id, { autoDiscardable: false }))
          .then(() => {
            pinned += 1
          })
          .catch(() => {})
      }
      if ((forceReload || tab.discarded === true) && typeof tabsApi.reload === 'function') {
        await Promise.resolve(tabsApi.reload(tab.id))
          .then(() => {
            refreshed += 1
          })
          .catch(() => {})
      }
    }
    return { refreshed, pinned }
  } catch (error) {
    console.debug('refreshOpenApiServerBridgeTabs skipped:', error?.message || error)
    return { refreshed: 0, pinned: 0 }
  }
}
