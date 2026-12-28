import { describe, expect, it } from 'vitest'
import { createNativeEngineAdapters, nativeSessionReference } from '../src/engines/adapters.mjs'
import { EngineOperation as Op } from '../src/engines/contract.mjs'
import { switchSessionEngine } from '../src/services/session-binding.mjs'
import { createEngineRuntime } from '../src/engines/runtime.mjs'
import { createEngineStore } from '../src/engines/store.mjs'
import { createGeminiWebService } from '../src/background/gemini-web-service.mjs'
import { GEMINI_WEB_MODEL, GEMINI_WEB_SELECTION } from '../src/config/gemini-web.mjs'
import { buildChatgptWebConversationRequestBody } from '../src/services/clients/chatgpt-web/request-wire.mjs'

describe('ChatGPT merged-answer continuation', () => {
  const detail = () => ({
    conversationId: 'merged-conversation',
    currentNode: 'visible-merged-answer',
    defaultModel: 'gpt-6-thinking',
    pending: false,
    message: {
      messageId: 'visible-merged-answer',
      continuationMessageId: 'native-continuation',
      isFinal: true,
    },
    cache: { source: 'network', stale: false },
  })

  it('imports the native continuation rather than the visible merged node', () => {
    const [adapter] = createNativeEngineAdapters()
    expect(adapter.referenceFromHistory(detail())).toMatchObject({
      head: 'native-continuation',
      session: { parentMessageId: 'native-continuation' },
    })
  })

  it.each(['native-continuation', 'visible-merged-answer'])(
    'verifies a stored %s head and sends once using the native continuation',
    async (head) => {
      const sessions = []
      const [adapter] = createNativeEngineAdapters({
        chatgptRead: async () => detail(),
        providers: {
          chatgptweb: {
            async run({ session, port }) {
              sessions.push({ ...session })
              port.postMessage({ accepted: true, session })
              port.postMessage({ done: true, outcome: 'completed', finalContent: 'Answer' })
            },
          },
        },
      })
      const context = {
        runId: 'merged-followup-run',
        nativeRef: nativeSessionReference({
          conversationId: 'merged-conversation',
          parentMessageId: head,
        }),
        config: { disableWebModeHistory: true },
        report: async () => {},
        onCancel: () => () => {},
        isCancelled: () => false,
      }
      const request = {
        engineId: 'chatgptweb',
        operation: Op.Append,
        modelId: 'gpt-6-thinking',
        input: { prompt: 'Compare the assumptions in the previous analysis.' },
      }
      await adapter.prepare(request, context)
      await adapter.append(request, context)
      expect(sessions).toHaveLength(1)
      expect(sessions[0].parentMessageId).toBe('native-continuation')
      expect(sessions[0].conversationId).toBe('merged-conversation')
    },
  )

  it.each([
    {},
    { message: { messageId: 'older-answer', continuationMessageId: 'stored-head', isFinal: true } },
    {
      pending: true,
      message: {
        messageId: 'visible-merged-answer',
        continuationMessageId: 'stored-head',
        isFinal: true,
      },
    },
    {
      message: {
        messageId: 'visible-merged-answer',
        continuationMessageId: 'stored-head',
        isFinal: false,
      },
    },
  ])('still rejects a changed head or unrelated/incomplete answer: %j', async (patch) => {
    const [adapter] = createNativeEngineAdapters({
      chatgptRead: async () => ({ ...detail(), ...patch }),
    })
    await expect(
      adapter.prepare(
        { operation: Op.Append },
        {
          nativeRef: nativeSessionReference({
            conversationId: 'merged-conversation',
            parentMessageId: 'stored-head',
          }),
        },
      ),
    ).rejects.toMatchObject({ code: 'BINDING_CHANGED' })
  })
})

