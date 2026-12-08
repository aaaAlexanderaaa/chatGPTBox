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
  applyLocalSessionMutation,
  registerLocalSessionMutationOwner,
} from '../services/local-session.mjs'
import { setNativePasteEnabled } from './native-paste-activation.mjs'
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
import { handleDshModuleMessage } from '../modules/background-services.mjs'

export function createMessageRouter() {
  registerChatgptWebCacheMutationOwner()
  registerLocalSessionMutationOwner()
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
  const routedHandlers = {
    [RuntimeMessage.EngineRequest]: (message, sender) =>
      engineRequestReply(message.data || {}, sender),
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
      await Browser.tabs.create({
        url: message.data.url,
        pinned: message.data.pinned,
      })
      if (message.data.jumpBack) {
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
    [RuntimeMessage.ActivateUrl]: async (message) => {
      await Browser.tabs.update(message.data.tabId, { active: true })
    },
    [RuntimeMessage.OpenUrl]: async (message) => {
      openUrl(message.data.url)
    },
    [RuntimeMessage.OpenChatWindow]: async () => {
      const config = await getUserConfig()
      const url = Browser.runtime.getURL('IndependentPanel.html')
      const tabs = await Browser.tabs.query({ url: url, windowType: 'popup' })
      if (!config.alwaysCreateNewConversationWindow && tabs.length > 0)
        await Browser.windows.update(tabs[0].windowId, { focused: true })
      else
        await Browser.windows.create({
          url: url,
          type: 'popup',
          width: 500,
          height: 650,
        })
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
      // eslint-disable-next-line no-undef
      if (typeof chrome !== 'undefined' && chrome.sidePanel) {
        // Extension pages (e.g. the dsh cockpit) have no sender.tab — fall
        // back to the tab the user is currently looking at.
        let tabId = message?.data?.tabId || sender?.tab?.id
        let windowId = message?.data?.windowId || sender?.tab?.windowId
        if (!tabId) {
          const [activeTab] = await Browser.tabs.query({ active: true, currentWindow: true })
          tabId = activeTab?.id
          windowId = windowId || activeTab?.windowId
        }
        const requestedPath = message?.data?.path
        // Surfaces may ask for a specific panel page (e.g. the dsh cockpit
        // narrow layout); whitelist extension pages so this can never be
        // pointed outside the extension.
        const path = whitelistSidePanelPath(requestedPath)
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
          } catch (error) {
            console.debug('Failed to open side panel:', error)
          }
        }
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
    [RuntimeMessage.ProtocolProbeRun]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Protocol checks require an extension page')
      return runProtocolProbeOnOpenTabs({ trigger: 'manual' })
    },
    [RuntimeMessage.GrokWebProbe]: (_message, sender) => {
      requireExtensionPageSender(sender, 'Grok account refresh requires an extension page')
      return triggerManualGrokProbe()
    },
    [RuntimeMessage.DshModuleDiagnose]: (message, sender) => handleDshModuleMessage(message, sender),
    [RuntimeMessage.DshModuleWorkspaces]: (message, sender) =>
      handleDshModuleMessage(message, sender),
    [RuntimeMessage.DshModuleRespond]: (message, sender) => handleDshModuleMessage(message, sender),
  }

  return (message, sender) => {
    if (legacyControlForMessage(message?.type)) return executeLegacyEngineControl(message, sender)
    const handler = routedHandlers[message?.type]
    if (!handler) return undefined
    return handler(message, sender)
  }
}
