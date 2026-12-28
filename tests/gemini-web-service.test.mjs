import { describe, expect, it, vi } from 'vitest'
import {
  createGeminiWebService,
  GEMINI_WEB_RUNTIME_KEY,
} from '../src/background/gemini-web-service.mjs'
import { GEMINI_WEB_SELECTION } from '../src/config/gemini-web.mjs'
import { createPortRunGuard } from '../src/services/wrappers.mjs'
import { createNativeEngineAdapters } from '../src/engines/adapters.mjs'
import { createEngineRuntime } from '../src/engines/runtime.mjs'
import { createEngineStore } from '../src/engines/store.mjs'

function event() {
  const listeners = new Set()
  return {
    addListener: (fn) => listeners.add(fn),
    removeListener: (fn) => listeners.delete(fn),
    emit: (data) => {
      for (const fn of [...listeners]) fn(data)
    },
  }
}
function port() {
  return {
    messages: [],
    onMessage: event(),
    onDisconnect: event(),
    postMessage(packet) {
      this.messages.push(structuredClone(packet))
    },
  }
}
const pendingHolds = (state) =>
  state?.version === 2 ? Object.values(state.holds) : state?.hold ? [state.hold] : []
const firstHold = (f) => pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY])[0] || null
function setHold(f, hold) {
  const state = f.stored[GEMINI_WEB_RUNTIME_KEY]
  if (state.version === 2) state.holds = { [hold.requestId]: hold }
  else state.hold = hold
}
function setup(overrides = {}) {
  const stored = {},
    calls = [],
    tabs = new Map()
  stored[GEMINI_WEB_RUNTIME_KEY] = {
    tabs: [],
    hold: null,
    accountSalt: 'fixture-salt',
    accountFingerprint: 'a'.repeat(64),
  }
  let sequence = 0,
    tabSequence = 0,
    clock = 0
  const config = { geminiWebEnabled: true, geminiWebReady: true }
  const browser = {
    storage: {
      local: {
        async get(key) {
          return stored[key] === undefined ? {} : { [key]: structuredClone(stored[key]) }
        },
        async set(patch) {
          await overrides.onSave?.(patch)
          if (overrides.failStorage?.(patch)) throw new Error('storage unavailable')
          Object.assign(stored, structuredClone(patch))
        },
      },
    },
    tabs: {
      async create({ url, active }) {
        while (tabs.has(++tabSequence)) {
          /* retain unique browser tab identities */
        }
        const tab = { id: tabSequence, url, active, status: 'complete' }
        tabs.set(tab.id, tab)
        return tab
      },
      async get(id) {
        await overrides.onTabGet?.(id)
        if (!tabs.has(id)) throw new Error('closed')
        return tabs.get(id)
      },
      async query() {
        return [...tabs.values()]
      },
      async update(id, patch) {
        Object.assign(tabs.get(id), patch)
        return tabs.get(id)
      },
      async remove(id) {
        tabs.delete(id)
      },
    },
    scripting: overrides.noScripting
      ? undefined
      : {
          async executeScript(call) {
            const op = call.args[0].action
            calls.push({
              op,
              target: structuredClone(call.target),
              held: pendingHolds(stored[GEMINI_WEB_RUNTIME_KEY]).length > 0,
            })
            let result
            if (overrides.operation) result = await overrides.operation(op, call)
            if (result === undefined) {
              if (op === 'send' || op === 'observe')
                result = {
                  ok: true,
                  accepted: true,
                  nativeId: 'native-turn',
                  conversationId: 'c_native',
                  url: 'https://gemini.google.com/app/native',
                  answer: '<p>Verified answer</p>',
                  completed: op === 'observe',
                }
              else if (op === 'inspect') result = { ok: true, ready: true }
              else result = { ok: true }
            }
            return [
              {
                frameId: 0,
                ...(overrides.noDocumentId
                  ? {}
                  : { documentId: overrides.documentId?.(op, call) || 'document-1' }),
                result,
              },
            ]
          },
        },
  }
  const driver = {
    async execute(entry, action, data = {}) {
      const target = entry.documentId
        ? { tabId: entry.tabId, documentIds: [entry.documentId] }
        : { tabId: entry.tabId, frameIds: [0] }
      const results = await browser.scripting.executeScript({
        target,
        world: 'MAIN',
        args: [{ action, ...data, entry }],
      })
      if (
        !Array.isArray(results) ||
        results.length !== 1 ||
        results[0].frameId !== 0 ||
        typeof results[0].documentId !== 'string' ||
        !results[0].documentId
      ) {
        throw new Error(
          'Gemini document identity could not be verified. No automatic retry will be made.',
        )
      }
      if (entry.documentId && results[0].documentId !== entry.documentId) {
        throw new Error('The Gemini document changed. No automatic retry will be made.')
      }
      entry.documentId = results[0].documentId
      return results[0].result
    },
    async detach() {},
  }
  const deps = {
    browser,
    driver: overrides.driver === null ? null : overrides.driver || driver,
    now: () => clock,
    uuid: () => `id-${++sequence}`,
    getConfig: async () => config,
    setConfig: async (patch) => Object.assign(config, patch),
    delay: async (ms) => {
      clock += ms
      await overrides.onDelay?.(ms)
    },
    timeoutMs: overrides.timeoutMs,
    ...(overrides.hydrationTimeoutMs !== undefined
      ? { hydrationTimeoutMs: overrides.hydrationTimeoutMs }
      : {}),
  }
  const session = {
    sessionId: 'local',
    remoteBindingGeneration: 'generation',
    modelName: GEMINI_WEB_SELECTION,
    question: 'Explain a careful migration with recovery conditions.',
    conversationRecords: [],
  }
  const service = createGeminiWebService(deps)
  return { service, deps, session, stored, calls, tabs, config }
}

function trackedTab(f, id = 1, extra = {}) {
  f.tabs.set(id, {
    id,
    url: `https://gemini.google.com/app#chatgptbox-gemini-owner-${id}`,
    active: false,
  })
  const entry = {
    tabId: id,
    ownerId: `owner-${id}`,
    documentId: 'document-1',
    binding: `binding-${id}`,
    accountSalt: 'fixture-salt',
    accountFingerprint: 'a'.repeat(64),
    ...extra,
  }
  f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push(entry)
  return entry
}

it('releases a residual native hold after completed-run cleanup failed once', async () => {
  let failedCleanup = false
  const f = setup({
    failStorage: (patch) => {
      if (
        !failedCleanup &&
        f.calls.some((call) => call.op === 'observe') &&
        pendingHolds(patch[GEMINI_WEB_RUNTIME_KEY]).length === 0
      ) {
        failedCleanup = true
        return true
      }
      return false
    },
  })
  const adapters = createNativeEngineAdapters({
    geminiService: f.service,
    providers: { geminiweb: { run: (value) => f.service.run(value) } },
  }).filter((adapter) => adapter.describe().id === 'geminiweb')
  let sequence = 0
  const runtime = createEngineRuntime({
    adapters,
    store: createEngineStore({ storage: f.deps.browser.storage.local }),
    getConfig: f.deps.getConfig,
    setConfig: f.deps.setConfig,
    uuid: () => 'cleanup-run-' + ++sequence,
  })
  const caller = { kind: 'extension', principal: 'cleanup-test' }
  const receipt = await runtime.invoke(
    {
      contractVersion: 1,
      engineId: 'geminiweb',
      operation: 'generation.start',
      input: { prompt: 'Explain a careful migration with recovery conditions.' },
    },
    caller,
  )
  const completed = await runtime.wait(receipt.runId, caller)
  expect(completed.outcome).toBe('completed')
  expect(failedCleanup).toBe(true)
  expect(firstHold(f)).not.toBeNull()
  const released = await runtime.release(receipt.runId, caller)
  expect(firstHold(f)).toBeNull()
  expect(released).toEqual(completed)
  const reviews = f.calls.filter((call) => call.op === 'review').length
  expect(await runtime.release(receipt.runId, caller)).toEqual(completed)
  expect(f.calls.filter((call) => call.op === 'review')).toHaveLength(reviews)
  expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
})

describe('Gemini maintenance preserves native work', () => {
  const completed = {
    completed: true,
    conversationId: 'c_native0001',
    serverTurnId: 'server-1',
    responseId: 'response-1',
  }
  const idle = {
    ok: true,
    ready: true,
    busy: false,
    draft: false,
    accountFingerprint: 'a'.repeat(64),
    conversationId: 'c_native0001',
    serverHead: 'server-1',
    responseHead: 'response-1',
    turnCount: 1,
  }

  it.each([
    'draft',
    'busy',
    'foreground',
    'foreground-after-inspect',
    'head',
    'document',
    'unsupported',
    'held',
    'remove-failed',
  ])('keeps a completed writer with %s during explicit cleanup', async (reason) => {
    const f = setup({
      documentId: () => (reason === 'document' ? 'changed-document' : 'document-1'),
      operation(op) {
        if (op !== 'inspect') return
        if (reason === 'foreground-after-inspect') f.tabs.get(1).active = true
        return {
          ...idle,
          ...(reason === 'draft' ? { draft: true, ready: false } : {}),
          ...(reason === 'busy' ? { busy: true, ready: false } : {}),
          ...(reason === 'head' ? { serverHead: 'manual-followup' } : {}),
          ...(reason === 'unsupported' ? { ok: false } : {}),
        }
      },
    })
    trackedTab(f, 1, completed)
    if (reason === 'foreground') f.tabs.get(1).active = true
    if (reason === 'held') setHold(f, { requestId: 'held', tabId: 1 })
    if (reason === 'remove-failed')
      f.deps.browser.tabs.remove = async () => {
        throw new Error('Could not close')
      }
    expect(await f.service.closeIdleTabs()).toMatchObject({ closedCount: 0 })
    expect(f.tabs.has(1)).toBe(true)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].tabs).toHaveLength(1)
    expect(f.calls.some((call) => call.op === 'send')).toBe(false)
  })

  it('closes only a verified completed writer and an unchanged empty read tab', async () => {
    const f = setup({
      operation: (op, call) =>
        op === 'inspect'
          ? call.target.tabId === 1
            ? idle
            : { ...idle, conversationId: '', turnCount: 0 }
          : undefined,
    })
    trackedTab(f, 1, completed)
    const reader = trackedTab(f, 2)
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.pop()
    f.stored[GEMINI_WEB_RUNTIME_KEY].readTab = reader
    expect(await f.service.closeIdleTabs()).toMatchObject({ closedCount: 2 })
    expect(f.tabs.size).toBe(0)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].readTab).toBeUndefined()
  })

  it('leaves an old account page containing a native draft open during rebind', async () => {
    const f = setup({
      operation: (op, call) =>
        op === 'inspect'
          ? {
              ...idle,
              ...(call.target.tabId === 1
                ? { draft: true, ready: false }
                : { accountFingerprint: 'b'.repeat(64) }),
            }
          : undefined,
    })
    trackedTab(f, 1, completed)
    f.tabs.set(2, { id: 2, url: 'https://gemini.google.com/app', active: true })
    expect(await f.service.rebindAccount()).toMatchObject({ rebound: true, accountChanged: true })
    expect(f.tabs.has(1)).toBe(true)
  })

  it('checks native readiness while paused and clears the pause only on explicit review', async () => {
    const f = setup({ operation: (op) => (op === 'inspect' ? idle : undefined) })
    trackedTab(f)
    const pause = { code: 'GEMINI_ACCOUNT_BLOCKED', message: 'Previous challenge', at: 1 }
    f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause = pause
    f.config.geminiWebReady = false
    expect(await f.service.inspect()).toMatchObject({ ready: false, nativeReady: true })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toEqual(pause)
    expect(await f.service.review()).toMatchObject({ ready: true })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeNull()
    expect(f.config.geminiWebReady).toBe(true)
  })

  it('preserves a new account pause observed while reviewing old holds', async () => {
    const f = setup({
      operation(op) {
        if (op === 'inspect') return idle
        if (op === 'review')
          return {
            ok: false,
            code: 'GEMINI_CHALLENGE',
            message: 'New challenge',
            accountBlocked: true,
          }
      },
    })
    trackedTab(f)
    setHold(f, { requestId: 'held', tabId: 1, ownerId: 'owner-1', documentId: 'document-1' })
    f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause = {
      code: 'GEMINI_ACCOUNT_BLOCKED',
      message: 'Previous challenge',
      at: 1,
    }
    await expect(f.service.review()).rejects.toThrow('New challenge')
    expect(firstHold(f)).toBeTruthy()
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause.code).toBe('GEMINI_CHALLENGE')
    expect(f.config.geminiWebReady).toBe(false)
  })
})