describe('ChatGPT native message identity', () => {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  it.each([undefined, 'gateway-operation-id', 'c8ff9344-407e-4a29-8d08-5d87974cacde'])(
    'keeps run %s distinct from its valid native message identity',
    async (runId) => {
      const data = {},
        messages = [],
        recovered = []
      const config = { chatgptWebEnabled: true, disableWebModeHistory: true }
      const [adapter] = createNativeEngineAdapters({
        chatgptRecover: async (query) => {
          recovered.push(query)
          return { status: 'completed', text: 'Verified final' }
        },
        providers: {
          chatgptweb: {
            async run({ session, port }) {
              const body = buildChatgptWebConversationRequestBody({
                profile: 'codex-webview',
                question: session.question,
                messageId: session.messageId,
                model: session.chatgptWebModelSlugOverride,
              })
              messages.push(body.messages[0])
              // The native endpoint rejects opaque Box run IDs in this field.
              if (!uuidPattern.test(body.messages[0].id))
                throw new Error('Invalid conversation body')
              session.conversationId = 'controlled-conversation'
              session.parentMessageId = 'controlled-completed-head'
              port.postMessage({ accepted: true, session })
              port.postMessage({
                answer: 'Verified final',
                finalContent: 'Verified final',
                outcome: 'completed',
                done: true,
                session,
              })
            },
          },
        },
      })
      const runtime = createEngineRuntime({
        adapters: [adapter],
        store: createEngineStore({
          storage: {
            get: async (key) => ({ [key]: data[key] }),
            set: async (patch) => Object.assign(data, structuredClone(patch)),
          },
        }),
        getConfig: async () => config,
        setConfig: async (patch) => Object.assign(config, patch),
      })
      const caller = { kind: 'extension', principal: 'controlled' }
      const request = {
        contractVersion: 1,
        engineId: 'chatgptweb',
        operation: Op.Generate,
        modelId: 'gpt-6-thinking',
        input: { prompt: 'Improve the notice while preserving its meaning.' },
      }
      const receipt = await runtime.invoke(request, caller, runId ? { runId } : {})
      const result = await runtime.wait(receipt.runId, caller)
      expect(result).toMatchObject({ runId: receipt.runId, outcome: 'completed' })
      expect(messages).toHaveLength(1)
      expect(messages[0].id).toMatch(uuidPattern)
      expect(result.result.metadata.messageId).toBe(messages[0].id)
      if (runId && uuidPattern.test(runId)) expect(messages[0].id).toBe(runId)
      else expect(messages[0].id).not.toBe(receipt.runId)
      await runtime.invoke(request, caller, { runId: receipt.runId })
      expect(messages).toHaveLength(1)
      const record = await runtime.privateRecord(receipt.runId, caller)
      await adapter.recover(record.nativeRef)
      expect(recovered).toEqual([
        { conversationId: 'controlled-conversation', messageId: messages[0].id },
      ])
    },
  )
})

