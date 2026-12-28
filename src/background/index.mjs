// Background service worker entry point.
//
// After step 3 of the architecture plan this file is intentionally thin: it
// wires lifecycle listeners (onInstalled/onStartup/alarms/storage/onConnect)
// and registers the message router + provider runtime. All business logic
// lives in focused service modules under src/background/:
//
//   - message-router.mjs          runtime.onMessage dispatch
//   - chatgpt-proxy-service.mjs   proxy tab lifecycle, session lock, debug log
//   - fetch-proxy-service.mjs     extension-page sender trust (API Bridge)
//   - api-bridge-proxy-service.mjs  WebSocket bridge onConnect handler
//   - webrequest-rules.mjs        DNR rules + webRequest listeners
//
// The chatgpt-web provider now imports the proxy service directly instead of
// reaching back into this module through a reverse `ctx` callback — see the
// "ctx reverse dependency" note that used to live here.

import Browser from 'webextension-polyfill'
import { defaultConfig, getUserConfig, setAccessToken, setUserConfig } from '../config/storage.mjs'
import { isChatgptAccessTokenExpired } from '../utils/chatgpt-auth-token.mjs'
import { isUsingChatgptWebEngine } from '../config/engine-selection.mjs'
import { pickDefaultChatgptWebKey } from '../config/account-models.mjs'
import { refreshChatGptWebModelList } from '../services/model-lists.mjs'
import '../_locales/i18n'
import { registerPortListener } from '../services/wrappers.mjs'
import { refreshMenu } from './menus.mjs'
import { registerCommands } from './commands.mjs'
import { executeApi as executeApiFromRegistry } from './providers/registry.mjs'
import { appendChatgptWebDebugLog } from './chatgpt-proxy-service.mjs'
import {
  hasActiveChatgptWebSessionRequests,
  syncChatgptWebConversationCacheWithFallback,
  stopChatgptWebConversationCacheSyncWithFallback,
  reconcileChatgptWebHydrateStateWithFallback,
  handleProxyResponsePort,
  registerChatgptProxyTabWatcher,
} from './chatgpt-proxy-service.mjs'
import { handleGrokProxyResponsePort } from './grok-proxy-service.mjs'
import { registerGrokProbe } from './grok-probe-service.mjs'
import { registerProtocolProbe } from './protocol-probe-service.mjs'
import { getChatgptWebConversationMeta } from '../services/clients/chatgpt-web/conversation-cache.mjs'
import {
  CHATGPT_WEB_HISTORY_SYNC_ALARM,
  getChatgptWebHistoryAutoSyncIntervalHours,
  isChatgptWebHistoryAutoSyncAllowed,
  resolveChatgptWebHistorySyncAlarmAction,
} from '../services/clients/chatgpt-web/conversation-sync-policy.mjs'
import {
  GEMINI_WEB_CONVERSATION_META_KEY,
  getGeminiWebConversationMeta,
} from '../services/clients/gemini-web/history-cache.mjs'
import {
  GEMINI_WEB_HISTORY_SYNC_ALARM,
  getGeminiWebHistoryAutoSyncIntervalHours,
  isGeminiWebHistoryAutoSyncAllowed,
  resolveGeminiWebHistorySyncAlarmAction,
} from '../services/clients/gemini-web/history-sync-policy.mjs'
import { GEMINI_WEB_RUNTIME_KEY, geminiWebService } from './gemini-web-service.mjs'
import { createGeminiHistorySyncController } from './gemini-web-history-sync.mjs'
import {
  handleApiBridgeProxyPort,
  refreshOpenApiServerBridgeTabs,
} from './api-bridge-proxy-service.mjs'
import { registerWebRequestRules } from './webrequest-rules.mjs'
import { applyActionBadge, setRateLimitedFlag } from './action-badge.mjs'
import { sidePanelPaths } from './sidepanel-path.mjs'
import { createMessageRouter } from './message-router.mjs'
import { createAssistantTaskService } from './assistant-task-service.mjs'
import { startNativePasteActivation } from './native-paste-activation.mjs'
import { startNativeModelLockActivation } from './native-model-lock-activation.mjs'
import { engineRuntime } from '../engines/browser-runtime.mjs'

