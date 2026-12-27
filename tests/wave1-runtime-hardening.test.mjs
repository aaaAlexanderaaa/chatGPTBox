/* eslint-env node */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import {
  DEFAULT_MAX_RESPONSE_TOKEN_LENGTH,
  resolveApiMaxOutputTokens,
} from '../src/config/limits.mjs'
import { isReasoningModelId, isUsingReasoningModel } from '../src/utils/model-name-convert.mjs'
import {
  generateAnswersWithChatgptApiCompat,
  generateAnswersWithGptCompletionApi,
} from '../src/services/apis/openai-api.mjs'
import {
  DEFAULT_AZURE_OPENAI_API_VERSION,
  generateAnswersWithAzureOpenaiApi,
} from '../src/services/apis/azure-openai-api.mjs'
import { generateAnswersWithClaudeApi } from '../src/services/apis/claude-api.mjs'
import { generateAnswersWithOllamaApi } from '../src/services/apis/ollama-api.mjs'
import { generateAnswersWithCustomApi } from '../src/services/apis/custom-api.mjs'
import { extractCustomApiChunkText } from '../src/services/apis/custom-api-utils.mjs'
import { createAssistantTaskStore } from '../src/services/assistant-tasks.mjs'
import { createAssistantTaskService } from '../src/background/assistant-task-service.mjs'
import { ASSISTANT_TASK_PORT } from '../src/protocol/messages.mjs'
import { fetchImageAttachmentByUrl } from '../src/background/capture-service.mjs'
import { extractTabsContextForExtensionPage } from '../src/background/tab-context-service.mjs'
import { extractPdfFromUrl } from '../src/services/pdf-reader.mjs'
import { createNativePasteActivation } from '../src/background/native-paste-activation.mjs'
import { createGatewayBridgeSession } from '../scripts/lib/gateway-bridge-session.mjs'
import { PayloadTooLargeError, readBody, sendJson } from '../scripts/lib/gateway-http-utils.mjs'
import { OperationLedger } from '../scripts/lib/operation-ledger.mjs'
import { createEngineStore } from '../src/engines/store.mjs'
import { ENGINE_BRIDGE_PROTOCOL } from '../src/engines/contract.mjs'

const hoisted = vi.hoisted(() => ({
  config: {},
}))

vi.mock('../src/config/storage.mjs', () => ({
  getUserConfig: async () => hoisted.config,
  setUserConfig: async (patch) => Object.assign(hoisted.config, patch),
  invalidateUserConfigCache: () => {},
}))

function createFakePort(sender) {
  const messageListeners = new Set()
  const disconnectListeners = new Set()
  const posts = []
  return {
    name: ASSISTANT_TASK_PORT,
    sender,
    posts,
    disconnected: false,
    postMessage: vi.fn((msg) => posts.push(msg)),
    disconnect: vi.fn(function () {
      this.disconnected = true
      for (const fn of disconnectListeners) fn()
    }),
    onMessage: {
      addListener: (fn) => messageListeners.add(fn),
      removeListener: (fn) => messageListeners.delete(fn),
    },
    onDisconnect: {
      addListener: (fn) => disconnectListeners.add(fn),
      removeListener: (fn) => disconnectListeners.delete(fn),
    },
    emitMessage(msg) {
      for (const fn of messageListeners) fn(msg)
    },
  }
}

