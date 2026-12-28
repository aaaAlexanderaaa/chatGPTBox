// Grok Web proxy service.
//
// Owns the dedicated grok.com proxy-tab lifecycle, the process-wide write
// lock, and the proxy request send/response port bridge.
// Mirrors chatgpt-proxy-service for the L2 text path; probe never calls
// ensureGrokProxyTab.

import Browser from 'webextension-polyfill'
import { normalizeExecutionSink } from '../engines/execution-sink.mjs'
import { GrokProxyControlAction, RuntimeMessage } from '../protocol/messages.mjs'
import { isGrokWebPrePostControlError } from '../services/clients/grok-web/pre-post-errors.mjs'
import { createPendingProxyCancellation, isUiPortStopRequested } from '../services/wrappers.mjs'
import {
  GROK_PROXY_QUERY_PARAM,
  GROK_PROXY_QUERY_VALUE,
  isDedicatedGrokProxyTabUrl,
} from '../utils/grok-proxy-tab.mjs'

const GROK_PROXY_URL = `https://grok.com/?${GROK_PROXY_QUERY_PARAM}=${GROK_PROXY_QUERY_VALUE}`
export const GROK_PROXY_CONNECT_TIMEOUT_MS = 60_000
const GROK_PROXY_AUTH_RELOAD_COOLDOWN_MS = 15_000

const GROK_PROXY_READONLY_CONTROL_ACTIONS = new Set([
  GrokProxyControlAction.ListConversations,
  GrokProxyControlAction.GetConversation,
  GrokProxyControlAction.RefreshConversation,
])

// requestId -> { tabId, uiPort, resolve, reject, ... }
const pendingGrokProxyRequests = new Map()
const activeGrokTabStreams = new Map()
const inflightGrokTabReloads = new Map()
const lastGrokTabAuthReloadAt = new Map()
let inflightGrokProxyTabCreation = null

// One in-flight Grok write at a time (any session / Bridge control).
let activeGrokWebWrite = null

export function acquireGrokWebSessionLock(session, port) {
  const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : ''
  const sink = normalizeExecutionSink(port)

  if (activeGrokWebWrite) {
    try {
      sink.emit({
        error: 'Grok Web request already in progress',
        errorCode: 'ENGINE_BUSY',
        dispatched: false,
      })
    } catch {
      /* ignore */
    }
    return null
  }

  activeGrokWebWrite = {
    port,
    sessionId,
    startedAt: Date.now(),
  }

  return () => {
    if (activeGrokWebWrite?.port === port) {
      activeGrokWebWrite = null
    }
  }
}

async function discoverGrokProxyTab(tabsApi) {
  try {
    let tabs = await tabsApi.query({ url: 'https://grok.com/*' }).catch(() => [])
    if (!tabs.length) {
      const all = await tabsApi.query({}).catch(() => [])
      tabs = all || []
    }
    return tabs.find((tab) => tab?.id && isDedicatedGrokProxyTabUrl(tab.url)) || null
  } catch {
    return null
  }
}

function pinGrokTabNonDiscardable(tabId, tabsApi = Browser.tabs) {
  if (!Number.isInteger(tabId) || typeof tabsApi?.update !== 'function') return
  Promise.resolve()
    .then(() => tabsApi.update(tabId, { autoDiscardable: false }))
    .catch(() => {})
}

async function waitForGrokTabComplete(tabId, tabsApi = Browser.tabs, timeoutMs = 15_000) {
  const isBlankUrl = (url) => !url || url === 'about:blank'
  if (typeof tabsApi?.onUpdated?.addListener !== 'function' || typeof tabsApi?.get !== 'function') {
    return null
  }
  return new Promise((resolve) => {
    let settled = false
    let removed = false
    let timer = null

    const finish = async (fallbackTab = null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      tabsApi.onUpdated.removeListener(onUpdated)
      tabsApi.onRemoved?.removeListener?.(onRemoved)
      if (removed) {
        resolve(null)
        return
      }
      const latestTab = await tabsApi.get(tabId).catch(() => null)
      resolve(latestTab || fallbackTab)
    }

    const onUpdated = (updatedTabId, info, tab) => {
      if (updatedTabId !== tabId) return
      if (info?.status === 'complete') {
        const url = tab?.url || info?.url || ''
        if (!isBlankUrl(url)) void finish(tab || null)
      }
    }

    const onRemoved = (removedTabId) => {
      if (removedTabId !== tabId) return
      removed = true
      void finish()
    }

    timer = setTimeout(() => {
      void finish()
    }, timeoutMs)

    tabsApi.onUpdated.addListener(onUpdated)
    tabsApi.onRemoved?.addListener?.(onRemoved)

    tabsApi
      .get(tabId)
      .then((currentTab) => {
        if (currentTab?.status === 'complete' && !isBlankUrl(currentTab.url)) {
          void finish(currentTab)
        }
      })
      .catch(() => {
        removed = true
        void finish()
      })
  })
}

