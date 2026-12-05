// ChatGPT Web proxy service.
//
// Owns the dedicated chatgpt.com proxy-tab lifecycle, the per-session request
// serialization lock, the debug log, and the proxy request/control send paths.
// These were previously inline in background/index.mjs and reached from the
// chatgpt-web provider through reverse `ctx` callbacks; they are now plain
// exports so the provider depends on this module directly (forward dependency)
// instead of being injected from the background entry point.
//
// This module holds the ONLY references to the pending-request and active-
// session Maps. The background entry point wires its onConnect proxy-response
// handler through `handleProxyResponsePort` so that the request table stays in
// one place.

import Browser from 'webextension-polyfill'
import { t } from 'i18next'
import { CHATGPT_WEB_DEBUG_LOG_KEY } from '../config/limits.mjs'
import { defaultConfig, getUserConfig, setUserConfig } from '../config/storage.mjs'
import { normalizeExecutionSink } from '../engines/execution-sink.mjs'
import { refreshChatGptWebModelList } from '../services/model-lists.mjs'
import { createChatgptWebTurnRecovery } from '../services/clients/chatgpt-web/turn-recovery.mjs'
import {
  createPendingProxyCancellation,
  getChatGptAccessToken,
  isUiPortStopRequested,
} from '../services/wrappers.mjs'
import { getModelValue } from '../utils/model-name-convert.mjs'
import {
  CHATGPT_PROXY_QUERY_PARAM,
  CHATGPT_PROXY_QUERY_VALUE,
  isDedicatedChatgptProxyTabUrl,
} from '../utils/chatgpt-proxy-tab.mjs'
import {
  getChatgptWebConversation,
  listChatgptWebConversations,
  refreshChatgptWebConversation,
  stopChatgptWebConversationCacheSync,
  unlockChatgptWebConversationSync,
} from '../services/clients/chatgpt-web/conversation-api.mjs'
import {
  clearChatgptWebHydrateFailures,
  reconcileChatgptWebHydrateState,
  resetChatgptWebHydrateCircuit,
  retryChatgptWebHydrateFailure,
  runChatgptWebConversationHydrate,
  stopChatgptWebConversationHydrate,
} from '../services/clients/chatgpt-web/conversation-hydrate.mjs'
import { updateChatgptWebConversationTurnIndex } from '../services/clients/chatgpt-web/conversation-cache.mjs'
import { ChatgptProxyControlAction, RuntimeMessage } from '../protocol/messages.mjs'

const CHATGPT_WEB_DEBUG_LOG_LIMIT = 80

// requestId -> { uiPort, resolve, reject }. Owned here so the onConnect
// proxy-response handler and sendChatgptProxyRequest share one table.
const pendingChatgptProxyRequests = new Map()

// sessionId -> { port, question, startedAt }. Owned here so the lock is
// acquired/released through a single map regardless of caller.
const activeChatgptWebSessionRequests = new Map()

// --- debug log -------------------------------------------------------------

export async function appendChatgptWebDebugLog(config, stage, payload = {}) {
  if (config?.debugChatgptWebRequests !== true) return
  const entry = {
    at: new Date().toISOString(),
    stage,
    payload,
  }
  console.debug('[chatgpt-web-debug]', entry)
  try {
    const data = await Browser.storage.local.get({ [CHATGPT_WEB_DEBUG_LOG_KEY]: [] })
    const current = Array.isArray(data[CHATGPT_WEB_DEBUG_LOG_KEY])
      ? data[CHATGPT_WEB_DEBUG_LOG_KEY]
      : []
    const next = [...current, entry].slice(-CHATGPT_WEB_DEBUG_LOG_LIMIT)
    await Browser.storage.local.set({ [CHATGPT_WEB_DEBUG_LOG_KEY]: next })
  } catch (error) {
    console.debug('Failed to persist chatgpt web debug log', error)
  }
}

// --- session lock ----------------------------------------------------------

function sameUiPort(a, b) {
  const id = (port) => port?.raw?.__uiPort || port?.raw || port?.__uiPort || port
  return id(a) === id(b)
}

