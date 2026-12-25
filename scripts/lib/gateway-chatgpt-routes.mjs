/* eslint-env node */
import { normalizeChatgptProjectId } from '../../src/services/clients/chatgpt-web/image-content.mjs'
import { getChatgptWebThinkingEffortOverride } from '../../src/services/clients/chatgpt-web/thinking.mjs'
import { respondChatgptNotDispatched } from './chatgpt-write-operations.mjs'
import {
  projectChatgptConversationSnapshot,
  projectChatgptRefreshResult,
  projectChatgptTurnStatus,
  readHeaderFormat,
  readQueryFormat,
  resolveOutputFormat,
} from './output-format.mjs'
import {
  readBody as defaultReadBody,
  readBodyObject as defaultReadBodyObject,
  sendJson,
} from './gateway-http-utils.mjs'

const BRIDGE_DISCONNECTED_ERROR = {
  error: {
    message: 'Extension bridge not connected. Open the API Server page in the extension first.',
    type: 'server_error',
  },
}

export function createGatewayChatgptHandlers({
  bridge,
  writeOps,
  operationLedger,
  attachmentStore,
  imageSendOperations,
  readBody = defaultReadBody,
  readBodyObject = defaultReadBodyObject,
}) {
  async function handleChatgptConversationList(url, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      if (url.searchParams.get('force_sync') === 'true') {
        await bridge.sendControlRequestToBridge('chatgpt_web_sync_conversations', {
          mode: 'full',
          automatic: false,
          reason: 'gateway_force_sync',
          includeArchived: url.searchParams.get('is_archived') === 'true',
        })
      }
      const result = await bridge.sendControlRequestToBridge('chatgpt_web_list_conversations', {
        offset: url.searchParams.get('offset') || 0,
        limit: url.searchParams.get('limit') || 28,
        order: url.searchParams.get('order') || 'updated',
        isArchived: url.searchParams.get('is_archived') || false,
        isStarred: url.searchParams.get('is_starred') || false,
      })
      if (result == null) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message:
                'ChatGPT conversation list returned null from the extension bridge. Restart the local API server, rebuild/reload the extension, and retry.',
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

  async function handleAttachmentUpload(req, res) {
    try {
      const body = JSON.parse(await readBody(req))
      sendJson(res, 201, attachmentStore.put(body))
    } catch (error) {
      const status = error?.statusCode === 413 || error?.status === 413 ? 413 : 400
      sendJson(res, status, { error: { message: error.message, dispatched: false } })
    }
  }

  function handlePreparedSend(req, res, body, payload) {
    if (
      !body.attachments &&
      !body.attachment_ids &&
      !body.project_id &&
      !body.projectId &&
      body.async !== true
    )
      return false
    try {
      const attachmentIds = body.attachments || body.attachment_ids || []
      if (
        !Array.isArray(attachmentIds) ||
        attachmentIds.length > 4 ||
        attachmentIds.some((id) => typeof id !== 'string' || !/^img-[a-f0-9]{64}$/.test(id))
      )
        throw new Error('attachments must contain up to 4 gateway image IDs')
      const projectId = normalizeChatgptProjectId(body.project_id || body.projectId)
      const route = payload.conversationId
        ? `/chatgpt/conversations/${payload.conversationId}/messages`
        : '/chatgpt/conversations'
      const begin = writeOps.beginWriteOperation(req, route, body)
      if (begin.kind === 'rejected') {
        writeOps.respondForExistingOperation(res, begin)
        return true
      }
      if (begin.kind === 'missing') {
        sendJson(res, 400, begin.error)
        return true
      }
      if (begin.kind === 'conflict' || (begin.kind === 'existing' && !begin.record.phase)) {
        writeOps.respondForControlWriteOperation(res, begin)
        return true
      }
      const record = begin.record
      imageSendOperations.start(
        record,
        { ...payload, attachmentIds, projectId },
        payload.conversationId
          ? 'chatgpt_web_send_conversation_message'
          : 'chatgpt_web_create_conversation',
      )
      res.setHeader('X-Operation-Id', record.operationId)
      sendJson(res, 202, imageSendOperations.snapshot(record))
    } catch (error) {
      sendJson(res, 400, { error: { message: error.message, dispatched: false } })
    }
    return true
  }

  async function handleChatgptProjects(url, res) {
    try {
      const result = await bridge.sendControlRequestToBridge('chatgpt_web_list_projects', {
        cursor: url.searchParams.get('cursor') || undefined,
      })
      sendJson(res, 200, result)
    } catch (error) {
      sendJson(res, 503, { error: { message: error.message } })
    }
  }

  async function handleChatgptConversationCreate(req, res) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    const body = await readBodyObject(req)
    let thinkingEffort
    try {
      thinkingEffort = getChatgptWebThinkingEffortOverride(body)
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { message: error.message, type: 'invalid_request_error', retryable: false },
        }),
      )
      return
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
    if (handlePreparedSend(req, res, body, { query, model: body.model, thinkingEffort })) return
    const operationBegin = writeOps.beginWriteOperation(req, '/chatgpt/conversations', body)
    if (writeOps.respondForControlWriteOperation(res, operationBegin)) return
    const operation = operationBegin.record
    res.setHeader('X-Operation-Id', operation.operationId)

    try {
      const result = await bridge.sendControlRequestToBridge(
        'chatgpt_web_create_conversation',
        {
          query,
          model: body.model,
          thinkingEffort,
          operationId: operation.operationId,
        },
        Math.min(60_000, bridge.bridgeRuntimeConfig.requestTimeoutMs),
      )
      if (respondChatgptNotDispatched(res, operationLedger, operation, result)) return
      if (result == null || typeof result?.conversationId !== 'string' || !result.conversationId) {
        throw new Error('Conversation creation returned no conversation ID')
      }
      operationLedger.complete(operation, result)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      if (
        respondChatgptNotDispatched(
          res,
          operationLedger,
          operation,
          error.dispatched === false
            ? { dispatched: false, error: error.message, code: error.code }
            : null,
        )
      )
        return
      writeOps.markOperationAmbiguous(operation, error)
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(writeOps.makeAmbiguousDispatchError(operation, error.message)))
    }
  }

  async function handleChatgptConversationGet(conversationId, url, res, req) {
    let outputFormat
    try {
      outputFormat = resolveOutputFormat({
        query: readQueryFormat(url.searchParams),
        header: readHeaderFormat(req?.headers),
      })
    } catch (error) {
      sendJson(res, 400, {
        error: { message: error.message, type: 'invalid_request_error', code: error.code },
      })
      return
    }

    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      const result = await bridge.sendControlRequestToBridge('chatgpt_web_get_conversation', {
        conversationId,
        userMessageId: url.searchParams.get('user_message_id') || undefined,
        assistantMessageId: url.searchParams.get('assistant_message_id') || undefined,
        think: url.searchParams.get('think') === 'true',
        forceRefresh: url.searchParams.get('force_refresh') === 'true',
      })
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'X-ChatGPTBox-Output-Format': outputFormat,
      })
      res.end(JSON.stringify(projectChatgptConversationSnapshot(result, outputFormat)))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message, type: 'server_error' } }))
    }
  }

  // Normal polls read the local snapshot. An explicit recovery check reconciles
  // the exact turn with a bounded upstream GET when the live completion is lost.
  async function handleChatgptTurnStatus(conversationId, messageId, url, res, req) {
    let outputFormat
    try {
      outputFormat = resolveOutputFormat({
        query: readQueryFormat(url.searchParams),
        header: readHeaderFormat(req?.headers),
      })
    } catch (error) {
      sendJson(res, 400, {
        error: { message: error.message, type: 'invalid_request_error', code: error.code },
      })
      return
    }

    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: { message: 'Extension bridge not connected' } }))
      return
    }
    try {
      const result = await bridge.sendControlRequestToBridge('chatgpt_web_get_turn_status', {
        conversationId,
        messageId,
        recover: url.searchParams.get('recover') === 'true',
      })
      res.writeHead(result ? 200 : 404, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...(result ? { 'X-ChatGPTBox-Output-Format': outputFormat } : {}),
      })
      res.end(
        JSON.stringify(
          result
            ? projectChatgptTurnStatus(result, outputFormat)
            : {
                error: {
                  code: 'turn_status_not_found',
                  message:
                    'No local turn status matches these IDs. Check the conversationId and messageId from the create or follow-up acknowledgement. If the record expired, inspect the existing conversation instead of sending a new prompt to test the connection.',
                  type: 'not_found',
                  retryable: false,
                },
              },
        ),
      )
    } catch (error) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: { message: error.message } }))
    }
  }

  async function handleChatgptConversationRefresh(req, res, conversationId, url) {
    const body = await readBodyObject(req)
    let outputFormat
    try {
      outputFormat = resolveOutputFormat({
        query: readQueryFormat(url?.searchParams),
        header: readHeaderFormat(req.headers),
        body: body.format,
      })
    } catch (error) {
      sendJson(res, 400, {
        error: { message: error.message, type: 'invalid_request_error', code: error.code },
      })
      return
    }

    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    try {
      const result = await bridge.sendControlRequestToBridge('chatgpt_web_refresh_conversation', {
        conversationId,
        userMessageId: body.userMessageId,
        assistantMessageId: body.assistantMessageId,
        offset: body.offset,
        preferResume: body.preferResume,
        resumeTimeoutMs: body.resumeTimeoutMs,
        conduitToken: body.conduitToken,
        think: body.think,
      })
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'X-ChatGPTBox-Output-Format': outputFormat,
      })
      res.end(JSON.stringify(projectChatgptRefreshResult(result, outputFormat)))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message, type: 'server_error' } }))
    }
  }

  async function handleChatgptConversationMessage(req, res, conversationId) {
    if (!bridge.isBridgeConnected()) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(BRIDGE_DISCONNECTED_ERROR))
      return
    }

    const body = await readBodyObject(req)
    let thinkingEffort
    try {
      thinkingEffort = getChatgptWebThinkingEffortOverride(body)
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { message: error.message, type: 'invalid_request_error', retryable: false },
        }),
      )
      return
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
    const route = `/chatgpt/conversations/${conversationId}/messages`
    if (
      handlePreparedSend(req, res, body, {
        query,
        conversationId,
        model: body.model,
        thinkingEffort,
        think: body.think === true,
      })
    )
      return
    const operationBegin = writeOps.beginWriteOperation(req, route, body)
    if (writeOps.respondForControlWriteOperation(res, operationBegin)) return
    const operation = operationBegin.record
    res.setHeader('X-Operation-Id', operation.operationId)

    try {
      const result = await bridge.sendControlRequestToBridge(
        'chatgpt_web_send_conversation_message',
        {
          conversationId,
          query,
          model: body.model,
          thinkingEffort,
          think: body.think === true,
          operationId: operation.operationId,
        },
        Math.min(60_000, bridge.bridgeRuntimeConfig.requestTimeoutMs),
      )
      if (respondChatgptNotDispatched(res, operationLedger, operation, result)) return
      if (result == null) throw new Error('Conversation message returned no acknowledgement')
      operationLedger.complete(operation, result)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch (error) {
      if (
        respondChatgptNotDispatched(
          res,
          operationLedger,
          operation,
          error.dispatched === false
            ? { dispatched: false, error: error.message, code: error.code }
            : null,
        )
      )
        return
      writeOps.markOperationAmbiguous(operation, error)
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(writeOps.makeAmbiguousDispatchError(operation, error.message)))
    }
  }

  return {
    handleChatgptConversationList,
    handleAttachmentUpload,
    handlePreparedSend,
    handleChatgptProjects,
    handleChatgptConversationCreate,
    handleChatgptConversationGet,
    handleChatgptTurnStatus,
    handleChatgptConversationRefresh,
    handleChatgptConversationMessage,
  }
}
