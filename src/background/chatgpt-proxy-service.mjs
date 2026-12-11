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
import { defaultConfig, getUserConfig, setAccessToken, setUserConfig } from '../config/storage.mjs'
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
  isChatgptAccessTokenExpired,
  isChatgptAuthExpiredError,
} from '../utils/chatgpt-auth-token.mjs'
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
const CHATGPT_PROXY_CONNECT_TIMEOUT_MS = 15000
const CHATGPT_PROXY_AUTH_RELOAD_COOLDOWN_MS = 15000

const READONLY_CHATGPT_PROXY_CONTROL_ACTIONS = new Set([
  ChatgptProxyControlAction.ListProjects,
  ChatgptProxyControlAction.ListConversations,
  ChatgptProxyControlAction.GetConversation,
  ChatgptProxyControlAction.RefreshConversation,
  ChatgptProxyControlAction.SyncConversations,
  ChatgptProxyControlAction.ListModels,
])

// requestId -> { uiPort, resolve, reject, timer, connected, tabId, ... }. Owned here
// so the onConnect proxy-response handler and sendChatgptProxyRequest share one table.
const pendingChatgptProxyRequests = new Map()
const activeProxyTabStreams = new Map()
const inflightProxyInjections = new Map()
const inflightProxyTabReloads = new Map()
const lastProxyTabAuthReloadAt = new Map()
let inflightProxyTabCreation = null
let boundProxyWatcherTarget = null
let accessTokenSyncGeneration = 0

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
  const isBlankUrl = (url) => !url || url === 'about:blank'
  return new Promise((resolve) => {
    let settled = false
    let removed = false
    let timer = null

    const finish = async () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      Browser.tabs.onUpdated.removeListener(onUpdated)
      Browser.tabs.onRemoved.removeListener(onRemoved)
      if (removed) {
        resolve(null)
        return
      }
      const latestTab = await Browser.tabs.get(tabId).catch(() => null)
      resolve(latestTab)
    }

    const onUpdated = (updatedTabId, info, tab) => {
      if (updatedTabId !== tabId) return
      if (info.status === 'complete') {
        const url = tab?.url || info.url || ''
        if (!isBlankUrl(url)) void finish()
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

    Browser.tabs.onUpdated.addListener(onUpdated)
    Browser.tabs.onRemoved.addListener(onRemoved)

    // Resolve immediately if the tab was already complete on a real URL before listeners attached.
    Browser.tabs
      .get(tabId)
      .then((currentTab) => {
        if (currentTab?.status === 'complete' && !isBlankUrl(currentTab.url)) void finish()
      })
      .catch(() => {
        removed = true
        void finish()
      })
  })
}