describe('Gemini background submission owner', () => {
  it('does not hold the submission gate while a dispatched writer awaits its browser reply', async () => {
    let entered, release
    const started = new Promise((resolve) => {
      entered = resolve
    })
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const f = setup({
      async operation(op, call) {
        if (op === 'send' && call.target.tabId === 1) {
          entered()
          await gate
        }
      },
    })
    const a = f.service.run({
      session: { ...structuredClone(f.session), sessionId: 'slow-writer' },
      port: port(),
    })
    await started
    const b = port()
    const runningB = f.service.run({
      session: { ...structuredClone(f.session), sessionId: 'independent-peer' },
      port: b,
    })
    try {
      await vi.waitFor(() => expect(b.messages.at(-1)).toMatchObject({ outcome: 'completed' }))
      expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(2)
    } finally {
      release()
      await Promise.all([a, runningB])
    }
  })

  it('keeps Stop local to one request while two peer requests complete', async () => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const f = setup({
      async operation(op, call) {
        if (!['send', 'observe'].includes(op)) return
        if (op === 'observe') await gate
        const id = call.target.tabId
        return {
          ok: true,
          accepted: true,
          nativeId: `native-${id}`,
          serverTurnId: `server-${id}`,
          responseId: `response-${id}`,
          conversationId: `c_native000${id}`,
          answer: `<p>Answer ${id}</p>`,
          completed: op === 'observe',
        }
      },
    })
    const ports = [port(), port(), port()]
    const running = ports.map((p, index) =>
      f.service.run({
        session: {
          ...structuredClone(f.session),
          sessionId: `peer-${index}`,
          messageId: `peer-run-${index}`,
        },
        port: p,
      }),
    )
    try {
      await vi.waitFor(() => expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(3))
      ports[0].onMessage.emit({ stop: true })
    } finally {
      release()
      await Promise.all(running)
    }
    expect(ports.map((p) => p.messages.at(-1).outcome)).toEqual([
      'stopped',
      'completed',
      'completed',
    ])
    expect(f.calls.filter((call) => call.op === 'stop').map((call) => call.target.tabId)).toEqual([
      1,
    ])
    expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY]).map((hold) => hold.runId)).toEqual([
      'peer-run-0',
    ])
  })

  it.each([
    'foreground',
    'draft',
    'changed-head',
    'changed-response',
    'changed-document',
    'missing-response',
  ])('does not reclaim a completed writer with %s', async (blockedBy) => {
    let completed = false
    const f = setup({
      documentId: () =>
        completed && blockedBy === 'changed-document' ? 'changed-document' : 'document-1',
      operation(op, call) {
        const id = call.target.tabId
        if (op === 'inspect') {
          const entry = f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.find((item) => item.tabId === id)
          return {
            ok: true,
            ready: true,
            busy: false,
            draft: completed && blockedBy === 'draft',
            conversationId: entry?.conversationId || '',
            serverHead:
              completed && blockedBy === 'changed-head'
                ? 'another-head'
                : entry?.serverTurnId || null,
            responseHead:
              completed && blockedBy === 'changed-response'
                ? 'another-response'
                : entry?.responseId || null,
            turnCount: entry?.completed ? 1 : 0,
          }
        }
        if (['send', 'observe'].includes(op))
          return {
            ok: true,
            accepted: true,
            nativeId: `native-${id}`,
            serverTurnId: `server-${id}`,
            responseId: blockedBy === 'missing-response' ? null : `response-${id}`,
            conversationId: `c_native000${id}`,
            answer: '<p>Complete</p>',
            completed: true,
          }
      },
    })
    for (const id of [1, 2, 3])
      await f.service.run({
        session: { ...structuredClone(f.session), sessionId: `writer-${id}` },
        port: port(),
      })
    completed = true
    if (blockedBy === 'foreground') for (const tab of f.tabs.values()) tab.active = true
    const next = port()
    await f.service.run({
      session: { ...structuredClone(f.session), sessionId: 'new-independent' },
      port: next,
    })
    expect(next.messages.at(-1)).toMatchObject({
      dispatched: false,
      error: expect.stringContaining('Close a finished'),
    })
    expect(f.tabs.size).toBe(3)
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(3)
  })

  it('checks the original protected common run even if its native hold is missing', async () => {
    const f = setup({
      timeoutMs: 0,
      operation(op) {
        if (op === 'review')
          return {
            ok: false,
            code: 'GEMINI_CHECK_REQUIRED',
            message: 'Original native request remains active',
          }
      },
    })
    f.session.messageId = 'original-run'
    await f.service.run({ session: f.session, port: port() })
    f.stored[GEMINI_WEB_RUNTIME_KEY].holds = {}
    await expect(
      f.service.review({
        protectedRuns: [{ runId: 'original-run', nativeRef: { session: f.session } }],
      }),
    ).rejects.toThrow('Original native request remains active')
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
  })

  it('keeps one unknown slot while two writers and history work, then admits new work after only one finishes', async () => {
    const releases = new Map()
    const gates = new Map(
      [2, 3].map((id) => [id, new Promise((resolve) => releases.set(id, resolve))]),
    )
    const f = setup({
      async operation(op, call) {
        const id = call.target.tabId
        if (op === 'inspect') {
          const entry = f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.find((item) => item.tabId === id)
          return {
            ok: true,
            ready: true,
            busy: false,
            draft: false,
            conversationId: entry?.conversationId || '',
            serverHead: entry?.serverTurnId || null,
            responseHead: entry?.responseId || null,
            turnCount: entry?.conversationId ? 1 : 0,
          }
        }
        if (op === 'history.list') return { ok: true, items: [], nextCursor: null }
        if (!['send', 'observe'].includes(op)) return
        if (op === 'observe' && id === 1) throw new Error('Lost original observation')
        if (op === 'observe' && gates.has(id)) await gates.get(id)
        return {
          ok: true,
          accepted: true,
          nativeId: `native-${id}`,
          serverTurnId: `server-${id}`,
          responseId: `response-${id}`,
          conversationId: `c_native000${id}`,
          answer: `<p>Answer ${id}</p>`,
          completed: op === 'observe',
        }
      },
    })
    const sessions = [1, 2, 3, 4].map((id) => ({
      ...structuredClone(f.session),
      sessionId: `independent-${id}`,
      messageId: `run-${id}`,
    }))
    const ports = sessions.map(() => port())
    await f.service.run({ session: sessions[0], port: ports[0] })
    const original = structuredClone(firstHold(f))
    const running = sessions
      .slice(1, 3)
      .map((session, index) => f.service.run({ session, port: ports[index + 1] }))
    try {
      await vi.waitFor(() => expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(3))
      await f.service.run({ session: sessions[3], port: ports[3] })
      expect(ports[3].messages.at(-1)).toMatchObject({ dispatched: false })
      await f.service.listConversations()
      const readTabId = f.stored[GEMINI_WEB_RUNTIME_KEY].readTab.tabId
      expect(
        f.calls
          .filter((call) => call.op === 'history.list')
          .every((call) => call.target.tabId === readTabId),
      ).toBe(true)
      expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY])).toHaveLength(3)
      releases.get(2)()
      await running[0]
      await f.service.run({
        session: { ...sessions[3], messageId: 'new-run-after-unsent' },
        port: port(),
      })
      expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(4)
      expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds[original.requestId]).toEqual(original)
      expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY])).toHaveLength(2)
      expect(f.tabs.has(1)).toBe(true)
      expect(f.tabs.has(2)).toBe(false)
      expect(f.tabs.has(3)).toBe(true)
      expect(f.tabs.has(readTabId)).toBe(true)
    } finally {
      for (const release of releases.values()) release()
      await Promise.all(running)
    }
    expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY])).toEqual([original])
  })

  it('migrates an old native hold as one slot and preserves the rollback fence and original identity', async () => {
    const f = setup()
    const entry = {
      tabId: 1,
      ownerId: 'legacy-owner',
      binding: 'legacy-binding',
      documentId: 'legacy-document',
      accountSalt: 'fixture-salt',
      accountFingerprint: 'a'.repeat(64),
    }
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push(entry)
    const old = {
      requestId: 'legacy-request',
      tabId: 1,
      ownerId: entry.ownerId,
      documentId: entry.documentId,
      conversationId: 'c_legacy000',
      phase: 'possibly-sent',
      at: 1,
    }
    f.stored[GEMINI_WEB_RUNTIME_KEY].hold = old
    f.tabs.set(1, {
      id: 1,
      url: 'https://gemini.google.com/app#chatgptbox-gemini-legacy-owner',
      active: false,
      status: 'complete',
    })
    await f.service.run({ session: f.session, port: port() })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(f.calls.find((call) => call.op === 'send').target.tabId).not.toBe(1)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY]).toMatchObject({
      version: 2,
      holds: { 'legacy-request': { ...old, binding: entry.binding } },
    })
    expect(await createGeminiWebService(f.deps).reservations()).toEqual([
      { ...old, binding: entry.binding },
    ])
  })

  it('keeps an account-wide pause across restart when one document reports a challenge', async () => {
    const f = setup({
      operation(op) {
        if (op === 'send')
          return {
            ok: false,
            code: 'GEMINI_CHECK_REQUIRED',
            message: 'Native account challenge',
            accountBlocked: true,
            dispatched: false,
          }
      },
    })
    await f.service.run({ session: f.session, port: port() })
    const blocked = port()
    await createGeminiWebService(f.deps).run({
      session: { ...f.session, sessionId: 'another-account-task', geminiWebTabId: undefined },
      port: blocked,
    })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toMatchObject({
      code: 'GEMINI_CHECK_REQUIRED',
    })
    expect(blocked.messages.at(-1)).toMatchObject({
      dispatched: false,
      error: 'Native account challenge',
    })
    expect(f.config.geminiWebReady).toBe(false)
  })

  it('persists a newly observed account pause even when Stop wins before result handling', async () => {
    const p = port()
    const f = setup({
      operation(op) {
        if (op === 'send') {
          p.onMessage.emit({ stop: true })
          return {
            ok: false,
            accountBlocked: true,
            code: 'GEMINI_CHECK_REQUIRED',
            message: 'Notice raced with Stop',
          }
        }
      },
    })
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'stopped' })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause.message).toBe('Notice raced with Stop')
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
  })

  it('prevents Send when a peer observes an account pause while tabs.get is still awaiting', async () => {
    let preparedB = false,
      waitingB = false,
      enteredB,
      releaseB
    const entered = new Promise((resolve) => {
      enteredB = resolve
    })
    const gate = new Promise((resolve) => {
      releaseB = resolve
    })
    const f = setup({
      async onTabGet(id) {
        if (id === 2 && preparedB && !waitingB) {
          waitingB = true
          enteredB()
          await gate
        }
      },
      async operation(op, call) {
        if (op === 'prepare' && call.target.tabId === 2) preparedB = true
        if (op === 'observe' && call.target.tabId === 1) {
          await entered
          return {
            ok: false,
            code: 'GEMINI_CHECK_REQUIRED',
            accountBlocked: true,
            message: 'Peer account notice',
          }
        }
      },
    })
    const a = port(),
      b = port()
    const running = [
      f.service.run({ session: { ...structuredClone(f.session), sessionId: 'A' }, port: a }),
      f.service.run({ session: { ...structuredClone(f.session), sessionId: 'B' }, port: b }),
    ]
    try {
      await entered
      // Let the already-returning peer notice publish its synchronous fence
      // while B remains inside the browser API, before MAIN dispatch.
      await new Promise((resolve) => setTimeout(resolve, 0))
    } finally {
      releaseB()
      await Promise.all(running)
    }
    expect(f.calls.filter((call) => call.op === 'send').map((call) => call.target.tabId)).toEqual([
      1,
    ])
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause.message).toBe('Peer account notice')
    expect(b.messages.at(-1)).toMatchObject({ error: 'Peer account notice' })
    expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY])).toHaveLength(2)
  })

  it('recovers an exact old response beside two writers and makes its completed writer available for new work', async () => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const f = setup({
      async operation(op, call) {
        const id = call.target.tabId
        if (op === 'inspect') {
          const sent = f.calls.some((row) => row.op === 'send' && row.target.tabId === id)
          return {
            ok: true,
            ready: true,
            busy: false,
            draft: false,
            conversationId: sent ? `c_native000${id}` : '',
            serverHead: sent ? `server-${id}` : null,
            responseHead: sent ? `response-${id}` : null,
            turnCount: sent ? 1 : 0,
          }
        }
        if (op === 'history.read')
          return {
            ok: true,
            messages: [
              {
                role: 'assistant',
                nativeTurnId: 'server-1',
                nativeResponseId: 'response-1',
                content: '<p>Exact recovered answer</p>',
                completed: true,
              },
            ],
            nextCursor: null,
          }
        if (!['send', 'observe'].includes(op)) return
        if (op === 'observe' && id === 1) throw new Error('Original stream lost')
        if (op === 'observe' && id <= 3) await gate
        return {
          ok: true,
          accepted: true,
          nativeId: `native-${id}`,
          serverTurnId: `server-${id}`,
          responseId: `response-${id}`,
          conversationId: `c_native000${id}`,
          answer: `<p>Answer ${id}</p>`,
          completed: op === 'observe',
        }
      },
    })
    const old = { ...structuredClone(f.session), messageId: 'old-run' }
    const next = {
      ...structuredClone(f.session),
      sessionId: 'another-writer',
      messageId: 'new-run',
    }
    await f.service.run({ session: old, port: port() })
    const running = f.service.run({ session: next, port: port() })
    const third = f.service.run({
      session: { ...structuredClone(f.session), sessionId: 'third-writer', messageId: 'third-run' },
      port: port(),
    })
    try {
      await vi.waitFor(() => expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(3))
      expect(await f.service.recover({ session: old }, { runId: 'old-run' })).toMatchObject({
        outcome: 'completed',
        finalOutput: { content: '<p>Exact recovered answer</p>' },
      })
      expect(pendingHolds(f.stored[GEMINI_WEB_RUNTIME_KEY]).map((hold) => hold.runId)).toEqual([
        'new-run',
        'third-run',
      ])
      expect(
        f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.find((entry) => entry.tabId === 1).completed,
      ).toBe(true)
      await f.service.run({
        session: {
          ...structuredClone(f.session),
          sessionId: 'fourth-writer',
          messageId: 'fourth-run',
        },
        port: port(),
      })
      expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(4)
      expect(f.tabs.has(1)).toBe(false)
    } finally {
      release()
      await Promise.all([running, third])
    }
  })

  it('runs three independent native writers simultaneously and refuses a fourth before preparation', async () => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const f = setup({
      async operation(op, call) {
        if (!['send', 'observe'].includes(op)) return
        if (op === 'observe') await gate
        const id = call.target.tabId
        return {
          ok: true,
          accepted: true,
          nativeId: `native-${id}`,
          serverTurnId: `server-${id}`,
          responseId: `response-${id}`,
          conversationId: `c_native000${id}`,
          answer: `<p>Answer ${id}</p>`,
          completed: op === 'observe',
        }
      },
    })
    const sessions = [1, 2, 3, 4].map((id) => ({
      ...structuredClone(f.session),
      sessionId: `independent-${id}`,
      messageId: `run-${id}`,
    }))
    const ports = sessions.map(() => port())
    const running = sessions
      .slice(0, 3)
      .map((session, index) => f.service.run({ session, port: ports[index] }))
    try {
      await vi.waitFor(() => expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(3))
      expect(
        new Set(f.calls.filter((call) => call.op === 'send').map((call) => call.target.tabId)).size,
      ).toBe(3)
      await f.service.run({ session: sessions[3], port: ports[3] })
      expect(ports[3].messages.at(-1)).toMatchObject({ dispatched: false, outcome: 'failed' })
      expect(f.calls.filter((call) => call.op === 'prepare')).toHaveLength(3)
      expect(Object.keys(f.stored[GEMINI_WEB_RUNTIME_KEY].holds)).toHaveLength(3)
    } finally {
      release()
      await Promise.all(running)
    }
    expect(ports.slice(0, 3).map((p) => p.messages.at(-1).outcome)).toEqual([
      'completed',
      'completed',
      'completed',
    ])
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds).toEqual({})
  })

  it('routes explicit 4 Carbon selection and thinking effort into configure and prepare', async () => {
    const configured = []
    const prepared = []
    const f = setup({
      operation: async (op, call) => {
        const payload = call.args[0]
        if (op === 'configure') {
          configured.push({
            modelId: payload.modelId,
            thinkingEffort: payload.thinkingEffort,
            requireThinking: payload.requireThinking || null,
          })
          return { ok: true, model: '4 Carbon', thinking: payload.thinkingEffort }
        }
        if (op === 'prepare') {
          prepared.push({
            modelId: payload.modelId,
            thinkingEffort: payload.thinkingEffort,
            requireThinking: payload.requireThinking || null,
          })
          return { ok: true }
        }
      },
    })
    const result = port()
    await f.service.run({
      session: {
        ...structuredClone(f.session),
        modelName: 'geminiweb/gemini-4-carbon-high',
        geminiWebThinkingEffortOverride: 'medium',
      },
      port: result,
    })
    expect(configured).toEqual([
      { modelId: 'gemini-4-carbon-high', thinkingEffort: 'medium', requireThinking: 'medium' },
    ])
    expect(prepared).toEqual([
      { modelId: 'gemini-4-carbon-high', thinkingEffort: 'medium', requireThinking: 'medium' },
    ])
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(result.messages.at(-1)).toMatchObject({ outcome: 'completed' })
  })

  it('does not dispatch when model selection fails during configure', async () => {
    const f = setup({
      operation: async (op) =>
        op === 'configure'
          ? {
              ok: false,
              code: 'GEMINI_MODEL_MISMATCH',
              message: 'Model "4 Carbon" is not available on this Gemini account.',
              dispatched: false,
            }
          : undefined,
    })
    const result = port()
    await f.service.run({
      session: { ...structuredClone(f.session), modelName: 'geminiweb/gemini-4-carbon-high' },
      port: result,
    })
    expect(f.calls.some((call) => ['prepare', 'send'].includes(call.op))).toBe(false)
    expect(f.calls.some((call) => call.op === 'close')).toBe(true)
    expect(firstHold(f)).toBeNull()
    expect(result.messages.at(-1)).toMatchObject({ dispatched: false, outcome: 'failed' })
  })

  it('refuses execution before sending when browser MAIN scripting API is unavailable', async () => {
    const f = setup({ driver: null, noScripting: true })
    const result = port()
    await f.service.run({ session: f.session, port: result })
    expect(f.calls).toHaveLength(0)
    expect(firstHold(f)).toBeNull()
    expect(result.messages.at(-1)).toMatchObject({
      dispatched: false,
      outcome: 'failed',
      error: expect.stringMatching(/scripting support/i),
    })
  })

  it('persists detected account models from inspect and exposes them in listModels', async () => {
    const inspectPayloads = []
    const f = setup({
      operation: async (op, call) => {
        if (op === 'inspect') {
          inspectPayloads.push(call.args[0])
          return {
            ok: true,
            ready: true,
            model: '4 Neon',
            thinking: 'high',
            availableModels: ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-4-hydrogen'],
            accountFingerprint: 'a'.repeat(64),
          }
        }
      },
    })
    f.tabs.set(99, {
      id: 99,
      url: 'https://gemini.google.com/app',
      active: true,
      status: 'complete',
    })
    const inspected = await f.service.inspect()
    expect(inspected).toMatchObject({
      ok: true,
      ready: true,
      availableModels: ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-4-hydrogen'],
    })
    expect(inspectPayloads[0]?.probeModels).toBe(true)
    expect(f.config.geminiWebAccountModels).toEqual([
      'gemini-4-neon-high',
      'gemini-4-carbon-high',
      'gemini-4-hydrogen',
    ])
    expect(await f.service.listModels()).toEqual([
      'gemini-4-neon-high',
      'gemini-4-carbon-high',
      'gemini-4-hydrogen',
    ])
  })

  it('reuses a verified empty owned page after a local pre-submission refusal, without navigating or replaying the old request', async () => {
    let ready = false
    const f = setup({
      operation: async (op) =>
        op === 'inspect'
          ? ready
            ? { ok: true, ready: true, busy: false, draft: false, conversationId: '', turnCount: 0 }
            : { ok: false, message: 'Local runtime not yet adapted', dispatched: false }
          : undefined,
    })
    const failed = port()
    await f.service.run({ session: f.session, port: failed })
    expect(failed.messages.at(-1)).toMatchObject({ dispatched: false })
    expect(f.calls.some((call) => call.op === 'send')).toBe(false)
    const firstTab = [...f.tabs.values()][0]
    ready = true
    const next = {
      sessionId: 'new-explicit-request',
      remoteBindingGeneration: 'new-generation',
      modelName: GEMINI_WEB_SELECTION,
      question: 'A deliberate independent question',
      conversationRecords: [],
    }
    const result = port()
    await f.service.run({ session: next, port: result })
    expect(f.tabs.size).toBe(1)
    expect(next.geminiWebTabId).toBe(firstTab.id)
    expect(f.tabs.get(firstTab.id).url).toBe(firstTab.url)
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(result.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].tabs[0].binding).toBe(
      'new-explicit-request:new-generation',
    )
  })
  it.each([
    { draft: true, turnCount: 0 },
    { draft: false, turnCount: 1 },
  ])(
    'preserves an existing owned page with %j instead of claiming it for another request',
    async (status) => {
      const f = setup({
        operation: async (op, call) =>
          op === 'inspect' && call.target.tabId === 10
            ? { ok: true, ready: false, busy: false, conversationId: '', ...status }
            : undefined,
      })
      f.tabs.set(10, {
        id: 10,
        status: 'complete',
        url: 'https://gemini.google.com/app#chatgptbox-gemini-original-owner',
      })
      f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push({
        tabId: 10,
        ownerId: 'original-owner',
        binding: 'original-binding',
        accountSalt: 'fixture-salt',
        accountFingerprint: 'a'.repeat(64),
      })
      await f.service.run({ session: f.session, port: port() })
      expect(f.tabs.size).toBe(2)
      expect(f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.find((t) => t.tabId === 10).binding).toBe(
        'original-binding',
      )
      expect(f.calls.filter((c) => c.op === 'send').every((c) => c.target.tabId !== 10)).toBe(true)
    },
  )
  it('never recovers a new append from its inherited parent head or a previous run proof', async () => {
    let writes = 0
    const f = setup({
      operation: async (op) => {
        if (op === 'inspect')
          return { ok: true, ready: true, conversationId: 'c_abcdefgh', serverHead: 'server-A' }
        if (op === 'send' && ++writes === 2)
          return {
            ok: false,
            message: 'Lost the new native response before an output identity was recorded',
          }
        if (op === 'send' || op === 'observe')
          return {
            ok: true,
            accepted: true,
            nativeId: 'native-A',
            conversationId: 'c_abcdefgh',
            serverTurnId: 'server-A',
            responseId: 'response-A',
            responseTimestamp: '2026-11-14T10:20:30.123Z',
            answer: '<p>Answer A</p>',
            completed: op === 'observe',
          }
        if (op === 'history.read')
          return {
            ok: true,
            messages: [
              {
                role: 'assistant',
                nativeTurnId: 'server-A',
                nativeResponseId: 'response-A',
                completed: true,
                content: '<p>Answer A</p>',
              },
            ],
          }
      },
    })
    f.session.messageId = 'run-A'
    await f.service.run({ session: f.session, port: port() })
    const original = structuredClone(f.session)
    expect(original.geminiWebResponseTimestamp).toBe('2026-11-14T10:20:30.123Z')
    expect(original.geminiWebOutputIdentity).toMatchObject({
      runId: 'run-A',
      serverTurnId: 'server-A',
    })
    f.session.messageId = 'run-B'
    f.session.question = 'Question B'
    await f.service.run({ session: f.session, port: port() })
    expect(writes).toBe(2)
    expect(f.session.geminiWebServerTurnId).toBe('server-A')
    expect(f.session.geminiWebOutputIdentity).toBeUndefined()
    expect(f.session.geminiWebResponseTimestamp).toBeUndefined()
    const restored = createGeminiWebService(f.deps)
    expect(await restored.recover(f.session, { runId: 'run-B' })).toEqual({ outcome: 'unknown' })
    // This also covers a common-run crash before its new reference was saved.
    expect(await restored.recover(original, { runId: 'run-B' })).toEqual({ outcome: 'unknown' })
    expect(f.calls.filter((call) => call.op === 'history.read')).toHaveLength(0)
    expect(firstHold(f)).not.toBeNull()
  })
  it('reports an unsupported history adapter as an unsent operation error', async () => {
    const f = setup({
      operation: async () => ({
        ok: false,
        code: 'GEMINI_HISTORY_UNSUPPORTED',
        message: 'No verified history adapter',
      }),
    })
    await expect(f.service.listConversations()).rejects.toMatchObject({
      code: 'OPERATION_NOT_IMPLEMENTED',
      status: 422,
      submission: 'not_attempted',
    })
    expect(f.calls.map((call) => call.op)).toEqual(['history.list'])
  })
  it('reopens a closed writer at its original native conversation instead of starting another conversation', async () => {
    let writes = 0
    const f = setup({
      operation: async (op) => {
        if (op === 'inspect')
          return {
            ok: true,
            ready: true,
            conversationId: writes ? 'c_abcdefgh' : '',
            serverHead: writes ? 'server-' + writes : null,
            clientHead: writes ? 'native-' + writes : null,
          }
        if (op === 'send') writes++
        if (op === 'send' || op === 'observe')
          return {
            ok: true,
            accepted: true,
            nativeId: 'native-' + writes,
            serverTurnId: 'server-' + writes,
            responseId: 'response-' + writes,
            conversationId: 'c_abcdefgh',
            url: 'https://gemini.google.com/app/abcdefgh',
            answer: '<p>Verified</p>',
            completed: op === 'observe',
          }
      },
    })
    await f.service.run({ session: f.session, port: port() })
    expect(writes).toBe(1)
    f.tabs.clear()
    f.session.question = 'Continue in the original conversation'
    const p = port()
    await createGeminiWebService(f.deps).run({ session: f.session, port: p })
    expect(writes).toBe(2)
    expect([...f.tabs.values()][0].url).toContain('/app/abcdefgh#chatgptbox-gemini-')
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(f.session.conversationId).toBe('c_abcdefgh')
  })
  it('reads both pinned and ordinary native history without clearing an existing uncertainty hold', async () => {
    const f = setup({
      operation: async (op, call) => {
        if (op === 'history.list')
          return {
            ok: true,
            items: call.args[0].pinned ? [] : [{ id: 'c_abcdefgh', title: 'Native history' }],
            nextCursor: null,
          }
      },
    })
    setHold(f, { requestId: 'uncertain-old', serverTurnId: 'server-old' })
    const page = await f.service.listConversations()
    expect(page).toMatchObject({
      items: [{ id: 'c_abcdefgh' }],
      source: 'native-history',
      completeness: 'complete',
      total: null,
    })
    expect(f.calls.map((x) => x.op)).toEqual(['history.list', 'history.list'])
    expect(firstHold(f).requestId).toBe('uncertain-old')
  })
  it('recovers only the exact server turn after worker restart, preserving a newer hold and making zero submissions', async () => {
    const f = setup({
      operation: async (op) =>
        op === 'history.read'
          ? {
              ok: true,
              messages: [
                {
                  role: 'assistant',
                  nativeTurnId: 'server-other',
                  nativeResponseId: 'response-old',
                  completed: true,
                  content: 'Wrong same-text answer',
                },
                {
                  role: 'assistant',
                  nativeTurnId: 'server-old',
                  nativeResponseId: 'response-old',
                  completed: true,
                  content: '<p>Exact old answer</p>',
                },
              ],
              nextCursor: null,
            }
          : undefined,
    })
    setHold(f, { requestId: 'newer-request', serverTurnId: 'server-newer' })
    const restored = createGeminiWebService(f.deps)
    const reference = {
      session: {
        conversationId: 'c_abcdefgh',
        geminiWebServerTurnId: 'server-old',
        geminiWebResponseId: 'response-old',
        geminiWebRequestId: 'old-request',
        geminiWebOutputIdentity: {
          requestId: 'old-request',
          runId: 'run-old',
          conversationId: 'c_abcdefgh',
          serverTurnId: 'server-old',
          responseId: 'response-old',
        },
      },
    }
    expect(await restored.recover(reference)).toMatchObject({
      outcome: 'completed',
      finalOutput: { content: '<p>Exact old answer</p>' },
    })
    expect(firstHold(f).requestId).toBe('newer-request')
    expect(f.calls.every((call) => call.op === 'history.read')).toBe(true)
    setHold(f, { requestId: 'old-request', serverTurnId: 'server-old', responseId: 'response-old' })
    expect(await restored.recover(reference)).toMatchObject({ outcome: 'completed' })
    expect(firstHold(f)).toBeNull()
    expect(await restored.recover({ session: { conversationId: 'c_abcdefgh' } })).toEqual({
      outcome: 'unknown',
    })
  })
  it('persists the boundary before native preparation, pins document identity, and completes once', async () => {
    const f = setup(),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(f.calls.find((call) => call.op === 'configure').target).toMatchObject({
      documentIds: ['document-1'],
    })
    expect(f.calls.find((call) => call.op === 'prepare').held).toBe(true)
    expect(f.calls.find((call) => call.op === 'send')).toMatchObject({
      held: true,
      target: { documentIds: ['document-1'] },
    })
    expect(p.messages.filter((message) => message.started)).toHaveLength(1)
    expect(p.messages.at(-1)).toMatchObject({
      outcome: 'completed',
      finalContent: '<p>Verified answer</p>',
    })
    expect(firstHold(f)).toBeNull()
    expect(f.session.conversationRecords).toHaveLength(1)
  })

  it('never calls native preparation when durable storage fails, and recovers once storage returns', async () => {
    let fail = true
    const f = setup({
        failStorage: (patch) => fail && pendingHolds(patch[GEMINI_WEB_RUNTIME_KEY]).length > 0,
      }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(f.calls.some((call) => ['prepare', 'send'].includes(call.op))).toBe(false)
    expect(p.messages.at(-1)).toMatchObject({ dispatched: false, outcome: 'failed' })
    fail = false
    const p2 = port()
    await f.service.run({
      session: {
        sessionId: 'after-storage-recovery',
        remoteBindingGeneration: 'generation',
        modelName: GEMINI_WEB_SELECTION,
        question: 'Question after storage recovers.',
        conversationRecords: [],
      },
      port: p2,
    })
    expect(p2.messages.at(-1)).toMatchObject({ outcome: 'completed' })
  })

  it('rejects a missing document identity without native preparation or a second injection', async () => {
    const f = setup({ noDocumentId: true }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(f.calls.map((call) => call.op)).toEqual(['inspect'])
    expect(p.messages.at(-1).dispatched).toBe(false)
  })

  it('preserves uncertainty across a new worker and does not invoke again after a lost result', async () => {
    const f = setup({
        operation(op) {
          if (op === 'observe') throw new Error('document went away')
        },
      }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'incomplete' })
    expect(p.messages.at(-1)).not.toHaveProperty('dispatched')
    expect(firstHold(f)).toBeTruthy()
    const second = port()
    await createGeminiWebService(f.deps).run({
      session: { ...f.session, question: 'Another question' },
      port: second,
    })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(second.messages.at(-1)).toMatchObject({ dispatched: false, outcome: 'failed' })
  })

  it('never declares a partial native stream successful at timeout', async () => {
    const f = setup({
        timeoutMs: 0,
        operation(op) {
          if (op === 'send')
            return {
              ok: true,
              accepted: true,
              nativeId: 'native-turn',
              answer: '<p>Partial</p>',
              completed: false,
            }
        },
      }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    expect(p.messages.some((message) => message.finalContent)).toBe(false)
    expect(p.messages.at(-1).outcome).toBe('incomplete')
    expect(f.session.conversationRecords).toEqual([])
    expect(firstHold(f)).toBeTruthy()
  })

  it('stops before submission when Stop arrives during native preparation', async () => {
    const p = port()
    const f = setup({
      onDelay(ms) {
        if (ms === 100) p.onMessage.emit({ stop: true })
      },
    })
    await f.service.run({ session: f.session, port: p })
    expect(f.calls.some((call) => call.op === 'send')).toBe(false)
    expect(p.messages.some((message) => message.started)).toBe(false)
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'stopped', done: true })
    expect(firstHold(f)).toBeTruthy()
  })

  it('attempts one matching native Stop, but a disconnect only detaches observation', async () => {
    for (const kind of ['stop', 'disconnect']) {
      const p = port()
      const f = setup({
        onDelay(ms) {
          if (ms === 1000)
            kind === 'stop' ? p.onMessage.emit({ stop: true }) : p.onDisconnect.emit()
        },
      })
      await f.service.run({ session: f.session, port: p })
      expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
      expect(f.calls.filter((call) => call.op === 'stop')).toHaveLength(kind === 'stop' ? 1 : 0)
      expect(firstHold(f)).toBeTruthy()
    }
  })

  it('rejects a concurrent caller trying to reuse the active writer instead of queuing it', async () => {
    let entered, resume
    const started = new Promise((resolve) => {
      entered = resolve
    })
    const gate = new Promise((resolve) => {
      resume = resolve
    })
    const f = setup({
      async operation(op) {
        if (op === 'prepare') {
          entered()
          await gate
        }
      },
    })
    const first = port(),
      second = port()
    const running = f.service.run({ session: f.session, port: first })
    await started
    await f.service.run({ session: { ...f.session, sessionId: 'other' }, port: second })
    expect(second.messages.at(-1)).toMatchObject({ dispatched: false, outcome: 'failed' })
    resume()
    await running
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
  })

  it('does not inspect, open tabs or send when the provider is disabled', async () => {
    const f = setup(),
      p = port()
    f.config.geminiWebEnabled = false
    await f.service.run({ session: f.session, port: p })
    await expect(f.service.inspect()).rejects.toThrow('disabled')
    expect(f.calls).toEqual([])
    expect(f.tabs.size).toBe(0)
    expect(await f.service.listModels()).toEqual([])
  })

  it('requires explicit review to release a hold and never replays the old request', async () => {
    const f = setup({ timeoutMs: 0 }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    const sends = f.calls.filter((call) => call.op === 'send').length
    await f.service.inspect()
    expect(firstHold(f)).toBeTruthy()
    expect(await f.service.review()).toMatchObject({ hold: false })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(sends)
    expect(firstHold(f)).toBeNull()
  })

  it('requires a first account check and pins its salted identity without exposing it to settings', async () => {
    const f = setup({
        operation(op) {
          if (op === 'inspect') return { ok: true, ready: true, accountFingerprint: 'b'.repeat(64) }
        },
      }),
      p = port()
    delete f.stored[GEMINI_WEB_RUNTIME_KEY]
    await f.service.run({ session: f.session, port: p })
    expect(f.tabs.size).toBe(0)
    expect(p.messages.at(-1)).toMatchObject({ dispatched: false })
    await f.service.open()
    const result = await f.service.inspect()
    expect(result).toMatchObject({ ready: true })
    expect(result).not.toHaveProperty('accountFingerprint')
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountFingerprint).toBe('b'.repeat(64))
    expect(f.calls.every((call) => call.op === 'inspect')).toBe(true)
  })

  it('refuses a stale settings check while submission owns the journal', async () => {
    let entered, resume
    const started = new Promise((resolve) => {
      entered = resolve
    })
    const gate = new Promise((resolve) => {
      resume = resolve
    })
    const f = setup({
      async operation(op) {
        if (op === 'prepare') {
          entered()
          await gate
        }
      },
    })
    const running = f.service.run({ session: f.session, port: port() })
    await started
    const inspections = f.calls.filter((call) => call.op === 'inspect').length
    expect(await f.service.inspect()).toMatchObject({ ok: false, active: true })
    expect(firstHold(f)).toBeTruthy()
    expect(f.calls.filter((call) => call.op === 'inspect')).toHaveLength(inspections)
    resume()
    await running
  })

  it('publishes one completion before async journal cleanup so a late Stop cannot publish another terminal result', async () => {
    const p = port()
    const guard = createPortRunGuard(p)
    p.onMessage.addListener((message) => {
      if (message.stop) guard.ackStopWithoutSession(message.requestToken)
    })
    const owned = guard.beginSessionRun('token').port
    const f = setup({
      onSave(patch) {
        if (
          pendingHolds(patch[GEMINI_WEB_RUNTIME_KEY]).length === 0 &&
          f.calls.some((call) => call.op === 'observe')
        )
          p.onMessage.emit({ stop: true, requestToken: 'token' })
      },
    })
    await f.service.run({ session: f.session, port: owned })
    expect(p.messages.filter((packet) => packet.done)).toHaveLength(1)
    expect(p.messages.at(-1).outcome).toBe('completed')
    expect(f.session.conversationRecords).toHaveLength(1)
    expect(f.calls.some((call) => call.op === 'stop')).toBe(false)
  })

  it('lets Stop win while native identity is being saved before a verified completion is published', async () => {
    const p = port()
    const guard = createPortRunGuard(p)
    p.onMessage.addListener((message) => {
      if (message.stop) guard.ackStopWithoutSession(message.requestToken)
    })
    const owned = guard.beginSessionRun('token').port
    const f = setup({
      operation(op) {
        if (op === 'send')
          return { ok: true, accepted: true, nativeId: 'native', answer: 'Final', completed: true }
      },
      onSave(patch) {
        if (pendingHolds(patch[GEMINI_WEB_RUNTIME_KEY]).some((hold) => hold.nativeId))
          p.onMessage.emit({ stop: true, requestToken: 'token' })
      },
    })
    await f.service.run({ session: f.session, port: owned })
    expect(p.messages.filter((packet) => packet.done)).toHaveLength(1)
    expect(p.messages.at(-1).outcome).toBe('stopped')
    expect(f.session.conversationRecords).toEqual([])
    expect(firstHold(f)).toBeTruthy()
  })

  it('keeps a hold when native preparation detects an unexpected website submission', async () => {
    const f = setup({
        operation(op) {
          if (op === 'send') return { ok: false, message: 'Unexpected native submission' }
        },
      }),
      p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).not.toHaveProperty('dispatched')
    expect(firstHold(f)).toBeTruthy()
  })

  it('releases interrupted reloaded or closed tabs in one click after checking the page without resending', async () => {
    let reloaded = false
    const f = setup({
      timeoutMs: 0,
      documentId: () => (reloaded ? 'document-2' : 'document-1'),
      operation(op) {
        if (reloaded && op === 'review') throw new Error('old document no longer exists')
      },
    })
    await f.service.run({ session: f.session, port: port() })
    reloaded = true
    expect(await f.service.review()).toMatchObject({ ok: true, hold: false })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY]).toMatchObject({
      tabs: [],
      holds: {},
      lastReviewed: { outcome: 'unconfirmed-user-reviewed' },
    })
    expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
  })

  it.each(['closed', 'navigated'])(
    'releases an interrupted %s tab directly on review without resending',
    async (kind) => {
      const f = setup({ timeoutMs: 0 })
      await f.service.run({ session: f.session, port: port() })
      if (kind === 'closed') f.tabs.delete(1)
      else f.tabs.get(1).url = 'https://example.invalid'
      f.tabs.set(2, {
        id: 2,
        url: 'https://gemini.google.com/app',
        active: true,
        status: 'complete',
      })
      expect(await f.service.review()).toMatchObject({ ok: true, hold: false })
      expect(firstHold(f)).toBeNull()
      expect(f.calls.filter((call) => call.op === 'send')).toHaveLength(1)
    },
  )

  it('does not let review override an active generation or native challenge', async () => {
    const f = setup({
      timeoutMs: 0,
      operation(op) {
        if (op === 'review')
          return {
            ok: false,
            code: 'GEMINI_CHECK_REQUIRED',
            message: 'Finish the native generation',
          }
      },
    })
    await f.service.run({ session: f.session, port: port() })
    await expect(f.service.review()).rejects.toThrow('Finish the native generation')
    expect(firstHold(f)).toBeTruthy()
  })

  it('retains unverified old tabs on rebind and closes verified empty tabs', async () => {
    const newFp = 'b'.repeat(64)
    const f = setup({
      operation(op) {
        if (op === 'inspect')
          return { ok: true, ready: true, turnCount: 0, accountFingerprint: newFp }
      },
    })
    f.tabs.set(1, {
      id: 1,
      url: 'https://gemini.google.com/app',
      active: true,
      status: 'complete',
    })
    f.tabs.set(2, {
      id: 2,
      url: 'https://gemini.google.com/app#chatgptbox-gemini-old',
      active: false,
      status: 'complete',
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push({
      tabId: 2,
      ownerId: 'old',
      binding: 'b1',
      accountSalt: 'fixture-salt',
      accountFingerprint: 'a'.repeat(64),
    })
    const rebound = await f.service.rebindAccount()
    expect(rebound).toMatchObject({ ok: true, ready: true, rebound: true })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountFingerprint).toBe(newFp)
    expect(f.tabs.has(2)).toBe(true)

    f.tabs.set(3, {
      id: 3,
      url: 'https://gemini.google.com/app#chatgptbox-gemini-idle',
      active: false,
      status: 'complete',
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push({
      tabId: 3,
      documentId: 'document-1',
      ownerId: 'idle',
      binding: 'b2',
      accountSalt: 'fixture-salt',
      accountFingerprint: newFp,
    })
    const closed = await f.service.closeIdleTabs()
    expect(closed).toMatchObject({ ok: true, closedCount: 1 })
    expect(f.tabs.has(3)).toBe(false)
  })

  it('waits briefly for hydration on newly created background tabs without latching a false account pause', async () => {
    let listCalls = 0
    const f = setup({
      hydrationTimeoutMs: 500,
      operation(op) {
        if (op === 'history.list') {
          listCalls += 1
          if (listCalls === 1)
            return {
              ok: false,
              code: 'GEMINI_SIGN_IN_REQUIRED',
              message: 'Sign in pending hydration',
              accountBlocked: true,
              hydrating: true,
              dispatched: false,
            }
          return {
            ok: true,
            items: [{ id: 'c_abcdefgh', title: 'Hydrated list' }],
            nextCursor: null,
          }
        }
      },
    })
    const listed = await f.service.listConversations({ limit: 5 })
    expect(listed.items).toHaveLength(1)
    expect(listCalls).toBe(2)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
    expect(f.config.geminiWebReady).toBe(true)

    const fTimedOut = setup({
      hydrationTimeoutMs: 250,
      operation(op) {
        if (op === 'inspect')
          return {
            ok: false,
            code: 'GEMINI_SIGN_IN_REQUIRED',
            message: 'Sign in missing after hydration budget',
            accountBlocked: true,
            hydrating: true,
            dispatched: false,
          }
      },
    })
    const failed = port()
    await fTimedOut.service.run({ session: fTimedOut.session, port: failed })
    expect(failed.messages.at(-1)).toMatchObject({
      dispatched: false,
      error: 'Sign in missing after hydration budget',
    })
    expect(fTimedOut.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toMatchObject({
      code: 'GEMINI_SIGN_IN_REQUIRED',
    })
    expect(fTimedOut.config.geminiWebReady).toBe(false)
  })

  it('reviews a held tab after restart without opening the model picker', async () => {
    const inspectPayloads = []
    const f = setup({
      timeoutMs: 0,
      operation(op, call) {
        if (op === 'inspect') inspectPayloads.push(call.args[0])
      },
    })
    await f.service.run({ session: f.session, port: port() })
    expect(firstHold(f)).toBeTruthy()
    inspectPayloads.length = 0
    const restarted = createGeminiWebService(f.deps)
    expect(await restarted.review()).toMatchObject({ ok: true, ready: true, hold: false })
    expect(inspectPayloads.every((payload) => payload.probeModels !== true)).toBe(true)
    expect(firstHold(f)).toBeNull()
  })

  it('keeps repeated failed history reads bounded to one read tab even after a worker restart', async () => {
    const f = setup({
      operation(op) {
        if (op === 'history.list')
          return {
            ok: false,
            code: 'GEMINI_HISTORY_UNAVAILABLE',
            dispatched: false,
            message: 'History unavailable',
          }
      },
    })
    const stale = trackedTab(f, 50)
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.pop()
    f.stored[GEMINI_WEB_RUNTIME_KEY].readTab = stale
    for (let attempt = 0; attempt < 3; attempt++) {
      const service = createGeminiWebService(f.deps)
      await expect(service.listConversations()).rejects.toThrow('History unavailable')
      expect(f.tabs.size).toBe(1)
      expect(f.tabs.has(50)).toBe(true)
    }
  })

  it('scopes single-run release to one hold without clearing other holds or accountPause', async () => {
    const f = setup()
    f.stored[GEMINI_WEB_RUNTIME_KEY].version = 2
    delete f.stored[GEMINI_WEB_RUNTIME_KEY].hold
    f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause = {
      code: 'GEMINI_CHALLENGE',
      message: 'Account challenge active',
      at: Date.now(),
    }
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.push(
      {
        tabId: 10,
        ownerId: 'o1',
        binding: 'b1',
        accountSalt: 'fixture-salt',
        accountFingerprint: 'a'.repeat(64),
      },
      {
        tabId: 11,
        ownerId: 'o2',
        binding: 'b2',
        accountSalt: 'fixture-salt',
        accountFingerprint: 'a'.repeat(64),
      },
    )
    f.stored[GEMINI_WEB_RUNTIME_KEY].holds = {
      'req-1': {
        requestId: 'req-1',
        runId: 'run-1',
        tabId: 10,
        ownerId: 'o1',
        phase: 'possibly-sent',
        at: 1,
      },
      'req-2': {
        requestId: 'req-2',
        runId: 'run-2',
        tabId: 11,
        ownerId: 'o2',
        phase: 'possibly-sent',
        at: 2,
      },
    }
    const released = await f.service.review({
      runId: 'run-1',
      requestId: 'req-1',
      allowAccountUnpause: false,
    })
    expect(released).toMatchObject({ ok: true, ready: false, hold: true })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds['req-1']).toBeUndefined()
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds['req-2']).toBeDefined()
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.map((t) => t.tabId)).toEqual([11])
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause?.code).toBe('GEMINI_CHALLENGE')
  })

  it('allows rebindAccount to recover from an account switch even when stale holds exist, and reports rebound=false if unready', async () => {
    const newFp = 'c'.repeat(64)
    let pageReady = false
    const f = setup({
      operation: async (op) => {
        if (op === 'inspect') {
          return {
            ok: true,
            ready: pageReady,
            model: '4 Neon',
            thinking: 'high',
            accountFingerprint: newFp,
          }
        }
      },
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].version = 2
    delete f.stored[GEMINI_WEB_RUNTIME_KEY].hold
    f.tabs.set(1, {
      id: 1,
      url: 'https://gemini.google.com/app',
      active: true,
      status: 'complete',
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].holds = {
      'old-req': {
        requestId: 'old-req',
        runId: 'old-run',
        tabId: 2,
        ownerId: 'o',
        phase: 'possibly-sent',
        at: 1,
      },
    }
    const unready = await f.service.rebindAccount()
    expect(unready).toMatchObject({ ok: true, ready: false, rebound: false })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountFingerprint).toBe('a'.repeat(64))

    pageReady = true
    const rebound = await f.service.rebindAccount()
    expect(rebound).toMatchObject({ ok: true, ready: true, rebound: true, hold: false })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountFingerprint).toBe(newFp)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds).toEqual({})
  })

  it('switches thinking level via configure on a reused tab when geminiWebThinkingEffortOverride differs', async () => {
    let activeThinking = 'high'
    let turnDone = false
    const configured = []
    const f = setup({
      operation: async (op, call) => {
        const payload = call.args[0]
        if (op === 'inspect') {
          return {
            ok: true,
            ready: true,
            model: '4 Neon',
            thinking: activeThinking,
            accountFingerprint: 'a'.repeat(64),
            ...(turnDone ? { conversationId: 'c_native0001', clientHead: 'native-turn' } : {}),
          }
        }
        if (op === 'configure') {
          configured.push(payload.requireThinking || null)
          if (payload.requireThinking) activeThinking = payload.requireThinking
          return { ok: true, model: '4 Neon', thinking: activeThinking }
        }
        if (op === 'connect' || op === 'prepare') {
          return { ok: true, model: '4 Neon', thinking: activeThinking }
        }
        if (op === 'send' || op === 'observe') {
          return {
            ok: true,
            accepted: true,
            nativeId: turnDone ? 'native-turn-2' : 'native-turn',
            conversationId: 'c_native0001',
            url: 'https://gemini.google.com/app/native0001',
            answer: 'Verified answer',
            completed: op === 'observe',
          }
        }
      },
    })
    const firstPort = port()
    await f.service.run({
      session: { ...structuredClone(f.session), sessionId: 'reuse-tab', messageId: 'm1' },
      port: firstPort,
    })
    expect(firstPort.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(configured).toEqual([null])

    turnDone = true
    const tabEntry = f.stored[GEMINI_WEB_RUNTIME_KEY].tabs[0]
    const secondPort = port()
    await f.service.run({
      session: {
        ...structuredClone(f.session),
        sessionId: 'reuse-tab',
        messageId: 'm2',
        conversationId: 'c_native0001',
        geminiWebLastNativeId: 'native-turn',
        geminiWebTabId: tabEntry.tabId,
        geminiWebOwnerId: tabEntry.ownerId,
        geminiWebThinkingEffortOverride: 'medium',
      },
      port: secondPort,
    })
    expect(secondPort.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(configured).toEqual([null, 'medium'])
  })

  it('clears persistent accountPause on same-account rebind and keeps held tabs open on account switch', async () => {
    let fp = 'a'.repeat(64)
    const f = setup({
      operation: async (op) => {
        if (op === 'inspect') {
          return {
            ok: true,
            ready: true,
            model: '4 Neon',
            thinking: 'high',
            accountFingerprint: fp,
          }
        }
      },
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].version = 2
    delete f.stored[GEMINI_WEB_RUNTIME_KEY].hold
    f.tabs.set(1, { id: 1, url: 'https://gemini.google.com/app', active: true, status: 'complete' })
    f.tabs.set(2, {
      id: 2,
      url: 'https://gemini.google.com/app#chatgptbox-gemini-held',
      active: false,
      status: 'complete',
    })
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs = [
      {
        tabId: 2,
        ownerId: 'held',
        binding: 'b-held',
        accountSalt: 'fixture-salt',
        accountFingerprint: 'a'.repeat(64),
      },
    ]
    f.stored[GEMINI_WEB_RUNTIME_KEY].holds = {
      'req-held': {
        requestId: 'req-held',
        runId: 'run-held',
        tabId: 2,
        ownerId: 'held',
        phase: 'possibly-sent',
        at: 1,
      },
    }
    f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause = { code: 'GEMINI_CHALLENGE', message: 'Paused' }
    f.config.geminiWebReady = false

    const sameAccount = await f.service.rebindAccount()
    expect(sameAccount).toMatchObject({
      ok: true,
      ready: true,
      rebound: true,
      accountChanged: false,
    })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeNull()
    expect(f.config.geminiWebReady).toBe(true)

    fp = 'b'.repeat(64)
    const switched = await f.service.rebindAccount()
    expect(switched).toMatchObject({
      ok: true,
      ready: true,
      rebound: true,
      accountChanged: true,
    })
    expect(f.tabs.has(2)).toBe(true)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].holds).toEqual({})
  })

  it('wakes a slow-hydrating hidden Gemini tab after 2s and succeeds without latching accountPause (P0-4)', async () => {
    let hydrated = false
    const tabUpdates = []
    let inspectCalls = 0
    const f = setup({
      hydrationTimeoutMs: 2500,
      operation(op) {
        if (op === 'inspect') {
          inspectCalls += 1
          if (!hydrated) {
            return {
              ok: false,
              code: 'GEMINI_SIGN_IN_REQUIRED',
              message: 'Still hydrating',
              hydrating: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            ready: true,
            model: '4 Neon',
            thinking: 'high',
            accountFingerprint: 'a'.repeat(64),
          }
        }
      },
    })
    f.tabs.set(99, {
      id: 99,
      windowId: 1,
      url: 'https://example.com',
      active: true,
      status: 'complete',
    })
    const origUpdate = f.deps.browser.tabs.update
    f.deps.browser.tabs.update = async (id, patch) => {
      tabUpdates.push({ id, patch })
      if (patch.active === true && id !== 99) hydrated = true
      return origUpdate(id, patch)
    }
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.windowId = 1
      return tab
    }

    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(inspectCalls).toBeGreaterThan(2)
    expect(tabUpdates.some((u) => u.patch.active === true && u.id !== 99)).toBe(true)
    expect(tabUpdates.some((u) => u.id === 99 && u.patch.active === true)).toBe(true)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
  })

  it('reloads a discarded or stale reused readTab in place once without latching accountPause (P0-5)', async () => {
    let listAttempts = 0
    let docSeq = 1
    const reloads = []
    const f = setup({
      documentId: () => `document-${docSeq}`,
      operation(op) {
        if (op === 'history.list') {
          listAttempts += 1
          if (listAttempts === 1) {
            return {
              ok: false,
              code: 'GEMINI_HISTORY_UNAVAILABLE',
              message: 'Gemini rejected the history request (HTTP 401).',
              staleSessionCandidate: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            items: [{ id: 'c_fresh_1', title: 'Fresh after reload' }],
            nextCursor: null,
          }
        }
      },
    })
    f.deps.browser.tabs.reload = async (id) => {
      reloads.push(id)
      docSeq += 1
      const tab = f.tabs.get(id)
      if (tab) {
        tab.discarded = false
        tab.status = 'complete'
      }
    }

    const stale = trackedTab(f, 55)
    f.tabs.get(55).status = 'complete'
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.pop()
    f.stored[GEMINI_WEB_RUNTIME_KEY].readTab = stale

    const listed = await f.service.listConversations({ limit: 5 })
    expect(listed.items).toHaveLength(1)
    expect(listAttempts).toBe(2)
    expect(reloads).toEqual([55])
    expect(f.tabs.size).toBe(1)
    expect(f.tabs.get(55).autoDiscardable).toBe(false)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()

    // Discarded readTab wakes automatically before the first RPC.
    reloads.length = 0
    f.tabs.get(55).discarded = true
    const afterDiscard = await f.service.listConversations({ limit: 5 })
    expect(afterDiscard.items).toHaveLength(1)
    expect(reloads).toEqual([55])
    expect(f.tabs.get(55).discarded).toBe(false)
  })

  it('reclaims 3-tab ceiling via Pass 2 history.read backfill and Pass 3 unreserved blank tabs (P1-8)', async () => {
    // Pass 2: 3 hidden completed DOM-fallback writers missing serverTurnId/responseId.
    const fBackfill = setup({
      operation(op, call) {
        const payload = call.args[0]
        if (op === 'inspect') {
          const tabId = call.target.tabId
          if (tabId <= 3) {
            return {
              ok: true,
              ready: true,
              busy: false,
              draft: false,
              conversationId: `c_dom_${tabId}`,
              clientHead: `client-${tabId}`,
              turnCount: 1,
              accountFingerprint: 'a'.repeat(64),
            }
          }
          return { ok: true, ready: true, accountFingerprint: 'a'.repeat(64) }
        }
        if (op === 'history.read' && payload.conversationId === 'c_dom_1') {
          return {
            ok: true,
            conversationId: 'c_dom_1',
            headCompleted: true,
            serverHead: 'r_backfilled_1',
            responseId: 'rc_backfilled_1',
          }
        }
      },
    })
    const removedTabs = []
    const origRemove = fBackfill.deps.browser.tabs.remove
    fBackfill.deps.browser.tabs.remove = async (id) => {
      removedTabs.push(id)
      return origRemove(id)
    }
    for (const id of [1, 2, 3]) {
      trackedTab(fBackfill, id, {
        conversationId: `c_dom_${id}`,
        clientHead: `client-${id}`,
        turnCount: 1,
        completed: true,
        serverTurnId: '',
        responseId: '',
      })
    }
    const p1 = port()
    await fBackfill.service.run({ session: fBackfill.session, port: p1 })
    expect(p1.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(removedTabs).toEqual([1])
    expect(fBackfill.tabs.size).toBeLessThanOrEqual(3)

    // Pass 3: 3 hidden tabs — two unverified non-blank writers + one unreserved zero-turn blank tab.
    // A continuation request needs a new tab and reclaims the blank tab via Pass 3.
    const blankRemoved = []
    const fBlank = setup({
      operation(op, call) {
        const tabId = call.target.tabId
        if (op === 'inspect') {
          if (tabId === 1 || tabId === 2) {
            return {
              ok: true,
              ready: true,
              busy: false,
              draft: false,
              conversationId: `c_unverified_${tabId}`,
              turnCount: 1,
              accountFingerprint: 'a'.repeat(64),
            }
          }
          if (tabId === 3 && !blankRemoved.includes(3)) {
            return {
              ok: true,
              ready: true,
              busy: false,
              draft: false,
              conversationId: '',
              turnCount: 0,
              accountFingerprint: 'a'.repeat(64),
            }
          }
          return {
            ok: true,
            ready: true,
            conversationId: 'c_existing1234',
            serverHead: 'r_prev_head',
            accountFingerprint: 'a'.repeat(64),
          }
        }
        if (op === 'history.read') {
          return { ok: false, code: 'GEMINI_HISTORY_UNAVAILABLE', message: 'not found' }
        }
        if (op === 'send' || op === 'observe') {
          return {
            ok: true,
            accepted: true,
            nativeId: 'native-turn-2',
            conversationId: 'c_existing1234',
            url: 'https://gemini.google.com/app/existing1234',
            answer: 'Continued after blank reclaim',
            completed: op === 'observe',
          }
        }
      },
    })
    const origBlankRemove = fBlank.deps.browser.tabs.remove
    fBlank.deps.browser.tabs.remove = async (id) => {
      blankRemoved.push(id)
      return origBlankRemove(id)
    }
    trackedTab(fBlank, 1, {
      conversationId: 'c_unverified_1',
      turnCount: 1,
      completed: true,
      serverTurnId: '',
      responseId: '',
    })
    trackedTab(fBlank, 2, {
      conversationId: 'c_unverified_2',
      turnCount: 1,
      completed: true,
      serverTurnId: '',
      responseId: '',
    })
    trackedTab(fBlank, 3, {
      conversationId: '',
      turnCount: 0,
      completed: false,
      documentId: undefined,
      binding: 'stale-failed-binding',
    })
    for (const tab of fBlank.tabs.values()) tab.status = 'complete'
    const p2 = port()
    await fBlank.service.run({
      session: {
        ...structuredClone(fBlank.session),
        conversationId: 'c_existing1234',
        geminiWebServerTurnId: 'r_prev_head',
      },
      port: p2,
    })
    expect(p2.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(blankRemoved).toEqual([3])
    expect(fBlank.tabs.has(1)).toBe(true)
    expect(fBlank.tabs.has(2)).toBe(true)
  })

  it('allows Check Gemini page when the user tab has a text-only draft while review still rejects drafts (P1-9)', async () => {
    let hasAttachment = false
    const f = setup({
      operation(op) {
        if (op === 'inspect') {
          return {
            ok: true,
            ready: false,
            busy: false,
            draft: true,
            hasAttachmentChip: hasAttachment,
            editorText: hasAttachment ? '' : 'unsent personal text',
            model: '4 Neon',
            thinking: 'high',
            availableModels: ['gemini-auto', 'gemini-4-neon-high'],
            accountFingerprint: 'a'.repeat(64),
          }
        }
      },
    })
    f.tabs.set(1, {
      id: 1,
      url: 'https://gemini.google.com/app',
      active: true,
      status: 'complete',
    })

    const inspected = await f.service.inspect()
    expect(inspected).toMatchObject({
      ok: true,
      ready: true,
      availableModels: ['gemini-auto', 'gemini-4-neon-high'],
    })

    // Attachment draft is still refused.
    hasAttachment = true
    const withAttachment = await f.service.inspect()
    expect(withAttachment).toMatchObject({ ok: true, ready: false })

    // review() keeps allowTextDraft=false and still refuses text-only drafts.
    hasAttachment = false
    await expect(f.service.review()).rejects.toThrow(/Check Gemini/)
  })

  it('proceeds via DOM hydration without blocking on tab.status === complete when a subresource hangs', async () => {
    let inspectCalls = 0
    const f = setup({
      hydrationTimeoutMs: 2500,
      operation(op) {
        if (op === 'inspect') {
          inspectCalls += 1
          if (inspectCalls === 1) throw new Error('Frame with ID 0 was removed.')
          if (inspectCalls === 2) {
            return {
              ok: false,
              code: 'GEMINI_EDITOR_UNAVAILABLE',
              message: 'Gemini page is still loading. Check its tab.',
              hydrating: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            ready: true,
            model: '4 Neon',
            thinking: 'high',
            accountFingerprint: 'a'.repeat(64),
          }
        }
      },
    })
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.status = 'loading'
      return tab
    }

    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(inspectCalls).toBe(3)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
  })

  it('completes readonly history creation and in-place reload while tab.status stays loading without latching pause from doc-old', async () => {
    let listCalls = 0
    const f = setup({
      hydrationTimeoutMs: 2500,
      documentId: () => (listCalls >= 5 ? 'doc-new' : 'doc-old'),
      operation(op) {
        if (op === 'history.list') {
          listCalls += 1
          if (listCalls === 1) {
            return {
              ok: false,
              code: 'GEMINI_HISTORY_UNAVAILABLE',
              message: 'Session parameters still hydrating.',
              hydrating: true,
              dispatched: false,
            }
          }
          if (listCalls === 2) {
            return {
              ok: true,
              items: [{ id: 'c_loaded_fast', title: 'Loaded while status=loading' }],
              nextCursor: null,
            }
          }
          if (listCalls === 3) {
            return {
              ok: false,
              code: 'GEMINI_SIGN_IN_REQUIRED',
              message: 'Gemini history request failed (HTTP 401).',
              accountBlocked: true,
              staleSessionCandidate: true,
              dispatched: false,
            }
          }
          if (listCalls === 4) {
            // First post-reload probe still executes in doc-old and returns 401;
            // next probe (listCalls === 5) sees the newly committed doc-new.
            return {
              ok: false,
              code: 'GEMINI_SIGN_IN_REQUIRED',
              message: 'Gemini history request failed (HTTP 401).',
              accountBlocked: true,
              staleSessionCandidate: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            items: [{ id: 'c_reloaded_fast', title: 'Reloaded while status=loading' }],
            nextCursor: null,
          }
        }
      },
    })
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.status = 'loading'
      return tab
    }
    const updatedListeners = new Set()
    f.deps.browser.tabs.onUpdated = {
      addListener: (fn) => updatedListeners.add(fn),
      removeListener: (fn) => updatedListeners.delete(fn),
    }
    f.deps.browser.tabs.reload = async (id) => {
      const tab = f.tabs.get(id)
      if (tab) tab.status = 'loading'
      for (const fn of [...updatedListeners]) fn(id, { status: 'loading' })
    }

    const first = await f.service.listConversations({ limit: 5 })
    expect(first.items[0].id).toBe('c_loaded_fast')

    const second = await f.service.listConversations({ limit: 5 })
    expect(second.items[0].id).toBe('c_reloaded_fast')
    expect(listCalls).toBe(5)
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].readTab.documentId).toBe('doc-new')
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()

    // Confirm doc-old's 401 during reload did not latch an in-memory observedAccountPause.
    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'completed' })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
  })

  it('fails closed with dispatched:false if a loading tab never commits before hydration timeout', async () => {
    const f = setup({
      hydrationTimeoutMs: 300,
      operation(op) {
        if (op === 'inspect') throw new Error('Cannot access contents of url ""')
      },
    })
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.status = 'loading'
      return tab
    }

    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({
      dispatched: false,
      outcome: 'failed',
      error: 'Gemini did not finish loading. Check its dedicated tab before sending again.',
    })
    expect(firstHold(f)).toBeNull()
  })

  it('retries transient early GEMINI_ACCOUNT_CHANGED on a new tab but still pauses on persistent account mismatch', async () => {
    let calls = 0
    const fTransient = setup({
      hydrationTimeoutMs: 1000,
      operation(op) {
        if (op === 'history.list') {
          calls += 1
          if (calls === 1) {
            return {
              ok: false,
              code: 'GEMINI_ACCOUNT_CHANGED',
              message: 'Account label still hydrating.',
              accountBlocked: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            items: [{ id: 'c_settled_acct', title: 'Settled account' }],
            nextCursor: null,
          }
        }
      },
    })
    const listed = await fTransient.service.listConversations({ limit: 5 })
    expect(listed.items[0].id).toBe('c_settled_acct')
    expect(calls).toBe(2)
    expect(fTransient.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()

    const fRealMismatch = setup({
      hydrationTimeoutMs: 300,
      operation(op) {
        if (op === 'history.list') {
          return {
            ok: false,
            code: 'GEMINI_ACCOUNT_CHANGED',
            message: 'This Gemini account differs from the connection checked in Settings.',
            accountBlocked: true,
            dispatched: false,
          }
        }
      },
    })
    await expect(fRealMismatch.service.listConversations({ limit: 5 })).rejects.toThrow(
      /differs from the connection/,
    )
    expect(fRealMismatch.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toMatchObject({
      code: 'GEMINI_ACCOUNT_CHANGED',
    })
    expect(fRealMismatch.config.geminiWebReady).toBe(false)
  })

  it('never accepts a stale pre-reload document at timeout even if it returns ok', async () => {
    let calls = 0
    const f = setup({
      hydrationTimeoutMs: 300,
      documentId: () => 'doc-stuck',
      operation(op) {
        if (op === 'history.list') {
          calls += 1
          if (calls === 1) {
            return {
              ok: false,
              code: 'GEMINI_HISTORY_UNAVAILABLE',
              message: 'Stale WIZ token.',
              staleSessionCandidate: true,
              dispatched: false,
            }
          }
          return {
            ok: true,
            items: [{ id: 'c_stale_doc', title: 'Stale document reply' }],
            nextCursor: null,
          }
        }
      },
    })
    f.deps.browser.tabs.reload = async () => {}
    const stale = trackedTab(f, 55, { documentId: 'doc-stuck' })
    f.tabs.get(55).status = 'complete'
    f.stored[GEMINI_WEB_RUNTIME_KEY].tabs.pop()
    f.stored[GEMINI_WEB_RUNTIME_KEY].readTab = stale

    await expect(f.service.listConversations({ limit: 5 })).rejects.toThrow(
      /did not finish loading/i,
    )
    expect(calls).toBeGreaterThan(1)
  })

  it('fails immediately on non-retriable result validation errors even while tab.status stays loading', async () => {
    let inspectCalls = 0
    const f = setup({
      hydrationTimeoutMs: 5000,
      operation(op) {
        if (op === 'inspect') {
          inspectCalls += 1
          return { ok: true, ready: true, url: 'https://evil.example/app' }
        }
      },
    })
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.status = 'loading'
      return tab
    }

    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(inspectCalls).toBe(1)
    expect(p.messages.at(-1)).toMatchObject({
      dispatched: false,
      outcome: 'failed',
      error: 'The Gemini result has an unsupported identity or output shape.',
    })
  })

  it('does not wake a hidden tab if cancelled while an in-flight hydration probe is running', async () => {
    const p = port()
    let inspectCalls = 0
    const f = setup({
      hydrationTimeoutMs: 5000,
      operation(op) {
        if (op === 'inspect') {
          inspectCalls += 1
          if (inspectCalls === 9) {
            p.onDisconnect.emit()
          }
          return {
            ok: false,
            code: 'GEMINI_EDITOR_UNAVAILABLE',
            message: 'Gemini editor is not ready yet.',
            hydrating: true,
            dispatched: false,
          }
        }
      },
    })
    const origCreate = f.deps.browser.tabs.create
    f.deps.browser.tabs.create = async (opts) => {
      const tab = await origCreate(opts)
      tab.windowId = 1
      tab.status = 'loading'
      return tab
    }
    const wakeUpdates = []
    const origUpdate = f.deps.browser.tabs.update
    f.deps.browser.tabs.update = async (id, patch) => {
      if (patch.active === true) wakeUpdates.push({ id, patch })
      return origUpdate(id, patch)
    }
    f.tabs.set(99, { id: 99, windowId: 1, active: true, url: 'https://example.com' })

    await f.service.run({ session: f.session, port: p })
    expect(inspectCalls).toBe(9)
    expect(wakeUpdates).toEqual([])
  })

  it('preserves nativeCode, status, and accountBlocked on history errors and never pauses the Gemini chat account on history rate limits (P1-1 & P1-2)', async () => {
    const f = setup({
      operation(op) {
        if (op === 'history.list') {
          return {
            ok: false,
            code: 'GEMINI_RATE_LIMITED',
            status: 429,
            accountBlocked: true,
            message: 'Gemini reported a quota or rate limit.',
            dispatched: false,
          }
        }
        if (op === 'history.read') {
          return {
            ok: false,
            code: 'GEMINI_HISTORY_UNAVAILABLE',
            status: 503,
            accountBlocked: false,
            message: 'Gemini history request failed (HTTP 503).',
            dispatched: false,
          }
        }
      },
    })

    await expect(f.service.listConversations()).rejects.toMatchObject({
      code: 'ENGINE_NOT_READY',
      nativeCode: 'GEMINI_RATE_LIMITED',
      status: 429,
      accountBlocked: false,
      details: { status: 429, nativeCode: 'GEMINI_RATE_LIMITED', accountBlocked: false },
    })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
    expect(f.config.geminiWebReady).toBe(true)
    expect(f.service.isAccountPaused()).toBe(false)

    // Normal chat send must still succeed after history rate limit.
    const p = port()
    await f.service.run({ session: f.session, port: p })
    expect(p.messages.at(-1)).toMatchObject({ outcome: 'completed' })

    // 5xx history read preserves status & nativeCode without pausing account.
    await expect(
      f.service.readConversation({
        conversationId: 'c_missing_12345',
        verifyHeadOnPaginated: false,
      }),
    ).rejects.toMatchObject({
      code: 'ENGINE_NOT_READY',
      nativeCode: 'GEMINI_HISTORY_UNAVAILABLE',
      status: 503,
      accountBlocked: false,
      details: { status: 503, nativeCode: 'GEMINI_HISTORY_UNAVAILABLE', accountBlocked: false },
    })
    expect(f.stored[GEMINI_WEB_RUNTIME_KEY].accountPause).toBeUndefined()
  })

  it('forwards verifyHeadOnPaginated:false through readConversation to history.read (P1-5)', async () => {
    const seenPayloads = []
    const f = setup({
      operation(op, call) {
        if (op === 'history.read') {
          seenPayloads.push(call.args[0])
          return {
            ok: true,
            conversationId: 'c_forward_1234',
            messages: [],
            nextCursor: null,
          }
        }
      },
    })
    await f.service.readConversation({
      conversationId: 'c_forward_1234',
      cursor: 'tok-2',
      limit: 100,
      verifyHeadOnPaginated: false,
    })
    expect(seenPayloads).toHaveLength(1)
    expect(seenPayloads[0]).toMatchObject({
      conversationId: 'c_forward_1234',
      cursor: 'tok-2',
      verifyHeadOnPaginated: false,
    })
  })
})