function sseResponse(chunks) {
  return new Response(
    chunks
      .map((value) => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

function makeMemoryStorage(initial = {}) {
  const data = { ...initial }
  let setCalls = 0
  return {
    data,
    get setCalls() {
      return setCalls
    },
    resetSetCalls() {
      setCalls = 0
    },
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: data[keys] }
      if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, data[k]]))
      if (keys && typeof keys === 'object') {
        const out = {}
        for (const [k, def] of Object.entries(keys)) {
          out[k] = Object.hasOwn(data, k) ? data[k] : def
        }
        return out
      }
      return { ...data }
    },
    async set(patch) {
      setCalls += 1
      Object.assign(data, structuredClone(patch))
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('1. L1 API modern reasoning models & legacy hidden key cleanup', () => {
  it('recognizes modern reasoning models with or without provider prefix and omits 384000 default sentinel', () => {
    expect(isReasoningModelId('o1')).toBe(true)
    expect(isReasoningModelId('o3-2025-04-16')).toBe(true)
    expect(isReasoningModelId('o4-mini')).toBe(true)
    expect(isReasoningModelId('gpt-5')).toBe(true)
    expect(isReasoningModelId('gpt-5-chat-latest')).toBe(false)
    expect(isReasoningModelId('gpt-6-thinking')).toBe(true)
    expect(isReasoningModelId('gpt-4.1')).toBe(false)
    expect(isUsingReasoningModel({ modelName: 'openai/o3-pro' })).toBe(true)
    expect(isUsingReasoningModel({ modelName: 'o4-mini' })).toBe(true)
    expect(isUsingReasoningModel({ modelName: 'openai/gpt-5-chat' })).toBe(false)

    expect(resolveApiMaxOutputTokens(DEFAULT_MAX_RESPONSE_TOKEN_LENGTH)).toBeUndefined()
    expect(resolveApiMaxOutputTokens(384000)).toBeUndefined()
    expect(resolveApiMaxOutputTokens(4096)).toBe(4096)
    expect(resolveApiMaxOutputTokens(undefined)).toBeUndefined()
  })

  it('streams reasoning models in openai-api without 2024 beta parameter overrides or 384000 cap', async () => {
    hoisted.config = {
      maxConversationContextLength: 10,
      maxResponseTokenLength: 384000,
      temperature: 0.7,
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          { choices: [{ delta: { content: 'Step 1. ' } }] },
          { choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] },
          '[DONE]',
        ]),
      )
    vi.stubGlobal('fetch', fetchMock)

    const port = createFakePort()
    const session = { modelName: 'openai/o4-mini', conversationRecords: [] }
    await generateAnswersWithChatgptApiCompat(
      'https://api.openai.com/v1',
      port,
      'Solve 2+2',
      session,
      'sk-test',
    )

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.stream).toBe(true)
    expect(body.temperature).toBeUndefined()
    expect(body.top_p).toBeUndefined()
    expect(body.presence_penalty).toBeUndefined()
    expect(body.frequency_penalty).toBeUndefined()
    expect(body.n).toBeUndefined()
    expect(body.max_tokens).toBeUndefined()
    expect(body.max_completion_tokens).toBeUndefined()

    const donePacket = port.posts.find((p) => p.done)
    expect(donePacket).toMatchObject({ outcome: 'completed', finalContent: 'Step 1. Done.' })
  })

  it('passes max_completion_tokens when user explicitly sets a finite limit on reasoning models and supports Responses API', async () => {
    hoisted.config = {
      maxConversationContextLength: 10,
      maxResponseTokenLength: 4096,
      temperature: 0.4,
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ status: 'completed', output_text: 'Responses reasoning result' }),
      )
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'Chat result' }, finish_reason: 'stop' }] }]),
      )
    vi.stubGlobal('fetch', fetchMock)

    const port1 = createFakePort()
    await generateAnswersWithChatgptApiCompat(
      'https://api.openai.com/v1/responses',
      port1,
      'Reason on responses',
      { modelName: 'openai/gpt-5', conversationRecords: [] },
      'sk-test',
    )
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses')
    const respBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(respBody.max_output_tokens).toBe(4096)
    expect(respBody.temperature).toBeUndefined()
    expect(port1.posts.find((p) => p.done)).toMatchObject({
      outcome: 'completed',
      finalContent: 'Responses reasoning result',
    })

    const port2 = createFakePort()
    await generateAnswersWithChatgptApiCompat(
      'https://api.openai.com/v1',
      port2,
      'Reason on chat',
      { modelName: 'openai/gpt-6', conversationRecords: [] },
      'sk-test',
    )
    const chatBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(chatBody.max_completion_tokens).toBe(4096)
    expect(chatBody.max_tokens).toBeUndefined()
    expect(chatBody.stream).toBe(true)
  })

  it('clamps legacy completions 384000 default and omits 384000 across custom-api and azure-openai-api', async () => {
    hoisted.config = {
      maxConversationContextLength: 10,
      maxResponseTokenLength: 384000,
      temperature: 0.5,
      l1Providers: [
        {
          id: 'az',
          format: 'azure',
          baseUrl: 'https://my-azure.openai.azure.com',
          apiKey: 'az-l1-key',
        },
      ],
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ text: 'ok', finish_reason: 'stop' }] }, '[DONE]']),
      )
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'custom ok' }, finish_reason: 'stop' }] }]),
      )
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'azure ok' }, finish_reason: 'stop' }] }]),
      )
    vi.stubGlobal('fetch', fetchMock)

    await generateAnswersWithGptCompletionApi(
      createFakePort(),
      'hi',
      { modelName: 'comp/gpt-3.5-turbo-instruct', conversationRecords: [] },
      'sk-test',
      'https://api.openai.com',
    )
    const compBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(compBody.max_tokens).toBeLessThanOrEqual(4096)
    expect(compBody.max_tokens).not.toBe(384000)

    await generateAnswersWithCustomApi(
      createFakePort(),
      'hi',
      { modelName: 'openai/o3', conversationRecords: [] },
      'https://api.openai.com/v1',
      'sk-test',
      'o3',
    )
    const customBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(customBody.max_tokens).toBeUndefined()
    expect(customBody.max_completion_tokens).toBeUndefined()
    expect(customBody.temperature).toBeUndefined()

    await generateAnswersWithAzureOpenaiApi(createFakePort(), 'hi', {
      modelName: 'az/gpt-4o',
      conversationRecords: [],
    })
    const [azureUrl, azureInit] = fetchMock.mock.calls[2]
    expect(azureUrl).toContain(`api-version=${DEFAULT_AZURE_OPENAI_API_VERSION}`)
    expect(azureUrl).not.toContain('2024-02-01')
    const azureBody = JSON.parse(azureInit.body)
    expect(azureBody.max_tokens).toBeUndefined()
    expect(azureBody.max_completion_tokens).toBeUndefined()
  })

  it('never falls back to deprecated hidden v1 keys (azureApiKey, claudeApiKey, ollamaApiKey)', async () => {
    hoisted.config = {
      maxConversationContextLength: 10,
      maxResponseTokenLength: 1000,
      temperature: 1,
      azureApiKey: 'legacy-azure-secret',
      claudeApiKey: 'legacy-claude-secret',
      ollamaApiKey: 'legacy-ollama-secret',
      ollamaKeepAliveTime: '5m',
      l1Providers: [
        { id: 'az', format: 'azure', baseUrl: 'https://az.example.com', apiKey: '' },
        { id: 'cl', format: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: '' },
        { id: 'ol', format: 'ollama', baseUrl: 'http://127.0.0.1:11434', apiKey: '' },
      ],
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'a' }, finish_reason: 'stop' }] }]),
      )
      .mockResolvedValueOnce(
        sseResponse([{ delta: { text: 'c', stop_reason: 'end_turn' } }, { type: 'message_stop' }]),
      )
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'o' }, finish_reason: 'stop' }] }, '[DONE]']),
      )
      .mockResolvedValueOnce(Response.json({ done: true }))
    vi.stubGlobal('fetch', fetchMock)

    await generateAnswersWithAzureOpenaiApi(createFakePort(), 'q', {
      modelName: 'az/deploy1',
      conversationRecords: [],
    })
    expect(fetchMock.mock.calls[0][1].headers['api-key']).toBe('')
    expect(fetchMock.mock.calls[0][1].headers['api-key']).not.toBe('legacy-azure-secret')

    await generateAnswersWithClaudeApi(createFakePort(), 'q', {
      modelName: 'cl/claude-sonnet-4',
      conversationRecords: [],
    })
    expect(fetchMock.mock.calls[1][1].headers['x-api-key']).toBe('')
    expect(fetchMock.mock.calls[1][1].headers['x-api-key']).not.toBe('legacy-claude-secret')

    await generateAnswersWithOllamaApi(createFakePort(), 'q', {
      modelName: 'ol/qwen2.5',
      conversationRecords: [],
    })
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBeUndefined()
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBeUndefined()
  })

  it('removes all lodash-es imports from openai-api, azure-openai-api, and claude-api', () => {
    for (const rel of [
      '../src/services/apis/openai-api.mjs',
      '../src/services/apis/azure-openai-api.mjs',
      '../src/services/apis/claude-api.mjs',
    ]) {
      const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
      expect(src).not.toMatch(/lodash-es/)
    }
  })

  it('keeps choice.text as answer content, emits done:false on Responses partial errors, avoids duplicate custom-api done, and cleans up Azure SSE errors/[DONE]', async () => {
    // 1. custom-api-utils: choice.text must NOT be swallowed as reasoning
    expect(extractCustomApiChunkText({ choices: [{ text: 'Plain completion' }] })).toEqual({
      recognized: true,
      hasContent: true,
      content: 'Plain completion',
      reasoning: '',
      replace: false,
    })
    expect(
      extractCustomApiChunkText({
        choices: [{ delta: { reasoning: { text: 'step A' }, content: 'final' } }],
      }),
    ).toEqual({
      recognized: true,
      hasContent: true,
      content: 'final',
      reasoning: 'step A',
      replace: false,
    })

    // 2. Responses API partial error emits done:false (never done:true) before rethrowing
    hoisted.config = {
      maxConversationContextLength: 10,
      maxResponseTokenLength: 4096,
      temperature: 0.5,
      l1Providers: [
        {
          id: 'az',
          format: 'azure',
          baseUrl: 'https://my-azure.openai.azure.com',
          apiKey: 'az-key',
        },
      ],
    }
    const incompleteResp = () =>
      Response.json({
        status: 'incomplete',
        output_text: 'Partial reasoning output',
        incomplete_details: { reason: 'max_output_tokens' },
      })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(incompleteResp())
        .mockResolvedValueOnce(incompleteResp())
        .mockResolvedValueOnce(
          sseResponse([
            { choices: [{ delta: { content: 'once' }, finish_reason: 'stop' }] },
            '[DONE]',
          ]),
        )
        .mockResolvedValueOnce(
          sseResponse([{ choices: [{ delta: { content: 'azure done' } }] }, '[DONE]']),
        )
        .mockResolvedValueOnce(
          sseResponse([
            { choices: [{ delta: { content: 'before err' } }] },
            { error: { message: 'azure boom' } },
          ]),
        ),
    )

    const openaiPort = createFakePort()
    await expect(
      generateAnswersWithChatgptApiCompat(
        'https://api.openai.com/v1/responses',
        openaiPort,
        'Q',
        { modelName: 'openai/gpt-5', conversationRecords: [] },
        'sk-test',
      ),
    ).rejects.toThrow(/did not complete/i)
    expect(openaiPort.posts).toContainEqual({
      answer: 'Partial reasoning output',
      done: false,
      session: null,
    })
    expect(openaiPort.posts.some((p) => p.done === true)).toBe(false)

    const customRespPort = createFakePort()
    await expect(
      generateAnswersWithCustomApi(
        customRespPort,
        'Q',
        { modelName: 'openai/gpt-5', conversationRecords: [] },
        'https://api.openai.com/v1/responses',
        'sk-test',
        'gpt-5',
      ),
    ).rejects.toThrow(/did not complete/i)
    expect(customRespPort.posts).toContainEqual({
      answer: 'Partial reasoning output',
      done: false,
      session: null,
    })
    expect(customRespPort.posts.some((p) => p.done === true)).toBe(false)

    // 3. custom-api does NOT emit a duplicate done:true packet after finish()
    const customStreamPort = createFakePort()
    await generateAnswersWithCustomApi(
      customStreamPort,
      'Q',
      { modelName: 'custom/m', conversationRecords: [] },
      'https://api.example.com/v1',
      'sk-test',
      'm',
    )
    expect(customStreamPort.posts.filter((p) => p.done === true)).toHaveLength(1)

    // 4. azure-openai-api handles [DONE] cleanly and removes port listeners on data.error
    const azureDonePort = createFakePort()
    await generateAnswersWithAzureOpenaiApi(azureDonePort, 'Q', {
      modelName: 'az/gpt-4o',
      conversationRecords: [],
    })
    expect(azureDonePort.posts.find((p) => p.done)).toMatchObject({
      outcome: 'completed',
      finalContent: 'azure done',
    })

    const azureErrPort = createFakePort()
    const removeMsgSpy = vi.spyOn(azureErrPort.onMessage, 'removeListener')
    const removeDiscSpy = vi.spyOn(azureErrPort.onDisconnect, 'removeListener')
    await expect(
      generateAnswersWithAzureOpenaiApi(azureErrPort, 'Q', {
        modelName: 'az/gpt-4o',
        conversationRecords: [],
      }),
    ).rejects.toThrow('azure boom')
    expect(removeMsgSpy).toHaveBeenCalledTimes(1)
    expect(removeDiscSpy).toHaveBeenCalledTimes(1)
  })
})

