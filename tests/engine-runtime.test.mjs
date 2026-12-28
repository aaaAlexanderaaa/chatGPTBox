import { describe, expect, it, vi } from 'vitest'
import { createEngineRuntime } from '../src/engines/runtime.mjs'
import { createEngineStore } from '../src/engines/store.mjs'
import { createLegacyEngineControls } from '../src/engines/legacy-controls.mjs'
import { EngineError, EngineOperation as Op } from '../src/engines/contract.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

const api = { kind: 'api', principal: 'gateway-api' }
const internal = { kind: 'extension', principal: 'extension-page', admin: true }
const request = (prompt = 'Exact material') => ({
  contractVersion: 1,
  engineId: 'fourth',
  operation: Op.Generate,
  input: { prompt },
})

function fixture({
  paused = false,
  failure = false,
  delayedAcceptance = false,
  conversationScope = false,
  maxConcurrent,
} = {}) {
  let serial = 0,
    writes = 0,
    cancels = 0,
    finish,
    accept
  const data = {}
  const config = { apiServerEnabled: true, fourthEnabled: true }
  const definition = {
    id: 'fourth',
    label: 'Fourth engine',
    enabledKey: 'fourthEnabled',
    defaultEnabled: false,
    operations: { [Op.Generate]: { implemented: true }, [Op.Append]: { implemented: true } },
    execution: {
      concurrencyScope: conversationScope ? 'conversation' : 'engine',
      ...(maxConcurrent === undefined ? {} : { maxConcurrent }),
    },
  }
  let nativeHead = 'head-zero'
  const adapter = {
    describe: () => definition,
    resolveModel: () => 'chosen-model',
    status: async () => ({ state: 'ready' }),
    listModels: async () => ({ items: [{ id: 'chosen-model' }], source: 'synthetic' }),
    prepare: async (value, context) => {
      if (value.operation === Op.Append && context.nativeRef.head !== nativeHead)
        throw new EngineError('BINDING_CHANGED', 'The native head changed')
    },
    generate: async (_value, context) => {
      writes += 1
      if (failure) throw new Error('lost native stream')
      if (delayedAcceptance)
        await new Promise((resolve) => {
          accept = resolve
        })
      context.onCancel(() => {
        cancels += 1
      })
      await context.report({
        type: 'accepted',
        evidence: { kind: 'exact-response' },
        nativeRef: { head: nativeHead },
      })
      await context.report({ type: 'preview', output: { format: 'markdown', content: 'Preview' } })
      if (paused)
        await new Promise((resolve) => {
          finish = resolve
        })
      nativeHead = `head-${writes}`
      return {
        outcome: 'completed',
        submission: 'accepted',
        finalOutput: { format: 'markdown', content: 'Verified final' },
        nativeRef: { head: nativeHead },
      }
    },
  }
  adapter.append = adapter.generate
  const dependencies = {
    storage: {
      get: async (key) => structuredClone({ [key]: data[key] }),
      set: async (value) => Object.assign(data, structuredClone(value)),
    },
    uuid: () => `identity-${++serial}`,
  }
  const store = createEngineStore(dependencies)
  const runtime = createEngineRuntime({
    adapters: [adapter],
    store,
    uuid: dependencies.uuid,
    getConfig: async () => structuredClone(config),
    setConfig: async (patch) => Object.assign(config, structuredClone(patch)),
  })
  return {
    runtime,
    store,
    data,
    config,
    adapter,
    dependencies,
    accept: () => accept(),
    writes: () => writes,
    cancels: () => cancels,
    finish: () => finish(),
    setHead: (head) => {
      nativeHead = head
    },
  }
}