async function waitForGrokTabReloadComplete(tabId, tabsApi = Browser.tabs, timeoutMs = 15_000) {
  const isBlankUrl = (url) => !url || url === 'about:blank'
  if (typeof tabsApi?.reload !== 'function') return null
  if (typeof tabsApi?.onUpdated?.addListener !== 'function') {
    try {
      await tabsApi.reload(tabId)
    } catch {
      return null
    }
    const latestTab =
      typeof tabsApi?.get === 'function' ? await tabsApi.get(tabId).catch(() => null) : null
    return latestTab || { id: tabId, url: GROK_PROXY_URL, status: 'complete' }
  }
  return new Promise((resolve) => {
    let settled = false
    let removed = false
    let timer = null

    const finish = async (fallbackTab = null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      tabsApi.onUpdated.removeListener(onUpdated)
      tabsApi.onRemoved?.removeListener?.(onRemoved)
      if (removed) {
        resolve(null)
        return
      }
      const latestTab =
        typeof tabsApi?.get === 'function' ? await tabsApi.get(tabId).catch(() => null) : null
      resolve(latestTab || fallbackTab)
    }

    const onUpdated = (updatedTabId, info, tab) => {
      if (updatedTabId !== tabId) return
      if (info?.status === 'complete') {
        const url = tab?.url || info?.url || ''
        if (!isBlankUrl(url)) void finish(tab || null)
      }
    }

    const onRemoved = (removedTabId) => {
      if (removedTabId !== tabId) return
      removed = true
      void finish()
    }

    timer = setTimeout(() => {
      void finish()
    }, timeoutMs)

    tabsApi.onUpdated.addListener(onUpdated)
    tabsApi.onRemoved?.addListener?.(onRemoved)

    Promise.resolve()
      .then(() => tabsApi.reload(tabId))
      .catch(() => {
        removed = true
        void finish()
      })
  })
}

function hasActivePendingGrokProxyRequest() {
  for (const entry of pendingGrokProxyRequests.values()) {
    if (!entry.cancelled && !entry.settled) return true
  }
  return false
}

function isGrokProxyTabIdleForReload(tabId, { ownWriteLocked = false } = {}) {
  if ((activeGrokTabStreams.get(tabId) || 0) > 0) return false
  if (hasActivePendingGrokProxyRequest()) return false
  if (activeGrokWebWrite && !ownWriteLocked) return false
  return true
}

export function isGrokProxyReloadableAuthError(error) {
  if (!error) return false
  const code = String(error.code || error.errorCode || '').trim()
  if (code === 'BINDING_CHANGED') return false
  if (code === 'GROK_AUTH_RETRYABLE') return true
  if (error.status === 401 || error.status === 403) return true
  const msg = String(error.message || error.error || '')
  if (/\b429\b/.test(msg)) return false
  return /please login at https:\/\/grok\.com|\b401\b|\b403\b|unauth/i.test(msg)
}

