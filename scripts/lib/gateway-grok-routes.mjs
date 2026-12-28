/* eslint-env node */
import { grokWriteOperationPath } from './grok-conversation-routes.mjs'
import {
  PayloadTooLargeError,
  readBodyObject as defaultReadBodyObject,
  sendJson,
} from './gateway-http-utils.mjs'

const BRIDGE_DISCONNECTED_ERROR = {
  error: {
    message: 'Extension bridge not connected. Open the API Server page in the extension first.',
    type: 'server_error',
  },
}

export function createGatewayGrokHandlers({
  bridge,
  writeOps,
  operationLedger,
  readBodyObject = defaultReadBodyObject,
}) {
  async function handleGrokConversationList(url, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      const pageSize = Number(url.searchParams.get('limit') || url.searchParams.get('pageSize') || 20)
      const result = await bridge.sendControlRequestToBridge('grok_web_list_conversations', {
        pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 20,
      })
      if (result == null) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message:
                'Grok conversation list returned null from the extension bridge. Restart the local API server, rebuild/reload the extension, and retry.',
              type: 'server_error',
            },
          }),
        )
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message, type: 'server_error' } }))
    }
  }

  async function handleGrokConversationGet(conversationId, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      const result = await bridge.sendControlRequestToBridge('grok_web_get_conversation', {
        conversationId,
      })
      if (result == null) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message:
                'Grok conversation get returned null from the extension bridge. Restart the local API server, rebuild/reload the extension, and retry.',
              type: 'server_error',
            },
          }),
        )
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message, type: 'server_error' } }))
    }
  }

  async function handleGrokConversationRefresh(conversationId, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      // Refresh is a re-GET of the snapshot — no ChatGPT-style resume/conduit.
      const result = await bridge.sendControlRequestToBridge('grok_web_refresh_conversation', {
        conversationId,
      })
      if (result == null) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message:
                'Grok conversation refresh returned null from the extension bridge. Restart the local API server, rebuild/reload the extension, and retry.',
              type: 'server_error',
            },
          }),
        )
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message, type: 'server_error' } }))
    }
  }

  async function handleGrokConversationCreate(req, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    let body
    try {
      body = await readBodyObject(req)
    } catch (error) {
      if (
        error instanceof PayloadTooLargeError ||
        error?.statusCode === 413 ||
        error?.status === 413
      ) {
        sendJson(res, 413, {
          error: {
            message: error.message || 'Request body too large',
            type: 'invalid_request_error',
            dispatched: false,
          },
        })
        return
      }
      throw error
    }
    const query =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.message === 'string' && body.message.trim()) ||
      (typeof body.raw === 'string' && body.raw.trim()) ||
      ''
    if (!query) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { message: 'query is required', type: 'invalid_request_error', retryable: false },
        }),
      )
      return
    }
    const operationBegin = writeOps.beginWriteOperation(req, grokWriteOperationPath('create'), body)
    if (writeOps.respondForControlWriteOperation(res, operationBegin)) return
    const operation = operationBegin.record
    res.setHeader('X-Operation-Id', operation.operationId)

    try {
      const result = await bridge.sendControlRequestToBridge(
        'grok_web_create_conversation',
        {
          query,
          model: body.model,
          operationId: operation.operationId,
        },
        Math.min(60_000, bridge.bridgeRuntimeConfig.requestTimeoutMs),
      )
      if (result?.dispatched === false) {
        writeOps.respondGrokNotDispatched(res, operation, result)
        return
      }
      if (result == null || typeof result?.conversationId !== 'string' || !result.conversationId) {
        throw new Error('Conversation creation returned no conversation ID')
      }
      operationLedger.complete(operation, result)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      writeOps.respondGrokWriteFailure(res, operation, error)
    }
  }

  async function handleGrokConversationMessage(req, res, conversationId) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    let body
    try {
      body = await readBodyObject(req)
    } catch (error) {
      if (
        error instanceof PayloadTooLargeError ||
        error?.statusCode === 413 ||
        error?.status === 413
      ) {
        sendJson(res, 413, {
          error: {
            message: error.message || 'Request body too large',
            type: 'invalid_request_error',
            dispatched: false,
          },
        })
        return
      }
      throw error
    }
    const query =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.message === 'string' && body.message.trim()) ||
      (typeof body.raw === 'string' && body.raw.trim()) ||
      ''
    if (!query) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { message: 'query is required', type: 'invalid_request_error', retryable: false },
        }),
      )
      return
    }
    const previousResponseID =
      typeof body.previousResponseID === 'string' ? body.previousResponseID.trim() : ''
    if (!previousResponseID) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'previousResponseID is required to continue a Grok conversation',
            type: 'invalid_request_error',
            retryable: false,
          },
        }),
      )
      return
    }
    const route = grokWriteOperationPath('messages', conversationId)
    const operationBegin = writeOps.beginWriteOperation(req, route, body)
    if (writeOps.respondForControlWriteOperation(res, operationBegin)) return
    const operation = operationBegin.record
    res.setHeader('X-Operation-Id', operation.operationId)

    try {
      const result = await bridge.sendControlRequestToBridge(
        'grok_web_send_conversation_message',
        {
          conversationId,
          query,
          model: body.model,
          previousResponseID,
          operationId: operation.operationId,
        },
        Math.min(60_000, bridge.bridgeRuntimeConfig.requestTimeoutMs),
      )
      if (result?.dispatched === false) {
        writeOps.respondGrokNotDispatched(res, operation, result)
        return
      }
      if (result == null) throw new Error('Conversation message returned no acknowledgement')
      operationLedger.complete(operation, result)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      writeOps.respondGrokWriteFailure(res, operation, error)
    }
  }

  return {
    handleGrokConversationList,
    handleGrokConversationGet,
    handleGrokConversationRefresh,
    handleGrokConversationCreate,
    handleGrokConversationMessage,
  }
}