async function waitForTabReloadComplete(tabId, timeoutMs = 15000) {
  const isBlankUrl = (url) => !url || url === 'about:blank'
  if (
    typeof Browser.tabs?.reload !== 'function' ||
    typeof Browser.tabs?.onUpdated?.addListener !== 'function'
  ) {
    return null
  }
  return new Promise((resolve) => {
    let settled = false
    let removed = false
    let timer = null

    const finish = async () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      Browser.tabs.onUpdated.removeListener(onUpdated)
      Browser.tabs.onRemoved?.removeListener?.(onRemoved)
      if (removed) {
        resolve(null)
        return
      }
      const latestTab = await Browser.tabs.get(tabId).catch(() => null)
      resolve(latestTab)
    }

    const onUpdated = (updatedTabId, info, tab) => {
      if (updatedTabId !== tabId) return
      if (info?.status === 'complete') {
        const url = tab?.url || info?.url || ''
        if (!isBlankUrl(url)) void finish()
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

    Browser.tabs.onUpdated.addListener(onUpdated)
    Browser.tabs.onRemoved?.addListener?.(onRemoved)

    Promise.resolve()
      .then(() => Browser.tabs.reload(tabId))
      .catch(() => {
        removed = true
        void finish()
      })
  })
}

function hasActivePendingChatgptProxyRequest() {
  for (const entry of pendingChatgptProxyRequests.values()) {
    if (!entry.cancelled && !entry.settled) return true
  }
  return false
}

function isProxyTabIdleForReload(tabId, { ownSessionLocked = false } = {}) {
  const activeStreams = activeProxyTabStreams.get(tabId) || 0
  if (activeStreams > 0) return false
  if (hasActivePendingChatgptProxyRequest()) return false
  const allowedSessionLocks = ownSessionLocked ? 1 : 0
  if (activeChatgptWebSessionRequests.size > allowedSessionLocks) return false
  return true
}

const CHATGPT_PROXY_RELOADABLE_INTEGRITY_CODES = new Set([
  'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
  'CHATGPT_WEB_INTEGRITY_FAILED',
  'CHATGPT_WEB_INTEGRITY_UNAVAILABLE',
])

function isChatgptProxyReloadablePreDispatchError(error) {
  if (!error) return false
  if (isChatgptAuthExpiredError(error)) return true
  const code = String(error.code || error.errorCode || '').trim()
  return CHATGPT_PROXY_RELOADABLE_INTEGRITY_CODES.has(code)
}

function pinTabNonDiscardable(tabId) {
  if (!Number.isInteger(tabId) || typeof Browser.tabs?.update !== 'function') return
  Promise.resolve()
    .then(() => Browser.tabs.update(tabId, { autoDiscardable: false }))
    .catch(() => {})
}

export async function reloadDedicatedChatgptProxyTab(
  tabId,
  {
    ownSessionLocked = false,
    cooldownMs = CHATGPT_PROXY_AUTH_RELOAD_COOLDOWN_MS,
    clearToken = true,
  } = {},
) {
  if (!Number.isInteger(tabId)) return null
  const existing = inflightProxyTabReloads.get(tabId)
  if (existing) return existing

  const work = (async () => {
    const tab = await Browser.tabs?.get?.(tabId).catch(() => null)
    if (!tab?.id || !isDedicatedChatgptProxyTabUrl(tab.url)) return null
    if (!isProxyTabIdleForReload(tabId, { ownSessionLocked })) return null
    const lastReloadAt = lastProxyTabAuthReloadAt.get(tabId) || 0
    if (cooldownMs > 0 && Date.now() - lastReloadAt < cooldownMs) return null
    if (cooldownMs > 0) lastProxyTabAuthReloadAt.set(tabId, Date.now())
    if (clearToken) await setAccessToken('').catch(() => {})
    const reloaded = await waitForTabReloadComplete(tabId)
    if (!reloaded?.id || !isDedicatedChatgptProxyTabUrl(reloaded.url)) return null
    pinTabNonDiscardable(reloaded.id)
    await injectContentScript(reloaded.id).catch(() => {})
    return reloaded
  })()

  inflightProxyTabReloads.set(tabId, work)
  try {
    return await work
  } finally {
    if (inflightProxyTabReloads.get(tabId) === work) {
      inflightProxyTabReloads.delete(tabId)
    }
  }
}

async function prepareLiveProxyTab(tab, { ownSessionLocked = false } = {}) {
  if (!tab?.id) return null
  pinTabNonDiscardable(tab.id)
  if (tab.discarded === true) {
    const woke = await reloadDedicatedChatgptProxyTab(tab.id, {
      ownSessionLocked,
      cooldownMs: 0,
      clearToken: false,
    })
    return woke || tab
  }
  return tab
}

function isOrdinaryChatgptAuthSyncUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'chatgpt.com') return false
    if (isDedicatedChatgptProxyTabUrl(rawUrl)) return false
    if (parsed.pathname.startsWith('/auth/')) return false
    return true
  } catch {
    return false
  }
}

async function syncChatgptAccessTokenFromBackgroundSession() {
  if (typeof fetch !== 'function') return false
  const generation = ++accessTokenSyncGeneration
  try {
    const resp = await fetch('https://chatgpt.com/api/auth/session', {
      credentials: 'include',
    })
    if (!resp?.ok || generation !== accessTokenSyncGeneration) return false
    const data = await resp.json().catch(() => ({}))
    if (generation !== accessTokenSyncGeneration) return false
    if (typeof data?.accessToken === 'string' && data.accessToken) {
      const latestConfig = await getUserConfig().catch(() => defaultConfig)
      if (generation !== accessTokenSyncGeneration) return false
      if (data.accessToken !== (latestConfig.accessToken || '')) {
        await setAccessToken(data.accessToken)
        return true
      }
    }
  } catch {
    // Best-effort only; proxy tab handles Cloudflare-gated session fetches.
  }
  return false
}