describe('2. Background Assistant Task Service hardening', () => {
  const baseBrowser = (storage, getPlatformInfo = vi.fn().mockResolvedValue({ os: 'mac' })) => ({
    runtime: {
      id: 'ext-id',
      getURL: (p) => `chrome-extension://ext-id/${p}`,
      getPlatformInfo,
    },
    storage: { local: storage },
    action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
  })

  it('fails closed when port.sender is missing and restricts global inbox to extension pages', async () => {
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    await store.upsert({
      taskId: 'secret-task',
      status: 'completed',
      answer: 'private',
      unread: true,
    })

    const service = createAssistantTaskService({
      executeApi: vi.fn(),
      browser: baseBrowser(storage),
      store,
    })

    // Missing sender must be disconnected and never receive tasks_snapshot
    const noSenderPort = createFakePort(undefined)
    expect(service.handleTaskPort(noSenderPort)).toBe(true)
    expect(noSenderPort.disconnect).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(noSenderPort.posts).toEqual([])

    // Content script sender must NOT receive global tasks_snapshot or wildcard watch
    const contentPort = createFakePort({
      id: 'ext-id',
      tab: { id: 5 },
      url: 'https://untrusted.example/page',
    })
    expect(service.handleTaskPort(contentPort)).toBe(true)
    expect(contentPort.disconnect).not.toHaveBeenCalled()
    contentPort.emitMessage({ type: 'watch', taskId: '*' })
    await Promise.resolve()
    expect(contentPort.posts.some((m) => m.type === 'tasks_snapshot')).toBe(false)

    // Extension page sender receives tasks_snapshot
    const extPagePort = createFakePort({
      id: 'ext-id',
      url: 'chrome-extension://ext-id/IndependentPanel.html',
    })
    expect(service.handleTaskPort(extPagePort)).toBe(true)
    await vi.waitFor(() =>
      expect(extPagePort.posts.some((m) => m.type === 'tasks_snapshot')).toBe(true),
    )
  })

  it('rejects duplicate active taskId without overwriting the in-flight runner', async () => {
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    let releaseFirst
    const executeApi = vi.fn(
      (_session, port) =>
        new Promise((resolve) => {
          releaseFirst = () => {
            port.postMessage({
              answer: 'First completed',
              finalContent: 'First completed',
              done: true,
              outcome: 'completed',
            })
            resolve()
          }
        }),
    )
    const service = createAssistantTaskService({
      executeApi,
      browser: baseBrowser(storage),
      store,
    })
    const extSender = {
      id: 'ext-id',
      url: 'chrome-extension://ext-id/IndependentPanel.html',
    }
    await service.startTask({ taskId: 'dup-1', prompt: 'First' }, extSender)
    await expect(service.startTask({ taskId: 'dup-1', prompt: 'Second' }, extSender)).rejects.toThrow(
      /already/i,
    )
    expect(executeApi).toHaveBeenCalledTimes(1)

    releaseFirst()
    await vi.waitFor(async () => {
      expect((await store.get('dup-1'))?.status).toBe('completed')
    })
  })

  it('ignores caller-supplied taskId for content scripts, enforces port tabId ownership on watch/mark_read, and caps persisted prompt length', async () => {
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    let capturedSessionQuestion = ''
    let finishTab1
    const executeApi = vi.fn(
      (session, port) =>
        new Promise((resolve) => {
          capturedSessionQuestion = session.question
          finishTab1 = () => {
            port.postMessage({
              answer: 'Tab 1 secret answer',
              finalContent: 'Tab 1 secret answer',
              done: true,
              outcome: 'completed',
            })
            resolve()
          }
        }),
    )
    const service = createAssistantTaskService({
      executeApi,
      browser: baseBrowser(storage),
      store,
    })

    const tab1Sender = { id: 'ext-id', tab: { id: 101, url: 'https://tab1.example' }, url: 'https://tab1.example' }
    const tab2Sender = { id: 'ext-id', tab: { id: 202, url: 'https://tab2.example' }, url: 'https://tab2.example' }
    const hugePrompt = 'P'.repeat(12000)

    const receipt = await service.startTask(
      { taskId: 'caller-chosen-id', prompt: hugePrompt },
      tab1Sender,
    )
    expect(receipt.taskId).not.toBe('caller-chosen-id')
    expect(capturedSessionQuestion).toBe(hugePrompt)
    const persisted = await store.get(receipt.taskId)
    expect(persisted.prompt.length).toBeLessThanOrEqual(4000)
    expect(persisted.tabId).toBe(101)

    // Cross-tab content port CANNOT watch or mark_read tab 101's task
    const tab2Port = createFakePort(tab2Sender)
    service.handleTaskPort(tab2Port)
    tab2Port.emitMessage({ type: 'watch', taskId: receipt.taskId })
    await new Promise((r) => setTimeout(r, 20))
    expect(tab2Port.posts).toEqual([])

    finishTab1()
    await vi.waitFor(async () => expect((await store.get(receipt.taskId))?.status).toBe('completed'))
    expect((await store.get(receipt.taskId))?.unread).toBe(true)
    expect(tab2Port.posts).toEqual([])

    tab2Port.emitMessage({ type: 'mark_read', taskId: receipt.taskId })
    await new Promise((r) => setTimeout(r, 20))
    expect((await store.get(receipt.taskId))?.unread).toBe(true)

    // Owning tab port CAN watch and mark_read its own task
    const tab1Port = createFakePort(tab1Sender)
    service.handleTaskPort(tab1Port)
    tab1Port.emitMessage({ type: 'watch', taskId: receipt.taskId })
    await vi.waitFor(() =>
      expect(tab1Port.posts.some((m) => m.type === 'task_update' && m.task?.taskId === receipt.taskId)).toBe(true),
    )
    await vi.waitFor(async () => expect((await store.get(receipt.taskId))?.unread).toBe(false))
  })

  it('marks executeApi resolution without done:true as incomplete (never completed/finalContent)', async () => {
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    const executeApi = vi.fn(async (_session, port) => {
      port.postMessage({ accepted: true, started: true })
      port.postMessage({ answer: 'Partial answer before stream dropped' })
      // Resolves WITHOUT ever posting done: true
    })
    const service = createAssistantTaskService({
      executeApi,
      browser: baseBrowser(storage),
      store,
    })
    const receipt = await service.startTask(
      { prompt: 'Explain this' },
      { id: 'ext-id', tab: { id: 2, url: 'https://example.com' } },
    )
    await vi.waitFor(async () => {
      const saved = await store.get(receipt.taskId)
      expect(saved?.completedAt).toBeTruthy()
    })
    const saved = await store.get(receipt.taskId)
    expect(saved.status).toBe('incomplete')
    expect(saved.outcome).toBe('incomplete')
    expect(saved.answer).toBe('Partial answer before stream dropped')
    expect(saved.finalContent).toBeNull()
  })

  it('runs MV3 20s getPlatformInfo keepalive while active and clears immediately when idle', async () => {
    vi.useFakeTimers()
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    const getPlatformInfo = vi.fn().mockResolvedValue({ os: 'mac' })
    let finishTask
    const executeApi = vi.fn(
      (_session, port) =>
        new Promise((resolve) => {
          finishTask = () => {
            port.postMessage({
              answer: 'done',
              finalContent: 'done',
              done: true,
              outcome: 'completed',
            })
            resolve()
          }
        }),
    )
    const service = createAssistantTaskService({
      executeApi,
      browser: baseBrowser(storage, getPlatformInfo),
      store,
    })

    await service.startTask(
      { prompt: 'Long task' },
      { id: 'ext-id', tab: { id: 3, url: 'https://example.com' } },
    )
    await vi.advanceTimersByTimeAsync(20000)
    expect(getPlatformInfo).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(20000)
    expect(getPlatformInfo).toHaveBeenCalledTimes(2)

    finishTask()
    await vi.advanceTimersByTimeAsync(100)
    const countAfterDone = getPlatformInfo.mock.calls.length
    await vi.advanceTimersByTimeAsync(60000)
    expect(getPlatformInfo).toHaveBeenCalledTimes(countAfterDone)
  })

  it('throttles streaming storage writes and caps persisted material size', async () => {
    vi.useFakeTimers()
    hoisted.config = { modelName: 'chatgptweb/gpt-6-thinking', chatgptWebEnabled: true }
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    let emitPacket
    let finishTask
    const executeApi = vi.fn(
      (_session, port) =>
        new Promise((resolve) => {
          emitPacket = (pkt) => port.postMessage(pkt)
          finishTask = () => {
            port.postMessage({
              answer: 'Final text',
              finalContent: 'Final text',
              done: true,
              outcome: 'completed',
            })
            resolve()
          }
        }),
    )
    const service = createAssistantTaskService({
      executeApi,
      browser: baseBrowser(storage),
      store,
    })

    const hugeMaterial = 'M'.repeat(50000)
    const receipt = await service.startTask(
      { prompt: 'Summarize', material: hugeMaterial },
      { id: 'ext-id', tab: { id: 4, url: 'https://example.com' } },
    )
    const initialStored = await store.get(receipt.taskId)
    expect(initialStored.material.length).toBeLessThanOrEqual(4096)

    // Transition to streaming once
    emitPacket({ answer: 'Chunk 0' })
    await vi.advanceTimersByTimeAsync(10)
    storage.resetSetCalls()

    // Burst 10 streaming updates within 800ms: old 350ms timer would write multiple times;
    // throttled streaming persistence should NOT write within < 1000ms.
    for (let i = 1; i <= 10; i++) {
      emitPacket({ answer: `Chunk ${i}` })
      await vi.advanceTimersByTimeAsync(70)
    }
    expect(storage.setCalls).toBe(0)

    // Advance past throttle window: exactly 1 compact write occurs
    await vi.advanceTimersByTimeAsync(1000)
    expect(storage.setCalls).toBe(1)

    finishTask()
    await vi.advanceTimersByTimeAsync(50)
  })
})

