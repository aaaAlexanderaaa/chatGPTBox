import Browser from 'webextension-polyfill'
import {
  acquireGrokWebSessionLock,
  ensureGrokProxyTab,
  isGrokProxyReloadableAuthError,
  reloadDedicatedGrokProxyTab,
  sendGrokProxyRequest,
} from '../../background/grok-proxy-service.mjs'
import { normalizeExecutionSink } from '../../engines/execution-sink.mjs'

const GROK_COOKIE_URL = 'https://grok.com/'

export async function generateAnswersWithGrokWebApi({ channel, port, session, config }, deps = {}) {
  const sink = channel || port
  if (config.grokWebSignedIn !== true) {
    const getCookies = deps.getCookies || (() => Browser.cookies.getAll({ url: GROK_COOKIE_URL }))
    const cookies = await getCookies().catch(() => [])
    if (!Array.isArray(cookies) || cookies.length === 0) {
      throw Object.assign(new Error('Please login at https://grok.com first'), {
        dispatched: false,
      })
    }
  }

  const release = acquireGrokWebSessionLock(session, sink)
  if (release === null) return

  const send = deps.sendGrokProxyRequest || sendGrokProxyRequest
  const reload = deps.reloadDedicatedGrokProxyTab || reloadDedicatedGrokProxyTab
  try {
    let tab
    try {
      tab = await ensureGrokProxyTab({ ...deps, ownWriteLocked: true })
    } catch (error) {
      if (error && typeof error === 'object' && error.dispatched === undefined) {
        error.dispatched = false
      }
      throw error
    }
    if (!tab?.id) {
      throw Object.assign(new Error('Unable to open a dedicated Grok proxy tab'), {
        dispatched: false,
      })
    }
    const realSink = normalizeExecutionSink(sink)
    let interceptedAuthError = null
    let passthroughStarted = false
    const attempt1Sink = {
      __normalizedExecutionSink: true,
      raw: realSink.raw,
      emit(packet) {
        if (
          !passthroughStarted &&
          packet?.error &&
          packet.dispatched === false &&
          isGrokProxyReloadableAuthError({
            code: packet.errorCode,
            status: packet.status,
            message: packet.error,
          })
        ) {
          interceptedAuthError = packet
          return
        }
        passthroughStarted = true
        realSink.emit(packet)
      },
      onCancel(listener) {
        return realSink.onCancel(listener)
      },
      onDisconnect(listener) {
        return realSink.onDisconnect(listener)
      },
      isCancelled() {
        return realSink.isCancelled()
      },
      isClosed() {
        return realSink.isClosed()
      },
      markClosed() {
        realSink.markClosed()
      },
    }
    await send(tab.id, session, attempt1Sink, deps)
    if (interceptedAuthError) {
      if (realSink.isCancelled() || realSink.isClosed()) return
      const reloaded = await reload(tab.id, {
        tabs: deps.tabs,
        ownWriteLocked: true,
        inject: deps.injectContentScript,
        ...(deps.reloadCooldownMs !== undefined ? { cooldownMs: deps.reloadCooldownMs } : {}),
      })
      if (reloaded?.id && !realSink.isCancelled() && !realSink.isClosed()) {
        await send(reloaded.id, session, realSink, deps)
        return
      }
      if (!realSink.isClosed()) realSink.emit(interceptedAuthError)
    }
  } finally {
    release()
  }
}

export const runGrokWebTransport = generateAnswersWithGrokWebApi
