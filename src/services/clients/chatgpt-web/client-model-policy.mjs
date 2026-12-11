import { t } from 'i18next'
import {
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../../../config/limits.mjs'
import { getUserConfig } from '../../../config/storage.mjs'
import { getChatGptAccessToken } from '../../wrappers.mjs'
import {
  clampChatgptWebThinkingEffort,
  isChatgptWebThinkingEffort,
  needsChatgptWebThinkingEffort,
  requiresChatgptWebExtendedThinkingEffort,
} from './thinking.mjs'
import {
  CHATGPT_WEB_CHAT_MODELS_PATH,
  CHATGPT_WEB_WORK_MODELS_PATH,
  mergeChatgptWebModelCatalogs,
} from './catalog.mjs'

export const LEGACY_CHATGPT_WEB_MODEL_SLUGS = new Set([
  'auto',
  'gpt-4',
  'gpt-4o',
  'gpt-4o-mini',
  'text-davinci-002-render-sha-mobile',
  'gpt-4-mobile',
])

export async function chatgptBackendRequest(token, method, path, data) {
  const apiUrl = (await getUserConfig()).customChatGptWebApiUrl
  const send = (authToken) =>
    fetch(`${apiUrl}/backend-api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(data),
    })
  let response = await send(token)
  if (response?.status === 401 && method === 'GET') {
    const refreshed = await getChatGptAccessToken({ forceRefresh: true }).catch(() => '')
    if (refreshed && refreshed !== token) {
      response = await send(refreshed)
    }
  }
  const responseText = await response.text()
  console.debug(`request: ${path}`, responseText)
  return { response, responseText }
}

export async function sendMessageFeedback(token, data) {
  await chatgptBackendRequest(token, 'POST', '/conversation/message_feedback', data)
}

export async function setConversationProperty(token, conversationId, propertyObject) {
  await chatgptBackendRequest(token, 'PATCH', `/conversation/${conversationId}`, propertyObject)
}

export async function deleteConversation(token, conversationId) {
  if (conversationId) await setConversationProperty(token, conversationId, { is_visible: false })
}

export async function sendModerations(token, question, conversationId, messageId) {
  await chatgptBackendRequest(token, 'POST', `/moderations`, {
    conversation_id: conversationId,
    input: question,
    message_id: messageId,
    model: 'text-moderation-playground',
  })
}

async function fetchChatgptWebModelsPayload(token, path, transport) {
  try {
    if (transport) {
      const response = await transport.fetch(`https://chatgpt.com/backend-api${path}`, {
        signal: transport.signal,
      })
      return response.ok ? await response.json() : null
    }
    const { response, responseText } = await chatgptBackendRequest(token, 'GET', path)
    if (!response?.ok) return null
    return JSON.parse(responseText)
  } catch {
    return null
  }
}

/**
 * Official ChatGPT issues two catalog requests:
 * Chat/Latest `GET /models` (Auto, Thinking, Pro) and Work `GET /tpp/models/`
 * (`*-wm`, `is_work_mode_model`). Keep both, but never treat Work as Chat.
 */
export async function getChatgptWebModelCatalogs(token, transport) {
  const [chatPayload, workPayload] = await Promise.all([
    fetchChatgptWebModelsPayload(token, CHATGPT_WEB_CHAT_MODELS_PATH, transport),
    fetchChatgptWebModelsPayload(token, CHATGPT_WEB_WORK_MODELS_PATH, transport),
  ])
  return mergeChatgptWebModelCatalogs(chatPayload, workPayload)
}

export async function getModels(token, transport) {
  const catalog = await getChatgptWebModelCatalogs(token, transport)
  return catalog.slugs
}