export async function reloadDedicatedGrokProxyTab(
  tabId,
  { tabs, ownWriteLocked = false, cooldownMs = GROK_PROXY_AUTH_RELOAD_COOLDOWN_MS, inject } = {},
) {
  if (!Number.isInteger(tabId)) return null
  const existing = inflightGrokTabReloads.get(tabId)
  if (existing) return existing

  const tabsApi = tabs || Browser.tabs
  const injectFn = inject || injectContentScript

  const work = (async () => {
    let tab = null
    if (typeof tabsApi?.get === 'function') {
      tab = await tabsApi.get(tabId).catch(() => null)
      if (!tab?.id || !isDedicatedGrokProxyTabUrl(tab.url)) return null
    } else if (typeof tabsApi?.query === 'function') {
      const discovered = await discoverGrokProxyTab(tabsApi)
      if (!discovered?.id || discovered.id !== tabId) return null
      tab = discovered
    }
    if (!isGrokProxyTabIdleForReload(tabId, { ownWriteLocked })) return null
    const lastReloadAt = lastGrokTabAuthReloadAt.get(tabId) || 0
    if (cooldownMs > 0 && Date.now() - lastReloadAt < cooldownMs) return null
    if (cooldownMs > 0) lastGrokTabAuthReloadAt.set(tabId, Date.now())
    const reloaded = await waitForGrokTabReloadComplete(tabId, tabsApi)
    if (!reloaded?.id || (reloaded.url && !isDedicatedGrokProxyTabUrl(reloaded.url))) return null
    pinGrokTabNonDiscardable(reloaded.id, tabsApi)
    await injectFn(reloaded.id).catch(() => {})
    return reloaded
  })()

  inflightGrokTabReloads.set(tabId, work)
  try {
    return await work
  } finally {
    if (inflightGrokTabReloads.get(tabId) === work) {
      inflightGrokTabReloads.delete(tabId)
    }
  }
}

async function prepareLiveGrokProxyTab(tab, { tabs, ownWriteLocked = false, inject } = {}) {
  if (!tab?.id) return null
  const tabsApi = tabs || Browser.tabs
  pinGrokTabNonDiscardable(tab.id, tabsApi)
  if (tab.discarded === true) {
    const woke = await reloadDedicatedGrokProxyTab(tab.id, {
      tabs: tabsApi,
      ownWriteLocked,
      cooldownMs: 0,
      inject,
    })
    return woke || tab
  }
  return tab
}

/**
 * Ensure a dedicated grok.com proxy tab exists.
 * Injectable `{ tabs, createTab }` for tests — never open a real tab from unit tests.
 * Only call from provider `run` / Bridge write, never from probe.
 */
export async function ensureGrokProxyTab({
  tabs,
  createTab,
  ownWriteLocked = false,
  injectContentScript: injectImpl,
} = {}) {
  const tabsApi = tabs || Browser.tabs
  const create = createTab || ((opts) => tabsApi.create(opts))
  const inject = injectImpl || injectContentScript

  const discovered = await discoverGrokProxyTab(tabsApi)
  if (discovered?.id) {
    return (
      (await prepareLiveGrokProxyTab(discovered, {
        tabs: tabsApi,
        ownWriteLocked,
        inject,
      })) || discovered
    )
  }

  const useSharedCreation = !tabs && !createTab
  if (useSharedCreation && inflightGrokProxyTabCreation) {
    return inflightGrokProxyTabCreation
  }

  const work = (async () => {
    const created = await create({
      url: GROK_PROXY_URL,
      active: false,
    })
    if (!created?.id) return created
    pinGrokTabNonDiscardable(created.id, tabsApi)
    if (created.status !== 'complete') {
      const ready = await waitForGrokTabComplete(created.id, tabsApi)
      if (ready?.id && isDedicatedGrokProxyTabUrl(ready.url)) {
        pinGrokTabNonDiscardable(ready.id, tabsApi)
        await inject(ready.id).catch(() => {})
        return ready
      }
    } else if (isDedicatedGrokProxyTabUrl(created.url)) {
      await inject(created.id).catch(() => {})
    }
    return created
  })()

  if (!useSharedCreation) return work
  inflightGrokProxyTabCreation = work
  try {
    return await work
  } finally {
    if (inflightGrokProxyTabCreation === work) {
      inflightGrokProxyTabCreation = null
    }
  }
}

async function injectContentScript(tabId) {
  if (Browser.scripting?.executeScript) {
    await Browser.scripting.executeScript({
      target: { tabId },
      files: ['grok-proxy.js'],
    })
    return
  }
  if (Browser.tabs?.executeScript) {
    await Browser.tabs.executeScript(tabId, { file: 'grok-proxy.js' })
  }
}