export function acquireChatgptWebSessionLock(session, port, config) {
  const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : ''
  if (!sessionId) return () => {}

  const existing = activeChatgptWebSessionRequests.get(sessionId)
  if (existing) {
    void appendChatgptWebDebugLog(config, 'chatgpt-web-duplicate-blocked', {
      sessionId,
      model: getModelValue(session) || null,
      samePort: sameUiPort(existing.port, port),
      sameQuestion: existing.question === session?.question,
      activeForMs: Date.now() - existing.startedAt,
    })
    if (sameUiPort(existing.port, port) && existing.question === session?.question) {
      return null
    }
    throw new Error('A ChatGPT Web request is already in progress for this session.')
  }

  activeChatgptWebSessionRequests.set(sessionId, {
    port,
    question: session?.question || null,
    startedAt: Date.now(),
  })

  return () => {
    const current = activeChatgptWebSessionRequests.get(sessionId)
    if (sameUiPort(current?.port, port)) {
      activeChatgptWebSessionRequests.delete(sessionId)
    }
  }
}

export function hasActiveChatgptWebSessionRequests() {
  return activeChatgptWebSessionRequests.size > 0
}

// --- proxy tab discovery / lifecycle --------------------------------------

async function discoverChatgptTab() {
  try {
    let tabs = await Browser.tabs.query({ url: 'https://chatgpt.com/*' }).catch(() => [])
    if (!tabs.length) {
      const all = await Browser.tabs.query({})
      tabs = all
    }
    tabs = tabs.filter((tab) => isDedicatedChatgptProxyTabUrl(tab.url))
    const candidate = tabs.find((tab) => tab.id && isDedicatedChatgptProxyTabUrl(tab.url))
    return candidate || null
  } catch {
    return null
  }
}

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false
    let timer = null

    const finish = async () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      Browser.tabs.onUpdated.removeListener(onUpdated)
      Browser.tabs.onRemoved.removeListener(onRemoved)
      const latestTab = await Browser.tabs.get(tabId).catch(() => null)
      resolve(latestTab)
    }

    const onUpdated = (updatedTabId, info) => {
      if (updatedTabId !== tabId) return
      if (info.status === 'complete') void finish()
    }

    const onRemoved = (removedTabId) => {
      if (removedTabId !== tabId) return
      void finish()
    }

    timer = setTimeout(() => {
      void finish()
    }, timeoutMs)

    Browser.tabs.onUpdated.addListener(onUpdated)
    Browser.tabs.onRemoved.addListener(onRemoved)

    // Resolve immediately if the tab was already complete before listeners attached.
    Browser.tabs
      .get(tabId)
      .then((currentTab) => {
        if (currentTab?.status === 'complete') void finish()
      })
      .catch(() => {
        void finish()
      })
  })
}

export async function ensureChatgptProxyTab() {
  const discovered = await discoverChatgptTab()
  if (discovered?.id) {
    await setUserConfig({ chatgptTabId: discovered.id })
    return discovered
  }

  const createdTab = await Browser.tabs.create({
    url: `https://chatgpt.com/?${CHATGPT_PROXY_QUERY_PARAM}=${CHATGPT_PROXY_QUERY_VALUE}`,
    active: false,
  })
  const readyTab = await waitForTabComplete(createdTab.id)
  if (readyTab?.id && isDedicatedChatgptProxyTabUrl(readyTab.url)) {
    await setUserConfig({ chatgptTabId: readyTab.id })
    return readyTab
  }
  return readyTab || createdTab || null
}

async function ensureChatgptProxyTabForControlRequest() {
  const config = await getUserConfig()

  if (config.chatgptTabId) {
    const tab = await Browser.tabs.get(config.chatgptTabId).catch(() => null)
    if (tab && isDedicatedChatgptProxyTabUrl(tab.url)) return tab
    await setUserConfig({ chatgptTabId: 0 })
  }

  return await ensureChatgptProxyTab()
}

// --- content-script injection ---------------------------------------------

async function injectContentScript(tabId) {
  if (Browser.scripting?.executeScript) {
    await Browser.scripting.executeScript({
      target: { tabId },
      files: ['chatgpt-proxy.js'],
    })
    return
  }
  if (Browser.tabs?.executeScript) {
    await Browser.tabs.executeScript(tabId, { file: 'chatgpt-proxy.js' })
  }
}

