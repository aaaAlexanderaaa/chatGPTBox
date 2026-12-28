// Message router.
//
// The single runtime.onMessage dispatcher, split out of background/index.mjs
// (step 3 of the architecture plan). Each case delegates to a focused service
// module. The router itself contains no business logic beyond argument
// unpacking and dispatch — keeping the background entry point thin.
//
// Cases that need the sender (tab id / extension-page trust) pass it through;
// the rest read only `message.data`.

import Browser from 'webextension-polyfill'
import {
  applyChatgptWebCacheMutation,
  registerChatgptWebCacheMutationOwner,
} from '../services/clients/chatgpt-web/conversation-cache.mjs'
import {
  applyGeminiWebCacheMutation,
  registerGeminiWebCacheMutationOwner,
} from '../services/clients/gemini-web/history-cache.mjs'
import {
  applyLocalSessionMutation,
  querySessionsByUrl,
  registerLocalSessionMutationOwner,
} from '../services/local-session.mjs'
import { incrementDomainFunctionUsage } from '../services/assistant-tasks.mjs'
import {
  captureVisibleRegionForSender,
  fetchImageAttachmentByUrl,
} from './capture-service.mjs'
import {
  extractTabsContextForExtensionPage,
  listOpenTabsForExtensionPage,
} from './tab-context-service.mjs'
import { createInputDraftService } from './input-draft-service.mjs'
import {
  setNativePasteEnabled,
  setRedactionEnabledSites,
} from './native-paste-activation.mjs'
import { ensureContentUiForSender } from './content-ui-injector.mjs'
import { getUserConfig, setUserConfig } from '../config/storage.mjs'
import { openUrl } from '../utils/open-url'
import { refreshMenu } from './menus.mjs'
import { isDedicatedChatgptProxyTabUrl } from '../utils/chatgpt-proxy-tab.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import {
  stopChatgptWebConversationCacheSyncWithFallback,
  unlockChatgptWebConversationSyncWithFallback,
  runChatgptWebConversationHydrateWithFallback,
  stopChatgptWebConversationHydrateWithFallback,
  retryChatgptWebHydrateFailureWithFallback,
  clearChatgptWebHydrateFailuresWithFallback,
  resetChatgptWebHydrateCircuitWithFallback,
  reconcileChatgptWebHydrateStateWithFallback,
} from './chatgpt-proxy-service.mjs'
import { sidePanelPaths, whitelistSidePanelPath } from './sidepanel-path.mjs'
import { geminiWebService } from './gemini-web-service.mjs'
import { createGeminiHistorySyncController } from './gemini-web-history-sync.mjs'
import { triggerManualGrokProbe } from './grok-probe-service.mjs'
import { runProtocolProbeOnOpenTabs } from './protocol-probe-service.mjs'
import { getChatgptWebPageIntegrityForSender } from './chatgpt-page-integrity.mjs'
import {
  dispatchEngineRequest,
  engineRequestReply,
  executeLegacyEngineControl,
} from '../engines/browser-runtime.mjs'
import { legacyControlForMessage } from '../engines/legacy-protocol.mjs'
import {
  openNativePasteReview,
  authenticateNativePasteReview,
  closeNativePasteReview,
} from './native-paste-review.mjs'
import {
  isExtensionSender,
  isExtensionPageSender,
  requireExtensionPageSender,
} from './sender-trust.mjs'

function validateNavigableUrl(rawUrl, sender) {
  if (!isExtensionSender(sender)) {
    throw new Error('Navigation requires an extension sender')
  }
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('A valid URL is required')
  }
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('Invalid navigation URL')
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    return parsed.toString()
  }
  if (isExtensionPageSender(sender)) {
    let ownOrigin = ''
    try {
      ownOrigin = new URL(Browser.runtime.getURL('/')).origin
    } catch {
      ownOrigin = ''
    }
    if (ownOrigin && parsed.origin === ownOrigin) {
      return parsed.toString()
    }
  }
  throw new Error('Opening non-HTTP URLs requires an extension page')
}

