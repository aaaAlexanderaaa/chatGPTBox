import { createProviderBridgeFixture } from './helpers/engine-provider-fixture.mjs'
/* eslint-env node */
import { describe, expect, it, vi } from 'vitest'
import { createGatewayCompletionHandlers } from '../scripts/lib/gateway-completions.mjs'
import { GEMINI_WEB_MODEL, GEMINI_WEB_SELECTION } from '../src/config/gemini-web.mjs'

const response = () => ({ writeHead: vi.fn(), end: vi.fn(), setHeader: vi.fn(), on: vi.fn() })

function completionHandler() {
  const pendingRequests = new Map()
  const send = vi.fn((request) => {
    const pending = pendingRequests.get(request.id)
    pending.onChunk('<p>Verified final answer</p>')
    pending.resolve()
  })
  const beginWriteOperation = vi.fn(() => ({ kind: 'new', record: { operationId: 'operation' } }))
  const { handleChatCompletions } = createGatewayCompletionHandlers({
    bridge: {
      pendingRequests,
      getRequestTimeoutMs: () => 60000,
      isBridgeConnected: () => true,
      getBridgeType: () => 'websocket',
      sendToBridge: send,
      sendControlRequestToBridge: vi.fn(),
    },
    writeOps: {
      beginWriteOperation,
      respondForExistingOperation: () => false,
      markOperationAmbiguous: vi.fn(),
      makeAmbiguousDispatchError: vi.fn(),
      finishCompletionFailure: vi.fn(),
    },
    operationLedger: { complete: vi.fn() },
    stats: { totalRequests: 0, totalErrors: 0 },
    log() {},
    readBody: async (req) => JSON.stringify(req.body),
    defaultModel: 'gpt-6-thinking',
    defaultThinkingEffort: 'extended',
  })
  return {
    handler: (body, res) => handleChatCompletions({ headers: {}, body }, res),
    context: { beginWriteOperation },
    send,
  }
}

describe('Gemini gateway boundary', () => {
  it.each([GEMINI_WEB_MODEL, GEMINI_WEB_SELECTION])(
    'forwards only the explicit Gemini selector %s',
    async (model) => {
      const f = completionHandler(),
        res = response()
      await f.handler(
        {
          model,
          reasoning_effort: 'high',
          messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
        },
        res,
      )
      expect(f.send).toHaveBeenCalledTimes(1)
      expect(f.send).toHaveBeenCalledWith(
        expect.objectContaining({ model, thinkingEffort: 'high', images: [] }),
      )
      expect(JSON.parse(res.end.mock.calls.at(-1)[0]).choices[0].message.content).toBe(
        'Verified final answer',
      )

      const safeRes = response()
      await f.handler(
        {
          model,
          reasoning_effort: 'high',
          output_format: 'safe-html',
          messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
        },
        safeRes,
      )
      expect(JSON.parse(safeRes.end.mock.calls.at(-1)[0]).choices[0].message.content).toBe(
        '<p>Verified final answer</p>',
      )
    },
  )

  it.each([
    { thinking_effort: 'extended' },
    { reasoning_effort: 'invalid' },
    { project_id: 'project' },
    {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
          ],
        },
      ],
    },
  ])('rejects unsupported Gemini input before admission: %j', async (override) => {
    const f = completionHandler(),
      res = response()
    await f.handler(
      {
        model: GEMINI_WEB_MODEL,
        messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
        ...override,
      },
      res,
    )
    expect(res.writeHead).toHaveBeenLastCalledWith(400, expect.anything())
    expect(f.context.beginWriteOperation).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })

  it.each([{ model: 'gemini-custom', reasoning_effort: 'medium' }, { reasoning_effort: 'low' }])(
    'accepts flexible Gemini model selectors and low/medium/high effort: %j',
    async (override) => {
      const f = completionHandler(),
        res = response()
      await f.handler(
        {
          model: GEMINI_WEB_MODEL,
          messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
          ...override,
        },
        res,
      )
      expect(res.writeHead).toHaveBeenLastCalledWith(200, expect.anything())
      expect(f.send).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps omitted effort native and leaves standard ChatGPT effort validation intact', async () => {
    const f = completionHandler(),
      res = response()
    await f.handler(
      {
        model: GEMINI_WEB_MODEL,
        messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
      },
      res,
    )
    expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ thinkingEffort: '' }))
    f.send.mockClear()
    await f.handler(
      {
        model: 'gpt-6-thinking',
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'Explain a reversible migration.' }],
      },
      res,
    )
    expect(res.writeHead).toHaveBeenLastCalledWith(400, expect.anything())
    expect(f.send).not.toHaveBeenCalled()
  })

  it('publishes one verified Gemini final snapshot through the common runtime', async () => {
    const f = await createProviderBridgeFixture({ model: GEMINI_WEB_MODEL, engineId: 'geminiweb' })
    expect(f.session.modelName).toBe(GEMINI_WEB_SELECTION)
    expect(f.session.chatgptWebModelSlugOverride).toBeUndefined()
    f.receive({ answer: '<p>Partial</p>' })
    expect(f.wire).toHaveLength(0)
    f.receive({ done: true, outcome: 'completed', finalContent: '<p>Complete</p>' })
    await f.done
    expect(f.wire).toEqual([
      expect.objectContaining({ type: 'done', answer: '<p>Complete</p>', format: 'safe-html' }),
    ])
  })
  it.each(['stopped', 'incomplete', 'failed'])(
    'does not turn %s into a successful API completion',
    async (outcome) => {
      const f = await createProviderBridgeFixture({
        model: GEMINI_WEB_MODEL,
        engineId: 'geminiweb',
      })
      f.receive({ answer: '<p>Partial</p>', done: true, outcome })
      await f.done
      expect(f.wire).toEqual([expect.objectContaining({ type: 'error' })])
    },
  )

  it('requires a fresh config-only Gemini model reply even when ChatGPT/Grok lists are cached', async () => {
    let enabled = true
    const send = vi.fn(async (_action, command) =>
      command.method === 'engines.list'
        ? [{ id: 'geminiweb', route: 'gemini-web', enabled }]
        : { items: [{ id: GEMINI_WEB_MODEL }], source: 'page-check', availability: 'unknown' },
    )
    const { handleModels } = createGatewayCompletionHandlers({
      bridge: {
        pendingRequests: new Map(),
        sendControlRequestToBridge: send,
      },
      writeOps: {},
      operationLedger: {},
      stats: { totalRequests: 0, totalErrors: 0 },
      log() {},
    })
    const first = response()
    await handleModels(first)
    expect(JSON.parse(first.end.mock.calls[0][0]).data).toContainEqual(
      expect.objectContaining({ id: GEMINI_WEB_MODEL, owned_by: 'gemini-web' }),
    )
    enabled = false
    const second = response()
    await handleModels(second)
    expect(
      JSON.parse(second.end.mock.calls[0][0]).data.some((item) => item.id === GEMINI_WEB_MODEL),
    ).toBe(false)
    expect(send.mock.calls.filter(([, command]) => command.method === 'engines.list')).toHaveLength(
      2,
    )
  })
})