export function resolveChatgptWebModel({
  selectedModel,
  availableModels,
  fallbackModel = CHATGPT_WEB_DEFAULT_MODEL_SLUG,
}) {
  const normalizedSelectedModel =
    typeof selectedModel === 'string' ? selectedModel.trim() : selectedModel
  const hasExplicitSelection =
    typeof normalizedSelectedModel === 'string' && normalizedSelectedModel.length > 0
  const selectedIsLegacy = LEGACY_CHATGPT_WEB_MODEL_SLUGS.has(normalizedSelectedModel)

  if (hasExplicitSelection && !selectedIsLegacy) {
    if (Array.isArray(availableModels) && availableModels.length > 0) {
      if (availableModels.includes(normalizedSelectedModel)) {
        return {
          model: normalizedSelectedModel,
          selectionReason: 'selected_in_catalog',
          catalogHit: true,
        }
      }
      // Keep explicit user choice even if /models does not currently include it.
      return {
        model: normalizedSelectedModel,
        selectionReason: 'selected_forced_not_in_catalog',
        catalogHit: false,
      }
    }
    return {
      model: normalizedSelectedModel,
      selectionReason: 'selected_without_catalog',
      catalogHit: null,
    }
  }

  if (Array.isArray(availableModels) && availableModels.length > 0) {
    if (availableModels.includes(fallbackModel)) {
      return {
        model: fallbackModel,
        selectionReason: hasExplicitSelection
          ? 'legacy_selected_fallback_default'
          : 'default_fallback',
        catalogHit: true,
      }
    }
    const modernCandidate = availableModels.find(
      (slug) => !LEGACY_CHATGPT_WEB_MODEL_SLUGS.has(slug),
    )
    if (modernCandidate) {
      return {
        model: modernCandidate,
        selectionReason: hasExplicitSelection
          ? 'legacy_selected_fallback_modern'
          : 'fallback_modern_candidate',
        catalogHit: true,
      }
    }
    return {
      model: availableModels[0],
      selectionReason: hasExplicitSelection
        ? 'legacy_selected_fallback_first'
        : 'fallback_first_catalog',
      catalogHit: true,
    }
  }

  if (hasExplicitSelection && selectedIsLegacy) {
    return {
      model: fallbackModel,
      selectionReason: 'legacy_selected_without_catalog',
      catalogHit: null,
    }
  }
  return {
    model: fallbackModel,
    selectionReason: 'default_without_catalog',
    catalogHit: null,
  }
}

export function resolveThinkingEffortForModel(modelSlug, config, override) {
  if (!needsChatgptWebThinkingEffort(modelSlug)) return null
  if (isChatgptWebThinkingEffort(override)) {
    return clampChatgptWebThinkingEffort(modelSlug, override)
  }
  if (requiresChatgptWebExtendedThinkingEffort(modelSlug)) {
    return clampChatgptWebThinkingEffort(modelSlug, 'extended')
  }
  if (isChatgptWebThinkingEffort(config?.chatgptWebThinkingEffort)) {
    return clampChatgptWebThinkingEffort(modelSlug, config.chatgptWebThinkingEffort)
  }
  return clampChatgptWebThinkingEffort(modelSlug, CHATGPT_WEB_DEFAULT_THINKING_EFFORT)
}

export async function getArkoseToken(config) {
  if (!config.chatgptArkoseReqUrl)
    throw new Error(
      t('Please login at https://chatgpt.com first') +
        '\n\n' +
        t(
          "Please keep https://chatgpt.com open and try again. If it still doesn't work, type some characters in the input box of chatgpt web page and try again.",
        ),
    )
  const arkoseToken = await fetch(
    config.chatgptArkoseReqUrl + '?' + config.chatgptArkoseReqParams,
    {
      method: 'POST',
      body: config.chatgptArkoseReqForm,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      },
    },
  )
    .then((resp) => resp.json())
    .then((resp) => resp.token)
    .catch(() => null)
  if (!arkoseToken)
    throw new Error(
      t('Failed to get arkose token.') +
        '\n\n' +
        t(
          "Please keep https://chatgpt.com open and try again. If it still doesn't work, type some characters in the input box of chatgpt web page and try again.",
        ),
    )
  return arkoseToken
}
