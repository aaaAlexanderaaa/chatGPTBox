import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '../src/config/storage.mjs'
import { createPortRunGuard } from '../src/services/wrappers.mjs'

const state = vi.hoisted(() => ({
  writes: 0,
  cancels: 0,
  release: null,
  held: false,
  multiPreview: false,
  useChannel: false,
}))
vi.mock('../src/engines/adapters.mjs', async () => {
  const { createEngineExecutionChannel } = await import('../src/engines/execution-sink.mjs')
  const adapter = {
    describe: () => ({
      id: 'fourth',
      label: 'Fourth',
      enabledKey: 'fourthEnabled',
      defaultEnabled: true,
      operations: {
        'generation.start': { implemented: true },
        'conversation.append': { implemented: true },
      },
      execution: { concurrencyScope: 'engine' },
    }),
    resolveModel: () => 'model',
    generate: async (_request, context) => {
      state.writes++
      if (state.useChannel) {
        const channel = createEngineExecutionChannel({
          definition: adapter.describe(),
          session: { modelName: 'fourth/model', conversationId: 'conv-ch-1' },
          context,
          nativeSessionReference: (s) =>
            s.conversationId ? { session: { conversationId: s.conversationId }, head: 'h1' } : null,
          outputFormat: () => 'markdown',
        })
        channel.emit({ accepted: true, session: { conversationId: 'conv-ch-1' } })
        channel.emit({ answer: 'Chunk 1', done: false, session: null })
        channel.emit({ answer: 'Chunk 1+2', done: false, session: { conversationId: 'conv-ch-1' } })
        channel.emit({
          answer: 'Chunk 1+2+3',
          finalContent: 'Chunk 1+2+3',
          done: true,
          outcome: 'completed',
          session: { conversationId: 'conv-ch-1' },
        })
        channel.dispose()
        return channel.finalize()
      }
      context.onCancel(() => {
        state.cancels++
        state.release?.()
      })
      const nativeRef = {
        session: { conversationId: 'controlled-native-conversation' },
        head: 'verified-head',
      }
      await context.report({
        type: 'accepted',
        evidence: { kind: 'controlled-response' },
        nativeRef,
      })
      await context.report({
        type: 'preview',
        output: { format: 'markdown', content: 'Preview only' },
      })
      if (state.multiPreview) {
        await context.report({
          type: 'preview',
          output: { format: 'markdown', content: 'Preview chunk 2' },
        })
        await context.report({
          type: 'preview',
          output: { format: 'markdown', content: 'Preview chunk 3' },
        })
      }
      if (state.held)
        await new Promise((resolve) => {
          state.release = resolve
        })
      return {
        outcome: 'completed',
        submission: 'accepted',
        nativeRef,
        finalOutput: { version: 1, format: 'markdown', content: 'Verified final' },
      }
    },
  }
  adapter.append = adapter.generate
  return { createNativeEngineAdapters: () => [adapter], nativeSessionReference: () => null }
})
const caller = { kind: 'extension', principal: 'controlled-ui', admin: true }
function portFixture() {
  const messages = new Set(),
    disconnected = new Set(),
    posts = []
  const port = {
    postMessage: (packet) => posts.push(packet),
    onMessage: {
      addListener: (listener) => messages.add(listener),
      removeListener: (listener) => messages.delete(listener),
    },
    onDisconnect: {
      addListener: (listener) => disconnected.add(listener),
      removeListener: (listener) => disconnected.delete(listener),
    },
  }
  const guard = createPortRunGuard(port)
  messages.add((packet) => {
    if (packet.stop) guard.ackStopWithoutSession(packet.requestToken)
  })
  return {
    posts,
    guard,
    guarded: guard.beginSessionRun('ui-token').port,
    emit: (packet) => {
      for (const listener of [...messages]) listener(packet)
    },
    disconnect: () => {
      guard.dispose()
      for (const listener of [...disconnected]) listener()
    },
  }
}
beforeEach(async () => {
  vi.resetModules()
  const Browser = (await import('webextension-polyfill')).default
  Object.assign(state, {
    writes: 0,
    cancels: 0,
    release: null,
    held: false,
    multiPreview: false,
    useChannel: false,
  })
  const data = structuredClone(defaultConfig)
  vi.spyOn(Browser.storage.local, 'get').mockImplementation(async (query) =>
    typeof query === 'string'
      ? { [query]: data[query] }
      : Array.isArray(query)
      ? Object.fromEntries(query.filter((key) => key in data).map((key) => [key, data[key]]))
      : {
          ...query,
          ...Object.fromEntries(
            Object.keys(query)
              .filter((key) => key in data)
              .map((key) => [key, data[key]]),
          ),
        },
  )
  vi.spyOn(Browser.storage.local, 'set').mockImplementation(async (patch) => {
    Object.assign(data, structuredClone(patch))
  })
  Browser.runtime.getPlatformInfo = vi.fn(async () => ({ os: 'controlled' }))
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('legacy UI Port → common runtime', () => {
  it('uses a registered fourth engine and publishes exactly one verified final', async () => {
    const { executeWebEngineSession } = await import('../src/engines/browser-runtime.mjs')
    const f = portFixture()
    await executeWebEngineSession(
      { modelName: 'fourth/model', question: 'Controlled material' },
      f.guarded,
      {},
      caller,
    )
    expect(state.writes).toBe(1)
    expect(f.posts.filter((packet) => packet.done)).toEqual([
      expect.objectContaining({
        outcome: 'completed',
        finalContent: 'Verified final',
        session: expect.objectContaining({
          engineRunId: expect.any(String),
          engineConversationRef: expect.any(String),
        }),
      }),
    ])
  })
  it('keeps execution alive when a UI observer disconnects', async () => {
    state.held = true
    const { executeWebEngineSession, engineRuntime } = await import(
      '../src/engines/browser-runtime.mjs'
    )
    const f = portFixture()
    const observing = executeWebEngineSession(
      { modelName: 'fourth/model', question: 'Controlled material' },
      f.guarded,
      {},
      caller,
    )
    await vi.waitFor(() => expect(state.release).toBeTypeOf('function'))
    const runId = f.posts.find((packet) => packet.session?.engineRunId).session.engineRunId
    f.disconnect()
    const count = f.posts.length
    state.release()
    await observing
    expect(state.cancels).toBe(0)
    expect(state.writes).toBe(1)
    expect(f.posts).toHaveLength(count)
    expect(await engineRuntime().read(runId, caller)).toMatchObject({
      outcome: 'completed',
      result: { content: 'Verified final' },
    })
  })
  it('orders UI Stop through the owner and never publishes a late success', async () => {
    state.held = true
    const { executeWebEngineSession, engineRuntime } = await import(
      '../src/engines/browser-runtime.mjs'
    )
    const f = portFixture()
    const observing = executeWebEngineSession(
      { modelName: 'fourth/model', question: 'Controlled material' },
      f.guarded,
      {},
      caller,
    )
    await vi.waitFor(() => expect(state.release).toBeTypeOf('function'))
    const runId = f.posts.find((packet) => packet.session?.engineRunId).session.engineRunId
    f.emit({ stop: true, requestToken: 'ui-token' })
    await observing
    expect(state.cancels).toBe(1)
    expect(f.posts.filter((packet) => packet.done)).toEqual([
      expect.objectContaining({ outcome: 'stopped' }),
    ])
    expect(await engineRuntime().read(runId, caller)).toMatchObject({ outcome: 'stopped' })
    expect(f.posts.some((packet) => packet.outcome === 'completed')).toBe(false)
  })
  it('omits unchanged session payloads on mid-stream preview packets so UI throttling applies', async () => {
    state.multiPreview = true
    const { executeWebEngineSession } = await import('../src/engines/browser-runtime.mjs')
    const f = portFixture()
    await executeWebEngineSession(
      { modelName: 'fourth/model', question: 'Controlled material' },
      f.guarded,
      {},
      caller,
    )
    const previews = f.posts.filter(
      (packet) => packet.done === false && typeof packet.answer === 'string',
    )
    expect(previews.length).toBeGreaterThanOrEqual(2)
    expect(previews.every((packet) => packet.session === null)).toBe(true)
    const accepted = f.posts.find((packet) => packet.started && packet.accepted)
    expect(typeof accepted?.session?.engineConversationRef).toBe('string')
  })
  it('never leaks duplicate { session } packets via onLegacyPacket during execution-channel streaming', async () => {
    state.useChannel = true
    const { executeWebEngineSession } = await import('../src/engines/browser-runtime.mjs')
    const f = portFixture()
    await executeWebEngineSession(
      { modelName: 'fourth/model', question: 'Controlled material' },
      f.guarded,
      {},
      caller,
    )
    const straySessionPackets = f.posts.filter(
      (packet) =>
        'session' in packet && !packet.started && !packet.done && typeof packet.answer !== 'string',
    )
    expect(straySessionPackets).toEqual([])
    const previews = f.posts.filter(
      (packet) => packet.done === false && typeof packet.answer === 'string',
    )
    expect(previews).toHaveLength(3)
    expect(previews.every((packet) => packet.session === null)).toBe(true)
    const settled = f.posts.find((packet) => packet.done === true)
    expect(typeof settled?.session?.engineConversationRef).toBe('string')
  })
})