// Pure diagnostic helper surfaced to the provider router via ctx so the router
// can log a normalized apiMode shape without importing config internals.
function summarizeApiMode(apiMode) {
  if (!apiMode || typeof apiMode !== 'object') return null
  return {
    groupName: typeof apiMode.groupName === 'string' ? apiMode.groupName : '',
    itemName: typeof apiMode.itemName === 'string' ? apiMode.itemName : '',
    isCustom: apiMode.isCustom === true,
    customName: typeof apiMode.customName === 'string' ? apiMode.customName : '',
    displayName: typeof apiMode.displayName === 'string' ? apiMode.displayName : '',
  }
}

// Shared context injected into provider.run() calls. After the step-3 split
// this contains ONLY diagnostics + token fetchers + setUserConfig — the
// proxy-tab and session-lock functions are now imported directly by the
// chatgpt-web provider, so `ctx.acquire*` / `ctx.sendChatgptProxyRequest` no
// longer exist (grep for ctx.acquire returns nothing).
const providerCtx = {
  appendChatgptWebDebugLog,
  summarizeApiMode,
  setUserConfig,
}

async function executeApi(session, port, config) {
  await executeApiFromRegistry(session, port, config, providerCtx)
}

const assistantTaskService = createAssistantTaskService({
  executeApi: executeApiFromRegistry,
  providerCtx,
})

const geminiHistorySyncController = createGeminiHistorySyncController({
  geminiService: geminiWebService,
  getConfig: getUserConfig,
  browser: { alarms: Browser.alarms },
})

async function syncSidePanelActionBehavior() {
  try {
    // eslint-disable-next-line no-undef
    if (typeof chrome === 'undefined' || !chrome.sidePanel?.setPanelBehavior) return
    const config = await getUserConfig().catch(() => defaultConfig)
    const openOnClick = config.clickIconAction === 'sidepanel'
    // eslint-disable-next-line no-undef
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: openOnClick })
    // eslint-disable-next-line no-undef
    if (chrome.action?.setPopup) {
      // eslint-disable-next-line no-undef
      await chrome.action.setPopup({ popup: openOnClick ? '' : 'popup.html?popup=true' })
    }
  } catch (error) {
    console.debug('Side panel action behavior sync skipped:', error?.message || error)
  }
}

// --- chatgpt-web first-run detection (roadmap D / D-15) --------------------
//
// A fresh install with zero API keys must still reach a first answer inside
// 60s. When the default engine is ChatGPT Web, the worker silently checks
// whether the browser already holds a chatgpt.com session (host permissions
// let the fetch carry cookies); if so the token is saved and the account's
// real model list is fetched BEFORE any default is fixed, so a free account
// never starts pinned to a tier it cannot use. Not logged in → nothing
// happens here; the existing jump-back flow keeps handling login.

async function ensureChatgptWebFirstRun() {
  try {
    const config = await getUserConfig()
    if (config.chatgptWebEnabled === false) return
    if (!isUsingChatgptWebEngine(config) && !config.accessToken) return

    let accessToken = config.accessToken
    if (!accessToken || isChatgptAccessTokenExpired(accessToken)) {
      const resp = await fetch('https://chatgpt.com/api/auth/session', {
        credentials: 'include',
        cache: 'no-store',
      })
      const data = await resp.json().catch(() => ({}))
      if (!data?.accessToken) return
      await setAccessToken(data.accessToken)
      accessToken = data.accessToken
    }

    const models = await refreshChatGptWebModelList({ accessToken })
    const patch = { chatgptWebAccountModels: models }

    if (isUsingChatgptWebEngine(config) && !config.apiMode) {
      const preferred = pickDefaultChatgptWebKey({
        currentKey: config.modelName,
        availableSlugs: models,
      })
      if (preferred && preferred !== config.modelName) patch.modelName = preferred
    }
    await setUserConfig(patch)
  } catch (error) {
    // Best-effort by design: offline, logged out, or upstream changes just
    // leave the defaults (and the runtime client's own fallbacks) in charge.
    console.debug('chatgpt-web first-run detection skipped:', error?.message || error)
  }
}

// --- conversation sync alarm lifecycle ------------------------------------

