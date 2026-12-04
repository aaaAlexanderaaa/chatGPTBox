/* eslint-env node */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { WebSocket } from 'ws'
import { createEngineRuntime } from '../src/engines/runtime.mjs'
import { createEngineStore } from '../src/engines/store.mjs'
import {
  ENGINE_BRIDGE_PROTOCOL,
  EngineOperation as Op,
  serializeEngineError,
} from '../src/engines/contract.mjs'
import { createEngineGateway } from '../scripts/lib/engine-gateway.mjs'

let child,
  bridge,
  base,
  directory,
  runtime,
  config,
  writes = 0
const apiHeaders = { Authorization: 'Bearer engine-api-test', 'Content-Type': 'application/json' }
const epoch = 'controlled-installation'
let releaseReceipt
const invoke = (prompt = 'Controlled question') => ({
  contractVersion: 1,
  operation: Op.Generate,
  input: { prompt },
})
async function respond(frame) {
  const command = frame.command
  const caller = { kind: command.role, principal: `gateway-${command.role}` }
  try {
    const payload = command.payload || {}
    const value = await {
      'engines.list': () => runtime.list(caller),
      'engines.models': () => runtime.models(payload.engineId, caller),
      'engines.invoke': () => runtime.invoke(payload, caller, command),
      'runs.read': () => runtime.read(payload.runId, caller),
      'runs.recover': () => runtime.recover(payload.runId, caller),
      'runs.cancel': () => runtime.cancel(payload.runId, caller),
      'runs.release': () => runtime.release(payload.runId, caller),
    }[command.method]()
    if (command.method === 'engines.invoke' && payload.input.prompt === 'Hold the durable receipt')
      await new Promise((resolve) => {
        releaseReceipt = resolve
      })
    return { type: 'control_response', id: frame.id, data: value }
  } catch (error) {
    return {
      type: 'control_error',
      id: frame.id,
      error: error.message,
      engineError: serializeEngineError(error),
    }
  }
}
async function handshake() {
  bridge.send(
    JSON.stringify({
      type: 'bridge_config',
      engineProtocol: ENGINE_BRIDGE_PROTOCOL,
      installationId: epoch,
    }),
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
}
beforeAll(async () => {
  const storage = {}
  config = { apiServerEnabled: true }
  const adapters = ['chatgptweb', 'grokweb', 'geminiweb', 'fourth'].map((id) => {
    config[`${id}Enabled`] = true
    const adapter = {
      describe: () => ({
        id,
        label: id,
        enabledKey: `${id}Enabled`,
        defaultEnabled: false,
        operations: { [Op.Generate]: { implemented: true } },
        execution: { concurrencyScope: 'engine' },
      }),
      resolveModel: () => 'configured-default',
      listModels: async () => ({
        items: [{ id: `${id}/configured-default` }],
        source: 'controlled',
        availability: 'observed',
      }),
      generate: async (request, context) => {
        writes++
        await context.report({ type: 'accepted', evidence: { kind: 'controlled-native-response' } })
        if (request.input.prompt === 'Return safe-html fixture') {
          return {
            outcome: 'completed',
            submission: 'accepted',
            finalOutput: {
              version: 1,
              format: 'safe-html',
              content:
                id === 'geminiweb'
                  ? '<p>Gemini <strong>table</strong></p><table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>'
                  : '<div class="chatgptbox-genui"><h3 class="chatgptbox-genui-title">Card</h3><div class="chatgptbox-genui-text">Body</div></div>',
            },
          }
        }
        return {
          outcome: 'completed',
          submission: 'accepted',
          finalOutput: { version: 1, format: 'markdown', content: 'Verified controlled final' },
        }
      },
    }
    return adapter
  })
  runtime = createEngineRuntime({
    adapters,
    store: createEngineStore({
      storage: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (patch) => Object.assign(storage, structuredClone(patch)),
      },
      uuid: () => epoch,
    }),
    getConfig: async () => structuredClone(config),
    setConfig: async (patch) => Object.assign(config, patch),
  })
  const probe = http.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-engines-'))
  child = spawn(process.execPath, [
    'scripts/api-server.mjs',
    '--port',
    String(port),
    '--data-dir',
    directory,
    '--api-token',
    'engine-api-test',
    '--bridge-token',
    'engine-bridge-test',
  ])
  await new Promise((resolve, reject) => {
    let output = ''
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) resolve()
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`Gateway exited ${code}: ${output}`)))
  })
  base = `http://127.0.0.1:${port}`
  bridge = new WebSocket(`${base.replace('http:', 'ws:')}/bridge?token=engine-bridge-test`, {
    headers: { Origin: 'chrome-extension://engine-controlled' },
  })
  await once(bridge, 'open')
  const socket = bridge
  const genuiHtml =
    '<div class="chatgptbox-genui"><h3 class="chatgptbox-genui-title">Card</h3><div class="chatgptbox-genui-text">Body</div></div>'
  bridge.on('message', async (raw) => {
    const frame = JSON.parse(String(raw))
    if (frame.type === 'request') {
      const answer = frame.command?.payload?.model?.startsWith('gemini-')
        ? '<p>Gemini <strong>completion</strong></p>'
        : genuiHtml
      if (socket.readyState === 1) {
        socket.send(
          JSON.stringify({
            type: 'done',
            id: frame.id,
            answer,
            format: 'safe-html',
          }),
        )
      }
      return
    }
    if (frame.type !== 'control_request') return
    if (frame.command?.method === 'compat.control') {
      const type = frame.command.payload?.type
      const snapshot = {
        conversationId: 'conv-genui',
        pending: false,
        message: { text: genuiHtml, rendering: { format: 'html', status: 'rendered' } },
        messages: [
          { role: 'user', text: 'Question' },
          {
            role: 'assistant',
            text: genuiHtml,
            rendering: { format: 'html', status: 'rendered' },
          },
        ],
      }
      const data =
        type === 'CHATGPT_WEB_REFRESH_CONVERSATION'
          ? {
              conversationId: 'conv-genui',
              pending: false,
              text: genuiHtml,
              conversation: snapshot,
            }
          : snapshot
      if (socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'control_response', id: frame.id, data }))
      }
      return
    }
    const reply = await respond(frame)
    if (socket.readyState === 1) socket.send(JSON.stringify(reply))
  })
})
afterAll(async () => {
  bridge?.terminate()
  if (child?.exitCode === null) {
    const exit = once(child, 'exit')
    child.kill()
    await exit
  }
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
})

