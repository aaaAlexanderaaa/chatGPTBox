import { forwardEngineBridgeFrame, engineBridgeFailure } from '../src/engines/bridge-client.mjs'
import { ENGINE_BRIDGE_PROTOCOL } from '../src/engines/contract.mjs'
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
    expect(adapterSource).toContain(
      "if (definition.id === 'chatgptweb') return CHATGPT_WEB_DEFAULT_MODEL_SLUG",
    )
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

  it('obtains /v1/models from registered, enabled engine catalogs without restoring stale Grok slugs', async () => {
    const send = vi.fn(async (_action, command) =>
      command.method === 'engines.list'
        ? [{ id: 'grokweb', route: 'grok-web', enabled: true }]
        : { items: [], source: 'account-probe', availability: 'unknown' },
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
      payload: { engineId: 'grokweb', query: { refresh: true } },
    })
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
  })

  it('maps null Grok conversation GET and refresh replies to HTTP 502', async () => {
    const grok = createGatewayGrokHandlers({
      bridge: {
        isBridgeConnected: () => true,
        sendControlRequestToBridge: async () => null,
        bridgeRuntimeConfig: { requestTimeoutMs: 60_000 },
      },
      writeOps: {},
      operationLedger: {},
    })

    const getRes = makeRes()
    await grok.handleGrokConversationGet('conv-1', getRes)
    expect(getRes.writeHead).toHaveBeenCalledWith(502, { 'Content-Type': 'application/json' })
    expect(getRes.end.mock.calls[0][0]).toContain('Grok conversation get returned null')

    const refreshRes = makeRes()
    await grok.handleGrokConversationRefresh('conv-1', refreshRes)
    expect(refreshRes.writeHead).toHaveBeenCalledWith(502, { 'Content-Type': 'application/json' })
    expect(refreshRes.end.mock.calls[0][0]).toContain('Grok conversation refresh returned null')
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
})