async function ensureChatgptWebConversationSyncAlarm({ replaceExisting = false } = {}) {
  const [config, meta] = await Promise.all([
    getUserConfig().catch(() => defaultConfig),
    getChatgptWebConversationMeta().catch(() => ({})),
  ])
  const badgeApi = Browser.action || Browser.browserAction
  const chatgptEnabled = config.chatgptWebEnabled !== false
  applyActionBadge(
    badgeApi,
    setRateLimitedFlag(
      chatgptEnabled && meta?.safetyLock?.reason === 'rate_limited',
      'chatgpt',
    ),
  )
  if (!Browser.alarms?.create || !Browser.alarms?.clear) return
  const existingAlarm =
    (await Browser.alarms.get?.(CHATGPT_WEB_HISTORY_SYNC_ALARM).catch(() => null)) || null
  const decision = resolveChatgptWebHistorySyncAlarmAction({
    allowed: isChatgptWebHistoryAutoSyncAllowed(config, meta),
    intervalHours: getChatgptWebHistoryAutoSyncIntervalHours(config, meta),
    existingAlarm,
    replaceExisting,
  })
  if (decision.action === 'keep') return
  await Browser.alarms.clear(CHATGPT_WEB_HISTORY_SYNC_ALARM)
  if (decision.action !== 'create') return
  await Browser.alarms.create(CHATGPT_WEB_HISTORY_SYNC_ALARM, {
    delayInMinutes: decision.delayInMinutes,
  })
}

async function isGeminiAccountPaused() {
  if (geminiWebService.isAccountPaused()) return true
  try {
    const stored = await Browser.storage.local.get(GEMINI_WEB_RUNTIME_KEY)
    return Boolean(stored?.[GEMINI_WEB_RUNTIME_KEY]?.accountPause)
  } catch {
    return false
  }
}

async function ensureGeminiWebConversationSyncAlarm({ replaceExisting = false } = {}) {
  const [config, meta, accountPaused] = await Promise.all([
    getUserConfig().catch(() => defaultConfig),
    getGeminiWebConversationMeta().catch(() => ({})),
    isGeminiAccountPaused(),
  ])
  const badgeApi = Browser.action || Browser.browserAction
  const geminiEnabled = config.geminiWebEnabled === true
  applyActionBadge(
    badgeApi,
    setRateLimitedFlag(
      geminiEnabled && meta?.safetyLock?.reason === 'rate_limited',
      'gemini',
    ),
  )
  if (!Browser.alarms?.create || !Browser.alarms?.clear) return
  const existingAlarm =
    (await Browser.alarms.get?.(GEMINI_WEB_HISTORY_SYNC_ALARM).catch(() => null)) || null
  const decision = resolveGeminiWebHistorySyncAlarmAction({
    allowed: isGeminiWebHistoryAutoSyncAllowed(config, meta, { accountPaused }),
    intervalHours: getGeminiWebHistoryAutoSyncIntervalHours(config, meta),
    existingAlarm,
    replaceExisting,
  })
  if (decision.action === 'keep') return
  await Browser.alarms.clear(GEMINI_WEB_HISTORY_SYNC_ALARM)
  if (decision.action !== 'create') return
  await Browser.alarms.create(GEMINI_WEB_HISTORY_SYNC_ALARM, {
    delayInMinutes: decision.delayInMinutes,
  })
}

Browser.runtime.onInstalled.addListener((details) => {
  void engineRuntime()
    .initialize({ freshInstall: details?.reason === 'install' })
    .catch(() => {})
  void assistantTaskService.reconcileOrphaned().catch(() => {})
  void syncSidePanelActionBehavior()
  void ensureChatgptWebConversationSyncAlarm()
  void ensureGeminiWebConversationSyncAlarm()
  void ensureChatgptWebFirstRun()
  void reconcileChatgptWebHydrateStateWithFallback()
  void geminiHistorySyncController.reconcileHydrateState().catch(() => {})
  void refreshOpenApiServerBridgeTabs({ forceReload: details?.reason !== 'install' })
})

Browser.runtime.onStartup?.addListener(() => {
  void assistantTaskService.reconcileOrphaned().catch(() => {})
  void syncSidePanelActionBehavior()
  void ensureChatgptWebConversationSyncAlarm()
  void ensureGeminiWebConversationSyncAlarm()
  void ensureChatgptWebFirstRun()
  void reconcileChatgptWebHydrateStateWithFallback()
  void geminiHistorySyncController.reconcileHydrateState().catch(() => {})
  void refreshOpenApiServerBridgeTabs({ forceReload: false })
})