describe('common engine runtime', () => {
  it('reconciles three worker orphans to reviewable unknown runs and releases them only after native review', async () => {
    const f = fixture({ maxConcurrent: 3 })
    for (const runId of ['orphan-A', 'orphan-B', 'orphan-C']) {
      await f.store.claim({
        runId,
        fingerprint: runId,
        engineId: 'fourth',
        modelId: 'chosen-model',
        operation: Op.Generate,
        principal: 'gateway-api',
        capacity: { key: 'engine:fourth', limit: 3 },
      })
      await f.store.update(runId, { submission: 'possibly_submitted' })
    }
    f.adapter.review = vi.fn(async () => ({ ok: true }))
    const restarted = createEngineRuntime({
      adapters: [f.adapter],
      store: createEngineStore(f.dependencies),
      getConfig: async () => f.config,
      setConfig: async (patch) => Object.assign(f.config, patch),
    })
    await expect(restarted.invoke(request('New work'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    for (const runId of ['orphan-A', 'orphan-B', 'orphan-C'])
      expect(await restarted.read(runId, api)).toMatchObject({
        phase: 'settled',
        outcome: 'unknown',
        submission: 'possibly_submitted',
      })
    await restarted.review('fourth', {}, internal)
    expect(f.adapter.review.mock.calls[0][1].protectedRuns.map((run) => run.runId)).toEqual([
      'orphan-A',
      'orphan-B',
      'orphan-C',
    ])
    const receipt = await restarted.invoke(request('New work'), api)
    expect(await restarted.wait(receipt.runId, api)).toMatchObject({ outcome: 'completed' })
    expect(f.writes()).toBe(1)
  })

  it.each([0, 1.5, 33, NaN])(
    'refuses invalid concurrency %s instead of changing its meaning',
    (maxConcurrent) => {
      expect(() => fixture({ maxConcurrent })).toThrow('positive bounded integer')
    },
  )

  it('keeps one unknown execution while two other slots run and releases only a completed slot', async () => {
    const f = fixture({ maxConcurrent: 3 })
    const started = new Set()
    const releases = new Map()
    f.adapter.generate = async (value, context) => {
      started.add(value.input.prompt)
      await context.report({
        type: 'accepted',
        evidence: { kind: 'controlled-turn' },
        nativeRef: { session: { conversationId: value.input.prompt }, head: 'head' },
      })
      if (value.input.prompt === 'A') throw new Error('Uncertain A')
      if (['B', 'C'].includes(value.input.prompt))
        await new Promise((resolve) => releases.set(value.input.prompt, resolve))
      return {
        outcome: 'completed',
        submission: 'accepted',
        finalOutput: { format: 'markdown', content: `Final ${value.input.prompt}` },
      }
    }
    const a = await f.runtime.invoke(request('A'), api)
    expect(await f.runtime.wait(a.runId, api)).toMatchObject({ outcome: 'unknown' })
    const b = await f.runtime.invoke(request('B'), api)
    const c = await f.runtime.invoke(request('C'), api)
    try {
      await vi.waitFor(() => expect(started.size).toBe(3))
      await expect(f.runtime.invoke(request('D'), api)).rejects.toMatchObject({
        code: 'ENGINE_BUSY',
        dispatched: false,
      })
      releases.get('B')()
      await f.runtime.wait(b.runId, api)
      const d = await f.runtime.invoke(request('D'), api)
      expect(await f.runtime.wait(d.runId, api)).toMatchObject({ outcome: 'completed' })
      expect(await f.store.get(a.runId)).toMatchObject({ outcome: 'unknown', resolved: false })
      expect((await f.store.snapshot()).leases[`engine:fourth#${a.runId}`]).toEqual({
        runId: a.runId,
      })
    } finally {
      for (const release of releases.values()) release()
      await f.runtime.wait(c.runId, api)
    }
    expect([...started]).toEqual(['A', 'B', 'C', 'D'])
  })

  it('blocks new admissions during review and never releases an execution outside the captured review set', async () => {
    const f = fixture({ failure: true })
    const old = await f.runtime.invoke(request(), api)
    await f.runtime.wait(old.runId, api)
    let release
    f.adapter.review = vi.fn(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true })
        }),
    )
    const reviewing = f.runtime.review('fourth', {}, internal)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await expect(f.runtime.invoke(request('Race during review'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
      dispatched: false,
    })
    await f.store.claim({
      runId: 'late-record',
      fingerprint: 'late-hash',
      engineId: 'fourth',
      modelId: 'chosen-model',
      principal: 'gateway-api',
      operation: Op.Generate,
    })
    await f.store.update('late-record', {
      phase: 'settled',
      submission: 'possibly_submitted',
      outcome: 'unknown',
    })
    release()
    await reviewing
    expect(await f.store.get(old.runId)).toMatchObject({ resolved: true, outcome: 'unknown' })
    expect(await f.store.get('late-record')).toMatchObject({ resolved: false, outcome: 'unknown' })
    expect(f.writes()).toBe(1)
  })

  it('refuses review while a capacity admission is still awaiting its native reservation read', async () => {
    const f = fixture({ maxConcurrent: 3 })
    let release
    f.adapter.capacityReservations = () =>
      new Promise((resolve) => {
        release = () => resolve([])
      })
    f.adapter.review = vi.fn(async () => ({ ok: true }))
    const admitting = f.runtime.invoke(request(), api)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await expect(f.runtime.review('fourth', {}, internal)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    release()
    const receipt = await admitting
    await f.runtime.wait(receipt.runId, api)
    expect(f.adapter.review).not.toHaveBeenCalled()
  })

  it('keeps an active writer authoritative when a client asks to recover its run', async () => {
    const f = fixture({ paused: true })
    f.adapter.recover = vi.fn(async () => ({
      outcome: 'completed',
      finalOutput: { format: 'markdown', content: 'A premature read' },
    }))
    const receipt = await f.runtime.invoke(request(), api)
    await vi.waitFor(async () =>
      expect(await f.runtime.read(receipt.runId, api)).toMatchObject({
        phase: 'running',
        submission: 'accepted',
      }),
    )
    expect(await f.runtime.recover(receipt.runId, api)).toMatchObject({
      phase: 'running',
      outcome: null,
      submission: 'accepted',
    })
    expect(f.adapter.recover).not.toHaveBeenCalled()
    await expect(f.runtime.invoke(request('Another question'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    expect(f.writes()).toBe(1)
    f.finish()
    expect(await f.runtime.wait(receipt.runId, api)).toMatchObject({
      outcome: 'completed',
      result: { content: 'Verified final' },
    })
  })
  it.each([{ conversationScope: true }, { maxConcurrent: 3 }])(
    'reserves the actual native ID before POST under %j, even when accepted is delayed',
    async (scope) => {
      const f = fixture({ delayedAcceptance: true, ...scope })
      const [left, right] = await Promise.all(
        ['left', 'right'].map((sessionId) =>
          f.runtime.importBinding(
            'fourth',
            {
              session: {
                conversationId: 'same-native-conversation',
                sessionId,
                modelName: 'fourth/chosen-model',
              },
              head: 'head-zero',
            },
            api,
          ),
        ),
      )
      const append = (conversation) => ({
        ...request('Append exactly once'),
        operation: Op.Append,
        conversation,
      })
      const first = await f.runtime.invoke(append(left), api)
      await vi.waitFor(() => expect(f.writes()).toBe(1))
      await expect(f.runtime.invoke(append(right), api)).rejects.toMatchObject({
        code: 'ENGINE_BUSY',
        dispatched: false,
      })
      f.accept()
      expect(await f.runtime.wait(first.runId, api)).toMatchObject({ outcome: 'completed' })
      expect(f.writes()).toBe(1)
    },
  )
  it('does not send after cancellation while native preparation is still waiting', async () => {
    const f = fixture()
    let release,
      preparing = false
    f.adapter.prepare = async () => {
      preparing = true
      await new Promise((resolve) => {
        release = resolve
      })
    }
    const receipt = await f.runtime.invoke(request(), api)
    await vi.waitFor(() => expect(preparing).toBe(true))
    const execution = f.runtime.active(receipt.runId).execution
    await f.runtime.cancel(receipt.runId, api)
    release()
    await execution
    expect(f.writes()).toBe(0)
    expect(await f.runtime.read(receipt.runId, api)).toMatchObject({
      outcome: 'stopped',
      submission: 'not_attempted',
    })
  })
  it('reports final-body eviction and worker restart without replaying or inventing an answer', async () => {
    const f = fixture()
    let first
    for (let index = 0; index < 31; index++) {
      const receipt = await f.runtime.invoke(request(`Question ${index}`), api)
      first ||= receipt.runId
      await f.runtime.wait(receipt.runId, api)
    }
    expect(await f.runtime.read(first, api)).toMatchObject({
      outcome: 'completed',
      resultAvailability: 'unavailable',
    })
    expect(await f.runtime.read(first, api)).not.toHaveProperty('result')
    const restarted = createEngineRuntime({
      adapters: [f.adapter],
      store: createEngineStore(f.dependencies),
      getConfig: async () => f.config,
      setConfig: async () => {},
    })
    expect(await restarted.read(first, api)).toMatchObject({
      outcome: 'completed',
      resultAvailability: 'unavailable',
    })
    expect(f.writes()).toBe(31)
  })
  it('keeps fresh installations closed even if the transport is later enabled', async () => {
    const f = fixture()
    await f.runtime.initialize({ freshInstall: true })
    expect(f.config.engineExposure.fourth.externalEnabled).toBe(false)
    f.config.apiServerEnabled = true
    await expect(f.runtime.invoke(request(), api)).rejects.toMatchObject({
      code: 'EXTERNAL_ACCESS_DISABLED',
      dispatched: false,
    })
    expect(f.writes()).toBe(0)
  })
  it('runs an unknown fourth adapter through the same operations and exposes no native state', async () => {
    const f = fixture()
    const receipt = await f.runtime.invoke(request(), api)
    expect(receipt.submission).toBe('not_attempted')
    const final = await f.runtime.wait(receipt.runId, api)
    expect(final).toMatchObject({
      phase: 'settled',
      outcome: 'completed',
      submission: 'accepted',
      result: { content: 'Verified final' },
    })
    expect(final.conversationRef).toMatch(/^conversation-/)
    expect(final).not.toHaveProperty('nativeRef')
    expect(JSON.stringify(f.data)).not.toContain('Exact material')
    expect(JSON.stringify(f.data)).not.toContain('Verified final')
    expect(f.writes()).toBe(1)
  })

  it('returns the same protected run for duplicate envelopes without another native call', async () => {
    const f = fixture()
    const epoch = await f.runtime.installation()
    const args = { runId: 'stable-gateway-id', installationId: epoch }
    const [left, right] = await Promise.all([
      f.runtime.invoke(request(), api, args),
      f.runtime.invoke(request(), api, args),
    ])
    expect(left.runId).toBe(right.runId)
    await f.runtime.wait(left.runId, api)
    expect(f.writes()).toBe(1)
    await expect(f.runtime.invoke(request('changed input'), api, args)).rejects.toMatchObject({
      code: 'RUN_CONFLICT',
    })
  })

  it('checks actual native head before append instead of silently starting again', async () => {
    const f = fixture()
    const first = await f.runtime.invoke(request(), api)
    const final = await f.runtime.wait(first.runId, api)
    f.setHead('changed-on-website')
    const next = await f.runtime.invoke(
      {
        ...request('Follow up'),
        operation: Op.Append,
        conversation: { ref: final.conversationRef, expectedRevision: final.conversationRevision },
      },
      api,
    )
    expect(await f.runtime.wait(next.runId, api)).toMatchObject({
      outcome: 'failed',
      submission: 'not_attempted',
      error: { code: 'BINDING_CHANGED' },
    })
    expect(f.writes()).toBe(1)
  })

  it('does not promote a disconnected native stream or replay it', async () => {
    const f = fixture({ failure: true })
    const receipt = await f.runtime.invoke(request(), api)
    expect(await f.runtime.wait(receipt.runId, api)).toMatchObject({
      outcome: 'unknown',
      submission: 'possibly_submitted',
    })
    await expect(f.runtime.invoke(request('another request'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    expect(f.writes()).toBe(1)
  })

  it('lets an authorized owner stop an existing run after external access closes, with one cancel', async () => {
    const f = fixture({ paused: true })
    const receipt = await f.runtime.invoke(request(), api)
    await f.runtime.wait(receipt.runId, api, { accepted: true })
    await f.runtime.setExposure('fourth', { externalEnabled: false }, internal)
    await expect(f.runtime.invoke(request('blocked'), api)).rejects.toMatchObject({
      code: 'EXTERNAL_ACCESS_DISABLED',
    })
    const waiting = f.runtime.active(receipt.runId).execution
    await Promise.all([f.runtime.cancel(receipt.runId, api), f.runtime.cancel(receipt.runId, api)])
    f.finish()
    await waiting
    expect(f.cancels()).toBe(1)
    expect(await f.runtime.read(receipt.runId, api)).toMatchObject({ outcome: 'stopped' })
    expect(await f.runtime.read(receipt.runId, api)).not.toHaveProperty('result')
  })

  it('shares external grants with MCP and keeps unrelated callers out of the run', async () => {
    const f = fixture()
    const run = await f.runtime.invoke(request(), { kind: 'mcp', principal: 'gateway-api' })
    await f.runtime.wait(run.runId, api)
    expect(await f.runtime.read(run.runId, api)).toMatchObject({ outcome: 'completed' })
    await expect(
      f.runtime.read(run.runId, { kind: 'extension', principal: 'content:1' }),
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_EXPOSED' })
    await expect(
      f.runtime.setExposure(
        'fourth',
        { externalEnabled: true },
        { kind: 'extension', principal: 'content-document' },
      ),
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_EXPOSED' })
  })

  it('preserves a newer completed append when recovering an older run', async () => {
    const f = fixture()
    f.adapter.recover = async () => ({
      outcome: 'completed',
      finalOutput: { format: 'markdown', content: 'Recovered first answer' },
    })
    const first = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    const append = (previous) => ({
      ...request('Follow up'),
      operation: Op.Append,
      conversation: {
        ref: previous.conversationRef,
        expectedRevision: previous.conversationRevision,
      },
    })
    const second = await f.runtime.wait((await f.runtime.invoke(append(first), api)).runId, api)
    await f.runtime.recover(first.runId, api)
    expect(await f.store.binding(second.conversationRef)).toMatchObject({
      revision: second.conversationRevision,
      nativeRef: { head: 'head-2' },
    })
    const third = await f.runtime.wait((await f.runtime.invoke(append(second), api)).runId, api)
    expect(third).toMatchObject({ outcome: 'completed', conversationRevision: 3 })
    expect(f.writes()).toBe(3)
  })

  it('preserves a newer active append and its revision during older-run recovery', async () => {
    const f = fixture()
    f.adapter.recover = async () => ({
      outcome: 'completed',
      finalOutput: { format: 'markdown', content: 'Recovered first answer' },
    })
    const first = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    let release
    f.adapter.append = async (value, context) => {
      await new Promise((resolve) => {
        release = resolve
      })
      return f.adapter.generate(value, context)
    }
    const second = await f.runtime.invoke(
      {
        ...request('Follow up'),
        operation: Op.Append,
        conversation: { ref: first.conversationRef, expectedRevision: first.conversationRevision },
      },
      api,
    )
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await f.runtime.recover(first.runId, api)
    expect(await f.store.binding(first.conversationRef)).toMatchObject({
      pendingRunId: second.runId,
      revision: 1,
    })
    release()
    expect(await f.runtime.wait(second.runId, api)).toMatchObject({
      outcome: 'completed',
      conversationRevision: 2,
    })
  })

  it('retires the recovered run own binding so an unverified head cannot be appended', async () => {
    const f = fixture()
    f.adapter.recover = async () => ({
      outcome: 'completed',
      finalOutput: { format: 'markdown', content: 'Recovered answer' },
    })
    const first = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    const recovered = await f.runtime.recover(first.runId, api)
    expect(recovered.conversationRef).toBeNull()
    expect(await f.store.binding(first.conversationRef)).toBeNull()
  })

  it('lets the authenticated owner release a settled unknown run without replaying it', async () => {
    const f = fixture({ failure: true })
    const failed = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    expect(failed).toMatchObject({ outcome: 'unknown', phase: 'settled' })
    await expect(f.runtime.invoke(request('blocked'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    const released = await f.runtime.release(failed.runId, api)
    expect(released).toMatchObject({ runId: failed.runId, outcome: 'unknown' })
    expect(await f.store.get(failed.runId)).toMatchObject({
      resolved: true,
      disposition: { kind: 'caller-released' },
    })
    const next = await f.runtime.invoke(request('next'), api)
    expect(next.runId).not.toBe(failed.runId)
  })

  it('does not cache a failed recovery attempt for 60 seconds', async () => {
    const f = fixture()
    let calls = 0
    f.adapter.recover = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('temporary network error')
      return {
        outcome: 'completed',
        finalOutput: { format: 'markdown', content: 'Recovered on retry' },
      }
    })
    const first = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    await expect(f.runtime.recover(first.runId, api)).rejects.toThrow('temporary network error')
    const recovered = await f.runtime.recover(first.runId, api)
    expect(recovered.result.content).toBe('Recovered on retry')
    expect(calls).toBe(2)
  })

  it('invokes adapter.releaseRun before releasing a settled unknown run and preserves protection if still busy', async () => {
    const f = fixture({ failure: true })
    let nativeBusy = true
    f.adapter.releaseRun = vi.fn(async () => {
      if (nativeBusy) throw new EngineError('ENGINE_BUSY', 'Turn is still streaming')
    })
    const failed = await f.runtime.wait((await f.runtime.invoke(request(), api)).runId, api)
    await expect(f.runtime.release(failed.runId, api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    expect(await f.store.get(failed.runId)).toMatchObject({ resolved: false })
    nativeBusy = false
    const released = await f.runtime.release(failed.runId, api)
    expect(released).toMatchObject({ runId: failed.runId, outcome: 'unknown' })
    expect(await f.store.get(failed.runId)).toMatchObject({ resolved: true })
    expect(f.adapter.releaseRun).toHaveBeenCalledTimes(2)
  })

  it('retires unresolved protections, leases, and bindings when rebindAccount reports accountChanged', async () => {
    const f = fixture()
    const completed = await f.runtime.wait(
      (
        await f.runtime.invoke(request('turn-1'), api)
      ).runId,
      api,
    )
    expect(await f.store.binding(completed.conversationRef)).not.toBeNull()
    await f.store.claim({
      runId: 'stale-hold',
      fingerprint: 'stale-fp',
      engineId: 'fourth',
      modelId: 'chosen-model',
      principal: 'gateway-api',
      operation: Op.Generate,
      capacity: { key: 'engine:fourth', limit: 1 },
    })
    await f.store.update('stale-hold', {
      phase: 'settled',
      submission: 'possibly_submitted',
      outcome: 'unknown',
    })
    f.adapter.rebindAccount = vi.fn(async () => ({
      ok: true,
      rebound: true,
      accountChanged: false,
    }))
    await f.runtime.rebindAccount('fourth', internal)
    expect(await f.store.get('stale-hold')).toMatchObject({ resolved: false })
    expect(await f.store.binding(completed.conversationRef)).not.toBeNull()

    f.adapter.rebindAccount = vi.fn(async () => ({
      ok: true,
      rebound: true,
      accountChanged: true,
    }))
    await f.runtime.rebindAccount('fourth', internal)
    expect(await f.store.get('stale-hold')).toMatchObject({
      resolved: true,
      disposition: { kind: 'account-rebound-outcome-unconfirmed' },
    })
    expect((await f.store.snapshot()).leases).toEqual({})
    expect(await f.store.binding(completed.conversationRef)).toBeNull()
  })

  it('persists ENGINE_EXPOSURE_VERSION (2) when toggling external access via setExposure', async () => {
    const f = fixture()
    await f.runtime.setExposure('fourth', { externalEnabled: false }, internal)
    expect(f.config.engineExposureVersion).toBe(2)
    expect(f.config.engineExposure.fourth).toEqual({ externalEnabled: false })
  })

  it('auto-recovers a settled unresolved run before refusing with ENGINE_BUSY (P0-3)', async () => {
    const f = fixture()
    let failFirst = true
    const origGenerate = f.adapter.generate
    f.adapter.generate = async (value, context) => {
      if (failFirst) {
        failFirst = false
        await context.report({
          type: 'accepted',
          evidence: { kind: 'exact-response' },
          nativeRef: { conversationId: 'conv-1', head: 'turn-1' },
        })
        throw new Error('lost native stream after acceptance')
      }
      return origGenerate(value, context)
    }
    f.adapter.recover = vi.fn(async () => ({
      outcome: 'completed',
      finalOutput: { format: 'markdown', content: 'Auto-recovered prior run' },
    }))

    const firstReceipt = await f.runtime.invoke(request('first-turn'), api)
    const firstSettled = await f.runtime.wait(firstReceipt.runId, api)
    expect(firstSettled.outcome).toBe('unknown')
    expect((await f.store.get(firstReceipt.runId)).resolved).toBe(false)

    // Next invoke hits ENGINE_BUSY on first claim, auto-recovers the settled blocking run,
    // releases its capacity slot, and admits the new request cleanly.
    const secondReceipt = await f.runtime.invoke(request('second-turn'), api)
    const secondDone = await f.runtime.wait(secondReceipt.runId, api)

    expect(f.adapter.recover).toHaveBeenCalledTimes(1)
    expect((await f.store.get(firstReceipt.runId)).resolved).toBe(true)
    expect((await f.store.get(firstReceipt.runId)).outcome).toBe('completed')
    expect(secondDone).toMatchObject({
      outcome: 'completed',
      result: { content: 'Verified final' },
    })
  })

  it('still fails closed with ENGINE_BUSY when auto-recovery cannot confirm completion', async () => {
    const f = fixture()
    f.adapter.generate = async (_value, context) => {
      await context.report({
        type: 'accepted',
        evidence: { kind: 'exact-response' },
        nativeRef: { conversationId: 'conv-2', head: 'turn-2' },
      })
      throw new Error('lost native stream after acceptance')
    }
    f.adapter.recover = vi.fn(async () => ({ outcome: 'unknown' }))

    const firstReceipt = await f.runtime.invoke(request('still-unknown'), api)
    await f.runtime.wait(firstReceipt.runId, api)

    await expect(f.runtime.invoke(request('blocked-next'), api)).rejects.toMatchObject({
      code: 'ENGINE_BUSY',
    })
    expect(f.adapter.recover).toHaveBeenCalledTimes(1)
    expect((await f.store.get(firstReceipt.runId)).resolved).toBe(false)
  })

  it('denies runtime.list and runtime.models to non-admin content callers while allowing admin extension pages', async () => {
    const f = fixture()
    const contentCaller = { kind: 'extension', principal: 'content:5:0', admin: false }

    await expect(f.runtime.list(contentCaller)).rejects.toMatchObject({
      code: 'OPERATION_NOT_EXPOSED',
    })
    await expect(f.runtime.models('fourth', contentCaller)).rejects.toMatchObject({
      code: 'OPERATION_NOT_EXPOSED',
    })
    expect(await f.runtime.list(internal)).toHaveLength(1)
    expect((await f.runtime.models('fourth', internal)).items).toEqual([{ id: 'chosen-model' }])
  })

  it('re-verifies stale Grok bindings against live remote history after web continuation and rejects non-admin legacy controls', async () => {
    let remoteHead = 'resp-1'
    let writes = 0
    const data = {}
    const config = {
      apiServerEnabled: true,
      grokWebEnabled: true,
      grokWebSignedIn: true,
      grokWebAccountModels: ['grok-chat-fast'],
    }
    const grokDefinition = {
      id: 'grokweb',
      label: 'Grok Web',
      enabledKey: 'grokWebEnabled',
      defaultEnabled: false,
      operations: {
        [Op.Generate]: { implemented: true },
        [Op.Append]: { implemented: true },
        [Op.ReadConversation]: { implemented: true },
        [Op.ListConversations]: { implemented: true },
      },
      execution: { concurrencyScope: 'engine', maxConcurrent: 1 },
      extensionOperations: [],
    }
    const grokAdapter = {
      describe: () => grokDefinition,
      resolveModel: () => 'grok-chat-fast',
      listModels: async () => ({ items: [{ id: 'grok-chat-fast' }], source: 'account-probe' }),
      fromLegacyControl: (payload) => ({
        request: {
          contractVersion: 1,
          engineId: 'grokweb',
          operation: Op.Generate,
          modelId: payload.model || 'grok-chat-fast',
          input: { prompt: payload.query || '' },
        },
        session: { modelName: `grokweb/${payload.model || 'grok-chat-fast'}` },
      }),
      referenceFromHistory: (detail, modelId) => ({
        session: {
          conversationId: detail.conversationId,
          previousResponseID: detail.previousResponseID,
          modelName: `grokweb/${modelId || 'grok-chat-fast'}`,
        },
        head: detail.previousResponseID,
      }),
      readConversation: vi.fn(async ({ conversationId }) => ({
        conversationId,
        previousResponseID: remoteHead,
      })),
      listConversations: vi.fn(async () => ({ items: [] })),
      prepare: async (req, context) => {
        if (req.operation === Op.Append && context.nativeRef.head !== remoteHead) {
          throw new EngineError('BINDING_CHANGED', 'Remote head changed before append')
        }
      },
      generate: async (_req, context) => {
        writes += 1
        const nextHead = `resp-${writes === 1 ? '1' : writes + 1}`
        remoteHead = nextHead
        const nativeRef = {
          session: {
            conversationId: 'grok-conv-1',
            messageId: context.runId,
            previousResponseID: nextHead,
          },
          head: nextHead,
        }
        await context.report({
          type: 'accepted',
          evidence: { kind: 'grok-sse' },
          nativeRef,
        })
        return {
          outcome: 'completed',
          submission: 'accepted',
          finalOutput: { format: 'markdown', content: `Reply ${writes}` },
          nativeRef,
        }
      },
    }
    grokAdapter.append = grokAdapter.generate

    let serial = 0
    const runtime = createEngineRuntime({
      adapters: [grokAdapter],
      store: createEngineStore({
        storage: {
          get: async (key) => structuredClone({ [key]: data[key] }),
          set: async (value) => Object.assign(data, structuredClone(value)),
        },
        uuid: () => `grok-id-${++serial}`,
      }),
      uuid: () => `grok-id-${++serial}`,
      getConfig: async () => structuredClone(config),
      setConfig: async (patch) => Object.assign(config, structuredClone(patch)),
    })
    const legacyControls = createLegacyEngineControls({
      service: runtime,
      adapters: [grokAdapter],
      getConfig: async () => structuredClone(config),
    })

    // Non-admin content caller is rejected at legacy-controls layer too
    const contentCaller = { kind: 'extension', principal: 'content:9:0', admin: false }
    await expect(
      legacyControls(
        { type: RuntimeMessage.GrokWebCreateConversation, data: { query: 'hi' } },
        contentCaller,
      ),
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_EXPOSED' })

    // Turn 1: create conversation via gateway -> cached binding has head 'resp-1'
    const first = await legacyControls(
      {
        type: RuntimeMessage.GrokWebCreateConversation,
        data: { query: 'Turn 1', model: 'grok-chat-fast' },
      },
      api,
    )
    expect(first).toMatchObject({
      conversationId: 'grok-conv-1',
      previousResponseID: 'resp-1',
      answer: 'Reply 1',
    })

    // User continues externally on grok.com -> remote head advances to 'resp-2'
    remoteHead = 'resp-2'

    // Turn 2: caller fetches live GET -> passes previousResponseID: 'resp-2'.
    // Must refresh binding from live remote history instead of deadlocking with BINDING_CHANGED.
    const second = await legacyControls(
      {
        type: RuntimeMessage.GrokWebSendConversationMessage,
        data: {
          conversationId: 'grok-conv-1',
          query: 'Turn 2 after web continuation',
          previousResponseID: 'resp-2',
        },
      },
      api,
    )
    expect(grokAdapter.readConversation).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'grok-conv-1', forceRefresh: true }),
      expect.anything(),
    )
    expect(second).toMatchObject({
      conversationId: 'grok-conv-1',
      previousResponseID: 'resp-3',
      answer: 'Reply 2',
    })

    // Turn 3: next append uses the newest matching binding ('resp-3') without hitting stale 'resp-1'
    const readCountBeforeTurn3 = grokAdapter.readConversation.mock.calls.length
    const third = await legacyControls(
      {
        type: RuntimeMessage.GrokWebSendConversationMessage,
        data: {
          conversationId: 'grok-conv-1',
          query: 'Turn 3',
          previousResponseID: 'resp-3',
        },
      },
      api,
    )
    expect(grokAdapter.readConversation.mock.calls.length).toBe(readCountBeforeTurn3)
    expect(third).toMatchObject({
      conversationId: 'grok-conv-1',
      previousResponseID: 'resp-4',
      answer: 'Reply 3',
    })

    // Bogus previousResponseID that disagrees with live remote head still fails with BINDING_CHANGED & dispatched: false
    const writesBeforeMismatch = writes
    await expect(
      legacyControls(
        {
          type: RuntimeMessage.GrokWebSendConversationMessage,
          data: {
            conversationId: 'grok-conv-1',
            query: 'Wrong head',
            previousResponseID: 'resp-bogus',
          },
        },
        api,
      ),
    ).rejects.toMatchObject({
      code: 'BINDING_CHANGED',
      dispatched: false,
      submission: 'not_attempted',
    })
    expect(writes).toBe(writesBeforeMismatch)
  })
})