export async function ensureChatgptProxyTab({ ownSessionLocked = false } = {}) {
  const discovered = await discoverChatgptTab()
  if (discovered?.id) {
    const live = (await prepareLiveProxyTab(discovered, { ownSessionLocked })) || discovered
    const config = await getUserConfig().catch(() => defaultConfig)
    if (config.chatgptTabId !== live.id) {
      await setUserConfig({ chatgptTabId: live.id })
    }
    return live
  }

  if (inflightProxyTabCreation) return inflightProxyTabCreation

  inflightProxyTabCreation = (async () => {
    const createdTab = await Browser.tabs.create({
      url: `https://chatgpt.com/?${CHATGPT_PROXY_QUERY_PARAM}=${CHATGPT_PROXY_QUERY_VALUE}`,
      active: false,
    })
    pinTabNonDiscardable(createdTab?.id)
    const readyTab = await waitForTabComplete(createdTab.id)
    if (readyTab?.id && isDedicatedChatgptProxyTabUrl(readyTab.url)) {
      pinTabNonDiscardable(readyTab.id)
      const config = await getUserConfig().catch(() => defaultConfig)
      if (config.chatgptTabId !== readyTab.id) {
        await setUserConfig({ chatgptTabId: readyTab.id })
      }
      await injectContentScript(readyTab.id).catch(() => {})
      return readyTab
    }
    if (!readyTab && createdTab?.id) {
      const liveTab = await Browser.tabs.get(createdTab.id).catch(() => null)
      if (liveTab?.id && isDedicatedChatgptProxyTabUrl(liveTab.url)) return liveTab
    }
    return null
  })()

  try {
    return await inflightProxyTabCreation
  } finally {
    inflightProxyTabCreation = null
  }
}

// Inject chatgpt-proxy.js only into dedicated ?chatgptbox_proxy=1 tabs when
// they load or reload, keeping ordinary chatgpt.com browsing tabs free of the
// ~1 MB proxy bundle and extra /api/auth/session traffic.
// For ordinary chatgpt.com tabs, only refresh the cached accessToken via a
// lightweight background fetch when no token is cached yet or on explicit
// jump-back login redirects.
export function registerChatgptProxyTabWatcher() {
  const onUpdated = Browser.tabs?.onUpdated
  if (typeof onUpdated?.addListener !== 'function') return
  if (boundProxyWatcherTarget === onUpdated) return
  boundProxyWatcherTarget = onUpdated
  onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo?.status !== 'complete') return
    if (isDedicatedChatgptProxyTabUrl(tab?.url)) {
      void (async () => {
        const config = await getUserConfig().catch(() => defaultConfig)
        if (config.chatgptWebEnabled === false) return
        let keepExistingTab = false
        if (config.chatgptTabId && config.chatgptTabId !== tabId) {
          const existingTab = await Browser.tabs.get(config.chatgptTabId).catch(() => null)
          keepExistingTab = Boolean(
            existingTab?.id && isDedicatedChatgptProxyTabUrl(existingTab.url),
          )
        }
        if (!keepExistingTab && config.chatgptTabId !== tabId) {
          await setUserConfig({ chatgptTabId: tabId }).catch(() => {})
        }
        pinTabNonDiscardable(tabId)
        await injectContentScript(tabId).catch(() => {})
      })()
      return
    }
    if (isOrdinaryChatgptAuthSyncUrl(tab?.url)) {
      void (async () => {
        const config = await getUserConfig().catch(() => defaultConfig)
        if (config.chatgptWebEnabled === false) return
        let isJumpBack = false
        try {
          isJumpBack = new URL(tab.url).searchParams.has('chatgptbox_notification')
        } catch {
          isJumpBack = false
        }
        if (config.accessToken && !isChatgptAccessTokenExpired(config.accessToken) && !isJumpBack)
          return
        const synced = await syncChatgptAccessTokenFromBackgroundSession()
        if (!synced && isJumpBack && !config.accessToken) {
          // On Cloudflare-gated browsers (e.g. Brave), explicit jump-back login
          // falls back to the dedicated proxy tab so the browser session can refresh the token.
          void ensureChatgptProxyTab().catch(() => {})
        }
      })()
    }
  })
}