// --- proxy request / control send -----------------------------------------

export async function sendChatgptProxyRequest(tabId, session, uiPort, deps = {}) {
  const requestId = crypto.randomUUID()
  const send = deps.sendMessage || ((id, message) => Browser.tabs.sendMessage(id, message))

  if (isUiPortStopRequested(uiPort)) return

  return new Promise((resolve, reject) => {
    const cancellation = createPendingProxyCancellation(uiPort)
    const entry = {
      uiPort,
      resolve,
      reject,
      cancellation,
      cancelled: false,
      sent: false,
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
      pendingChatgptProxyRequests.delete(requestId)
      cancellation.dispose()
      reject(error)
    }

    cancellation.onCancel(() => {
      entry.cancelled = true
      if (entry.settled) return
      if (!entry.sent) {
        pendingChatgptProxyRequests.delete(requestId)
        cancellation.dispose()
      }
      settleResolve()
    })

    pendingChatgptProxyRequests.set(requestId, entry)

    const doSend = () => {
      if (entry.cancelled || entry.settled || isUiPortStopRequested(uiPort))
        return Promise.resolve()
      entry.sent = true
      return send(tabId, {
        type: RuntimeMessage.ChatgptProxyRequest,
        data: { session, requestId },
      })
    }

    doSend().catch(async (firstErr) => {
      if (entry.cancelled || entry.settled) return
      if (/receiving end does not exist/i.test(firstErr?.message)) {
        console.debug('[background] Content script not found, injecting into tab', tabId)
        try {
          await injectContentScript(tabId)
          await new Promise((r) => setTimeout(r, 500))
          if (entry.cancelled || entry.settled) return
        } catch (retryErr) {
          console.debug('[background] Retry after injection failed:', retryErr?.message)
          const failure = new Error(
            'Content script could not be loaded in the ChatGPT tab. ' +
              'Please make sure ChatGPTBox has permission to access chatgpt.com ' +
              '(check the extensions icon or extension settings), then reload the tab and retry.',
          )
          failure.chatgptWebNotDispatched = true
          settleReject(failure)
          return
        }
        try {
          await doSend()
        } catch (error) {
          settleReject(error)
        }
        return
      }
      settleReject(firstErr)
    })
  })
}

async function sendChatgptProxyControlRequest(tabId, action, payload) {
  const doSend = async () => {
    const response = await Browser.tabs.sendMessage(tabId, {
      type: RuntimeMessage.ChatgptProxyControlRequest,
      data: { action, payload },
    })
    if (!response?.ok) {
      throw new Error(response?.error || 'ChatGPT proxy control request failed')
    }
    return response.data
  }

  try {
    return await doSend()
  } catch (firstErr) {
    if (/receiving end does not exist/i.test(firstErr?.message)) {
      console.debug(
        '[background] Content script not found for control request, injecting into tab',
        tabId,
      )
      try {
        await injectContentScript(tabId)
      } catch (retryErr) {
        throw new Error(
          'Content script could not be loaded in the ChatGPT tab. ' +
            'Please make sure ChatGPTBox has permission to access chatgpt.com ' +
            '(check the extensions icon or extension settings), then reload the tab and retry.',
        )
      }
      await new Promise((r) => setTimeout(r, 500))
      // Once injection succeeds, preserve the control request's real error.
      // Upload/processing failures do not indicate missing site permissions.
      return await doSend()
    }
    throw firstErr
  }
}

export async function executeChatgptWebControlRequestViaProxy(action, payload) {
  const tab = await ensureChatgptProxyTabForControlRequest()
  if (!tab?.id) {
    throw new Error(
      t('Please login at https://chatgpt.com first') +
        '\n\n' +
        t(
          'ChatGPT Web requests in this extension are sent through a dedicated background chatgpt.com proxy tab so they work reliably in Brave and similar browsers.',
        ),
    )
  }

  return await sendChatgptProxyControlRequest(tab.id, action, payload)
}

// --- fallback wrappers (direct call -> proxy fallback) --------------------