Browser.alarms?.onAlarm.addListener((alarm) => {
  if (alarm?.name === CHATGPT_WEB_HISTORY_SYNC_ALARM) {
    void (async () => {
      const config = await getUserConfig().catch(() => defaultConfig)
      if (config.chatgptWebEnabled === false || config.chatgptWebHistorySyncEnabled !== true) {
        await Browser.alarms.clear(CHATGPT_WEB_HISTORY_SYNC_ALARM)
        return
      }
      if (
        config.chatgptWebHistorySyncOnlyWhenIdle !== false &&
        hasActiveChatgptWebSessionRequests()
      ) {
        await Browser.alarms.create(CHATGPT_WEB_HISTORY_SYNC_ALARM, { delayInMinutes: 30 })
        return
      }
      await syncChatgptWebConversationCacheWithFallback({
        mode: 'incremental',
        automatic: true,
        reason: 'scheduled',
      }).catch(() => {})
      await ensureChatgptWebConversationSyncAlarm({ replaceExisting: true })
    })()
    return
  }

  if (alarm?.name === GEMINI_WEB_HISTORY_SYNC_ALARM) {
    void (async () => {
      const config = await getUserConfig().catch(() => defaultConfig)
      if (config.geminiWebEnabled !== true || config.geminiWebHistorySyncEnabled !== true) {
        await Browser.alarms.clear(GEMINI_WEB_HISTORY_SYNC_ALARM)
        return
      }
      if (await isGeminiAccountPaused()) {
        await Browser.alarms.clear(GEMINI_WEB_HISTORY_SYNC_ALARM)
        return
      }
      if (
        config.geminiWebHistorySyncOnlyWhenIdle !== false &&
        geminiWebService.hasActiveRuns()
      ) {
        await Browser.alarms.create(GEMINI_WEB_HISTORY_SYNC_ALARM, { delayInMinutes: 30 })
        return
      }
      await geminiHistorySyncController
        .syncConversationList({
          mode: 'incremental',
          automatic: true,
          reason: 'scheduled',
        })
        .catch(() => {})
      await ensureGeminiWebConversationSyncAlarm({ replaceExisting: true })
    })()
  }
})

const storageChanges = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
storageChanges?.addListener((changes) => {
  if (!changes) return
  if ('clickIconAction' in changes) {
    void syncSidePanelActionBehavior()
  }
  const chatgptSchedulingKeys = [
    'chatgptWebEnabled',
    'chatgptWebHistorySyncEnabled',
    'chatgptWebHistoryAutoSyncMode',
    'chatgptWebHistorySyncIntervalHours',
  ]
  const chatgptSafetyLockChanged =
    'chatgptWebConversationMeta' in changes &&
    changes.chatgptWebConversationMeta?.oldValue?.safetyLock?.reason !==
      changes.chatgptWebConversationMeta?.newValue?.safetyLock?.reason
  if (chatgptSchedulingKeys.some((key) => key in changes) || chatgptSafetyLockChanged) {
    if (
      changes.chatgptWebEnabled?.newValue === false ||
      changes.chatgptWebHistorySyncEnabled?.newValue === false
    ) {
      void stopChatgptWebConversationCacheSyncWithFallback()
    }
    void ensureChatgptWebConversationSyncAlarm({ replaceExisting: true })
  }

  const geminiSchedulingKeys = [
    'geminiWebEnabled',
    'geminiWebHistorySyncEnabled',
    'geminiWebHistoryAutoSyncMode',
    'geminiWebHistorySyncIntervalHours',
  ]
  const geminiSafetyLockChanged =
    GEMINI_WEB_CONVERSATION_META_KEY in changes &&
    changes[GEMINI_WEB_CONVERSATION_META_KEY]?.oldValue?.safetyLock?.reason !==
      changes[GEMINI_WEB_CONVERSATION_META_KEY]?.newValue?.safetyLock?.reason
  const geminiAccountPauseChanged =
    GEMINI_WEB_RUNTIME_KEY in changes &&
    Boolean(changes[GEMINI_WEB_RUNTIME_KEY]?.oldValue?.accountPause) !==
      Boolean(changes[GEMINI_WEB_RUNTIME_KEY]?.newValue?.accountPause)
  if (
    geminiSchedulingKeys.some((key) => key in changes) ||
    geminiSafetyLockChanged ||
    geminiAccountPauseChanged
  ) {
    if (
      changes.geminiWebEnabled?.newValue === false ||
      changes.geminiWebHistorySyncEnabled?.newValue === false
    ) {
      void geminiHistorySyncController.stopConversationSync().catch(() => {})
      void geminiHistorySyncController.stopConversationHydrate().catch(() => {})
    }
    void ensureGeminiWebConversationSyncAlarm({ replaceExisting: true })
  }
})