function isChatgptJumpBackSender(sender) {
  const raw = sender?.url || sender?.tab?.url || ''
  if (!raw) return false
  try {
    const parsed = new URL(raw)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'chatgpt.com' &&
      parsed.searchParams.has('chatgptbox_notification')
    )
  } catch {
    return false
  }
}

function validateInputDraftPayloadForSender(data, sender, { requireUrlMatch = false } = {}) {
  const payload = data && typeof data === 'object' ? data : {}
  if (isExtensionPageSender(sender)) return payload

  const rawSenderUrl = sender?.tab?.url || ''
  let senderParsed
  try {
    senderParsed = new URL(rawSenderUrl)
  } catch {
    throw new Error('Input draft operation requires a valid sender tab URL')
  }

  const matchesSenderOrigin = (parsed) => {
    if (senderParsed.protocol === 'file:') {
      return parsed.protocol === 'file:' && parsed.pathname === senderParsed.pathname
    }
    return senderParsed.origin !== 'null' && parsed.origin === senderParsed.origin
  }

  const key = typeof payload.key === 'string' ? payload.key : ''
  const sepIdx = key.indexOf('::')
  if (sepIdx <= 0) {
    throw new Error('Input draft key must be scoped to sender origin')
  }
  let keyParsed
  try {
    keyParsed = new URL(key.slice(0, sepIdx))
  } catch {
    throw new Error('Input draft key must be scoped to sender origin')
  }
  if (!matchesSenderOrigin(keyParsed)) {
    throw new Error('Input draft key must match sender tab origin')
  }

  if (requireUrlMatch) {
    const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : ''
    if (rawUrl) {
      let urlParsed
      try {
        urlParsed = new URL(rawUrl)
      } catch {
        throw new Error('Input draft URL must match sender tab origin')
      }
      if (!matchesSenderOrigin(urlParsed)) {
        throw new Error('Input draft URL must match sender tab origin')
      }
    }
    return {
      ...payload,
      url: rawUrl || rawSenderUrl,
    }
  }

  return payload
}

