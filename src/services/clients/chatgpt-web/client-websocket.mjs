import { getUserConfig } from '../../../config/storage.mjs'
import {
  base64ToUint8Array,
  createChatgptWebWebsocketBodyParser,
  createChatgptWebWebsocketRequestController,
} from './websocket-state.mjs'
import { chatgptBackendRequest } from './client-model-policy.mjs'
import { appendChatgptWebDebugLog, truncateString } from './client-debug.mjs'

export async function getChatgptWebAccountContext(accessToken) {
  const responseText = (
    await chatgptBackendRequest(accessToken, 'GET', '/accounts/check/v4-2023-04-27')
  ).responseText
  return {
    sharedWebsocket: responseText.includes('shared_websocket'),
  }
}

export async function isNeedWebsocket(accessToken) {
  return (await getChatgptWebAccountContext(accessToken)).sharedWebsocket
}

export async function sendWebsocketConversation(accessToken, options) {
  const apiUrl = (await getUserConfig()).customChatGptWebApiUrl
  const response = await fetch(`${apiUrl}/backend-api/conversation`, options).then((r) => r.json())
  console.debug(`request: ws /conversation`, response)
  return { conversationId: response.conversation_id, wsRequestId: response.websocket_request_id }
}

export async function stopWebsocketConversation(accessToken, conversationId, wsRequestId) {
  await chatgptBackendRequest(accessToken, 'POST', '/stop_conversation', {
    conversation_id: conversationId,
    websocket_request_id: wsRequestId,
  })
}

let websocket
let expiresAt
let wsCallbacks = []

function removeWsCallback(callback) {
  wsCallbacks = wsCallbacks.filter((entry) => entry !== callback)
}

function notifyPendingWsCallbacks(error) {
  const callbacks = wsCallbacks.slice()
  wsCallbacks = []
  callbacks.forEach((entry) => {
    try {
      entry.onClose?.(error)
    } catch (callbackError) {
      console.debug('websocket close callback failed', callbackError)
    }
  })
}

export async function registerWebsocket(accessToken) {
  if (websocket && new Date() < expiresAt - 300000) return true

  const response = JSON.parse(
    (await chatgptBackendRequest(accessToken, 'POST', '/register-websocket')).responseText,
  )
  if (!response.wss_url) {
    throw new Error('Websocket unavailable')
  }
  return new Promise((resolve, reject) => {
    websocket = new WebSocket(response.wss_url)
    websocket.onopen = () => {
      console.debug('global websocket opened')
      resolve(true)
    }
    websocket.onerror = (err) => {
      websocket = null
      expiresAt = null
      reject(err)
    }
    websocket.onclose = () => {
      websocket = null
      expiresAt = null
      console.debug('global websocket closed')
      notifyPendingWsCallbacks(new Error('ChatGPT websocket closed before response completed'))
    }
    websocket.onmessage = (event) => {
      wsCallbacks.forEach((entry) => entry.onMessage?.(event))
    }
    expiresAt = new Date(response.expires_at)
  })
}

export async function runLegacyWebsocketStream({
  accessToken,
  config,
  session,
  options,
  usedModel,
  dispatch,
  handleMessage,
  finalizeMessage,
  emitSessionUpdate,
  markReplayUnsafe,
  isResponseMetaLogged,
  markResponseMetaLogged,
}) {
  try {
    await registerWebsocket(accessToken)
  } catch (error) {
    console.debug('websocket registration failed, falling back to SSE', error)
    void appendChatgptWebDebugLog(config, 'websocket-register-failed', {
      error: error?.message || String(error),
    })
  }

  await new Promise((resolve, reject) => {
    let wsCallback
    const requestController = createChatgptWebWebsocketRequestController({
      session,
      handleMessage,
      finishMessage: () => {
        void finalizeMessage('websocket_done').then(resolve, reject)
      },
      failMessage: (error) => {
        void finalizeMessage('websocket_closed', error).then(resolve, reject)
      },
      cleanup: () => {
        if (wsCallback) removeWsCallback(wsCallback)
      },
    })
    const bodyParsers = new Map()

    const getBodyParser = (conversationId) => {
      if (!bodyParsers.has(conversationId)) {
        bodyParsers.set(
          conversationId,
          createChatgptWebWebsocketBodyParser({
            handleMessage(data) {
              console.debug('ws message', data)
              requestController.handleSocketEvent({
                type: 'message',
                conversationId,
                data,
              })
            },
            handleDone() {
              console.debug('ws message', '[DONE]')
              bodyParsers.delete(conversationId)
              requestController.handleSocketEvent({
                type: 'done',
                conversationId,
                data: null,
              })
            },
            handleParseError(error) {
              console.debug('json error', error)
            },
          }),
        )
      }
      return bodyParsers.get(conversationId)
    }

    wsCallback = {
      onMessage(event) {
        let wsData
        try {
          wsData = JSON.parse(event.data)
        } catch (error) {
          console.debug('json error', error)
          return
        }
        if (wsData.type !== 'http.response.body') return
        try {
          const bodyBytes = base64ToUint8Array(wsData.body)
          if (!isResponseMetaLogged()) {
            const body = new TextDecoder('utf-8').decode(bodyBytes)
            const trimmedBody = body.trim()
            if (trimmedBody && trimmedBody !== '[DONE]' && trimmedBody !== 'data: [DONE]') {
              markResponseMetaLogged()
              void appendChatgptWebDebugLog(config, 'wire-response-meta', {
                transport: 'websocket',
                responseChunkRawJson: truncateString(body, 16000),
              })
            }
          }
          getBodyParser(wsData.conversation_id).feed(bodyBytes)
        } catch (error) {
          console.debug('json error', error)
          requestController.handleSocketClose(error)
        }
      },
      onClose(error) {
        requestController.handleSocketClose(error)
      },
    }
    wsCallbacks.push(wsCallback)
    ;(async () => {
      try {
        const { conversationId, wsRequestId } = await sendWebsocketConversation(
          accessToken,
          options,
        )
        dispatch.committed = true
        const dispatchResult = requestController.confirmDispatch({
          conversationId,
          wsRequestId,
        })
        if (!dispatchResult.accepted || dispatchResult.settled) return

        void appendChatgptWebDebugLog(config, 'websocket-dispatch', {
          conversationId,
          wsRequestId,
          model: usedModel,
        })
        emitSessionUpdate(true)

        if (dispatchResult.bufferedCount > 0) {
          void appendChatgptWebDebugLog(config, 'websocket-buffer-flush', {
            bufferedCount: dispatchResult.bufferedCount,
            conversationId,
            model: usedModel,
          })
        }
      } catch (error) {
        requestController.handleSocketClose(markReplayUnsafe(error))
      }
    })()
  })
}