export function shouldFallbackToChatgptProxy(error) {
  const message = error?.message || String(error || '')
  return /failed to fetch/i.test(message) || /networkerror/i.test(message)
}

export async function getChatgptWebConversationWithFallback(payload = {}) {
  try {
    const conversation = await getChatgptWebConversation(payload)
    // A cached snapshot can absorb a failed background fetch. Forced refreshes
    // still need the same proxy fallback as an uncached network failure.
    if (!payload.forceRefresh || !shouldFallbackToChatgptProxy(conversation?.cache?.refreshError))
      return conversation
  } catch (error) {
    if (!shouldFallbackToChatgptProxy(error)) throw error
  }
  return await executeChatgptWebControlRequestViaProxy(
    ChatgptProxyControlAction.GetConversation,
    payload,
  )
}

export const recoverChatgptWebTurnStatus = createChatgptWebTurnRecovery({
  readConversation: getChatgptWebConversationWithFallback,
  onCompleted: (ids) => updateChatgptWebConversationTurnIndex({ ...ids, status: 'completed' }),
})

export async function syncChatgptWebConversationCacheWithFallback(payload = {}) {
  return await executeChatgptWebControlRequestViaProxy(
    ChatgptProxyControlAction.SyncConversations,
    payload,
  )
}

export async function stopChatgptWebConversationCacheSyncWithFallback() {
  return await stopChatgptWebConversationCacheSync()
}

export async function unlockChatgptWebConversationSyncWithFallback() {
  return await unlockChatgptWebConversationSync()
}

export async function runChatgptWebConversationHydrateWithFallback(payload = {}) {
  return await runChatgptWebConversationHydrate(payload)
}

export async function stopChatgptWebConversationHydrateWithFallback() {
  return await stopChatgptWebConversationHydrate()
}

export async function retryChatgptWebHydrateFailureWithFallback(payload = {}) {
  return await retryChatgptWebHydrateFailure(payload?.conversationId)
}

export async function clearChatgptWebHydrateFailuresWithFallback() {
  return await clearChatgptWebHydrateFailures()
}

export async function resetChatgptWebHydrateCircuitWithFallback() {
  return await resetChatgptWebHydrateCircuit()
}

export async function reconcileChatgptWebHydrateStateWithFallback() {
  return await reconcileChatgptWebHydrateState()
}

// --- list/get/refresh with proxy fallback (used by message router) --------

export async function listChatgptWebConversationsWithFallback(payload = {}) {
  if (payload?.forceSync === true) {
    await syncChatgptWebConversationCacheWithFallback({
      includeArchived: payload?.isArchived === true || payload?.isArchived === 'true',
      mode: 'full',
      automatic: false,
      reason: 'list_force_sync',
    })
    return await listChatgptWebConversations({ ...payload, forceSync: false })
  }
  try {
    return await listChatgptWebConversations(payload)
  } catch (error) {
    if (!shouldFallbackToChatgptProxy(error)) throw error
    return await executeChatgptWebControlRequestViaProxy(
      ChatgptProxyControlAction.ListConversations,
      payload,
    )
  }
}

export async function refreshChatgptWebConversationWithFallback(payload = {}) {
  try {
    return await refreshChatgptWebConversation(payload)
  } catch (error) {
    if (!shouldFallbackToChatgptProxy(error)) throw error
    return await executeChatgptWebControlRequestViaProxy(
      ChatgptProxyControlAction.RefreshConversation,
      payload,
    )
  }
}

export async function listChatgptWebModelsWithFallback() {
  const accessToken = await getChatGptAccessToken()
  try {
    return await refreshChatGptWebModelList({ accessToken })
  } catch (error) {
    if (!shouldFallbackToChatgptProxy(error)) throw error
    return await executeChatgptWebControlRequestViaProxy(ChatgptProxyControlAction.ListModels, {})
  }
}

// --- conversation create / send (drive the provider runtime) --------------

export async function uploadChatgptWebImagesViaProxy(payload) {
  return executeChatgptWebControlRequestViaProxy(ChatgptProxyControlAction.UploadImages, payload)
}