describe('3. Unbounded arrayBuffer() & SSRF boundary fixes', () => {
  it('blocks private, loopback, link-local, and non-http(s) URLs from content-script senders in fetchImageAttachmentByUrl', async () => {
    const Browser = (await import('webextension-polyfill')).default
    const prevId = Browser.runtime.id
    const prevGetUrl = Browser.runtime.getURL
    Browser.runtime.id = 'ext-id'
    Browser.runtime.getURL = (p) => `chrome-extension://ext-id/${p}`
    const contentSender = { id: 'ext-id', tab: { id: 7 }, url: 'https://evil.example/page' }
    const fetchMock = vi.fn()

    const blockedUrls = [
      'file:///etc/passwd',
      'ftp://example.com/a.png',
      'chrome-extension://ext-id/logo.png',
      'http://localhost:18080/image.png',
      'http://127.0.0.1:8080/a.png',
      'http://127.1/a.png',
      'http://10.0.0.5/a.png',
      'http://100.64.0.1/a.png',
      'http://100.127.255.254/a.png',
      'http://[::ffff:100.64.0.1]/a.png',
      'http://172.16.0.1/a.png',
      'http://172.31.255.254/a.png',
      'http://192.168.1.10/a.png',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0/a.png',
      'http://[::1]:18080/a.png',
      'http://[::ffff:127.0.0.1]/a.png',
      'http://[fc00::1]/a.png',
      'http://[fe80::1]/a.png',
      'http://nas.local/a.png',
    ]

    try {
      for (const url of blockedUrls) {
        const res = await fetchImageAttachmentByUrl(url, contentSender, { fetchImpl: fetchMock })
        expect(res.ok, `expected ${url} to be blocked`).toBe(false)
      }
      expect(fetchMock).not.toHaveBeenCalled()

      // Redirect from public URL to private host is also blocked for content scripts
      let redirectCancelled = false
      const redirectRes = await fetchImageAttachmentByUrl(
        'https://public.example.com/img.png',
        contentSender,
        {
          fetchImpl: async () => ({
            ok: true,
            url: 'http://169.254.169.254/latest/meta-data/',
            headers: new Headers({ 'content-type': 'image/png' }),
            body: {
              cancel: async () => {
                redirectCancelled = true
              },
            },
          }),
        },
      )
      expect(redirectRes.ok).toBe(false)
      expect(redirectCancelled).toBe(true)

      // Manual 302 redirect to loopback/metadata is rejected BEFORE issuing second fetch
      for (const target of [
        'http://127.0.0.1:18080/status',
        'http://169.254.169.254/latest/meta-data/',
        'http://100.64.0.5/internal.png',
      ]) {
        const hopFetch = vi.fn(async () => ({
          ok: false,
          status: 302,
          headers: new Headers({ location: target }),
          body: { cancel: vi.fn().mockResolvedValue(undefined) },
        }))
        const blockedHop = await fetchImageAttachmentByUrl(
          'https://public.example.com/start.png',
          contentSender,
          { fetchImpl: hopFetch },
        )
        expect(blockedHop.ok).toBe(false)
        expect(hopFetch).toHaveBeenCalledTimes(1)
        expect(hopFetch.mock.calls[0][1].redirect).toBe('manual')
      }

      // Cross-origin valid 302 redirect follows manually and omits credentials on cross-origin hop
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const crossOriginFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 302,
          headers: new Headers({ location: 'https://cdn.other.example/img.png' }),
          body: { cancel: vi.fn().mockResolvedValue(undefined) },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          url: 'https://cdn.other.example/img.png',
          headers: new Headers({ 'content-type': 'image/png' }),
          arrayBuffer: async () => pngBytes.buffer,
        })
      const okCrossHop = await fetchImageAttachmentByUrl(
        'https://origin-a.example/photo.png',
        contentSender,
        { fetchImpl: crossOriginFetch },
      )
      expect(okCrossHop.ok).toBe(true)
      expect(crossOriginFetch).toHaveBeenCalledTimes(2)
      expect(crossOriginFetch.mock.calls[0][1]).toMatchObject({
        credentials: 'include',
        redirect: 'manual',
      })
      expect(crossOriginFetch.mock.calls[1][1]).toMatchObject({
        credentials: 'omit',
        redirect: 'manual',
      })
    } finally {
      Browser.runtime.id = prevId
      Browser.runtime.getURL = prevGetUrl
    }
  })

  it('enforces upfront Content-Length and streaming chunk byte caps in capture-service, pdf-reader, and tab-context-service', async () => {
    const Browser = (await import('webextension-polyfill')).default
    const prevId = Browser.runtime.id
    const prevGetUrl = Browser.runtime.getURL
    Browser.runtime.id = 'ext-id'
    Browser.runtime.getURL = (p) => `chrome-extension://ext-id/${p}`
    const extSender = { id: 'ext-id', url: 'chrome-extension://ext-id/IndependentPanel.html' }

    try {
      // 1) capture-service: upfront Content-Length > 8 MiB aborts without reading body
      let readAttempted = false
      const resCl = await fetchImageAttachmentByUrl('https://cdn.example.com/big.png', extSender, {
        fetchImpl: async () => ({
          ok: true,
          url: 'https://cdn.example.com/big.png',
          headers: new Headers({
            'content-type': 'image/png',
            'content-length': String(10 * 1024 * 1024),
          }),
          body: {
            cancel: vi.fn().mockResolvedValue(undefined),
            getReader() {
              readAttempted = true
              throw new Error('Should not read body when Content-Length exceeds limit')
            },
          },
        }),
      })
      expect(resCl.ok).toBe(false)
      expect(readAttempted).toBe(false)

      // 2) capture-service: streaming chunk overflow without Content-Length cancels reader immediately
      let chunksDelivered = 0
      let cancelled = false
      let capturedSignal = null
      const resStream = await fetchImageAttachmentByUrl(
        'https://cdn.example.com/stream-big.png',
        extSender,
        {
          fetchImpl: async (_url, init) => {
            capturedSignal = init?.signal
            return {
              ok: true,
              url: 'https://cdn.example.com/stream-big.png',
              headers: new Headers({ 'content-type': 'image/png' }),
              body: new ReadableStream(
                {
                  pull(controller) {
                    chunksDelivered += 1
                    controller.enqueue(new Uint8Array(3 * 1024 * 1024))
                  },
                  cancel() {
                    cancelled = true
                  },
                },
                { highWaterMark: 0 },
              ),
            }
          },
        },
      )
      expect(resStream.ok).toBe(false)
      expect(cancelled).toBe(true)
      expect(capturedSignal?.aborted).toBe(true)
      expect(chunksDelivered).toBe(3) // 3 * 3MB = 9MB > 8MB -> stopped immediately at chunk 3

      // 3a) pdf-reader: upfront Content-Length > maxBytes aborts without reading body
      let pdfReadAttempted = false
      const pdfClRes = await extractPdfFromUrl('https://example.com/huge-cl.pdf', {
        maxBytes: 1024,
        fetchImpl: async () => ({
          ok: true,
          headers: new Headers({
            'content-type': 'application/pdf',
            'content-length': '2048',
          }),
          body: {
            cancel: vi.fn().mockResolvedValue(undefined),
            getReader() {
              pdfReadAttempted = true
              throw new Error('Should not read PDF body when Content-Length exceeds limit')
            },
          },
        }),
      })
      expect(pdfClRes.ok).toBe(false)
      expect(pdfClRes.code).toBe('PDF_TOO_LARGE')
      expect(pdfReadAttempted).toBe(false)

      // 3b) pdf-reader: streaming chunk overflow returns PDF_TOO_LARGE and cancels reader
      let pdfCancelled = false
      let pdfChunks = 0
      const pdfRes = await extractPdfFromUrl('https://example.com/huge.pdf', {
        maxBytes: 1024,
        fetchImpl: async () => ({
          ok: true,
          headers: new Headers({ 'content-type': 'application/pdf' }),
          body: new ReadableStream(
            {
              pull(controller) {
                pdfChunks += 1
                controller.enqueue(new Uint8Array(600))
              },
              cancel() {
                pdfCancelled = true
              },
            },
            { highWaterMark: 0 },
          ),
        }),
      })
      expect(pdfRes.ok).toBe(false)
      expect(pdfRes.code).toBe('PDF_TOO_LARGE')
      expect(pdfCancelled).toBe(true)
      expect(pdfChunks).toBe(2)

      // 4) tab-context-service: probePdfUrlResource aborts on oversized streaming GET fallback
      let probeCancelled = false
      const mockTabsApi = {
        get: async () => ({ id: 9, title: 'Big File', url: 'https://example.com/download/123' }),
        sendMessage: async () => {
          throw new Error('no content script')
        },
      }
      const probeFetch = vi.fn(async (_url, init) => {
        if (init.method === 'HEAD') {
          return { ok: false, status: 405, headers: new Headers() }
        }
        return {
          ok: true,
          url: 'https://example.com/download/123',
          headers: new Headers({ 'content-type': 'application/octet-stream' }),
          body: new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(4096))
            },
            cancel() {
              probeCancelled = true
            },
          }),
        }
      })
      const tabOut = await extractTabsContextForExtensionPage({ tabIds: [9] }, extSender, {
        tabsApi: mockTabsApi,
        scriptingApi: {},
        fetchImpl: probeFetch,
      })
      expect(tabOut.tabs[0].ok).toBe(false)
      expect(probeCancelled).toBe(true)

      // 4b) tab-context-service: HTTP 200 ignoring Range with Content-Length: 5000000 and 32 KiB %PDF-1.7 chunk detects PDF and cancels immediately
      let pdf200Cancelled = false
      let pdf200Aborted = false
      let pdf200Pulls = 0
      const pdf200Chunk = new Uint8Array(32 * 1024)
      pdf200Chunk.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]) // %PDF-1.7
      const pdf200Fetch = vi.fn(async (_url, init) => {
        if (init.method === 'HEAD') {
          return { ok: false, status: 405, headers: new Headers() }
        }
        init.signal?.addEventListener('abort', () => {
          pdf200Aborted = true
        })
        return {
          ok: true,
          status: 200,
          url: 'https://example.com/papers/report-no-ext',
          headers: new Headers({
            'content-type': 'application/octet-stream',
            'content-length': '5000000',
          }),
          body: new ReadableStream(
            {
              pull(controller) {
                pdf200Pulls += 1
                controller.enqueue(pdf200Chunk)
              },
              cancel() {
                pdf200Cancelled = true
              },
            },
            { highWaterMark: 0 },
          ),
        }
      })
      const pdf200Out = await extractTabsContextForExtensionPage({ tabIds: [9] }, extSender, {
        tabsApi: {
          get: async () => ({
            id: 9,
            title: 'No-Range PDF',
            url: 'https://example.com/papers/report-no-ext',
          }),
          sendMessage: async () => {
            throw new Error('no content script')
          },
        },
        scriptingApi: {},
        fetchImpl: pdf200Fetch,
      })
      expect(pdf200Out.tabs[0]).toMatchObject({
        ok: true,
        kind: 'pdf',
        needsPdfExtraction: true,
        pdfUrl: 'https://example.com/papers/report-no-ext',
      })
      expect(pdf200Cancelled).toBe(true)
      expect(pdf200Aborted).toBe(true)
      expect(pdf200Pulls).toBe(1)

      // 4c) HEAD returning 200 application/octet-stream still falls through to %PDF- magic probe
      const headOctetFetch = vi.fn(async (_url, init) => {
        if (init.method === 'HEAD') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/octet-stream' }),
          }
        }
        return {
          ok: true,
          status: 200,
          url: 'https://example.com/papers/octet-pdf',
          headers: new Headers({ 'content-type': 'application/octet-stream' }),
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]))
              controller.close()
            },
          }),
        }
      })
      const octetOut = await extractTabsContextForExtensionPage({ tabIds: [10] }, extSender, {
        tabsApi: {
          get: async () => ({
            id: 10,
            title: 'Octet PDF',
            url: 'https://example.com/papers/octet-pdf',
          }),
          sendMessage: async () => {
            throw new Error('no content script')
          },
        },
        scriptingApi: {},
        fetchImpl: headOctetFetch,
      })
      expect(octetOut.tabs[0]).toMatchObject({
        ok: true,
        kind: 'pdf',
        needsPdfExtraction: true,
        pdfUrl: 'https://example.com/papers/octet-pdf',
      })
      expect(headOctetFetch).toHaveBeenCalledTimes(2)
    } finally {
      Browser.runtime.id = prevId
      Browser.runtime.getURL = prevGetUrl
    }
  })
})

