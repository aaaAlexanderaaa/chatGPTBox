/* eslint-env node */
import { fingerprintOperation, normalizeIdempotencyKey } from './operation-ledger.mjs'
import {
  isLegacyChatgptNotDispatchedOperation,
  makeChatgptNotDispatchedError,
} from './chatgpt-write-operations.mjs'
import {
  grokPrePostRetryable,
  grokPrePostStatus,
  isGrokWebPrePostControlError,
  isGrokWebRateLimitError,
} from '../../src/services/clients/grok-web/pre-post-errors.mjs'
import { makeStreamChunk, sendJson } from './gateway-http-utils.mjs'

export function getIdempotencyKey(req, body = {}) {
  if (Object.hasOwn(req.headers, 'idempotency-key')) return req.headers['idempotency-key']
  if (Object.hasOwn(req.headers, 'x-idempotency-key')) return req.headers['x-idempotency-key']
  return Object.hasOwn(body, 'idempotency_key') ? body.idempotency_key : body.idempotencyKey
}

export function makeAmbiguousDispatchError(record, message, product = 'ChatGPT Web') {
  return {
    error: {
      message:
        message ||
        `The write may have been accepted by ${product}. It will not be submitted again automatically.`,
      type: 'server_error',
      code: 'ambiguous_dispatch',
      retryable: false,
      operation_id: record?.operationId || null,
    },
  }
}