function buildMissingGrokProxyScriptError({ dispatched } = {}) {
  const error = new Error(
    'Content script could not be loaded in the Grok tab. ' +
      'Please make sure ChatGPTBox has permission to access grok.com, ' +
      'then reload the tab and retry.',
  )
  if (dispatched === false) error.dispatched = false
  return error
}

function clearPendingGrokProxyRequest(requestId) {
  const entry = pendingGrokProxyRequests.get(requestId)
  if (entry?.timer) clearTimeout(entry.timer)
  pendingGrokProxyRequests.delete(requestId)
  return entry
}

export async function sendGrokProxyRequest(tabId, session, uiPort, deps = {}) {
  const requestId = crypto.randomUUID()
  const send = deps.sendMessage || ((id, message) => Browser.tabs.sendMessage(id, message))
  const inject = deps.injectContentScript || injectContentScript
  const timeoutMs = deps.connectTimeoutMs ?? GROK_PROXY_CONNECT_TIMEOUT_MS
  const retryDelayMs = deps.retryDelayMs ?? 150

  if (isUiPortStopRequested(uiPort)) return

  return new Promise((resolve, reject) => {
    const cancellation = createPendingProxyCancellation(uiPort)
    const entry = {
      tabId,
      uiPort,
      resolve,
      reject,
      timer: null,
      connected: false,
      cancellation,
      cancelled: false,
      sent: false,
      accepted: false,
      settled: false,
    }

    const settleResolve = () => {
      if (entry.settled) return
      entry.settled = true
      resolve()
    }

    const settleReject = (error) => {
      if (entry.settled) return
      entry.settled = true
      clearPendingGrokProxyRequest(requestId)
      cancellation.dispose()
      reject(error)
    }

    cancellation.onCancel(() => {
      entry.cancelled = true
      if (entry.timer) {
        clearTimeout(entry.timer)
        entry.timer = null
      }
      if (entry.settled) return
      if (!entry.sent) {
        clearPendingGrokProxyRequest(requestId)
        cancellation.dispose()
      } else {
        entry.uiPort = null
        const graceMs =
          Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : GROK_PROXY_CONNECT_TIMEOUT_MS
        entry.timer = setTimeout(() => {
          clearPendingGrokProxyRequest(requestId)
        }, graceMs)
      }
      settleResolve()
    })

    entry.timer = setTimeout(() => {
      const current = pendingGrokProxyRequests.get(requestId)
      if (!current || current.connected || current.cancelled || current.settled) return
      settleReject(
        new Error(
          'Grok proxy tab did not accept the request in time. It will not be submitted again automatically.',
        ),
      )
    }, timeoutMs)

    pendingGrokProxyRequests.set(requestId, entry)

    const doSend = () => {
      if (entry.cancelled || entry.settled || isUiPortStopRequested(uiPort))
        return Promise.resolve({ ok: true, accepted: true })
      entry.sent = true
      return send(tabId, {
        type: RuntimeMessage.GrokProxyRequest,
        data: { requestId, session },
      })
    }

    const injectAndRetry = async () => {
      entry.sent = false
      entry.accepted = false
      try {
        await inject(tabId)
        if (retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs))
        }
        if (entry.cancelled || entry.settled || entry.connected) return
        const retryResp = await doSend()
        if (retryResp?.accepted === true) {
          entry.accepted = true
        }
        if (
          !entry.cancelled &&
          !entry.settled &&
          !entry.connected &&
          (!deps.sendMessage || deps.requireAck === true) &&
          retryResp?.accepted !== true
        ) {
          settleReject(buildMissingGrokProxyScriptError({ dispatched: false }))
        }
      } catch (retryErr) {
        if (entry.cancelled || entry.settled || entry.connected) return
        const notDispatched =
          !entry.sent || /receiving end does not exist/i.test(retryErr?.message)
        settleReject(
          buildMissingGrokProxyScriptError({ dispatched: notDispatched ? false : undefined }),
        )
      }
    }

    const runInitialSend = () => {
      try {
        return Promise.resolve(doSend())
      } catch (err) {
        return Promise.reject(err)
      }
    }

    runInitialSend()
      .then(async (response) => {
        if (response?.accepted === true) {
          entry.accepted = true
        }
        if (entry.cancelled || entry.settled || entry.connected) return
        // With content-script.js (shell.mjs) present on <all_urls>, tabs.sendMessage
        // resolves to `undefined` when grok-proxy.js has not loaded or injected yet.
        if (response?.accepted !== true && (!deps.sendMessage || deps.requireAck === true)) {
          await injectAndRetry()
        }
      })
      .catch(async (firstErr) => {
        if (entry.cancelled || entry.settled || entry.connected) return
        if (/receiving end does not exist/i.test(firstErr?.message)) {
          await injectAndRetry()
          return
        }
        settleReject(firstErr)
      })
  })
}