describe('4. All-site paste redaction config sync fixes', () => {
  it('reconciles MV3 dynamic content scripts when redactionEnabledSites changes in storage.onChanged', async () => {
    const store = { chatgptNativePasteEnabled: false, redactionEnabledSites: [] }
    let registered = []
    const listeners = new Set()
    const browser = {
      runtime: {
        id: 'ext-1',
        getManifest: () => ({ manifest_version: 3 }),
        getURL: (p) => `chrome-extension://ext-1/${p}`,
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => registered),
        registerContentScripts: vi.fn(async (next) => {
          registered = next
        }),
        updateContentScripts: vi.fn(async (next) => {
          registered = next
        }),
        unregisterContentScripts: vi.fn(async () => {
          registered = []
        }),
      },
      storage: {
        local: {
          get: vi.fn(async (defaults) => ({ ...defaults, ...store })),
          set: vi.fn(async (patch) => Object.assign(store, patch)),
        },
        onChanged: {
          addListener: (fn) => listeners.add(fn),
          removeListener: (fn) => listeners.delete(fn),
        },
      },
    }

    const activation = createNativePasteActivation(browser)
    const stop = activation.start()
    try {
      await vi.waitFor(() => expect(browser.storage.local.get).toHaveBeenCalledTimes(1))
      expect(registered).toEqual([])

      // External update to redactionEnabledSites (without toggling chatgptNativePasteEnabled)
      store.redactionEnabledSites = ['claude.ai', 'chatgpt.com']
      for (const fn of listeners) {
        fn(
          { redactionEnabledSites: { oldValue: [], newValue: ['claude.ai', 'chatgpt.com'] } },
          'local',
        )
      }
      await vi.waitFor(() => expect(registered).toHaveLength(1))
      expect(registered[0].matches).toEqual(['https://claude.ai/*', 'https://chatgpt.com/*'])

      // Clearing redactionEnabledSites unregisters cleanly
      store.redactionEnabledSites = []
      for (const fn of listeners) {
        fn(
          { redactionEnabledSites: { oldValue: ['claude.ai', 'chatgpt.com'], newValue: [] } },
          'local',
        )
      }
      await vi.waitFor(() => expect(registered).toEqual([]))
    } finally {
      stop()
    }
  })
})