export function createGatewayWriteOperations({ operationLedger, log, logError }) {
  function beginWriteOperation(req, route, body, { requireIdempotencyKey = false } = {}) {
    const rawKey = getIdempotencyKey(req, body)
    const key = normalizeIdempotencyKey(rawKey)
    if (requireIdempotencyKey && !key) {
      return {
        kind: 'missing',
        error: {
          error: {
            message: 'Idempotency-Key is required for conversation write operations.',
            type: 'invalid_request_error',
            code: 'idempotency_key_required',
            retryable: false,
          },
        },
      }
    }
    const fingerprintBody = { ...body }
    delete fingerprintBody.idempotency_key
    delete fingerprintBody.idempotencyKey
    // Older builds recorded this pre-transport failure as ambiguous. It is safe
    // to release that one proven unsent operation, including after editing a draft.
    const previous = key && operationLedger.records.get(key)
    if (isLegacyChatgptNotDispatchedOperation(previous)) operationLedger.abort(previous)
    try {
      return operationLedger.begin({
        key: rawKey,
        fingerprint: fingerprintOperation(route, fingerprintBody),
      })
    } catch (error) {
      if (
        ![
          'INVALID_IDEMPOTENCY_KEY',
          'OPERATION_LEDGER_FULL',
          'OPERATION_LEDGER_UNAVAILABLE',
        ].includes(error.code)
      )
        throw error
      return {
        kind: 'rejected',
        status: error.status || 503,
        error: {
          error: {
            message: error.message,
            code: error.code.toLowerCase(),
            ...(error.dispatched === false ? { dispatched: false } : {}),
            retryable: false,
          },
        },
      }
    }
  }

  function markOperationAmbiguous(record, error) {
    if (record?.state === 'completed') return
    try {
      operationLedger.ambiguous(record, error)
    } catch (ledgerError) {
      logError(ledgerError.message)
    }
  }

  function grokNotDispatchedStatus(result) {
    const message = result?.error || ''
    const code = String(result?.code || '').trim()
    if (grokPrePostStatus(message) === 401) return 401
    if (grokPrePostStatus(message) === 429) return 429
    const codeStatus = {
      ENGINE_DISABLED: 403,
      EXTERNAL_ACCESS_DISABLED: 403,
      OPERATION_NOT_EXPOSED: 403,
      ENGINE_NOT_FOUND: 404,
      INPUT_UNSUPPORTED: 400,
      PARAMETER_UNSUPPORTED: 400,
      INVALID_REQUEST: 400,
      MODEL_UNAVAILABLE: 422,
      OPERATION_NOT_IMPLEMENTED: 422,
      ENGINE_NOT_READY: 409,
      ENGINE_BUSY: 409,
      CONTEXT_UNAVAILABLE: 409,
      BINDING_CHANGED: 409,
      RUN_CONFLICT: 409,
      STORAGE_UNAVAILABLE: 503,
      BRIDGE_UNAVAILABLE: 503,
    }[code]
    if (codeStatus) return codeStatus
    if (Number.isInteger(result?.status) && result.status >= 400 && result.status < 600) {
      return result.status
    }
    return grokPrePostStatus(message)
  }

  function respondGrokNotDispatched(res, operation, result) {
    operationLedger.abort(operation)
    const message = result?.error || 'Grok Web write was not dispatched'
    const status = grokNotDispatchedStatus(result)
    const code = result?.code ? String(result.code) : undefined
    res.writeHead(status, { 'Content-Type': 'application/json', 'x-should-retry': 'false' })
    res.end(
      JSON.stringify({
        error: {
          message,
          ...(code ? { code } : {}),
          type: status >= 500 ? 'server_error' : 'invalid_request_error',
          dispatched: false,
          retryable: grokPrePostRetryable(message),
        },
      }),
    )
  }

  function respondGrokWriteFailure(res, operation, error) {
    if (
      isGrokWebPrePostControlError(error) ||
      error?.dispatched === false ||
      error?.submission === 'not_attempted'
    ) {
      respondGrokNotDispatched(res, operation, {
        error: error?.message || String(error || ''),
        code: error?.code,
        status: error?.status,
      })
      return
    }
    if (isGrokWebRateLimitError(error)) {
      // POST already left the browser; do not replay. Surface 429 so clients
      // back off instead of treating this as an ambiguous 409.
      markOperationAmbiguous(operation, error)
      const message = error?.message || String(error || '')
      res.writeHead(429, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message,
            type: 'invalid_request_error',
            retryable: false,
            operation_id: operation?.operationId || null,
          },
        }),
      )
      return
    }
    markOperationAmbiguous(operation, error)
    res.writeHead(409, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(makeAmbiguousDispatchError(operation, error.message, 'Grok Web')))
  }

  function finishCompletionFailure(record, error) {
    if (error.dispatched === false) {
      try {
        operationLedger.abort(record)
        return makeChatgptNotDispatchedError({ error: error.message })
      } catch (ledgerError) {
        logError(ledgerError.message)
      }
    }
    markOperationAmbiguous(record, error)
    return makeAmbiguousDispatchError(record, error.message)
  }

  function respondForExistingOperation(
    res,
    beginResult,
    { stream = false, completionId, model, control = false } = {},
  ) {
    if (beginResult.kind === 'new') return false
    if (beginResult.kind === 'rejected') {
      res.setHeader('x-should-retry', 'false')
      sendJson(res, beginResult.status, beginResult.error)
      return true
    }
    const { record } = beginResult
    res.setHeader('X-Operation-Id', record.operationId)
    res.setHeader('x-should-retry', 'false')
    if (beginResult.kind === 'conflict') {
      log(
        `Write rejected: idempotency_key_conflict operation=${record.operationId} state=${record.state}`,
      )
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'The Idempotency-Key was already used with a different request.',
            type: 'invalid_request_error',
            code: 'idempotency_key_conflict',
            retryable: false,
            operation_id: record.operationId,
            operation_state: record.state,
            ...(control && record.state === 'completed' ? { operation_result: record.result } : {}),
          },
        }),
      )
      return true
    }
    if (record.state !== 'completed') {
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(makeAmbiguousDispatchError(record, record.error)))
      return true
    }
    if (stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Idempotent-Replay': 'true',
      })
      const initial = makeStreamChunk(completionId, model, { role: 'assistant', content: '' }, null)
      const content = makeStreamChunk(
        completionId,
        model,
        { content: typeof record.result === 'string' ? record.result : '' },
        null,
      )
      res.write(`data: ${JSON.stringify(initial)}\n\n`)
      if (content.choices[0].delta.content) res.write(`data: ${JSON.stringify(content)}\n\n`)
      res.write(`data: ${JSON.stringify(makeStreamChunk(completionId, model, {}, 'stop'))}\n\n`)
      res.end('data: [DONE]\n\n')
      return true
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'X-Idempotent-Replay': 'true',
    })
    if (typeof record.result === 'string') {
      res.end(
        JSON.stringify({
          id: completionId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: record.result },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        }),
      )
    } else {
      res.end(JSON.stringify(record.result))
    }
    return true
  }

  function respondForControlWriteOperation(res, beginResult) {
    if (beginResult.kind === 'new') return false
    if (beginResult.kind === 'missing') {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(beginResult.error))
      return true
    }
    return respondForExistingOperation(res, beginResult, { control: true })
  }

  return {
    beginWriteOperation,
    makeAmbiguousDispatchError,
    respondGrokNotDispatched,
    respondGrokWriteFailure,
    markOperationAmbiguous,
    finishCompletionFailure,
    respondForExistingOperation,
    respondForControlWriteOperation,
  }
}