/**
 * Send a Grok proxy control action through an existing proxy tab.
 * Injectable `{ tabs, createTab, sendMessage }` for tests — never open a real tab from unit tests.
 */
export async function sendGrokProxyControlRequest(
  tabId,
  action,
  payload,
  { sendMessage, injectContentScript: injectImpl, retryDelayMs = 150 } = {},
) {
  const send = sendMessage || ((id, message) => Browser.tabs.sendMessage(id, message))
  const inject = injectImpl || injectContentScript

  const doSend = async () => {
    const response = await send(tabId, {
      type: RuntimeMessage.GrokProxyControlRequest,
      data: { action, payload },
    })
    if (response === undefined) {
      const missingErr = new Error('No Grok proxy listener responded')
      missingErr.grokProxyMissingListener = true
      throw missingErr
    }
    if (!response?.ok) {
      const error = new Error(response?.error || 'Grok proxy control request failed')
      if (response?.errorCode) error.code = response.errorCode
      if (Number.isInteger(response?.status)) error.status = response.status
      if (response?.dispatched === false) error.dispatched = false
      throw error
    }
    return response.data
  }

  try {
    return await doSend()
  } catch (firstErr) {
    if (
      firstErr?.grokProxyMissingListener === true ||
      /receiving end does not exist/i.test(firstErr?.message)
    ) {
      try {
        await inject(tabId)
        if (retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs))
        }
      } catch {
        throw buildMissingGrokProxyScriptError({ dispatched: false })
      }
      try {
        return await doSend()
      } catch (retryErr) {
        if (
          retryErr?.grokProxyMissingListener === true ||
          /receiving end does not exist/i.test(retryErr?.message)
        ) {
          throw buildMissingGrokProxyScriptError({ dispatched: false })
        }
        throw retryErr
      }
    }
    throw firstErr
  }
}

/**
 * Bridge conversation controls: ensure proxy tab, then dispatch control action.
 * Allowed for Bridge conversation API only — never from probe.
 * Injectable deps for tests.
 */
const GROK_WEB_WRITE_CONTROL_ACTIONS = new Set([
  GrokProxyControlAction.CreateConversation,
  GrokProxyControlAction.SendConversationMessage,
])

function notDispatchedControlError(error) {
  return { dispatched: false, error: error?.message || String(error) }
}

