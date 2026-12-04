import Browser from 'webextension-polyfill'
import { i18nReady } from '../_locales/i18n.mjs'
import { getUserConfig, setAccessToken } from '../config/storage.mjs'
import { isUsingChatgptWebModel } from '../config/predicates.mjs'
import {
  getChatGptAccessToken,
  handlePortError,
  registerPortListener,
} from '../services/wrappers.mjs'
import { generateAnswersWithChatgptWebApi } from '../services/apis/chatgpt-web.mjs'
import { refreshChatGptWebModelList } from '../services/model-lists.mjs'
import {
  getChatgptWebConversation,
  listChatgptWebConversations,
  refreshChatgptWebConversation,
  syncChatgptWebConversationCache,
} from '../services/clients/chatgpt-web/conversation-api.mjs'
import {
  listChatgptWebProjects,
  uploadChatgptWebImages,
} from '../services/clients/chatgpt-web/image-upload.mjs'
import { isDedicatedChatgptProxyTabUrl } from '../utils/chatgpt-proxy-tab.mjs'
import { ChatgptProxyControlAction, RuntimeMessage } from '../protocol/messages.mjs'
import { collectProtocolProbeSnapshotPayload } from './protocol-probe.mjs'

async function handleChatgptProxyRequest(session, requestId) {
  if (location.hostname !== 'chatgpt.com') return
  const port = Browser.runtime.connect({ name: `chatgpt-proxy-response:${requestId}` })
  let providerEntered = false
  try {
    await i18nReady
    const accessToken = await ensureChatgptAccessToken()
    if (isUsingChatgptWebModel(session)) {
      providerEntered = true
      await generateAnswersWithChatgptWebApi(port, session.question, session, accessToken)
    }
  } catch (err) {
    const error = err && typeof err === 'object' ? err : new Error(String(err))
    if (!providerEntered) error.chatgptWebNotDispatched = true
    handlePortError(session, port, error)
  } finally {
    try {
      port.disconnect()
    } catch {
      /* ignore */
    }
  }
}

async function ensureChatgptAccessToken() {
  try {
    return await getChatGptAccessToken()
  } catch {
    const resp = await fetch('https://chatgpt.com/api/auth/session')
    const data = await resp.json().catch(() => ({}))
    if (!data.accessToken) throw new Error('UNAUTHORIZED')
    await setAccessToken(data.accessToken)
    return data.accessToken
  }
}

async function handleChatgptProxyControlRequest(action, payload = {}) {
  if (location.hostname !== 'chatgpt.com') {
    throw new Error('ChatGPT proxy control requests require an open chatgpt.com tab')
  }

  await i18nReady
  const accessToken = await ensureChatgptAccessToken()

  switch (action) {
    case ChatgptProxyControlAction.ListProjects:
      return await listChatgptWebProjects(payload)
    case ChatgptProxyControlAction.UploadImages:
      return await uploadChatgptWebImages(payload)
    case ChatgptProxyControlAction.ListConversations:
      return await listChatgptWebConversations(payload || {})
    case ChatgptProxyControlAction.GetConversation:
      return await getChatgptWebConversation(payload || {})
    case ChatgptProxyControlAction.RefreshConversation:
      return await refreshChatgptWebConversation(payload || {})
    case ChatgptProxyControlAction.SyncConversations:
      return await syncChatgptWebConversationCache(payload || {})
    case ChatgptProxyControlAction.ListModels:
      return await refreshChatGptWebModelList({ accessToken })
    default:
      throw new Error(`Unsupported proxy control action: ${action}`)
  }
}

async function overwriteAccessToken() {
  if (location.hostname !== 'chatgpt.com') return

  // Native site features must not acquire provider sessions when that engine is off.
  if ((await getUserConfig()).chatgptWebEnabled === false) return

  let data
  if (location.pathname === '/api/auth/session') {
    const response = document.querySelector('pre').textContent
    try {
      data = JSON.parse(response)
    } catch (error) {
      console.error('json error', error)
    }
  } else {
    const resp = await fetch('https://chatgpt.com/api/auth/session')
    data = await resp.json().catch(() => ({}))
  }
  if (data && data.accessToken) {
    await setAccessToken(data.accessToken)
  }
}

async function prepareForForegroundRequests() {
  if (location.hostname !== 'chatgpt.com' || location.pathname === '/auth/login') return
  if ((await getUserConfig()).chatgptWebEnabled === false) return
  await i18nReady

  if (isDedicatedChatgptProxyTabUrl(window.location.href)) {
    await Browser.runtime.sendMessage({
      type: RuntimeMessage.SetChatgptTab,
      data: {},
    })
  }

  registerPortListener(async (session, port) => {
    if (isUsingChatgptWebModel(session)) {
      const accessToken = await getChatGptAccessToken()
      await generateAnswersWithChatgptWebApi(port, session.question, session, accessToken)
    }
  })
}

async function run() {
  if (window.__chatgptbox_chatgpt_proxy_loaded) return
  window.__chatgptbox_chatgpt_proxy_loaded = true

  Browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === RuntimeMessage.ChatgptProxyRequest) {
      handleChatgptProxyRequest(message.data.session, message.data.requestId)
      return false
    } else if (message.type === RuntimeMessage.ChatgptProxyControlRequest) {
      void handleChatgptProxyControlRequest(message.data?.action, message.data?.payload)
        .then((data) => sendResponse({ ok: true, data }))
        .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }))
      return true
    } else if (message.type === RuntimeMessage.ProtocolProbeCollect) {
      const payload = collectProtocolProbeSnapshotPayload(
        message.data?.trigger || 'collect_request',
      )
      sendResponse(
        payload ? { ok: true, data: payload } : { ok: false, error: 'no spec for this host' },
      )
      return false
    }
  })

  overwriteAccessToken().catch((e) => console.debug('overwriteAccessToken failed:', e))
  await prepareForForegroundRequests()
}

run()
