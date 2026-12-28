import { forwardEngineBridgeFrame, engineBridgeFailure } from '../src/engines/bridge-client.mjs'
import { ENGINE_BRIDGE_PROTOCOL, EngineOperation as Op } from '../src/engines/contract.mjs'
import { createCompletionCompatibility } from '../src/engines/compat-completions.mjs'
import {
  findStoredChatgptWebApiThreadContinuation,
  saveChatgptWebApiThread,
} from '../src/services/clients/chatgpt-web/thread-state.mjs'
import Browser from 'webextension-polyfill'
/* eslint-env node */
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { draftsCredential } from './helpers/drafts-credential.mjs'
import { createDraftsFileManager } from './helpers/drafts-file-manager.mjs'
import {
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../src/config/limits.mjs'
import {
  DEFAULT_MODEL,
  DEFAULT_THINKING_EFFORT,
  createGatewayCompletionHandlers,
} from '../scripts/lib/gateway-completions.mjs'
import { createGatewayChatgptHandlers } from '../scripts/lib/gateway-chatgpt-routes.mjs'
import { createGatewayGrokHandlers } from '../scripts/lib/gateway-grok-routes.mjs'
import { createGatewayWriteOperations } from '../scripts/lib/gateway-write-operations.mjs'
import { PayloadTooLargeError } from '../scripts/lib/gateway-http-utils.mjs'

const draftsWriteClientSource = fs.readFileSync(
  new URL('../docs/drafts/scripts/action-3-send-waiting-reply.js', import.meta.url),
  'utf8',
)

function makeRes() {
  return { setHeader: vi.fn(), writeHead: vi.fn(), end: vi.fn(), on: vi.fn() }
}

function runDraftsWriteClient(content, { override = null, defaultModel = null } = {}) {
  const requests = []
  const draft = { content, update: vi.fn() }
  vm.runInNewContext(draftsWriteClientSource, {
    draft,
    app: { displayErrorMessage: vi.fn(), displaySuccessMessage: vi.fn() },
    Credential: draftsCredential,
    FileManager: createDraftsFileManager({ modelOverride: override }),
    HTTP: {
      create: () => ({
        request: (request) => {
          requests.push(JSON.parse(JSON.stringify(request)))
          return {
            success: true,
            statusCode: 200,
            responseData: {
              conversationId: 'conversation-1',
              messageId: 'message-1',
              defaultModel,
            },
          }
        },
      }),
    },
  })
  return requests
}

describe('API gateway compatibility contract', () => {
  it('uses the shared ChatGPT Web default for the standard gateway API', () => {
    expect(DEFAULT_MODEL).toBe(CHATGPT_WEB_DEFAULT_MODEL_SLUG)
    expect(DEFAULT_THINKING_EFFORT).toBe(CHATGPT_WEB_DEFAULT_THINKING_EFFORT)
    const adapterSource = fs.readFileSync(
      new URL('../src/engines/adapters.mjs', import.meta.url),
      'utf8',
    )
    expect(adapterSource).toContain('return CHATGPT_WEB_DEFAULT_MODEL_SLUG')
  })

  it('lets the gateway choose the current model for a new Drafts conversation', () => {
    const [request] = runDraftsWriteClient('Start a conversation', {
      defaultModel: CHATGPT_WEB_DEFAULT_MODEL_SLUG,
    })
    expect(request.url).toContain('/chatgpt/conversations')
    expect(request.data).toEqual({ query: 'Start a conversation' })
  })

  it('lets the conversation choose its model for a Drafts follow-up', () => {
    const content = [
      '# Existing conversation',
      'Conversation ID: conversation-1',
      '## Waiting Reply',
      '<!-- chatgptbox-waiting-reply:start {"conversationId":"conversation-1","defaultModel":"gpt-5-4-thinking"} -->',
      'Continue the conversation',
      '<!-- chatgptbox-waiting-reply:end -->',
    ].join('\n')
    const [request] = runDraftsWriteClient(content)
    expect(request.url).toContain('/chatgpt/conversations/conversation-1/messages')
    expect(request.data).toEqual({ query: 'Continue the conversation', think: false })
  })

  it('sends an explicit Drafts model override for new conversations and follow-ups', () => {
    const content = [
      '# Conversation',
      'Conversation ID: conversation-1',
      '## Waiting Reply',
      '<!-- chatgptbox-waiting-reply:start {"conversationId":"conversation-1"} -->',
      'Continue the conversation',
      '<!-- chatgptbox-waiting-reply:end -->',
    ].join('\n')
    const [createRequest] = runDraftsWriteClient('Start a conversation', {
      override: 'gpt-6-pro',
    })
    const [followUpRequest] = runDraftsWriteClient(content, { override: 'gpt-6-pro' })
    expect(createRequest.data.model).toBe('gpt-6-pro')
    expect(followUpRequest.data.model).toBe('gpt-6-pro')
  })

  it.each([
    ['handleChatgptConversationCreate', 'chatgpt_web_create_conversation'],
    ['handleChatgptConversationMessage', 'chatgpt_web_send_conversation_message'],
  ])(
    '%s forwards thinking effort and rejects invalid values before dispatch',
    async (name, action) => {
      const send = vi.fn(async () => ({ conversationId: 'conversation-1' }))
      const begin = vi.fn(() => ({ kind: 'new', record: { operationId: 'operation-1' } }))
      const handlers = createGatewayChatgptHandlers({
        bridge: {
          isBridgeConnected: () => true,
          sendControlRequestToBridge: send,
          bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
        },
        writeOps: {
          beginWriteOperation: begin,
          respondForControlWriteOperation: () => false,
          respondForExistingOperation: () => false,
          markOperationAmbiguous: vi.fn(),
          makeAmbiguousDispatchError: vi.fn(),
        },
        operationLedger: { complete() {} },
        attachmentStore: {},
        imageSendOperations: {},
        readBodyObject: async (body) => body,
      })
      const handler = handlers[name]
      const res = makeRes()
      for (const key of ['thinking_effort', 'reasoning_effort', 'thinkingEffort']) {
        await handler(
          { query: 'test', model: 'gpt-5-6-thinking', [key]: 'max' },
          res,
          'conversation-1',
        )
        expect(send).toHaveBeenLastCalledWith(
          action,
          expect.objectContaining({
            model: 'gpt-5-6-thinking',
            thinkingEffort: 'max',
            query: 'test',
          }),
          60_000,
        )
        expect(res.writeHead).toHaveBeenLastCalledWith(200, expect.anything())
      }
      send.mockClear()
      begin.mockClear()
      await handler({ query: 'test', thinking_effort: 'invalid' }, res, 'conversation-1')
      expect(res.writeHead).toHaveBeenLastCalledWith(400, expect.anything())
      expect(send).not.toHaveBeenCalled()
      expect(begin).not.toHaveBeenCalled()
    },
  )

  it('does not require custom headers from standard OpenAI clients', async () => {
    const pendingRequests = new Map()
    const beginWriteOperation = vi.fn(() => ({ kind: 'new', record: { operationId: 'op-1' } }))
    const { handleChatCompletions } = createGatewayCompletionHandlers({
      bridge: {
        pendingRequests,
        getRequestTimeoutMs: () => 60_000,
        isBridgeConnected: () => true,
        getBridgeType: () => 'websocket',
        sendToBridge: (req) => {
          pendingRequests.get(req.id).onChunk('ok')
          pendingRequests.get(req.id).resolve()
        },
      },
      writeOps: {
        beginWriteOperation,
        respondForExistingOperation: () => false,
      },
      operationLedger: { complete: vi.fn() },
      stats: { totalRequests: 0, totalErrors: 0 },
      log() {},
      readBody: async () => JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    })
    const res = makeRes()
    await handleChatCompletions({ headers: {} }, res)
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(beginWriteOperation).toHaveBeenCalledWith(
      expect.anything(),
      '/v1/chat/completions',
      expect.any(Object),
    )
  })

  it('makes idempotency keys optional on custom conversation write endpoints while preserving deduplication when provided', async () => {
    const beginCalls = []
    const ledger = {
      records: new Map(),
      begin: ({ key }) => ({ kind: 'new', record: { operationId: key || 'auto-op' } }),
      complete: vi.fn(),
      abort: vi.fn(),
    }
    const writeOps = createGatewayWriteOperations({
      operationLedger: ledger,
      log() {},
      logError() {},
    })
    const spyBegin = vi.spyOn(writeOps, 'beginWriteOperation').mockImplementation((...args) => {
      beginCalls.push(args)
      return { kind: 'new', record: { operationId: 'op-1' } }
    })
    const chatgpt = createGatewayChatgptHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => ({ conversationId: 'conv-1' }),
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps,
      operationLedger: ledger,
      attachmentStore: {},
      imageSendOperations: {},
      readBodyObject: async (req) => req.body,
    })
    await chatgpt.handleChatgptConversationCreate({ headers: {}, body: { query: 'hi' } }, makeRes())
    await chatgpt.handleChatgptConversationMessage(
      { headers: {}, body: { query: 'next' } },
      makeRes(),
      'conv-1',
    )
    expect(spyBegin).toHaveBeenCalledTimes(2)
    expect(beginCalls[0][3]).toBeUndefined()
    expect(beginCalls[1][3]).toBeUndefined()
  })

  it('implements the custom conversation idempotency contract in the Drafts client', () => {
    const [request] = runDraftsWriteClient('Start a conversation')
    expect(request.headers['Idempotency-Key']).toMatch(/^drafts-/)
  })

  it('does not replay an invocation when the background reply is lost', async () => {
    const send = vi.fn(async () => undefined)
    await expect(
      forwardEngineBridgeFrame(
        {
          command: {
            protocol: ENGINE_BRIDGE_PROTOCOL,
            method: 'engines.invoke',
            runId: 'known-run',
          },
        },
        send,
      ),
    ).rejects.toMatchObject({ code: 'RESULT_UNCERTAIN', runId: 'known-run' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('does not mark Grok pre-POST failures as ambiguous_dispatch and requires previousResponseID before ledger begin', async () => {
    const ledger = {
      records: new Map(),
      begin: vi.fn(() => ({ kind: 'new', record: { operationId: 'grok-op' } })),
      abort: vi.fn(),
      ambiguous: vi.fn(),
      complete: vi.fn(),
    }
    const writeOps = createGatewayWriteOperations({
      operationLedger: ledger,
      log() {},
      logError() {},
    })
    const grok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => ({
          dispatched: false,
          error: 'Please login at https://grok.com first',
        }),
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps,
      operationLedger: ledger,
      readBodyObject: async (req) => req.body,
    })

    const missingPrevRes = makeRes()
    await grok.handleGrokConversationMessage(
      { headers: {}, body: { query: 'follow up' } },
      missingPrevRes,
      'conv-1',
    )
    expect(missingPrevRes.writeHead).toHaveBeenCalledWith(400, expect.anything())
    expect(ledger.begin).not.toHaveBeenCalled()

    const prePostRes = makeRes()
    await grok.handleGrokConversationCreate({ headers: {}, body: { query: 'hi' } }, prePostRes)
    expect(ledger.abort).toHaveBeenCalledTimes(1)
    expect(ledger.ambiguous).not.toHaveBeenCalled()
    expect(prePostRes.writeHead.mock.calls[0][0]).not.toBe(409)
  })

  it('returns HTTP 413 with Connection: close and dispatched:false on oversized Grok route bodies', async () => {
    const ledger = {
      records: new Map(),
      begin: vi.fn(),
      abort: vi.fn(),
      ambiguous: vi.fn(),
      complete: vi.fn(),
    }
    const writeOps = createGatewayWriteOperations({
      operationLedger: ledger,
      log() {},
      logError() {},
    })
    const grok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: vi.fn(),
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps,
      operationLedger: ledger,
      readBodyObject: async () => {
        throw new PayloadTooLargeError()
      },
    })

    const createRes = makeRes()
    await grok.handleGrokConversationCreate({ headers: {} }, createRes)
    expect(createRes.writeHead).toHaveBeenCalledWith(
      413,
      expect.objectContaining({ Connection: 'close' }),
    )
    expect(JSON.parse(createRes.end.mock.calls[0][0])).toMatchObject({
      error: { dispatched: false, type: 'invalid_request_error' },
    })

    const msgRes = makeRes()
    await grok.handleGrokConversationMessage({ headers: {} }, msgRes, 'conv-1')
    expect(msgRes.writeHead).toHaveBeenCalledWith(
      413,
      expect.objectContaining({ Connection: 'close' }),
    )
    expect(JSON.parse(msgRes.end.mock.calls[0][0])).toMatchObject({
      error: { dispatched: false, type: 'invalid_request_error' },
    })
    expect(ledger.begin).not.toHaveBeenCalled()
  })

  it('maps post-dispatch Grok 429 to HTTP 429 instead of ambiguous_dispatch', async () => {
    const ledger = {
      records: new Map(),
      begin: vi.fn(() => ({ kind: 'new', record: { operationId: 'grok-429-op' } })),
      abort: vi.fn(),
      ambiguous: vi.fn(),
      complete: vi.fn(),
    }
    const writeOps = createGatewayWriteOperations({
      operationLedger: ledger,
      log() {},
      logError() {},
    })
    const grok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => {
          throw new Error('Grok Web request failed (429): Too Many Requests')
        },
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps,
      operationLedger: ledger,
      readBodyObject: async (req) => req.body,
    })

    const res = makeRes()
    await grok.handleGrokConversationCreate({ headers: {}, body: { query: 'hi' } }, res)
    expect(res.writeHead).toHaveBeenCalledWith(429, expect.anything())
    expect(ledger.ambiguous).toHaveBeenCalledTimes(1)
    expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({
      error: { retryable: false, operation_id: 'grok-429-op' },
    })
  })

  it('aborts the ledger cleanly on pre-dispatch EngineErrors (dispatched:false / not_attempted) instead of recording ambiguous_dispatch', async () => {
    const cases = [
      { code: 'ENGINE_DISABLED', expectedStatus: 403, message: 'Grok Web is disabled.' },
      {
        code: 'EXTERNAL_ACCESS_DISABLED',
        expectedStatus: 403,
        message: 'External access to Grok Web is disabled.',
      },
      { code: 'PARAMETER_UNSUPPORTED', expectedStatus: 400, message: 'Invalid Grok model.' },
      { code: 'ENGINE_BUSY', expectedStatus: 409, message: 'Grok Web is busy.' },
      { code: 'BINDING_CHANGED', expectedStatus: 409, message: 'Head changed.' },
      { code: 'ENGINE_NOT_READY', expectedStatus: 409, message: 'Engine not ready.' },
      { code: 'BRIDGE_UNAVAILABLE', expectedStatus: 503, message: 'Bridge unavailable.' },
    ]

    for (const testCase of cases) {
      const ledger = {
        records: new Map(),
        begin: vi.fn(() => ({ kind: 'new', record: { operationId: `op-${testCase.code}` } })),
        abort: vi.fn(),
        ambiguous: vi.fn(),
        complete: vi.fn(),
      }
      const writeOps = createGatewayWriteOperations({
        operationLedger: ledger,
        log() {},
        logError() {},
      })
      const grok = createGatewayGrokHandlers({
        bridge: {
          isBridgeConnected: () => true,
          sendControlRequestToBridge: async () => {
            throw Object.assign(new Error(testCase.message), {
              code: testCase.code,
              submission: 'not_attempted',
              dispatched: false,
            })
          },
          bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
        },
        writeOps,
        operationLedger: ledger,
        readBodyObject: async (req) => req.body,
      })

      const res = makeRes()
      await grok.handleGrokConversationCreate({ headers: {}, body: { query: 'hi' } }, res)
      expect(res.writeHead, testCase.code).toHaveBeenCalledWith(
        testCase.expectedStatus,
        expect.anything(),
      )
      expect(ledger.abort, testCase.code).toHaveBeenCalledTimes(1)
      expect(ledger.ambiguous, testCase.code).not.toHaveBeenCalled()
      const payload = JSON.parse(res.end.mock.calls[0][0])
      expect(payload.error.code).toBe(testCase.code)
      expect(payload.error.code).not.toBe('ambiguous_dispatch')
      expect(payload.error.dispatched).toBe(false)
    }

    // submission: 'not_attempted' without explicit dispatched: false also aborts cleanly
    const subLedger = {
      records: new Map(),
      begin: vi.fn(() => ({ kind: 'new', record: { operationId: 'op-sub' } })),
      abort: vi.fn(),
      ambiguous: vi.fn(),
      complete: vi.fn(),
    }
    const subWriteOps = createGatewayWriteOperations({
      operationLedger: subLedger,
      log() {},
      logError() {},
    })
    const subGrok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => {
          throw Object.assign(new Error('Rejected before send'), {
            code: 'ENGINE_DISABLED',
            submission: 'not_attempted',
          })
        },
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps: subWriteOps,
      operationLedger: subLedger,
      readBodyObject: async (req) => req.body,
    })
    const subRes = makeRes()
    await subGrok.handleGrokConversationMessage(
      { headers: {}, body: { query: 'hi', previousResponseID: 'r1' } },
      subRes,
      'c1',
    )
    expect(subRes.writeHead).toHaveBeenCalledWith(403, expect.anything())
    expect(subLedger.abort).toHaveBeenCalledTimes(1)
    expect(subLedger.ambiguous).not.toHaveBeenCalled()

    // Post-dispatch unknown errors STILL mark the operation ambiguous (409 ambiguous_dispatch)
    const ambLedger = {
      records: new Map(),
      begin: vi.fn(() => ({ kind: 'new', record: { operationId: 'op-amb' } })),
      abort: vi.fn(),
      ambiguous: vi.fn(),
      complete: vi.fn(),
    }
    const ambWriteOps = createGatewayWriteOperations({
      operationLedger: ambLedger,
      log() {},
      logError() {},
    })
    const ambGrok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => {
          throw new Error('Grok proxy tab disconnected before response completed')
        },
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps: ambWriteOps,
      operationLedger: ambLedger,
      readBodyObject: async (req) => req.body,
    })
    const ambRes = makeRes()
    await ambGrok.handleGrokConversationCreate({ headers: {}, body: { query: 'hi' } }, ambRes)
    expect(ambRes.writeHead).toHaveBeenCalledWith(409, expect.anything())
    expect(ambLedger.ambiguous).toHaveBeenCalledTimes(1)
    expect(ambLedger.abort).not.toHaveBeenCalled()
    expect(JSON.parse(ambRes.end.mock.calls[0][0]).error.code).toBe('ambiguous_dispatch')
  })

  it('obtains /v1/models from registered, enabled engine catalogs without restoring stale slugs', async () => {
    const send = vi.fn(async (_action, command) =>
      command.method === 'engines.list'
        ? [{ id: 'geminiweb', route: 'gemini-web', enabled: true }]
        : { items: [], source: 'page-check', availability: 'unknown' },
    )
    const { handleModels } = createGatewayCompletionHandlers({
      bridge: { sendControlRequestToBridge: send },
      writeOps: {},
      operationLedger: {},
      stats: { totalRequests: 0, totalErrors: 0 },
      log() {},
    })
    const res = makeRes()
    await handleModels(res)
    expect(JSON.parse(res.end.mock.calls[0][0]).data).toEqual([])
    expect(send).toHaveBeenCalledWith('engine.request', { method: 'engines.list' })
    expect(send).toHaveBeenCalledWith('engine.request', {
      method: 'engines.models',
      payload: { engineId: 'geminiweb', query: { refresh: true } },
    })
  })

  it('preserves a common unknown-result error with its original run identity', () => {
    const frame = engineBridgeFailure(
      { type: 'control_request', id: 'request' },
      {
        code: 'RESULT_UNCERTAIN',
        message: 'Stream disconnected',
        runId: 'original-run',
        submission: 'accepted',
      },
    )
    expect(frame).toMatchObject({
      type: 'control_error',
      engineError: { runId: 'original-run', submission: 'accepted' },
    })
    expect(frame).not.toHaveProperty('dispatched')
  })

  it.each([false, true])(
    'aligns legacy thinking-model continuation with delivered Markdown (stream=%s)',
    async (stream) => {
      const storageState = {}
      const getSpy = vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (defaults) => {
        const out = { ...(defaults || {}) }
        for (const key of Object.keys(out)) {
          if (Object.hasOwn(storageState, key)) out[key] = storageState[key]
        }
        return out
      })
      const setSpy = vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
        Object.assign(storageState, patch)
      })
      try {
        const genuiHtml =
          '<div class="chatgptbox-genui"><h3 class="chatgptbox-genui-title">Summary</h3><div class="chatgptbox-genui-text">Body text</div></div>'
        const invoked = []
        const records = new Map()
        const adapter = {
          describe: () => ({
            id: 'chatgptweb',
            legacyDefault: true,
            legacyModelPrefixes: ['gpt-'],
          }),
          fromLegacyControl: (payload) => ({
            request: {
              contractVersion: 1,
              engineId: 'chatgptweb',
              operation: Op.Generate,
              modelId: payload.model,
              input: { prompt: payload.query },
            },
            session: { modelName: `chatgptweb/${payload.model}` },
          }),
          findLegacyContinuation: (payload) => findStoredChatgptWebApiThreadContinuation(payload),
          referenceForContinuation: (value, modelId) => ({
            kind: 'native-session',
            modelName: `chatgptweb/${modelId}`,
            session: {
              conversationId: value.conversationId,
              parentMessageId: value.parentMessageId,
            },
          }),
          rememberLegacyCompletion: (payload, answer, session) =>
            saveChatgptWebApiThread({
              model: payload.model,
              messages: payload.messages,
              answer,
              session,
            }),
        }
        const service = {
          privateBindings: async () => [],
          importBinding: async (_engineId, ref) => ({
            ref: `binding:${ref.session.conversationId}`,
            revision: 1,
            nativeRef: ref,
          }),
          invoke: async (request) => {
            const runId = `run-${invoked.length + 1}`
            invoked.push(request)
            records.set(runId, {
              engineId: 'chatgptweb',
              outcome: 'completed',
              nativeRef: {
                session: {
                  sessionId: 'sess-1',
                  conversationId: 'conv-genui-1',
                  parentMessageId: `msg-${invoked.length}`,
                },
              },
            })
            return { runId }
          },
          wait: async () => ({
            outcome: 'completed',
            result: { content: genuiHtml, format: 'safe-html' },
          }),
          privateRecord: async (runId) => records.get(runId),
        }
        const compat = createCompletionCompatibility({
          service,
          adapters: [adapter],
          getConfig: async () => ({}),
        })
        const caller = { kind: 'api', principal: 'gateway-api' }
        const pendingRequests = new Map()
        const controlCalls = []
        const bridge = {
          isBridgeConnected: () => true,
          getBridgeType: () => 'websocket',
          getRequestTimeoutMs: () => 60_000,
          pendingRequests,
          sendToBridge: (msg) => {
            queueMicrotask(async () => {
              const out = await compat(msg, caller)
              const pending = pendingRequests.get(msg.id)
              pending.onChunk(out.answer, { runId: out.runId, format: out.format })
              await pending.resolve(out.answer, { runId: out.runId, format: out.format })
            })
            return true
          },
          sendControlRequestToBridge: async (action, payload) => {
            controlCalls.push({ action, payload })
            if (action === 'engine.request' && payload.method === 'compat.completion.remember') {
              return compat.remember(payload.payload, caller)
            }
            return null
          },
        }
        let opSeq = 0
        const operationLedger = {
          complete: vi.fn(),
        }
        const writeOps = {
          beginWriteOperation: () => ({
            kind: 'new',
            record: { operationId: `op-${++opSeq}` },
          }),
          respondForExistingOperation: () => false,
          markOperationAmbiguous: vi.fn(),
          finishCompletionFailure: (_op, err) => ({ error: { message: err.message } }),
        }
        const { handleChatCompletions } = createGatewayCompletionHandlers({
          bridge,
          writeOps,
          operationLedger,
          stats: { totalRequests: 0, totalErrors: 0 },
          log() {},
          readBody: async (req) => JSON.stringify(req.body),
        })

        const runTurn = async (messages, query = '') => {
          const chunks = []
          let finishEnd
          const ended = new Promise((resolve) => {
            finishEnd = resolve
          })
          const res = {
            destroyed: false,
            writableEnded: false,
            headersSent: false,
            setHeader: vi.fn(),
            writeHead: vi.fn(() => {
              res.headersSent = true
            }),
            flushHeaders: vi.fn(),
            write: vi.fn((chunk) => {
              chunks.push(String(chunk))
            }),
            end: vi.fn((chunk) => {
              if (chunk) chunks.push(String(chunk))
              res.writableEnded = true
              finishEnd()
            }),
            on: vi.fn(),
          }
          await handleChatCompletions(
            {
              headers: {},
              engineCallerRole: 'api',
              body: { model: 'gpt-6-2-thinking', messages, stream },
            },
            res,
            new URL(`http://127.0.0.1:18080/v1/chat/completions${query}`),
          )
          await ended
          if (!stream) return JSON.parse(chunks.join('')).choices[0].message.content
          return chunks
            .join('')
            .split('\n\n')
            .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
            .map((line) => JSON.parse(line.slice(6)).choices?.[0]?.delta?.content || '')
            .join('')
        }

        const firstReply = await runTurn([{ role: 'user', content: 'Show summary' }])
        expect(firstReply).toBe('### Summary\n\nBody text')
        expect(controlCalls).toHaveLength(1)
        expect(invoked[0].operation).toBe(Op.Generate)

        // Client sends back the delivered Markdown -> appends to existing conversation.
        await runTurn([
          { role: 'user', content: 'Show summary' },
          { role: 'assistant', content: firstReply },
          { role: 'user', content: 'Follow up' },
        ])
        expect(invoked[1].operation).toBe(Op.Append)
        expect(invoked[1].input.prompt).toBe('Follow up')

        // Explicit safe-html turn does not emit an extra remember control request.
        const beforeSafeHtml = controlCalls.length
        const htmlReply = await runTurn(
          [{ role: 'user', content: 'Raw html turn' }],
          '?format=safe-html',
        )
        expect(htmlReply).toBe(genuiHtml)
        expect(controlCalls).toHaveLength(beforeSafeHtml)

        // Rejects remembering a run belonging to another engine.
        records.set('run-other', {
          engineId: 'geminiweb',
          outcome: 'completed',
          nativeRef: { session: { conversationId: 'conv-x', parentMessageId: 'm-x' } },
        })
        expect(
          await compat.remember(
            {
              runId: 'run-other',
              model: 'gpt-6-2-thinking',
              messages: [{ role: 'user', content: 'Hi' }],
              answer: 'Reply',
            },
            caller,
          ),
        ).toEqual({ remembered: false })
      } finally {
        getSpy.mockRestore()
        setSpy.mockRestore()
      }
    },
  )

  it('serializes concurrent saveChatgptWebApiThread writes without losing entries', async () => {
    const storageState = {}
    const getSpy = vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (defaults) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      const out = { ...(defaults || {}) }
      for (const key of Object.keys(out)) {
        if (Object.hasOwn(storageState, key)) out[key] = storageState[key]
      }
      return out
    })
    const setSpy = vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
      Object.assign(storageState, patch)
    })
    try {
      const session = { sessionId: 's1', conversationId: 'conv-1', parentMessageId: 'msg-1' }
      const messages = [{ role: 'user', content: 'Prompt' }]
      await Promise.all([
        saveChatgptWebApiThread({
          model: 'gpt-6-2-thinking',
          messages,
          answer: '<div>Raw</div>',
          session,
        }),
        saveChatgptWebApiThread({
          model: 'gpt-6-2-thinking',
          messages,
          answer: 'Markdown',
          session,
        }),
      ])
      const matchHtml = await findStoredChatgptWebApiThreadContinuation({
        model: 'gpt-6-2-thinking',
        messages: [
          ...messages,
          { role: 'assistant', content: '<div>Raw</div>' },
          { role: 'user', content: 'Next' },
        ],
      })
      const matchMd = await findStoredChatgptWebApiThreadContinuation({
        model: 'gpt-6-2-thinking',
        messages: [
          ...messages,
          { role: 'assistant', content: 'Markdown' },
          { role: 'user', content: 'Next' },
        ],
      })
      expect(matchHtml?.conversationId).toBe('conv-1')
      expect(matchMd?.conversationId).toBe('conv-1')
    } finally {
      getSpy.mockRestore()
      setSpy.mockRestore()
    }
  })
})