export async function executeGrokWebControlRequest(action, payload = {}, deps = {}) {
  const needsLock = GROK_WEB_WRITE_CONTROL_ACTIONS.has(action)
  let release = () => {}
  if (needsLock) {
    const lockPort = {
      postMessage() {},
    }
    release = acquireGrokWebSessionLock({ sessionId: `grok-web-control:${action}` }, lockPort)
    if (release === null) {
      return notDispatchedControlError(new Error('Grok Web request already in progress'))
    }
  }
  try {
    const tab = await ensureGrokProxyTab({ ...deps, ownWriteLocked: needsLock })
    if (!tab?.id) {
      const error = new Error(
        'Grok proxy tab is unavailable. Open https://grok.com in this browser and sign in, then retry.',
      )
      if (needsLock) return notDispatchedControlError(error)
      throw error
    }
    const reloadTab = deps.reloadDedicatedGrokProxyTab || reloadDedicatedGrokProxyTab
    const tryReloadAndRetry = async () => {
      const reloaded = await reloadTab(tab.id, {
        tabs: deps.tabs,
        ownWriteLocked: needsLock,
        inject: deps.injectContentScript,
        ...(deps.reloadCooldownMs !== undefined ? { cooldownMs: deps.reloadCooldownMs } : {}),
      })
      if (!reloaded?.id) return null
      const retried = await sendGrokProxyControlRequest(reloaded.id, action, payload, deps)
      lastGrokTabAuthReloadAt.delete(reloaded.id)
      return retried
    }

    try {
      const result = await sendGrokProxyControlRequest(tab.id, action, payload, deps)
      if (needsLock && result?.dispatched === false && isGrokProxyReloadableAuthError(result)) {
        const retried = await tryReloadAndRetry()
        if (retried !== null) return retried
      } else {
        lastGrokTabAuthReloadAt.delete(tab.id)
      }
      return result
    } catch (error) {
      const canRetryReadOnly =
        GROK_PROXY_READONLY_CONTROL_ACTIONS.has(action) && isGrokProxyReloadableAuthError(error)
      const canRetryPreDispatchWrite =
        needsLock && error?.dispatched === false && isGrokProxyReloadableAuthError(error)
      if (canRetryReadOnly || canRetryPreDispatchWrite) {
        const retried = await tryReloadAndRetry()
        if (retried !== null) return retried
      }
      throw error
    }
  } catch (error) {
    if (needsLock && isGrokWebPrePostControlError(error)) {
      return notDispatchedControlError(error)
    }
    throw error
  } finally {
    release()
  }
}

export function handleGrokProxyResponsePort(port) {
  if (!port.name.startsWith('grok-proxy-response:')) return false
  const requestId = port.name.replace('grok-proxy-response:', '')
  const entry = pendingGrokProxyRequests.get(requestId)
  if (!entry) {
    port.disconnect()
    return true
  }
  if (entry.timer) clearTimeout(entry.timer)
  entry.connected = true
  pendingGrokProxyRequests.delete(requestId)
  entry.cancellation?.dispose()
  if (entry.cancelled) {
    try {
      port.postMessage({ stop: true })
    } catch {
      /* ignore */
    }
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
    return true
  }
  const { tabId, uiPort, resolve, reject } = entry
  const sink = normalizeExecutionSink(uiPort)
  let settled = entry.settled === true
  if (Number.isInteger(tabId)) {
    activeGrokTabStreams.set(tabId, (activeGrokTabStreams.get(tabId) || 0) + 1)
  }

  const unsubscribeCancel = sink.onCancel(() => {
    if (settled) return
    try {
      port.postMessage({ stop: true })
    } catch {
      /* ignore */
    }
  })

  let unsubscribeDisconnect = () => {}

  const settle = (callback, value) => {
    if (settled) return
    settled = true
    if (Number.isInteger(tabId)) {
      const nextCount = (activeGrokTabStreams.get(tabId) || 1) - 1
      if (nextCount <= 0) activeGrokTabStreams.delete(tabId)
      else activeGrokTabStreams.set(tabId, nextCount)
    }
    try {
      unsubscribeCancel()
      unsubscribeDisconnect()
    } catch {
      /* ignore */
    }
    callback(value)
  }

  port.onMessage.addListener((msg) => {
    if (settled) return
    if (!msg?.error && Number.isInteger(tabId)) {
      lastGrokTabAuthReloadAt.delete(tabId)
    }
    if (!sink.isClosed()) {
      try {
        sink.emit(msg)
      } catch {
        /* ignore */
      }
    }
    if (msg?.done || msg?.error) {
      settle(resolve)
      try {
        port.disconnect()
      } catch {
        /* ignore */
      }
    }
  })
  port.onDisconnect.addListener(() => {
    if (sink.isClosed()) {
      settle(resolve)
      return
    }
    settle(reject, new Error('Grok proxy tab disconnected before response completed'))
  })
  unsubscribeDisconnect = sink.onDisconnect(() => {
    sink.markClosed()
    try {
      port.postMessage({ stop: true })
    } catch {
      /* ignore */
    }
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
    settle(resolve)
  })
  return true
}