describe('5. Local Gateway WS/HTTP/Ledger & Engine Store reliability', () => {
  it('rejects old pending requests on atomic bridge replacement without protocol-null window, and terminates dead sockets on missed pong', async () => {
    const server = http.createServer()
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()

    const ledger = new OperationLedger()
    const stats = { totalErrors: 0 }
    const bridge = createGatewayBridgeSession({
      defaultRequestTimeoutSeconds: 180,
      defaultThinkingRequestTimeoutSeconds: 2700,
      operationLedger: ledger,
      stats,
      log: () => {},
      logError: () => {},
      pingIntervalMs: 60,
    })
    const wss = bridge.attachWebSocketBridge(server, {
      host: '127.0.0.1',
      port,
      isBridgeRequestAuthorized: () => true,
    })

    const sockets = []
    try {
      const ws1 = new WebSocket(`ws://127.0.0.1:${port}/bridge`)
      sockets.push(ws1)
      await new Promise((resolve) => ws1.once('open', resolve))
      ws1.send(
        JSON.stringify({
          type: 'bridge_config',
          engineProtocol: ENGINE_BRIDGE_PROTOCOL,
          installationId: 'inst-1',
        }),
      )
      await vi.waitFor(() => expect(bridge.bridgeRuntimeConfig.installationId).toBe('inst-1'))

      // Register an in-flight control request and completion request on ws1
      const pendingControl = bridge.sendControlRequestToBridge('engine.request', {
        method: 'engines.list',
      })
      const pendingStream = new Promise((_resolve, reject) => {
        bridge.pendingRequests.set('req-1', {
          onChunk() {},
          resolve() {},
          reject,
        })
      })

      // Malformed/incomplete pending bridge_config must close the pending socket without disturbing active ws1
      const badPending = new WebSocket(`ws://127.0.0.1:${port}/bridge`)
      sockets.push(badPending)
      await new Promise((resolve) => badPending.once('open', resolve))
      const badClosed = new Promise((resolve) => badPending.once('close', resolve))
      badPending.send(JSON.stringify({ type: 'bridge_config', requestTimeoutSeconds: 180 }))
      await badClosed
      expect(bridge.isBridgeReady()).toBe(true)
      expect(bridge.bridgeRuntimeConfig.engineProtocol).toBe(ENGINE_BRIDGE_PROTOCOL)
      expect(bridge.bridgeRuntimeConfig.installationId).toBe('inst-1')

      // Connect ws2 WITHOUT sending bridge_config yet: protocol must NOT be nulled out
      const ws2 = new WebSocket(`ws://127.0.0.1:${port}/bridge`)
      sockets.push(ws2)
      await new Promise((resolve) => ws2.once('open', resolve))
      await new Promise((resolve) => setTimeout(resolve, 25))
      expect(bridge.bridgeRuntimeConfig.engineProtocol).toBe(ENGINE_BRIDGE_PROTOCOL)
      expect(bridge.bridgeRuntimeConfig.installationId).toBe('inst-1')

      // Now ws2 announces bridge_config -> atomic swap rejects ws1's pending calls immediately
      const ws1Closed = new Promise((resolve) => ws1.once('close', resolve))
      ws2.send(
        JSON.stringify({
          type: 'bridge_config',
          engineProtocol: ENGINE_BRIDGE_PROTOCOL,
          installationId: 'inst-2',
        }),
      )
      await expect(pendingControl).rejects.toThrow(/replaced|disconnected/i)
      await expect(pendingStream).rejects.toThrow(/replaced|disconnected/i)
      await ws1Closed
      expect(bridge.bridgeRuntimeConfig.engineProtocol).toBe(ENGINE_BRIDGE_PROTOCOL)
      expect(bridge.bridgeRuntimeConfig.installationId).toBe('inst-2')

      // Simulate half-open dead socket on ws2 by suppressing pong responses
      ws2.pong = () => {}
      const ws2Closed = new Promise((resolve) => ws2.once('close', resolve))
      await ws2Closed
      await vi.waitFor(() => expect(bridge.isBridgeConnected()).toBe(false))
    } finally {
      for (const s of sockets) s.terminate()
      await new Promise((resolve) => wss.close(() => server.close(resolve)))
    }
  })

  it('pauses request without destroying TCP socket and delivers real HTTP 413 JSON over TCP for fixed and chunked bodies', async () => {
    const req = new EventEmitter()
    req.headers = {}
    req.destroy = vi.fn()
    req.pause = vi.fn()
    const reading = readBody(req, { maxBytes: 16 })
    req.emit('data', Buffer.from('1234567890'))
    req.emit('data', Buffer.from('1234567890'))
    await expect(reading).rejects.toSatisfy(
      (err) => err instanceof PayloadTooLargeError && err.statusCode === 413 && err.status === 413,
    )
    expect(req.pause).toHaveBeenCalledTimes(1)
    expect(req.destroy).not.toHaveBeenCalled()

    // Also rejects upfront when Content-Length > maxBytes without destroying the socket
    const reqCl = new EventEmitter()
    reqCl.headers = { 'content-length': String(49 * 1024 * 1024) }
    reqCl.destroy = vi.fn()
    reqCl.pause = vi.fn()
    await expect(readBody(reqCl)).rejects.toSatisfy(
      (err) => err instanceof PayloadTooLargeError && err.statusCode === 413,
    )
    expect(reqCl.pause).toHaveBeenCalledTimes(1)
    expect(reqCl.destroy).not.toHaveBeenCalled()

    // Real HTTP/TCP integration test: both fixed Content-Length and chunked streaming return real 413 JSON
    const server = http.createServer(async (incoming, res) => {
      try {
        const body = await readBody(incoming, { maxBytes: 64 })
        sendJson(res, 200, { ok: true, length: body.length })
      } catch (error) {
        const status = error?.statusCode === 413 || error?.status === 413 ? 413 : 500
        sendJson(res, status, {
          error: { message: error.message, code: error.code || 'ERROR', dispatched: false },
        })
      }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    try {
      // 1) Fixed Content-Length oversized POST
      const fixedResp = await fetch(`http://127.0.0.1:${port}/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: 'A'.repeat(256) }),
      })
      expect(fixedResp.status).toBe(413)
      expect(fixedResp.headers.get('connection')?.toLowerCase()).toBe('close')
      const fixedJson = await fixedResp.json()
      expect(fixedJson.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', dispatched: false })

      // 2) Chunked streaming oversized POST (no Content-Length header)
      const chunkedStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('B'.repeat(40)))
          controller.enqueue(new TextEncoder().encode('C'.repeat(40)))
          controller.close()
        },
      })
      const chunkedResp = await fetch(`http://127.0.0.1:${port}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: chunkedStream,
        duplex: 'half',
      })
      expect(chunkedResp.status).toBe(413)
      expect(chunkedResp.headers.get('connection')?.toLowerCase()).toBe('close')
      const chunkedJson = await chunkedResp.json()
      expect(chunkedJson.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', dispatched: false })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('FIFO-evicts oldest resolved runs in EngineStore at capacity while strictly protecting unresolved runs', async () => {
    const persisted = {}
    let clock = 100
    const store = createEngineStore({
      storage: {
        get: async (key) => structuredClone({ [key]: persisted[key] }),
        set: async (value) => Object.assign(persisted, structuredClone(value)),
      },
      now: () => clock,
      uuid: () => 'inst-cap',
      maxProtected: 2,
      retentionMs: 7 * 24 * 60 * 60 * 1000,
    })
    const makeClaim = (runId) => ({
      runId,
      fingerprint: `fp-${runId}`,
      engineId: 'chatgptweb',
      modelId: 'gpt-6-thinking',
      operation: 'generation.start',
      principal: 'gateway-api',
      leaseKeys: [],
    })

    // Run 1: resolved at t=100
    await store.claim(makeClaim('r1'))
    await store.update(
      'r1',
      { phase: 'settled', outcome: 'completed', submission: 'accepted', resolved: true },
      { release: true },
    )
    // Run 2: unresolved uncertain at t=200
    clock = 200
    await store.claim(makeClaim('r2'))
    await store.update('r2', {
      phase: 'settled',
      outcome: 'unknown',
      submission: 'possibly_submitted',
      resolved: false,
    })

    // Claiming r3 at capacity 2 must FIFO-evict r1 (resolved) while keeping r2 (unresolved)
    clock = 300
    await store.claim(makeClaim('r3'))
    expect(await store.get('r1')).toBeNull()
    expect(await store.get('r2')).toMatchObject({ runId: 'r2', resolved: false })
    expect(await store.get('r3')).toMatchObject({ runId: 'r3', resolved: false })

    // Now BOTH r2 and r3 are unresolved -> claiming r4 MUST fail with ENGINE_CAPACITY
    await expect(store.claim(makeClaim('r4'))).rejects.toMatchObject({
      code: 'ENGINE_CAPACITY',
      status: 503,
    })
  })

  it('FIFO-evicts resolved entries in OperationLedger and coalesces async atomic disk writes with flush()', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-wave1-ledger-'))
    try {
      const file = path.join(dir, 'operations.json')
      const ledger = new OperationLedger({ file, maxRecords: 2, debounceMs: 30 })
      const a = ledger.begin({ key: 'a', fingerprint: 'fa' }).record
      const b = ledger.begin({ key: 'b', fingerprint: 'fb' }).record
      ledger.complete(a, 'done-a')
      ledger.ambiguous(b, new Error('lost ack'))

      // Capacity 2 with one resolved (a) and one ambiguous (b): c evicts a, preserves b
      const c = ledger.begin({ key: 'c', fingerprint: 'fc' }).record
      expect(ledger.find('a')).toBeNull()
      expect(ledger.find('b')).toMatchObject({ state: 'ambiguous' })
      expect(ledger.find('c')).toMatchObject({ state: 'dispatching' })

      // Now BOTH b (ambiguous) and c (dispatching) are unresolved -> d must fail full
      expect(() => ledger.begin({ key: 'd', fingerprint: 'fd' })).toThrowError(
        expect.objectContaining({ code: 'OPERATION_LEDGER_FULL', status: 503 }),
      )

      // Coalesced async writes: burst updates then flush
      const renameSpy = vi.spyOn(fs.promises, 'rename')
      ledger.update(c, { note: 'u1' })
      ledger.update(c, { note: 'u2' })
      ledger.complete(c, 'done-c')
      expect(renameSpy).not.toHaveBeenCalled()
      await ledger.flush()
      expect(renameSpy).toHaveBeenCalledTimes(1)

      // No leftover .tmp files
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])

      // Reload verifies persisted final state
      const reloaded = new OperationLedger({ file, maxRecords: 2 })
      expect(reloaded.find('b')).toMatchObject({ state: 'ambiguous' })
      expect(reloaded.find('c')).toMatchObject({ state: 'completed', result: 'done-c' })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