async function ensureChatgptProxyTabForControlRequest() {
  const config = await getUserConfig()

  if (config.chatgptTabId) {
    const tab = await Browser.tabs.get(config.chatgptTabId).catch(() => null)
    if (tab && isDedicatedChatgptProxyTabUrl(tab.url)) {
      return (await prepareLiveProxyTab(tab)) || tab
    }
    await setUserConfig({ chatgptTabId: 0 })
  }

  return await ensureChatgptProxyTab()
}

// --- content-script injection ---------------------------------------------

async function injectContentScript(tabId) {
  const existing = inflightProxyInjections.get(tabId)
  if (existing) return existing

  const work = (async () => {
    // Re-check the live tab URL right before injecting so a tab that navigated
    // away from ?chatgptbox_proxy=1 never receives the proxy bundle.
    if (typeof Browser.tabs?.get === 'function') {
      const latestTab = await Browser.tabs.get(tabId).catch(() => null)
      if (latestTab?.url && !isDedicatedChatgptProxyTabUrl(latestTab.url)) {
        throw new Error('Target tab is no longer a dedicated ChatGPT proxy tab')
      }
    }
    const isMv2 = Browser.runtime?.getManifest?.()?.manifest_version === 2
    if (!isMv2 && Browser.scripting?.executeScript) {
      try {
        await Browser.scripting.executeScript({
          target: { tabId },
          files: ['chatgpt-proxy.js'],
        })
        return
      } catch (error) {
        if (!Browser.tabs?.executeScript) throw error
      }
    }
    if (Browser.tabs?.executeScript) {
      await Browser.tabs.executeScript(tabId, { file: 'chatgpt-proxy.js' })
    }
  })()

  inflightProxyInjections.set(tabId, work)
  try {
    return await work
  } finally {
    if (inflightProxyInjections.get(tabId) === work) {
      inflightProxyInjections.delete(tabId)
    }
  }
}

function clearPendingChatgptProxyRequest(requestId) {
  const entry = pendingChatgptProxyRequests.get(requestId)
  if (entry?.timer) clearTimeout(entry.timer)
  pendingChatgptProxyRequests.delete(requestId)
  return entry
}

function buildMissingProxyScriptError() {
  const failure = new Error(
    'Content script could not be loaded in the ChatGPT tab. ' +
      'Please make sure ChatGPTBox has permission to access chatgpt.com ' +
      '(check the extensions icon or extension settings), then reload the tab and retry.',
  )
  failure.chatgptWebNotDispatched = true
  return failure
}

function isPreDeliveryTabSendError(error) {
  const message = error?.message || String(error || '')
  return /no tab with id|tab was closed|could not establish connection|receiving end does not exist|frame .* was removed/i.test(
    message,
  )
}

// --- proxy request / control send -----------------------------------------