describe('native engine UI selection', () => {
  it('passes the immutable common run ID to Gemini recovery rather than adopting a parent result', async () => {
    const data = {}
    const config = { apiServerEnabled: true, geminiWebEnabled: true, geminiWebReady: true }
    // A stale proof must be rejected before any website/storage read. No browser
    // APIs are supplied, so dropping the common context would also fail this test.
    const gemini = createGeminiWebService({ browser: {} })
    const adapters = createNativeEngineAdapters({
      geminiService: {
        ...gemini,
        reservations: async () => [],
        readConversation: async () => ({
          headCompleted: true,
          serverHead: 'server-A',
          responseId: 'response-A',
        }),
      },
      providers: { geminiweb: { run: async () => {} } },
    }).filter((adapter) => adapter.describe().id === 'geminiweb')
    const runtime = createEngineRuntime({
      adapters,
      store: createEngineStore({
        storage: {
          get: async (key) => ({ [key]: data[key] }),
          set: async (value) => Object.assign(data, structuredClone(value)),
        },
      }),
      getConfig: async () => config,
      setConfig: async (patch) => Object.assign(config, patch),
    })
    const caller = { kind: 'extension', principal: 'controlled' }
    const parent = nativeSessionReference({
      sessionId: 'history-parent',
      modelName: GEMINI_WEB_SELECTION,
      conversationId: 'c_abcdefgh',
      geminiWebRequestId: 'request-A',
      geminiWebServerTurnId: 'server-A',
      geminiWebResponseId: 'response-A',
      geminiWebOutputIdentity: {
        requestId: 'request-A',
        runId: 'run-A',
        conversationId: 'c_abcdefgh',
        serverTurnId: 'server-A',
        responseId: 'response-A',
      },
    })
    const binding = await runtime.importBinding('geminiweb', parent, caller)
    const receipt = await runtime.invoke(
      {
        contractVersion: 1,
        engineId: 'geminiweb',
        modelId: GEMINI_WEB_MODEL,
        operation: Op.Append,
        input: { prompt: 'Question B' },
        conversation: binding,
      },
      caller,
      { runId: 'run-B' },
    )
    expect(await runtime.wait(receipt.runId, caller)).toMatchObject({ outcome: 'unknown' })
    const recovered = await runtime.recover(receipt.runId, caller)
    expect(recovered).toMatchObject({ runId: 'run-B', outcome: 'unknown' })
    expect(recovered.result).toBeUndefined()
  })
  it('sends the newly selected ChatGPT model on the same conversation', async () => {
    const sessions = []
    const [adapter] = createNativeEngineAdapters({
      providers: {
        chatgptweb: {
          async run({ session, port }) {
            session.conversationId ||= 'controlled-conversation'
            session.parentMessageId = `head-${sessions.length + 1}`
            sessions.push(session)
            port.postMessage({ accepted: true, session })
            port.postMessage({
              answer: 'Verified answer',
              finalContent: 'Verified answer',
              outcome: 'completed',
              done: true,
              session,
            })
          },
        },
      },
    })
    const context = () => ({
      runId: `run-${crypto.randomUUID()}`,
      config: { disableWebModeHistory: true },
      report: async () => {},
      onCancel: () => () => {},
      isCancelled: () => false,
    })
    await adapter.generate(
      {
        engineId: 'chatgptweb',
        operation: Op.Generate,
        modelId: 'gpt-6-thinking',
        input: { prompt: 'Explain this argument' },
      },
      context(),
    )
    expect(adapter.fromLegacy(sessions[0]).modelId).toBe('gpt-6-thinking')
    const selected = switchSessionEngine(sessions[0], 'chatgptweb/gpt-6-pro')
    const request = { ...adapter.fromLegacy(selected), operation: Op.Append }
    await adapter.append(request, {
      ...context(),
      legacySession: selected,
      nativeRef: nativeSessionReference(sessions[0]),
    })
    expect(sessions.map((session) => session.chatgptWebModelSlugOverride)).toEqual([
      'gpt-6-thinking',
      'gpt-6-pro',
    ])
    expect(sessions[1].modelName).toBe('chatgptweb/gpt-6-pro')
    expect(sessions[1].conversationId).toBe(sessions[0].conversationId)
    expect(sessions[1].parentMessageId).toBe('head-2')
    expect(sessions[1].messageId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(sessions[1].messageId).not.toBe(sessions[0].messageId)
  })
})

describe('Structured native ExecutionChannel', () => {
  it('runs native transports directly with emit/onCancel/isCancelled without FakePort', async () => {
    let cancelCallback = null
    let cancelled = false
    const seen = []
    const [adapter] = createNativeEngineAdapters({
      transports: {
        chatgptweb: async ({ session, channel, port }) => {
          seen.push({ hasPort: port !== undefined, hasEmit: typeof channel.emit === 'function' })
          let stopFired = false
          const unsub = channel.onCancel(() => {
            stopFired = true
          })
          channel.emit({ accepted: true, session: { ...session, conversationId: 'conv-ch' } })
          channel.emit({ answer: 'Working…' })
          cancelCallback?.()
          expect(stopFired).toBe(true)
          expect(channel.isCancelled()).toBe(true)
          unsub()
          channel.emit({
            done: true,
            outcome: 'completed',
            finalContent: 'Channel answer',
            session: { ...session, conversationId: 'conv-ch' },
          })
        },
      },
    })
    const events = []
    const result = await adapter.generate(
      {
        engineId: 'chatgptweb',
        operation: Op.Generate,
        modelId: 'gpt-6-thinking',
        input: { prompt: 'Test direct channel' },
      },
      {
        runId: `run-${crypto.randomUUID()}`,
        config: { disableWebModeHistory: true },
        report: async (event) => events.push(event),
        onCancel: (fn) => {
          cancelCallback = () => {
            cancelled = true
            fn()
          }
          return () => {
            cancelCallback = null
          }
        },
        isCancelled: () => cancelled,
      },
    )
    expect(seen).toEqual([{ hasPort: false, hasEmit: true }])
    expect(result.outcome).toBe('completed')
    expect(result.finalOutput.content).toBe('Channel answer')
    expect(events.some((e) => e.type === 'accepted')).toBe(true)
  })
})

describe('adapter resolveModel user default resolution', () => {
  it('honors configured config.modelName and account defaults before hardcoded fallbacks', () => {
    const adapters = createNativeEngineAdapters()
    const chatgpt = adapters.find((a) => a.describe().id === 'chatgptweb')
    const grok = adapters.find((a) => a.describe().id === 'grokweb')
    const gemini = adapters.find((a) => a.describe().id === 'geminiweb')

    expect(
      chatgpt.resolveModel({ operation: Op.Generate }, { modelName: 'chatgptweb/gpt-6-pro' }),
    ).toBe('gpt-6-pro')
    expect(
      chatgpt.resolveModel(
        { operation: Op.Generate },
        {
          modelName: 'tokendance/deepseek-v4.1-flash',
          chatgptWebEnabledModels: ['gpt-5-6-instant'],
          chatgptWebAccountModels: ['gpt-5-6-instant', 'gpt-6-thinking'],
        },
      ),
    ).toBe('gpt-5-6-instant')
    expect(chatgpt.resolveModel({ operation: Op.Generate }, {})).toBe('gpt-6-thinking')

    expect(
      grok.resolveModel({ operation: Op.Generate }, { modelName: 'grokweb/grok-chat-expert' }),
    ).toBe('grok-chat-expert')
    expect(
      grok.resolveModel(
        { operation: Op.Generate },
        {
          modelName: 'chatgptweb/gpt-6-thinking',
          grokWebEnabledModels: ['grok-chat-expert'],
          grokWebAccountModels: ['grok-chat-fast', 'grok-chat-expert'],
        },
      ),
    ).toBe('grok-chat-expert')
    expect(grok.resolveModel({ operation: Op.Generate }, { grokWebAccountTier: 'basic' })).toBe(
      'grok-chat-fast',
    )

    expect(
      gemini.resolveModel(
        { operation: Op.Generate },
        { modelName: 'geminiweb/gemini-4-carbon-high' },
      ),
    ).toBe('gemini-4-carbon-high')
    expect(
      gemini.resolveModel(
        { operation: Op.Generate },
        {
          modelName: 'chatgptweb/gpt-6-thinking',
          geminiWebAccountModels: ['gemini-4-hydrogen', 'gemini-4-neon-high'],
        },
      ),
    ).toBe('gemini-4-hydrogen')
    expect(gemini.resolveModel({ operation: Op.Generate }, {})).toBe(GEMINI_WEB_MODEL)

    // Explicit request modelId always wins, and Append delegates to binding
    expect(
      chatgpt.resolveModel(
        { operation: Op.Generate, modelId: 'gpt-6-instant' },
        { modelName: 'chatgptweb/gpt-6-pro' },
      ),
    ).toBe('gpt-6-instant')
    expect(
      chatgpt.resolveModel({ operation: Op.Append }, { modelName: 'chatgptweb/gpt-6-pro' }),
    ).toBeUndefined()
  })
})