void ensureChatgptWebConversationSyncAlarm()
void ensureGeminiWebConversationSyncAlarm()
void assistantTaskService.reconcileOrphaned().catch(() => {})
void geminiHistorySyncController.reconcileHydrateState().catch(() => {})
void syncSidePanelActionBehavior()

// --- message router -------------------------------------------------------

startNativePasteActivation()
startNativeModelLockActivation()
Browser.runtime.onMessage.addListener(
  createMessageRouter({ assistantTaskService, geminiHistorySyncController }),
)

// --- onConnect: proxy response + API bridge -------------------------------

Browser.runtime.onConnect.addListener((port) => {
  if (assistantTaskService.handleTaskPort(port)) return
  if (handleProxyResponsePort(port)) return
  if (handleGrokProxyResponsePort(port)) return
  if (handleApiBridgeProxyPort(port)) return
})

// --- sidePanel per-tab options -------------------------------------------

try {
  // eslint-disable-next-line no-undef
  if (typeof chrome !== 'undefined' && chrome.sidePanel) {
    Browser.tabs.onUpdated.addListener(async (tabId, info, tab) => {
      if (!tab?.url) return
      if (!info?.url && info?.status !== 'loading') return
      try {
        // eslint-disable-next-line no-undef
        await chrome.sidePanel.setOptions({
          tabId,
          path: sidePanelPaths.pathFor(tabId),
          enabled: true,
        })
      } catch {
        // sidePanel not supported for this tab type
      }
    })
  }
} catch (error) {
  console.log(error)
}

// --- Grok Web login probe (GET-only; never opens a tab) -------------------

async function fetchGrokProbeOnTab(tabId) {
  // Page-context GETs so cookies travel with the existing grok.com document.
  // No new protocol types; no tabs.create.
  const results = await Browser.scripting.executeScript({
    target: { tabId },
    func: async () => {
      const getJson = async (url) => {
        try {
          const resp = await fetch(url, { credentials: 'include', method: 'GET' })
          if (resp.status === 401 || resp.status === 403) {
            return { ok: false, authFailed: true, status: resp.status, json: null }
          }
          if (!resp.ok) {
            return { ok: false, transient: true, status: resp.status, json: null }
          }
          const json = await resp.json().catch(() => null)
          if (json === null) {
            return { ok: false, transient: true, status: resp.status, json: null }
          }
          return { ok: true, status: resp.status, json }
        } catch {
          return { ok: false, transient: true, status: 0, json: null }
        }
      }
      const sessionRes = await getJson('https://grok.com/api/auth/session')
      if (!sessionRes.ok) {
        return {
          ok: false,
          ...(sessionRes.authFailed ? { authFailed: true } : { transient: true }),
          status: sessionRes.status,
          sessionJson: null,
          rateLimitJson: null,
        }
      }
      const rateLimitRes = await getJson('https://grok.com/rest/rate-limits')
      return {
        ok: true,
        status: sessionRes.status,
        sessionJson: sessionRes.json,
        rateLimitJson: rateLimitRes.ok ? rateLimitRes.json : null,
      }
    },
  })
  return (
    results?.[0]?.result ?? {
      ok: false,
      transient: true,
      status: 0,
      sessionJson: null,
      rateLimitJson: null,
    }
  )
}

registerGrokProbe({
  cookiesApi: Browser.cookies,
  tabsApi: Browser.tabs,
  storageApi: Browser.storage,
  fetchImpl: typeof fetch === 'function' ? fetch.bind(globalThis) : undefined,
  fetchOnTab: fetchGrokProbeOnTab,
  setUserConfig,
  getUserConfig,
})

// Conversation-protocol fingerprint: compare official page JS to the
// checked-in reference. Never opens a tab.
registerProtocolProbe({
  tabsApi: Browser.tabs,
  alarmsApi: Browser.alarms,
  scriptingApi: Browser.scripting,
  fetchImpl: typeof fetch === 'function' ? fetch.bind(globalThis) : undefined,
  storageApi: Browser.storage.local,
  notificationsApi: Browser.notifications,
  getUserConfig,
})

// --- startup --------------------------------------------------------------

// Wire the port-based chat execution path (content scripts open a port and
// stream the conversation through registerPortListener's executor).
registerPortListener(async (session, port, config) => await executeApi(session, port, config))
registerChatgptProxyTabWatcher()
registerWebRequestRules()
registerCommands()
refreshMenu()

Browser.tabs?.onRemoved?.addListener((tabId) => {
  sidePanelPaths.forget(tabId)
})