export async function sendChatgptProxyRequest(tabId, session, uiPort, deps = {}) {
  const requestId = crypto.randomUUID()
  const send = deps.sendMessage || ((id, message) => Browser.tabs.sendMessage(id, message))
  const timeoutMs = deps.connectTimeoutMs ?? CHATGPT_PROXY_CONNECT_TIMEOUT_MS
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
      if (entry.timer && !entry.cancelled) clearTimeout(entry.timer)
      resolve()
    }

    const settleReject = (error) => {
      if (entry.settled) return
      entry.settled = true
      clearPendingChatgptProxyRequest(requestId)
      cancellation.dispose()
      reject(error)
    }

    cancellation.onCancel(() => {
      entry.cancelled = true
      cancellation.dispose()
      if (entry.timer) {
        clearTimeout(entry.timer)
        entry.timer = null
      }
      if (entry.settled) return
      if (!entry.sent) {
        clearPendingChatgptProxyRequest(requestId)
      } else {
        // Drop UI port reference and keep a bounded tombstone so a late
        // proxy-response port connection still gets { stop: true } without leaking.
        entry.uiPort = null
        const graceMs =
          Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : CHATGPT_PROXY_CONNECT_TIMEOUT_MS
        entry.timer = setTimeout(() => {
          clearPendingChatgptProxyRequest(requestId)
        }, graceMs)
      }
      settleResolve()
    })

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      entry.timer = setTimeout(() => {
        const current = pendingChatgptProxyRequests.get(requestId)
        if (!current || current.connected || current.cancelled || current.settled) return
        const provablyUnsent = !current.sent && !current.accepted
        const timeoutErr = new Error(
          provablyUnsent
            ? 'ChatGPT proxy tab did not accept the request in time. Reload the proxy tab and retry.'
            : 'ChatGPT proxy tab did not open the response stream in time. Inspect ChatGPT before retrying.',
        )
        if (provablyUnsent) timeoutErr.chatgptWebNotDispatched = true
        settleReject(timeoutErr)
      }, timeoutMs)
    }

    pendingChatgptProxyRequests.set(requestId, entry)

    const doSend = () => {
      if (entry.cancelled || entry.settled || isUiPortStopRequested(uiPort))
        return Promise.resolve({ ok: true, accepted: true })
      entry.sent = true
      return send(tabId, {
        type: RuntimeMessage.ChatgptProxyRequest,
        data: { session, requestId },
      })
    }

    const injectAndRetry = async () => {
      // Attempt 1 was not delivered to chatgpt-proxy.js; mark unsent so a cancel
      // during injection/backoff can release the pending entry immediately.
      entry.sent = false
      entry.accepted = false
      console.debug('[background] ChatGPT proxy listener missing, injecting into tab', tabId)
      try {
        await injectContentScript(tabId)
        if (retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs))
        }
        if (entry.cancelled || entry.settled || entry.connected) {
          if (entry.cancelled && !entry.connected) {
            clearPendingChatgptProxyRequest(requestId)
            cancellation.dispose()
          }
          return
        }
      } catch (retryErr) {
        console.debug('[background] Retry after injection failed:', retryErr?.message)
        settleReject(buildMissingProxyScriptError())
        return
      }
      try {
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
          settleReject(buildMissingProxyScriptError())
        }
      } catch (error) {
        if (!entry.accepted && !entry.connected && isPreDeliveryTabSendError(error)) {
          error.chatgptWebNotDispatched = true
        }
        settleReject(error)
      }
    }

    Promise.resolve()
      .then(() => doSend())
      .then(async (response) => {
        if (response?.accepted === true) {
          entry.accepted = true
        }
        if (entry.cancelled || entry.settled || entry.connected) return
        // With content-script.js (shell.mjs) present on <all_urls>, tabs.sendMessage
        // resolves to `undefined` when chatgpt-proxy.js has not been injected yet.
        if (response?.accepted !== true && !deps.sendMessage) {
          await injectAndRetry()
        } else if (response?.accepted !== true && deps.sendMessage && response === undefined) {
          // Allow custom test stubs that open the response port asynchronously
          // without returning an ack, while still injecting when requested in tests
          // that provide a spy on scripting.executeScript.
          if (deps.requireAck === true) {
            await injectAndRetry()
          }
        }
      })
      .catch(async (firstErr) => {
        if (entry.cancelled || entry.settled || entry.connected) return
        if (/receiving end does not exist/i.test(firstErr?.message)) {
          await injectAndRetry()
          return
        }
        if (!entry.accepted && !entry.connected && isPreDeliveryTabSendError(firstErr)) {
          firstErr.chatgptWebNotDispatched = true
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
    if (response === undefined) {
      const missingErr = new Error('No ChatGPT proxy listener responded')
      missingErr.chatgptProxyMissingListener = true
      throw missingErr
    }
    if (!response?.ok) {
      const error = new Error(response?.error || 'ChatGPT proxy control request failed')
      if (response?.errorCode) error.code = response.errorCode
      if (Number.isInteger(response?.status)) error.status = response.status
      if (response?.dispatched === false) {
        error.dispatched = false
        error.chatgptWebNotDispatched = true
      }
      throw error
    }
    return response.data
  }

  try {
    return await doSend()
  } catch (firstErr) {
    if (
      firstErr?.chatgptProxyMissingListener === true ||
      /receiving end does not exist/i.test(firstErr?.message)
    ) {
      console.debug(
        '[background] Content script not found for control request, injecting into tab',
        tabId,
      )
      try {
        await injectContentScript(tabId)
      } catch (retryErr) {
        throw buildMissingProxyScriptError()
      }
      await new Promise((r) => setTimeout(r, 150))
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

  try {
    const result = await sendChatgptProxyControlRequest(tab.id, action, payload)
    lastProxyTabAuthReloadAt.delete(tab.id)
    return result
  } catch (error) {
    const canRetryAfterReload =
      isChatgptProxyReloadablePreDispatchError(error) &&
      (READONLY_CHATGPT_PROXY_CONTROL_ACTIONS.has(action) ||
        error?.dispatched === false ||
        error?.chatgptWebNotDispatched === true)
    if (!canRetryAfterReload) throw error
    const reloaded = await reloadDedicatedChatgptProxyTab(tab.id, {
      ownSessionLocked: false,
      clearToken: isChatgptAuthExpiredError(error),
    })
    if (!reloaded?.id) throw error
    const retried = await sendChatgptProxyControlRequest(reloaded.id, action, payload)
    lastProxyTabAuthReloadAt.delete(reloaded.id)
    return retried
  }
}

// --- fallback wrappers (direct call -> proxy fallback) --------------------

export function shouldFallbackToChatgptProxy(error) {
  if (!error) return false
  const message = error?.message || String(error || '')
  return (
    /failed to fetch/i.test(message) ||
    /networkerror/i.test(message) ||
    message === 'CLOUDFLARE' ||
    isChatgptAuthExpiredError(error)
  )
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
  try {
    const accessToken = await getChatGptAccessToken()
    const models = await refreshChatGptWebModelList({ accessToken })
    if (Array.isArray(models) && models.length > 0) return models
  } catch (error) {
    if (!shouldFallbackToChatgptProxy(error) && error?.message !== 'CLOUDFLARE') throw error
  }
  return await executeChatgptWebControlRequestViaProxy(ChatgptProxyControlAction.ListModels, {})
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
  const entry = clearPendingChatgptProxyRequest(requestId)
  if (!entry) {
    port.disconnect()
    return true
  }
  entry.connected = true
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
  const { uiPort, resolve, reject, tabId } = entry
  const sink = normalizeExecutionSink(uiPort)
  let settled = entry.settled === true
  if (Number.isInteger(tabId)) {
    activeProxyTabStreams.set(tabId, (activeProxyTabStreams.get(tabId) || 0) + 1)
  }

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
    if (Number.isInteger(tabId)) {
      const nextCount = (activeProxyTabStreams.get(tabId) || 1) - 1
      if (nextCount <= 0) activeProxyTabStreams.delete(tabId)
      else activeProxyTabStreams.set(tabId, nextCount)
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
      lastProxyTabAuthReloadAt.delete(tabId)
    }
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
        const live = (await prepareLiveProxyTab(tab, { ownSessionLocked: true })) || tab
        tabId = live.id
        proxyTab = live
      } else {
        await setUserConfig({ chatgptTabId: 0 })
      }
    }

    if (!tabId) {
      const ensured = await ensureChatgptProxyTab({ ownSessionLocked: true })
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
      const realSink = normalizeExecutionSink(sink)
      let interceptedReloadableError = null
      let passthroughStarted = false
      const attempt1Sink = {
        __normalizedExecutionSink: true,
        raw: realSink.raw,
        emit(packet) {
          if (
            !passthroughStarted &&
            packet?.error &&
            packet.dispatched === false &&
            isChatgptProxyReloadablePreDispatchError({
              code: packet.errorCode,
              message: packet.error,
            })
          ) {
            interceptedReloadableError = packet
            return
          }
          passthroughStarted = true
          if (!packet?.error) lastProxyTabAuthReloadAt.delete(tabId)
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
      await sendChatgptProxyRequest(tabId, session, attempt1Sink)
      if (interceptedReloadableError) {
        if (realSink.isCancelled() || realSink.isClosed()) return
        const reloaded = await reloadDedicatedChatgptProxyTab(tabId, {
          ownSessionLocked: true,
          clearToken: isChatgptAuthExpiredError({
            code: interceptedReloadableError.errorCode,
            message: interceptedReloadableError.error,
          }),
        })
        if (reloaded?.id && !realSink.isCancelled() && !realSink.isClosed()) {
          await sendChatgptProxyRequest(reloaded.id, session, realSink)
          return
        }
        if (!realSink.isClosed()) realSink.emit(interceptedReloadableError)
      }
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