describe('versioned gateway → bridge → common runtime', () => {
  it('refuses an incompatible bridge before any provider call', async () => {
    const response = await fetch(`${base}/engines/fourth/runs`, {
      method: 'POST',
      headers: { ...apiHeaders, 'Idempotency-Key': 'before-handshake' },
      body: JSON.stringify(invoke()),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { submission: 'not_attempted' } })
    expect(writes).toBe(0)
    await handshake()
  })
  it('projects all three engines and a fourth adapter without another gateway branch', async () => {
    for (const engineId of ['chatgptweb', 'grokweb', 'geminiweb', 'fourth']) {
      const response = await fetch(`${base}/engines/${engineId}/runs`, {
        method: 'POST',
        headers: { ...apiHeaders, 'Idempotency-Key': `native-${engineId}` },
        body: JSON.stringify(invoke()),
      })
      expect(response.status).toBe(202)
      const receipt = await response.json()
      const lookup = await fetch(`${base}/operations/${encodeURIComponent(`native-${engineId}`)}`, {
        headers: apiHeaders,
      })
      expect(lookup.status).toBe(200)
      expect(await lookup.json()).toMatchObject({
        operationId: receipt.runId,
        result: { runId: receipt.runId },
      })
      await vi.waitFor(async () => {
        const run = await (
          await fetch(`${base}/runs/${receipt.runId}`, { headers: apiHeaders })
        ).json()
        expect(run).toMatchObject({
          engineId,
          phase: 'settled',
          outcome: 'completed',
          result: { content: 'Verified controlled final' },
        })
      })
      const replay = await fetch(`${base}/engines/${engineId}/runs`, {
        method: 'POST',
        headers: { ...apiHeaders, 'Idempotency-Key': `native-${engineId}` },
        body: JSON.stringify(invoke()),
      })
      expect((await replay.json()).runId).toBe(receipt.runId)
    }
    expect(writes).toBe(4)
  })
  it('shares the API credential, engine grants and existing runs with MCP', async () => {
    const mcp = createEngineGateway({ baseUrl: base, token: 'engine-api-test' })
    expect(fs.existsSync(path.join(directory, 'gateway-mcp-token'))).toBe(false)
    expect((await mcp.engines()).map((engine) => engine.id)).toEqual([
      'chatgptweb',
      'grokweb',
      'geminiweb',
      'fourth',
    ])
    expect((await mcp.engines())[0].effectiveOperations).toEqual([Op.Generate])
    await runtime.setExposure(
      'fourth',
      { externalEnabled: false },
      { kind: 'extension', principal: 'settings', admin: true },
    )
    await expect(mcp.start('fourth', { prompt: 'Denied question' })).rejects.toMatchObject({
      code: 'EXTERNAL_ACCESS_DISABLED',
      submission: 'not_attempted',
    })
    await runtime.setExposure(
      'fourth',
      { externalEnabled: true },
      { kind: 'extension', principal: 'settings', admin: true },
    )
    const ack = await mcp.start('fourth', { prompt: 'Explicitly authorized question' })
    await vi.waitFor(async () =>
      expect(await mcp.read(ack.runId)).toMatchObject({ outcome: 'completed' }),
    )
    const shared = await fetch(`${base}/runs/${ack.runId}`, { headers: apiHeaders })
    expect(shared.status).toBe(200)
    expect(await shared.json()).toMatchObject({ runId: ack.runId, outcome: 'completed' })
    const forged = await fetch(`${base}/engines/fourth/runs`, {
      method: 'POST',
      headers: { ...apiHeaders, 'Idempotency-Key': 'forged-role' },
      body: JSON.stringify({ ...invoke(), role: 'extension' }),
    })
    expect(forged.status).toBe(400)
    expect(writes).toBe(5)
  })
  it('returns 202 only after the registered run receipt reaches the gateway', async () => {
    let acknowledged = false
    const response = fetch(`${base}/engines/fourth/runs`, {
      method: 'POST',
      headers: { ...apiHeaders, 'Idempotency-Key': 'durable-receipt' },
      body: JSON.stringify(invoke('Hold the durable receipt')),
    }).then((value) => {
      acknowledged = true
      return value
    })
    await vi.waitFor(() => expect(releaseReceipt).toBeTypeOf('function'))
    const ledger = JSON.parse(
      fs.readFileSync(path.join(directory, 'gateway-operations.json'), 'utf8'),
    )
    const protectedRun = ledger.operations.find((item) => item.key === 'durable-receipt')
    expect(protectedRun.installationId).toBe(epoch)
    expect(
      await runtime.read(protectedRun.operationId, { kind: 'api', principal: 'gateway-api' }),
    ).toMatchObject({ runId: protectedRun.operationId })
    expect(acknowledged).toBe(false)
    releaseReceipt()
    expect((await response).status).toBe(202)
  })
  it('accepts /engines/:id/runs without Idempotency-Key and exposes POST /runs/:runId/release', async () => {
    const started = await fetch(`${base}/engines/fourth/runs`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify(invoke('No idempotency header')),
    })
    expect(started.status).toBe(202)
    const operationHeader = started.headers.get('x-operation-id')
    expect(operationHeader).toBeTruthy()
    const receipt = await started.json()
    const opLookup = await fetch(`${base}/operations/${encodeURIComponent(operationHeader)}`, {
      headers: apiHeaders,
    })
    expect(opLookup.status).toBe(200)
    expect(await opLookup.json()).toMatchObject({
      operationId: receipt.runId,
      result: { runId: receipt.runId },
    })
    const diskLedger = JSON.parse(
      fs.readFileSync(path.join(directory, 'gateway-operations.json'), 'utf8'),
    )
    expect(diskLedger.operations.some((item) => item.key?.startsWith('auto:'))).toBe(false)
    await vi.waitFor(async () => {
      const run = await (
        await fetch(`${base}/runs/${receipt.runId}`, { headers: apiHeaders })
      ).json()
      expect(run.phase).toBe('settled')
    })
    const released = await fetch(`${base}/runs/${receipt.runId}/release`, {
      method: 'POST',
      headers: apiHeaders,
    })
    expect(released.status).toBe(200)
    expect((await released.json()).runId).toBe(receipt.runId)
  })

  it('defaults API outputs to markdown and returns safe-html only when requested explicitly', async () => {
    const started = await fetch(`${base}/engines/geminiweb/runs`, {
      method: 'POST',
      headers: { ...apiHeaders, 'Idempotency-Key': 'safe-html-projection' },
      body: JSON.stringify(invoke('Return safe-html fixture')),
    })
    expect(started.status).toBe(202)
    const { runId } = await started.json()
    await vi.waitFor(async () => {
      const run = await (await fetch(`${base}/runs/${runId}`, { headers: apiHeaders })).json()
      expect(run.phase).toBe('settled')
    })

    const defaultRunRes = await fetch(`${base}/runs/${runId}`, { headers: apiHeaders })
    expect(defaultRunRes.headers.get('x-chatgptbox-output-format')).toBe('markdown')
    const defaultRun = await defaultRunRes.json()
    expect(defaultRun.result).toMatchObject({
      format: 'markdown',
      content: 'Gemini **table**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
    })

    const safeHtmlRunRes = await fetch(`${base}/runs/${runId}?format=safe-html`, {
      headers: apiHeaders,
    })
    expect(safeHtmlRunRes.headers.get('x-chatgptbox-output-format')).toBe('safe-html')
    expect((await safeHtmlRunRes.json()).result).toMatchObject({
      format: 'safe-html',
      content:
        '<p>Gemini <strong>table</strong></p><table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>',
    })

    const completionMd = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({
        model: 'gpt-6-thinking',
        messages: [{ role: 'user', content: 'Card please' }],
        stream: false,
      }),
    })
    expect(completionMd.status).toBe(200)
    expect(completionMd.headers.get('x-chatgptbox-output-format')).toBe('markdown')
    expect((await completionMd.json()).choices[0].message.content).toBe('### Card\n\nBody')

    const completionStreamMd = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({
        model: 'gemini-4-neon-high',
        messages: [{ role: 'user', content: 'Stream please' }],
        stream: true,
      }),
    })
    expect(completionStreamMd.status).toBe(200)
    expect(completionStreamMd.headers.get('x-chatgptbox-output-format')).toBe('markdown')
    const sseText = await completionStreamMd.text()
    expect(sseText).toContain('Gemini **completion**')
    expect(sseText).not.toContain('<p>Gemini')

    const completionHtml = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { ...apiHeaders, 'X-ChatGPTBox-Output-Format': 'safe-html' },
      body: JSON.stringify({
        model: 'gpt-6-thinking',
        messages: [{ role: 'user', content: 'HTML please' }],
        stream: false,
      }),
    })
    expect(completionHtml.status).toBe(200)
    expect(completionHtml.headers.get('x-chatgptbox-output-format')).toBe('safe-html')
    expect((await completionHtml.json()).choices[0].message.content).toContain(
      '<div class="chatgptbox-genui">',
    )

    const invalidCompletion = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({
        model: 'gpt-6-thinking',
        messages: [{ role: 'user', content: 'Bad format' }],
        output_format: 'html',
      }),
    })
    expect(invalidCompletion.status).toBe(400)
    expect((await invalidCompletion.json()).error.dispatched).toBe(false)

    const legacyGetMd = await (
      await fetch(`${base}/chatgpt/conversations/conv-genui`, { headers: apiHeaders })
    ).json()
    expect(legacyGetMd.message.text).toBe('### Card\n\nBody')
    expect(legacyGetMd.messages[1].text).toBe('### Card\n\nBody')

    const legacyGetHtml = await (
      await fetch(`${base}/chatgpt/conversations/conv-genui?format=safe-html`, {
        headers: apiHeaders,
      })
    ).json()
    expect(legacyGetHtml.message.text).toContain('<div class="chatgptbox-genui">')

    const legacyRefreshMd = await (
      await fetch(`${base}/chatgpt/conversations/conv-genui/refresh`, {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({}),
      })
    ).json()
    expect(legacyRefreshMd.text).toBe('### Card\n\nBody')

    const legacyRefreshHtml = await (
      await fetch(`${base}/chatgpt/conversations/conv-genui/refresh`, {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ format: 'safe-html' }),
      })
    ).json()
    expect(legacyRefreshHtml.text).toContain('<div class="chatgptbox-genui">')
  })
})