export function createMessageRouter({
  assistantTaskService = null,
  inputDraftService = createInputDraftService(),
  geminiHistorySyncController = null,
} = {}) {
  registerChatgptWebCacheMutationOwner()
  registerGeminiWebCacheMutationOwner()
  registerLocalSessionMutationOwner()
  let fallbackGeminiHistorySyncController = null
  const getGeminiHistorySyncController = () => {
    if (geminiHistorySyncController) return geminiHistorySyncController
    if (!fallbackGeminiHistorySyncController) {
      fallbackGeminiHistorySyncController = createGeminiHistorySyncController({
        geminiService: geminiWebService,
        getConfig: getUserConfig,
        browser: { alarms: Browser.alarms },
      })
    }
    return fallbackGeminiHistorySyncController
  }
  const geminiSettingsCall = (method, sender, data) => {
    requireExtensionPageSender(
      sender,
      'Gemini account checks and recovery require an extension settings page',
    )
    // Review must reconcile both the native hold and the common execution
    // lease. Calling the native service alone leaves API/MCP/Drafts blocked.
    const result =
      method === 'review'
        ? dispatchEngineRequest(
            { method: 'engine.review', payload: { engineId: 'geminiweb', query: data } },
            sender,
          )
        : method === 'rebindAccount'
        ? dispatchEngineRequest(
            { method: 'engine.rebindAccount', payload: { engineId: 'geminiweb' } },
            sender,
          )
        : geminiWebService[method](data)
    return result.catch((error) => ({
      ok: false,
      ready: false,
      message: error.message,
    }))
  }
  const assertTaskAccess = async (sender, taskId, actionLabel) => {
    if (!isExtensionSender(sender)) {
      throw new Error(`${actionLabel} requires an extension sender`)
    }
    if (isExtensionPageSender(sender)) return
    if (!taskId) {
      throw new Error(`${actionLabel} requires an extension page`)
    }
    const senderTabId = sender?.tab?.id
    if (!Number.isInteger(senderTabId)) {
      throw new Error(`${actionLabel} requires an extension page or owning tab`)
    }
    let task = null
    if (typeof assistantTaskService?.store?.get === 'function') {
      task = await assistantTaskService.store.get(taskId)
    } else if (typeof assistantTaskService?.listTasks === 'function') {
      const tasks = await assistantTaskService.listTasks()
      task = Array.isArray(tasks) ? tasks.find((item) => item?.taskId === taskId) || null : null
    }
    if (!task || task.tabId !== senderTabId) {
      throw new Error(`${actionLabel} requires an extension page or the owning tab`)
    }
  }

  const routedHandlers = {
    [RuntimeMessage.EngineRequest]: (message, sender) => {
      requireExtensionPageSender(sender, 'Engine requests require an extension page')
      return engineRequestReply(message.data || {}, sender)
    },
    [RuntimeMessage.EngineBridgeRequest]: (message, sender) =>
      engineRequestReply(message.data || {}, sender, { bridge: true }),
    [RuntimeMessage.GeminiWebInspect]: (_message, sender) => geminiSettingsCall('inspect', sender),
    [RuntimeMessage.GeminiWebOpen]: (_message, sender) => geminiSettingsCall('open', sender),
    [RuntimeMessage.GeminiWebReview]: (message, sender) =>
      geminiSettingsCall('review', sender, message?.data || {}),
    [RuntimeMessage.GeminiWebRebindAccount]: (_message, sender) =>
      geminiSettingsCall('rebindAccount', sender),
    [RuntimeMessage.GeminiWebCloseIdleTabs]: (_message, sender) =>
      geminiSettingsCall('closeIdleTabs', sender),
    [RuntimeMessage.LocalSessionMutation]: async (message, sender) => {
      requireExtensionPageSender(sender, 'Local session mutation requires an extension page')
      try {
        return {
          ok: true,
          value: await applyLocalSessionMutation(message.data?.method, message.data?.payload),
        }
      } catch (error) {
        return { ok: false, error: { code: error.code, message: error.message || String(error) } }
      }
    },
    [RuntimeMessage.QueryUrlSessions]: async (message, sender) => {
      requireExtensionPageSender(sender, 'URL session lookup requires an extension page')
      const url = message.data?.url || sender?.tab?.url || ''
      return querySessionsByUrl(url)
    },
    [RuntimeMessage.RecordFunctionUsage]: async (message, sender) => {
      if (!isExtensionSender(sender)) throw new Error('Function usage tracking requires extension sender')
      const functionId = message.data?.functionId
      if (!functionId) return { ok: false }
      const config = await getUserConfig()
      const next = incrementDomainFunctionUsage(
        config.functionUsageByDomain,
        message.data?.hostname || '',
        functionId,
      )
      await setUserConfig({ functionUsageByDomain: next })
      return { ok: true }
    },
    [RuntimeMessage.CaptureVisibleRegion]: (_message, sender) =>
      captureVisibleRegionForSender(sender),
    [RuntimeMessage.FetchImageAttachment]: (message, sender) =>
      fetchImageAttachmentByUrl(message.data?.imageUrl, sender),
    [RuntimeMessage.ListOpenTabs]: (message, sender) =>
      listOpenTabsForExtensionPage(sender, message?.data || {}),
    [RuntimeMessage.ExtractTabsContext]: (message, sender) =>
      extractTabsContextForExtensionPage(message.data || {}, sender),
    [RuntimeMessage.InputDraftSave]: async (message, sender) => {
      if (!isExtensionSender(sender)) throw new Error('Input draft save requires extension sender')
      const scoped = validateInputDraftPayloadForSender(message.data, sender, {
        requireUrlMatch: true,
      })
      return inputDraftService.saveDraft(scoped)
    },
    [RuntimeMessage.InputDraftClear]: async (message, sender) => {
      if (!isExtensionSender(sender)) throw new Error('Input draft clear requires extension sender')
      const scoped = validateInputDraftPayloadForSender(message.data, sender)
      return inputDraftService.clearDraft(scoped)
    },
    [RuntimeMessage.AssistantTaskList]: async (_message, sender) => {
      requireExtensionPageSender(sender, 'Assistant task list requires an extension page')
      if (!assistantTaskService) return []
      return assistantTaskService.listTasks()
    },
    [RuntimeMessage.AssistantTaskCreate]: async (message, sender) => {
      if (!isExtensionSender(sender)) throw new Error('Assistant task create requires extension sender')
      if (!assistantTaskService) throw new Error('Assistant task service unavailable')
      return assistantTaskService.startTask(message.data || {}, sender)
    },
    [RuntimeMessage.AssistantTaskCancel]: async (message, sender) => {
      const taskId = message.data?.taskId
      await assertTaskAccess(sender, taskId, 'Assistant task cancel')
      if (!assistantTaskService) return { ok: false }
      return assistantTaskService.cancelTask(taskId)
    },
    [RuntimeMessage.AssistantTaskDelete]: async (message, sender) => {
      requireExtensionPageSender(sender, 'Assistant task delete requires an extension page')
      if (!assistantTaskService) return []
      return assistantTaskService.deleteTask(message.data?.taskId)
    },
    [RuntimeMessage.AssistantTaskMarkRead]: async (message, sender) => {
      const taskId = message.data?.taskId || null
      if (!taskId) {
        requireExtensionPageSender(
          sender,
          'Marking all assistant tasks read requires an extension page',
        )
      } else {
        await assertTaskAccess(sender, taskId, 'Assistant task mark read')
      }
      if (!assistantTaskService) return []
      return assistantTaskService.markRead(taskId)
    },
    [RuntimeMessage.AssistantTaskHandoff]: async (message, sender) => {
      const taskId = message.data?.taskId
      await assertTaskAccess(sender, taskId, 'Assistant task handoff')
      if (!assistantTaskService) throw new Error('Assistant task service unavailable')
      const result = await assistantTaskService.handoffTaskToSession(taskId)
      if (message.data?.openSidePanel) {
        const targetPath = `IndependentPanel.html?from=store&sessionId=${encodeURIComponent(
          result.sessionId,
        )}`
        // Signal any already-open Side Panel / IndependentPanel to switch to this session immediately.
        await Browser.storage.local
          .set({ pendingSidePanelSession: { sessionId: result.sessionId, ts: Date.now() } })
          .catch(() => {})
        let opened = false
        // eslint-disable-next-line no-undef
        if (typeof chrome !== 'undefined' && chrome.sidePanel) {
          const allowExplicitTab = isExtensionPageSender(sender)
          let tabId = (allowExplicitTab ? message.data?.tabId : null) || sender?.tab?.id
          let windowId = (allowExplicitTab ? message.data?.windowId : null) || sender?.tab?.windowId
          if (!tabId && allowExplicitTab) {
            const [activeTab] = await Browser.tabs.query({ active: true, currentWindow: true })
            tabId = activeTab?.id
            windowId = windowId || activeTab?.windowId
          }
          if (tabId && windowId) {
            sidePanelPaths.remember(tabId, targetPath)
            try {
              // eslint-disable-next-line no-undef
              await chrome.sidePanel.setOptions({ tabId, path: targetPath, enabled: true })
              // eslint-disable-next-line no-undef
              await chrome.sidePanel.open({ windowId, tabId })
              opened = true
            } catch (error) {
              console.debug('Side panel open on handoff fell back to panel tab:', error)
            }
          }
        }
        if (!opened) {
          await Browser.tabs.create({ url: Browser.runtime.getURL(targetPath) }).catch(() => {})
        }
      }
      return result
    },
    [RuntimeMessage.ChatgptWebCacheMutation]: (message, sender) => {
      if (
        !isExtensionSender(sender) ||
        !(
          (sender?.frameId === 0 &&
            isDedicatedChatgptProxyTabUrl(sender?.url || sender?.tab?.url)) ||
          isExtensionPageSender(sender)
        )
      )
        throw new Error(
          'Conversation cache mutation requires an extension page or the dedicated ChatGPT proxy document',
        )
      return applyChatgptWebCacheMutation(message.data?.method, message.data?.payload)
    },
    [RuntimeMessage.SetNativePasteEnabled]: (message, sender) =>
      setNativePasteEnabled(message, sender),
    [RuntimeMessage.SetRedactionEnabledSites]: (message, sender) =>
      setRedactionEnabledSites(message, sender),
    [RuntimeMessage.EnsureContentUi]: (_message, sender) => ensureContentUiForSender(sender),
    [RuntimeMessage.OpenNativePasteReview]: (message, sender) =>
      openNativePasteReview(message, sender),
    [RuntimeMessage.AuthenticateNativePasteReview]: (message, sender) =>
      authenticateNativePasteReview(message, sender),
    [RuntimeMessage.CloseNativePasteReview]: (message, sender) =>
      closeNativePasteReview(message, sender),
    [RuntimeMessage.ChatgptWebPageIntegrity]: (message, sender) =>
      getChatgptWebPageIntegrityForSender(sender, message.data?.binding),
    [RuntimeMessage.NewUrl]: async (message, sender) => {
      const safeUrl = validateNavigableUrl(message.data?.url, sender)
      await Browser.tabs.create({
        url: safeUrl,
        pinned: isExtensionPageSender(sender) ? Boolean(message.data?.pinned) : false,
      })
      if (message.data?.jumpBack && Number.isInteger(sender?.tab?.id)) {
        await setUserConfig({
          notificationJumpBackTabId: sender.tab.id,
        })
      }
    },
    [RuntimeMessage.SetChatgptTab]: async (message, sender) => {
      if (!isDedicatedChatgptProxyTabUrl(sender?.tab?.url)) return
      await setUserConfig({
        chatgptTabId: sender.tab.id,
      })
    },
    [RuntimeMessage.ActivateUrl]: async (message, sender) => {
      if (!isExtensionSender(sender)) {
        throw new Error('Activating tabs requires an extension sender')
      }
      const tabId = message.data?.tabId
      if (!Number.isInteger(tabId) || tabId <= 0) {
        throw new Error('A valid tabId is required')
      }
      if (!isExtensionPageSender(sender)) {
        const cfg = await getUserConfig()
        if (
          !isChatgptJumpBackSender(sender) ||
          !cfg.notificationJumpBackTabId ||
          cfg.notificationJumpBackTabId !== tabId
        ) {
          throw new Error('Activating tabs requires an extension page')
        }
        await setUserConfig({ notificationJumpBackTabId: 0 })
      }
      await Browser.tabs.update(tabId, { active: true })
    },
    [RuntimeMessage.OpenUrl]: async (message, sender) => {
      const safeUrl = validateNavigableUrl(message.data?.url, sender)
      openUrl(safeUrl)
    },
    [RuntimeMessage.OpenApiServer]: async (_message, sender) => {
      requireExtensionPageSender(sender, 'Opening the API Server page requires an extension page')
      const apiUrl = Browser.runtime.getURL('ApiServer.html')
      const existing = await Browser.tabs.query({ url: apiUrl })
      if (existing.length > 0) {
        await Browser.tabs.update(existing[0].id, { active: true })
      } else {
        await Browser.tabs.create({ url: apiUrl })
      }
    },
    [RuntimeMessage.ApiBridgeDiagnose]: async (_message, sender) => {
      requireExtensionPageSender(sender, 'API bridge diagnostics require an extension page')
      const diagConfig = await getUserConfig()
      let chatgptTabOk = false
      if (diagConfig.chatgptTabId) {
        const tab = await Browser.tabs.get(diagConfig.chatgptTabId).catch(() => null)
        chatgptTabOk = !!(tab && isDedicatedChatgptProxyTabUrl(tab.url))
      }
      let canFetchChatgpt = false
      if (diagConfig.chatgptWebEnabled !== false) {
        try {
          const r = await fetch('https://chatgpt.com/api/auth/session', { method: 'HEAD' })
          canFetchChatgpt = r.status !== 0
        } catch {
          canFetchChatgpt = false
        }
      }
      return {
        chatgptTabOk,
        canFetchChatgpt,
        hasAccessToken: !!diagConfig.accessToken,
      }
    },
    [RuntimeMessage.OpenSidePanel]: async (message, sender) => {
      if (sender && !isExtensionSender(sender)) {
        throw new Error('Opening side panel requires an extension sender')
      }
      const path = whitelistSidePanelPath(message?.data?.path)
      let opened = false
      // eslint-disable-next-line no-undef
      if (typeof chrome !== 'undefined' && chrome.sidePanel) {
        const allowExplicitTab = isExtensionPageSender(sender)
        // Extension pages have no sender.tab — fall back to the active tab.
        let tabId = (allowExplicitTab ? message?.data?.tabId : null) || sender?.tab?.id
        let windowId = (allowExplicitTab ? message?.data?.windowId : null) || sender?.tab?.windowId
        if (!tabId && allowExplicitTab) {
          const [activeTab] = await Browser.tabs.query({ active: true, currentWindow: true })
          tabId = activeTab?.id
          windowId = windowId || activeTab?.windowId
        }
        if (tabId) sidePanelPaths.remember(tabId, path)
        if (tabId && windowId) {
          try {
            // eslint-disable-next-line no-undef
            await chrome.sidePanel.setOptions({
              tabId,
              path,
              enabled: true,
            })
            // eslint-disable-next-line no-undef
            await chrome.sidePanel.open({ windowId, tabId })
            opened = true
          } catch (error) {
            console.debug('Failed to open side panel, falling back to tab:', error)
          }
        }
      }
      if (!opened) {
        await Browser.tabs.create({ url: Browser.runtime.getURL(path) }).catch(() => {})
      }
    },
    [RuntimeMessage.RefreshMenu]: async () => {
      await refreshMenu()
    },
    [RuntimeMessage.PinTab]: async (message, sender) => {
      const requestedTabId = message.data?.tabId
      if (requestedTabId && !isExtensionPageSender(sender)) {
        throw new Error('Pinning another tab requires an extension page')
      }
      const tabId = requestedTabId || sender?.tab?.id
      if (!tabId) return

      await Browser.tabs.update(tabId, { pinned: true })
      if (message.data?.saveAsChatgptConfig) {
        let allowed = isExtensionPageSender(sender)
        if (!allowed && sender?.tab?.id === tabId && sender?.tab?.url) {
          try {
            allowed = new URL(sender.tab.url).hostname === 'chatgpt.com'
          } catch {
            allowed = false
          }
        }
        if (!allowed) {
          throw new Error('Saving the ChatGPT tab requires an extension page or chatgpt.com tab')
        }
        await setUserConfig({ chatgptTabId: tabId })
      }
    },
    [RuntimeMessage.ChatgptWebStopConversationSync]: (_message, sender) => {
      requireExtensionPageSender(sender, 'ChatGPT history sync controls require an extension page')
      return stopChatgptWebConversationCacheSyncWithFallback()
    },
    [RuntimeMessage.ChatgptWebUnlockConversationSync]: (_message, sender) => {
      requireExtensionPageSender(sender, 'ChatGPT history sync controls require an extension page')
      return unlockChatgptWebConversationSyncWithFallback()
    },
    [RuntimeMessage.ChatgptWebHydrateConversations]: (message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return runChatgptWebConversationHydrateWithFallback(message.data || {})
    },
    [RuntimeMessage.ChatgptWebStopConversationHydrate]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return stopChatgptWebConversationHydrateWithFallback()
    },
    [RuntimeMessage.ChatgptWebRetryHydrateFailure]: (message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return retryChatgptWebHydrateFailureWithFallback(message.data || {})
    },
    [RuntimeMessage.ChatgptWebClearHydrateFailures]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return clearChatgptWebHydrateFailuresWithFallback()
    },
    [RuntimeMessage.ChatgptWebResetHydrateCircuit]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return resetChatgptWebHydrateCircuitWithFallback()
    },
    [RuntimeMessage.ChatgptWebReconcileHydrate]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'ChatGPT history hydration controls require an extension page',
      )
      return reconcileChatgptWebHydrateStateWithFallback()
    },
    [RuntimeMessage.GeminiWebSyncConversations]: (message, sender) => {
      requireExtensionPageSender(sender, 'Gemini history sync controls require an extension page')
      return getGeminiHistorySyncController().syncConversationList(message.data || {})
    },
    [RuntimeMessage.GeminiWebStopConversationSync]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Gemini history sync controls require an extension page')
      return getGeminiHistorySyncController().stopConversationSync()
    },
    [RuntimeMessage.GeminiWebUnlockConversationSync]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Gemini history sync controls require an extension page')
      return getGeminiHistorySyncController().unlockConversationSync()
    },
    [RuntimeMessage.GeminiWebHydrateConversations]: (message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      const payload = message.data && typeof message.data === 'object' ? { ...message.data } : {}
      if (payload.order === 'oldest') payload.order = 'updated_asc'
      return getGeminiHistorySyncController().hydrateConversations(payload)
    },
    [RuntimeMessage.GeminiWebStopConversationHydrate]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      return getGeminiHistorySyncController().stopConversationHydrate()
    },
    [RuntimeMessage.GeminiWebRetryHydrateFailure]: (message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      return getGeminiHistorySyncController().retryHydrateFailure(message.data?.conversationId)
    },
    [RuntimeMessage.GeminiWebClearHydrateFailures]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      return getGeminiHistorySyncController().clearHydrateFailures()
    },
    [RuntimeMessage.GeminiWebResetHydrateCircuit]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      return getGeminiHistorySyncController().resetHydrateCircuit()
    },
    [RuntimeMessage.GeminiWebReconcileHydrate]: (_message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini history hydration controls require an extension page',
      )
      return getGeminiHistorySyncController().reconcileHydrateState()
    },
    [RuntimeMessage.GeminiWebReadConversationForExport]: (message, sender) => {
      requireExtensionPageSender(sender, 'Gemini history export requires an extension page')
      const { reference, conversationId, ...options } =
        message.data && typeof message.data === 'object' ? message.data : {}
      return getGeminiHistorySyncController().readConversationForExport(
        reference || conversationId || '',
        options,
      )
    },
    [RuntimeMessage.GeminiWebCacheMutation]: (message, sender) => {
      requireExtensionPageSender(
        sender,
        'Gemini conversation cache mutation requires an extension page',
      )
      return applyGeminiWebCacheMutation(message.data?.method, message.data?.payload)
    },
    [RuntimeMessage.ProtocolProbeRun]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Protocol checks require an extension page')
      return runProtocolProbeOnOpenTabs({ trigger: 'manual' })
    },
    [RuntimeMessage.GrokWebProbe]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Grok account refresh requires an extension page')
      return triggerManualGrokProbe()
    },
  }

  const contentScriptLegacyControls = new Set([
    RuntimeMessage.DeleteConversation,
    RuntimeMessage.Feedback,
  ])

  return (message, sender) => {
    if (legacyControlForMessage(message?.type)) {
      if (!contentScriptLegacyControls.has(message.type)) {
        requireExtensionPageSender(sender, 'Engine control requests require an extension page')
      }
      return executeLegacyEngineControl(message, sender)
    }
    const handler = routedHandlers[message?.type]
    if (!handler) return undefined
    return handler(message, sender)
  }
}
