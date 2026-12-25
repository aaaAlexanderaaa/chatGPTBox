/* eslint-env node */
import crypto from 'node:crypto'
import {
  EngineError,
  serializeEngineError,
  compilePromptTranscript,
} from '../../src/engines/contract.mjs'
import { isGeminiWebModel } from '../../src/config/gemini-web.mjs'
import { needsChatgptWebThinkingEffort } from '../../src/services/clients/chatgpt-web/thinking.mjs'
import {
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../../src/config/limits.mjs'
import { normalizeChatgptProjectId } from '../../src/services/clients/chatgpt-web/image-content.mjs'
import { normalizeGatewayImageMessages } from './image-attachments.mjs'
import {
  formatOutputContent,
  readHeaderFormat,
  readQueryFormat,
  resolveOutputFormat,
} from './output-format.mjs'
import {
  makeCompletionId,
  makeStreamChunk,
  readBody as defaultReadBody,
  sendJson,
} from './gateway-http-utils.mjs'

export const DEFAULT_MODEL = CHATGPT_WEB_DEFAULT_MODEL_SLUG
export const DEFAULT_THINKING_EFFORT = CHATGPT_WEB_DEFAULT_THINKING_EFFORT
export const SUPPORTED_THINKING_EFFORTS = new Set(['min', 'standard', 'extended', 'xhigh', 'max'])
export const STREAM_HEARTBEAT_MS = 15_000

const SUPPORTED_CONTRACT_V1_FIELDS = new Set([
  'model',
  'messages',
  'stream',
  'thinkingEffort',
  'thinking_effort',
  'reasoning_effort',
  'project_id',
  'projectId',
  'idempotency_key',
  'idempotencyKey',
  'output_format',
])

export function createGatewayCompletionHandlers({
  bridge,
  writeOps,
  operationLedger,
  stats,
  log,
  readBody = defaultReadBody,
  defaultModel = DEFAULT_MODEL,
  defaultThinkingEffort = DEFAULT_THINKING_EFFORT,
  streamHeartbeatMs = STREAM_HEARTBEAT_MS,
}) {
  async function handleChatCompletions(req, res, url) {
    let body
    try {
      body = JSON.parse(await readBody(req))
    } catch (error) {
      if (error?.statusCode === 413 || error?.status === 413) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message: error.message || 'Request body too large',
              type: 'invalid_request_error',
              dispatched: false,
            },
          }),
        )
        return
      }
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Invalid JSON', type: 'invalid_request_error' } }))
      return
    }

    const contractVersion = req.headers['x-chatgptbox-engine-contract'] === '1' ? 1 : undefined
    if (contractVersion === 1) {
      try {
        const unknown = Object.keys(body).filter((key) => !SUPPORTED_CONTRACT_V1_FIELDS.has(key))
        if (unknown.length)
          throw new EngineError(
            'INPUT_UNSUPPORTED',
            `Unsupported completion fields: ${unknown.join(', ')}`,
          )
      } catch (error) {
        sendJson(res, 400, { error: serializeEngineError(error) })
        return
      }
    }

    let outputFormat
    try {
      outputFormat = resolveOutputFormat({
        query: readQueryFormat(url?.searchParams),
        header: readHeaderFormat(req.headers),
        body: body.output_format,
      })
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: error.message,
            type: 'invalid_request_error',
            code: error.code,
            dispatched: false,
          },
        }),
      )
      return
    }
    if (outputFormat !== 'markdown' && body.output_format === undefined) {
      body = { ...body, output_format: outputFormat }
    }

    const model = body.model || defaultModel
    const isGeminiRequest = isGeminiWebModel(model)
    let messages = body.messages
    let images = []
    let projectId
    try {
      projectId = normalizeChatgptProjectId(body.project_id || body.projectId)
      if (Array.isArray(messages)) ({ messages, images } = normalizeGatewayImageMessages(messages))
      if ((images.length || projectId) && isGeminiRequest)
        throw new Error('Image and Project inputs currently require ChatGPT Web')
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { message: error.message, type: 'invalid_request_error', dispatched: false },
        }),
      )
      return
    }
    if (contractVersion === 1) {
      try {
        compilePromptTranscript(messages)
      } catch (error) {
        sendJson(res, 400, { error: serializeEngineError(error) })
        return
      }
    }

    const stream = body.stream === true
    const rawThinkingEffort = body.thinkingEffort ?? body.thinking_effort ?? body.reasoning_effort
    if (
      rawThinkingEffort != null &&
      (typeof rawThinkingEffort !== 'string' || !rawThinkingEffort.trim())
    ) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message:
              'thinkingEffort/thinking_effort/reasoning_effort must be a non-empty string when provided',
            type: 'invalid_request_error',
            dispatched: false,
          },
        }),
      )
      return
    }
    const requestedThinkingEffort = rawThinkingEffort?.trim()
    const thinkingEffort =
      requestedThinkingEffort || (model === defaultModel ? defaultThinkingEffort : '')
    const completionId = makeCompletionId()
    const requestTimeoutMs = bridge.getRequestTimeoutMs(model)

    if (!Array.isArray(messages) || messages.length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'messages must be a non-empty array',
            type: 'invalid_request_error',
          },
        }),
      )
      return
    }

    if (
      thinkingEffort &&
      (isGeminiRequest
        ? !['low', 'medium', 'high'].includes(thinkingEffort)
        : !SUPPORTED_THINKING_EFFORTS.has(thinkingEffort))
    ) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: isGeminiRequest
              ? 'Gemini Web reasoning_effort/thinking_effort must be low, medium, or high (or omitted)'
              : 'reasoning_effort/thinking_effort must be one of: min, standard, extended, xhigh, max',
            type: 'invalid_request_error',
          },
        }),
      )
      return
    }

    if (!bridge.isBridgeConnected()) {
      const bridgeType = bridge.getBridgeType()
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message:
              'Extension bridge not connected. Open the API Server page in the extension first.',
            type: 'server_error',
            details: {
              bridge_type: bridgeType,
              hint: 'Run chrome.tabs.create({url: chrome.runtime.getURL("ApiServer.html")}) from the service worker console, or enable the API Server in extension settings.',
            },
          },
        }),
      )
      return
    }

    stats.totalRequests++
    log(`Request ${completionId}: model=${model} messages=${messages.length} stream=${stream}`)

    // OpenAI-compatible requests must work without any gateway-specific headers.
    res.setHeader('X-ChatGPTBox-Output-Format', outputFormat)
    const operationBegin = writeOps.beginWriteOperation(req, '/v1/chat/completions', body)
    if (
      writeOps.respondForExistingOperation(res, operationBegin, { stream, completionId, model })
    ) {
      return
    }
    const operation = operationBegin.record
    res.setHeader('X-Operation-Id', operation.operationId)
    // Official OpenAI SDKs ignore JSON retryable and retry 409/5xx unless told not to.
    res.setHeader('x-should-retry', 'false')

    const formatCompletionResult = (answer, bridgeMsg) => {
      if (typeof answer !== 'string') {
        return { content: '', format: outputFormat, converted: false }
      }
      const sourceFormat =
        typeof bridgeMsg?.format === 'string'
          ? bridgeMsg.format
          : isGeminiRequest
          ? 'safe-html'
          : undefined
      return formatOutputContent(answer, { sourceFormat, targetFormat: outputFormat })
    }

    const rememberRenderedContinuation = async (rawAnswer, formatted, bridgeMsg) => {
      if (
        contractVersion === 1 ||
        isGeminiRequest ||
        !needsChatgptWebThinkingEffort(model) ||
        images?.length ||
        projectId ||
        typeof rawAnswer !== 'string' ||
        !formatted?.converted ||
        !formatted.content ||
        formatted.content === rawAnswer ||
        typeof bridge.sendControlRequestToBridge !== 'function'
      ) {
        return
      }
      const runId =
        (typeof bridgeMsg?.runId === 'string' && bridgeMsg.runId) || operation.operationId
      if (!runId) return
      try {
        await bridge.sendControlRequestToBridge(
          'engine.request',
          {
            method: 'compat.completion.remember',
            payload: {
              runId,
              model,
              messages,
              answer: formatted.content,
              images,
              projectId,
              contractVersion,
            },
          },
          5000,
          { role: req.engineCallerRole || 'api' },
        )
      } catch (error) {
        log(`Request ${completionId}: failed to align continuation history - ${error.message}`)
      }
    }

    if (stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders?.()

      const initialChunk = makeStreamChunk(
        completionId,
        model,
        { role: 'assistant', content: '' },
        null,
      )
      res.write(`data: ${JSON.stringify(initialChunk)}\n\n`)

      let previousAnswer = ''

      const requestId = crypto.randomUUID()
      const state = { resolved: false, clientDisconnected: false, nonMonotonic: false }

      const safeWrite = (data) => {
        if (res.destroyed || res.writableEnded) return false
        try {
          res.write(data)
          return true
        } catch {
          return false
        }
      }

      const safeEnd = () => {
        if (res.destroyed || res.writableEnded) return
        try {
          res.end()
        } catch {
          /* ignore */
        }
      }

      const heartbeat = setInterval(() => {
        if (state.resolved) return
        safeWrite(': keep-alive\n\n')
      }, streamHeartbeatMs)

      const cleanup = () => {
        state.resolved = true
        clearTimeout(timeout)
        clearInterval(heartbeat)
        bridge.pendingRequests.delete(requestId)
      }

      res.on('close', () => {
        if (!state.resolved) {
          state.clientDisconnected = true
          clearInterval(heartbeat)
          writeOps.markOperationAmbiguous(
            operation,
            new Error('Client disconnected before completion'),
          )
          log(`Request ${completionId}: client disconnected; awaiting bridge completion`)
        }
      })

      const timeout = setTimeout(() => {
        if (!state.resolved) {
          cleanup()
          stats.totalErrors++
          writeOps.markOperationAmbiguous(operation, new Error('Gateway request timed out'))
          safeWrite(
            `data: ${JSON.stringify(
              writeOps.makeAmbiguousDispatchError(
                operation,
                'Gateway request timed out after dispatch',
              ),
            )}\n\n`,
          )
          safeEnd()
        }
      }, requestTimeoutMs)

      bridge.pendingRequests.set(requestId, {
        onChunk(answer, bridgeMsg) {
          if (state.resolved) return
          const nextAnswer = formatCompletionResult(answer, bridgeMsg).content
          if (!nextAnswer) return
          if (previousAnswer && !nextAnswer.startsWith(previousAnswer)) {
            state.nonMonotonic = true
            log(
              `Request ${completionId}: rejected non-monotonic stream snapshot prev=${previousAnswer.length} next=${nextAnswer.length}`,
            )
            return
          }
          const delta = nextAnswer.slice(previousAnswer.length)
          previousAnswer = nextAnswer
          if (delta) {
            const chunk = makeStreamChunk(completionId, model, { content: delta }, null)
            safeWrite(`data: ${JSON.stringify(chunk)}\n\n`)
          }
        },
        async resolve(answer, bridgeMsg) {
          if (state.resolved) return
          if (state.nonMonotonic) {
            this.reject(new Error('ChatGPT returned a non-monotonic final stream snapshot'))
            return
          }
          let formatted = null
          let finalAnswer = previousAnswer
          try {
            if (typeof answer === 'string') {
              formatted = formatCompletionResult(answer, bridgeMsg)
              finalAnswer = formatted.content
            }
            operationLedger.complete(operation, finalAnswer)
          } catch (error) {
            this.reject(error)
            return
          }
          cleanup()
          if (formatted) {
            await rememberRenderedContinuation(answer, formatted, bridgeMsg)
          }
          if (!state.clientDisconnected) {
            safeWrite(
              `data: ${JSON.stringify(makeStreamChunk(completionId, model, {}, 'stop'))}\n\n`,
            )
            safeWrite('data: [DONE]\n\n')
            safeEnd()
          }
          log(`Request ${completionId}: completed (streamed)`)
        },
        reject(err) {
          if (state.resolved) return
          cleanup()
          stats.totalErrors++
          safeWrite(`data: ${JSON.stringify(writeOps.finishCompletionFailure(operation, err))}\n\n`)
          safeEnd()
          log(`Request ${completionId}: error - ${err.message}`)
        },
      })

      bridge.sendToBridge({
        type: 'request',
        id: requestId,
        model,
        messages,
        stream,
        images,
        projectId,
        thinkingEffort,
        operationId: operation.operationId,
        contractVersion,
        callerRole: req.engineCallerRole,
      })
    } else {
      try {
        const requestId = crypto.randomUUID()
        const completed = await new Promise((resolve, reject) => {
          const state = {
            answer: '',
            rawAnswer: '',
            formatted: null,
            bridgeMsg: null,
            settled: false,
            clientDisconnected: false,
          }

          function settle() {
            state.settled = true
            clearTimeout(timeout)
            bridge.pendingRequests.delete(requestId)
          }

          const timeout = setTimeout(() => {
            if (!state.settled) {
              settle()
              writeOps.markOperationAmbiguous(operation, new Error('Gateway request timed out'))
              reject(
                new Error(`Request timed out after ${Math.round(requestTimeoutMs / 1000)} seconds`),
              )
            }
          }, requestTimeoutMs)

          res.on('close', () => {
            if (!state.settled) {
              state.clientDisconnected = true
              writeOps.markOperationAmbiguous(operation, new Error('Client disconnected'))
              log(`Request ${completionId}: client disconnected; awaiting bridge completion`)
            }
          })

          bridge.pendingRequests.set(requestId, {
            onChunk(answer, bridgeMsg) {
              const formatted = formatCompletionResult(answer, bridgeMsg)
              state.rawAnswer = answer
              state.formatted = formatted
              state.bridgeMsg = bridgeMsg
              state.answer = formatted.content
            },
            resolve(answer, bridgeMsg) {
              if (state.settled) return
              if (typeof answer === 'string') {
                const formatted = formatCompletionResult(answer, bridgeMsg)
                state.rawAnswer = answer
                state.formatted = formatted
                state.bridgeMsg = bridgeMsg
                state.answer = formatted.content
              }
              settle()
              resolve({
                answer: state.answer,
                rawAnswer: state.rawAnswer,
                formatted: state.formatted,
                bridgeMsg: state.bridgeMsg,
              })
            },
            reject(err) {
              if (state.settled) return
              settle()
              reject(err)
            },
          })

          bridge.sendToBridge({
            type: 'request',
            id: requestId,
            model,
            messages,
            stream,
            images,
            projectId,
            thinkingEffort,
            operationId: operation.operationId,
            contractVersion,
            callerRole: req.engineCallerRole,
          })
        })

        const result = completed.answer
        operationLedger.complete(operation, result)
        await rememberRenderedContinuation(
          completed.rawAnswer,
          completed.formatted,
          completed.bridgeMsg,
        )

        const response = {
          id: completionId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: result },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(response))
        log(`Request ${completionId}: completed`)
      } catch (err) {
        stats.totalErrors++
        const failure = writeOps.finishCompletionFailure(operation, err)
        if (!res.headersSent) {
          res.setHeader('x-should-retry', 'false')
          res.writeHead(failure.error.dispatched === false ? 503 : 409, {
            'Content-Type': 'application/json',
          })
        }
        if (!res.writableEnded) {
          res.end(JSON.stringify(failure))
        }
        log(`Request ${completionId}: error - ${err.message}`)
      }
    }
  }

  async function handleModels(res) {
    try {
      const engines = await bridge.sendControlRequestToBridge('engine.request', {
        method: 'engines.list',
      })
      const data = []
      for (const engine of engines.filter((item) => item.enabled)) {
        try {
          const catalog = await bridge.sendControlRequestToBridge('engine.request', {
            method: 'engines.models',
            payload: { engineId: engine.id, query: { refresh: true } },
          })
          for (const model of catalog.items || [])
            data.push({
              id: model.id,
              object: 'model',
              owned_by: engine.route,
              engine_id: engine.id,
              source: catalog.source,
              availability: catalog.availability,
              checked_at: catalog.checkedAt,
              expires_at: catalog.expiresAt,
            })
        } catch (error) {
          log(`Model catalog unavailable for ${engine.id}: ${error.code || 'unavailable'}`)
        }
      }
      sendJson(res, 200, { object: 'list', data })
    } catch (error) {
      sendJson(res, 503, { error: serializeEngineError(error) })
    }
  }

  return {
    handleChatCompletions,
    handleModels,
  }
}