export async function listChatgptWebProjectsViaProxy(payload) {
  return executeChatgptWebControlRequestViaProxy(ChatgptProxyControlAction.ListProjects, payload)
}

// --- onConnect proxy-response port (forwarded from background entry) -------
// Content scripts on chatgpt.com open a port back to the service worker while
// processing CHATGPT_PROXY_REQUEST messages. The background entry calls this
// from its onConnect listener; the pending-request table lives here so both
// sendChatgptProxyRequest and this handler reference the same Map.
export function handleProxyResponsePort(port) {
  if (!port.name.startsWith('chatgpt-proxy-response:')) return false
  const requestId = port.name.replace('chatgpt-proxy-response:', '')
  const entry = pendingChatgptProxyRequests.get(requestId)
  if (!entry) {
    port.disconnect()
    return true
  }
  pendingChatgptProxyRequests.delete(requestId)
  entry.cancellation?.dispose()
  if (entry.cancelled) {
    try {
      port.postMessage({ stop: true })
    } catch (e) {
      console.debug('[background] Failed to forward stop to proxy tab:', e?.message)
    }
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
    return true
  }
  const { uiPort, resolve, reject } = entry
  const sink = normalizeExecutionSink(uiPort)
  let settled = entry.settled === true

  // The abort controller for this request lives in the ChatGPT tab, on this
  // port. Relay cancellation so the proxy route is cancellable.
  const unsubscribeCancel = sink.onCancel(() => {
    if (settled) return
    try {
      port.postMessage({ stop: true })
    } catch (e) {
      console.debug('[background] Failed to forward stop to proxy tab:', e?.message)
    }
  })

  let unsubscribeDisconnect = () => {}

  const settle = (callback, value) => {
    if (settled) return
    settled = true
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
    if (!sink.isClosed()) {
      try {
        sink.emit(msg)
      } catch (e) {
        console.debug('[background] Failed to forward proxy response:', e?.message)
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
    settle(reject, new Error('ChatGPT proxy tab disconnected before response completed'))
  })
  unsubscribeDisconnect = sink.onDisconnect(() => {
    sink.markClosed()
    settle(resolve)
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
  })
  return true
}

export async function runChatgptWebTransport({ session, channel, port, config }) {
  const sink = channel || port
  const releaseChatgptWebSessionLock = acquireChatgptWebSessionLock(session, sink, config)
  if (releaseChatgptWebSessionLock === null) return
  let forwarded = false
  try {
    let tabId
    let proxyTab
    if (config.chatgptTabId) {
      const tab = await Browser.tabs.get(config.chatgptTabId).catch(() => {})
      if (tab && isDedicatedChatgptProxyTabUrl(tab.url)) {
        tabId = tab.id
        proxyTab = tab
      } else {
        await setUserConfig({ chatgptTabId: 0 })
      }
    }

    if (!tabId) {
      const ensured = await ensureChatgptProxyTab()
      if (ensured?.id) {
        tabId = ensured.id
        proxyTab = ensured
      }
    }

    if (tabId) {
      void appendChatgptWebDebugLog(config, 'chatgpt-web-proxy-forced', {
        tabId,
        tabUrl: proxyTab?.url || null,
        route: 'chatgpt-web',
        model: session.chatgptWebModelSlugOverride || getModelValue(session) || null,
        selectedModel: getModelValue(session) || null,
        endpointUrl: config.customChatGptWebApiUrl || defaultConfig.customChatGptWebApiUrl,
      })
      forwarded = true
      await sendChatgptProxyRequest(tabId, session, sink)
      return
    }

    throw new Error(
      t('Please login at https://chatgpt.com first') +
        '\n\n' +
        t(
          'ChatGPT Web requests in this extension are sent through a dedicated background chatgpt.com proxy tab so they work reliably in Brave and similar browsers.',
        ),
    )
  } catch (error) {
    if (!forwarded) error.chatgptWebNotDispatched = true
    throw error
  } finally {
    releaseChatgptWebSessionLock()
  }
}

// Re-exported for diagnostics: summarizeApiMode lives in the background entry
// but appendChatgptWebDebugLog is the chatgpt-web-specific log sink used by
// both the proxy service and the provider router.
