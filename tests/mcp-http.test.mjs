/* eslint-env node */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mcpScript = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../scripts/mcp-server.mjs',
)
const servers = []
const children = []

async function freePort() {
  const listener = http.createServer()
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  return port
}

async function requestStatus(port, headers) {
  return new Promise((resolve, reject) => {
    http
      .get({ hostname: '127.0.0.1', port, path: '/mcp', headers }, (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode))
      })
      .on('error', reject)
  })
}

afterAll(async () => {
  for (const child of children) child.kill()
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
})

describe('MCP HTTP conversation flow', () => {
  it('accepts IP Host headers when explicitly bound to all IPv4 interfaces', async () => {
    const mcpPort = await freePort()
    const child = spawn(
      process.execPath,
      [mcpScript, '--host', '0.0.0.0', '--port', String(mcpPort)],
      {
        env: {
          ...process.env,
          CHATGPT_MCP_TOKEN: 'mcp-test-token',
          CHATGPT_GATEWAY_API_TOKEN: 'gateway-test-token',
        },
      },
    )
    children.push(child)
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes(`http://0.0.0.0:${mcpPort}/mcp`)) resolve()
      })
      child.on('error', reject)
      child.on('exit', (code) => reject(new Error(`MCP exited: ${code}`)))
    })

    expect(await requestStatus(mcpPort, { Host: `192.168.1.5:${mcpPort}` })).toBe(401)
    expect(await requestStatus(mcpPort, { Host: `evil.example:${mcpPort}` })).toBe(403)
    expect(
      await requestStatus(mcpPort, {
        Host: `192.168.1.5:${mcpPort}`,
        Origin: 'http://evil.example',
      }),
    ).toBe(403)
  })

  it('authenticates, holds a tool call, and polls only the local run endpoint', async () => {
    let creates = 0
    let statusReads = 0
    let conversationReads = 0
    let holdTurns = false
    let missingLocalTurn = false
    let recoveryReads = 0
    let bridgeFailures = 0
    let refuseStatusReads = false
    let runResultOverride = null
    let lastEngineId = 'chatgptweb'
    const createdBodies = []
    const gateway = http.createServer(async (req, res) => {
      if (req.headers.authorization !== 'Bearer gateway-test-token') {
        res.writeHead(401).end()
        return
      }
      res.setHeader('Content-Type', 'application/json')
      const engineMatch = req.method === 'POST' && /^\/engines\/([^/]+)\/runs$/.exec(req.url)
      if (engineMatch) {
        creates++
        expect(req.headers['idempotency-key']).toBeTruthy()
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const parsedBody = JSON.parse(Buffer.concat(chunks).toString())
        lastEngineId = decodeURIComponent(engineMatch[1])
        createdBodies.push(parsedBody)
        res.writeHead(202).end(JSON.stringify({ runId: 'run-1' }))
      } else if (req.url === '/runs/run-1' || req.url === '/runs/run-1/recover') {
        statusReads++
        if (refuseStatusReads) {
          res.writeHead(403).end(
            JSON.stringify({
              error: {
                code: 'EXTERNAL_ACCESS_DISABLED',
                message: 'Readonly observation refused',
                submission: 'not_attempted',
                retryable: false,
              },
            }),
          )
          return
        }
        if (bridgeFailures > 0) {
          bridgeFailures--
          res.writeHead(503).end(JSON.stringify({ error: { message: 'Bridge reconnecting' } }))
          return
        }
        const recovering = req.url.endsWith('/recover')
        if (recovering) recoveryReads++
        const run = {
          contractVersion: 1,
          engineId: lastEngineId,
          runId: 'run-1',
          phase: statusReads >= 3 && !holdTurns ? 'settled' : 'running',
          outcome: statusReads >= 3 && !holdTurns ? 'completed' : null,
          submission: 'accepted',
          resultAvailability: missingLocalTurn && !recovering ? 'recoverable' : 'available',
        }
        if (!holdTurns && statusReads >= 3 && (!missingLocalTurn || recovering))
          run.result = runResultOverride || {
            version: 1,
            format: 'markdown',
            content: 'Final answer',
            metadata: {
              conversationId: 'conversation-1',
              messageId: 'message-1',
              thoughtDurationSec: 12,
            },
          }
        res.end(JSON.stringify(run))
      } else {
        conversationReads++
        res.writeHead(404).end(JSON.stringify({ error: { message: 'Unexpected path' } }))
      }
    })
    servers.push(gateway)
    await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
    const gatewayPort = gateway.address().port
    const mcpPort = await freePort()
    const child = spawn(
      process.execPath,
      [mcpScript, '--port', String(mcpPort), '--gateway-port', String(gatewayPort)],
      {
        env: {
          ...process.env,
          CHATGPT_MCP_TOKEN: 'mcp-test-token',
          CHATGPT_GATEWAY_API_TOKEN: 'gateway-test-token',
          CHATGPT_MCP_POLL_MS: '30',
        },
      },
    )
    children.push(child)
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('ChatGPTBox MCP:')) resolve()
      })
      child.on('error', reject)
      child.on('exit', (code) => reject(new Error(`MCP exited: ${code}`)))
    })

    const url = `http://127.0.0.1:${mcpPort}/mcp`
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'ask_chatgpt', arguments: { query: 'Research something' } },
    })
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    }
    const initialized = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 98,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1' },
        },
      }),
    })
    const initializedEvent = (await initialized.text())
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length)
    const instructions = JSON.parse(initializedEvent).result.instructions
    expect(instructions).toContain('peer researcher')
    expect(instructions).toContain('ask_gemini')
    expect(instructions).toContain('at most 3 concurrent Gemini calls')
    expect(instructions).toContain('existing model/thinking/memory settings')
    expect(instructions).toContain('HTTP MCP')
    expect(instructions).toContain('isolated')
    expect(instructions).toContain('file paths or earlier-turn references do not supply contents')
    const listed = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} }),
    })
    const listedEvent = (await listed.text())
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length)
    const listedTools = JSON.parse(listedEvent).result.tools
    expect(listedTools.map((tool) => tool.name)).toEqual([
      'ask_chatgpt',
      'ask_gemini',
      'ask_engine',
      'get_engine_run',
    ])
    expect(listedTools[0].description).toContain('not for keyword search or connectivity tests')
    expect(Object.keys(listedTools[0].inputSchema.properties)).toEqual(['query'])
    expect(listedTools[0].inputSchema.additionalProperties).toBe(false)
    expect(listedTools[1].description).toContain('3 concurrent Gemini calls')
    expect(Object.keys(listedTools[1].inputSchema.properties)).toEqual(['query'])
    expect(listedTools[1].inputSchema.additionalProperties).toBe(false)
    expect(Object.keys(listedTools[2].inputSchema.properties)).toEqual([
      'engine_id',
      'query',
      'model_id',
      'thinking_effort',
    ])
    const queryDescription = listedTools[0].inputSchema.properties.query.description
    expect(queryDescription).toContain('self-contained natural-language question')
    expect(queryDescription).not.toContain('ChatGPT is fully isolated')
    for (const guidance of [
      instructions,
      listedTools[0].description,
      listedTools[1].description,
      queryDescription,
    ]) {
      expect(guidance).not.toMatch(/Cursor|--describe|@(?:file|path)/i)
    }
    const modelOverride = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 101,
        method: 'tools/call',
        params: {
          name: 'ask_chatgpt',
          arguments: { query: 'A real question', model: 'some-other-model' },
        },
      }),
    })
    const modelOverrideEvent = (await modelOverride.text())
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length)
    const modelOverrideResult = JSON.parse(modelOverrideEvent)
    expect(modelOverrideResult.error || modelOverrideResult.result?.isError).toBeTruthy()
    expect(creates).toBe(0)
    for (const name of ['continue_chatgpt_conversation', 'get_chatgpt_turn']) {
      const hidden = await fetch(url, {
        method: 'POST',
        headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 100,
          method: 'tools/call',
          params: { name, arguments: {} },
        }),
      })
      const hiddenEvent = (await hidden.text())
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length)
      const hiddenResult = JSON.parse(hiddenEvent)
      expect(hiddenResult.error || hiddenResult.result?.isError).toBeTruthy()
    }
    expect(creates).toBe(0)
    expect(conversationReads).toBe(0)
    expect((await fetch(url, { method: 'POST', headers, body })).status).toBe(401)
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
      body,
    })
    expect(response.status).toBe(200)
    const raw = await response.text()
    const event = raw
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length)
    const output = JSON.parse(event)
    expect(output.result.structuredContent).toMatchObject({
      conversation_id: 'conversation-1',
      message_id: 'message-1',
      status: 'completed',
      text: 'Final answer',
      thought_duration_seconds: 12,
    })
    expect(output.result.content[0].text).toBe('Final answer')
    expect(creates).toBe(1)
    expect(createdBodies[0]).toEqual({
      contractVersion: 1,
      engineId: 'chatgptweb',
      operation: 'generation.start',
      input: {
        prompt:
          'Research something\n\n请直接以文本回答；如有参考链接，请附上链接。请不要创建需要下载的文件或图片。',
      },
      extensions: { chatgptweb: { historyDisabled: false } },
    })
    expect(statusReads).toBe(3)
    expect(conversationReads).toBe(0)

    const callTool = async (id, name, args) => {
      const call = await fetch(url, {
        method: 'POST',
        headers: { ...headers, Authorization: 'Bearer mcp-test-token' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      })
      const event = (await call.text())
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length)
      return JSON.parse(event).result
    }
    holdTurns = true
    const activeCalls = Array.from({ length: 4 }, (_, index) =>
      callTool(index + 2, 'ask_chatgpt', { query: `Research topic ${index}` }),
    )
    await vi.waitFor(() => expect(creates).toBe(5))
    const rejected = await callTool(6, 'ask_chatgpt', { query: 'Research another topic' })
    expect(rejected.isError).toBe(true)
    expect(JSON.parse(rejected.content[0].text)).toMatchObject({
      code: 'concurrency_limit',
      error: expect.stringContaining('No message was sent'),
    })
    expect(creates).toBe(5)
    expect(conversationReads).toBe(0)

    holdTurns = false
    const completed = await Promise.all(activeCalls)
    completed.forEach((output) => expect(output.structuredContent?.status).toBe('completed'))
    const next = await callTool(7, 'ask_chatgpt', { query: 'Research next topic' })
    expect(next.structuredContent?.status).toBe('completed')
    expect(creates).toBe(6)

    missingLocalTurn = true
    bridgeFailures = 5
    const recovered = await callTool(8, 'ask_chatgpt', { query: 'Research after reconnect' })
    expect(recovered.structuredContent?.status).toBe('completed')
    expect(recovered.content[0].text).toBe('Final answer')
    expect(recoveryReads).toBe(1)
    expect(creates).toBe(7)
    expect(conversationReads).toBe(0)

    refuseStatusReads = true
    const refusedObservation = await callTool(9, 'ask_chatgpt', {
      query: 'Research with an interrupted observation',
    })
    expect(refusedObservation.isError).toBe(true)
    expect(JSON.parse(refusedObservation.content[0].text)).toMatchObject({
      run_id: 'run-1',
      code: 'EXTERNAL_ACCESS_DISABLED',
      submission: 'possibly_submitted',
    })
    const engineRes = await callTool(10, 'ask_engine', {
      engine_id: 'chatgptweb',
      query: 'Write a short TypeScript helper',
    })
    expect(engineRes.isError).toBe(true)
    expect(createdBodies.at(-1)).toEqual({
      contractVersion: 1,
      engineId: 'chatgptweb',
      operation: 'generation.start',
      input: {
        prompt: 'Write a short TypeScript helper',
      },
    })
    expect(creates).toBe(9)

    await callTool(11, 'ask_engine', {
      engine_id: 'geminiweb',
      query: 'Explain with medium effort',
      thinking_effort: 'medium',
    })
    expect(createdBodies.at(-1)).toEqual({
      contractVersion: 1,
      engineId: 'geminiweb',
      operation: 'generation.start',
      input: {
        prompt: 'Explain with medium effort',
      },
      parameters: {
        thinkingEffort: 'medium',
      },
    })
    expect(creates).toBe(10)

    refuseStatusReads = false
    missingLocalTurn = false
    runResultOverride = {
      version: 1,
      format: 'safe-html',
      content:
        '<div class="chatgptbox-genui"><h3 class="chatgptbox-genui-title">Summary</h3><div class="chatgptbox-genui-table-scroll"><table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody><tr><td>Status</td><td>OK</td></tr></tbody></table></div></div>',
      metadata: {
        conversationId: 'conversation-genui',
        messageId: 'message-genui',
        thoughtDurationSec: 5,
      },
    }
    const genuiRes = await callTool(12, 'ask_chatgpt', { query: 'Summarize status' })
    expect(genuiRes.isError).not.toBe(true)
    expect(genuiRes.content[0].text).toBe(
      '### Summary\n\n| Key | Value |\n| --- | --- |\n| Status | OK |',
    )
    expect(genuiRes.structuredContent).toMatchObject({
      format: 'markdown',
      text: '### Summary\n\n| Key | Value |\n| --- | --- |\n| Status | OK |',
    })

    runResultOverride = {
      version: 1,
      format: 'safe-html',
      content: '<p>Gemini <strong>markdown</strong> output</p><ul><li>One</li><li>Two</li></ul>',
      metadata: { conversationId: 'c_gemini', messageId: 'run-1' },
    }
    const readRunRes = await callTool(13, 'get_engine_run', { run_id: 'run-1' })
    expect(readRunRes.isError).not.toBe(true)
    expect(readRunRes.structuredContent.result).toMatchObject({
      format: 'markdown',
      content: 'Gemini **markdown** output\n\n- One\n- Two',
    })

    // First-class ask_gemini tool: query-only schema, text-response instruction, no ChatGPT extensions,
    // normalized Markdown output, and 3-concurrent Gemini cap within the 4-call server limit.
    const geminiOverride = await callTool(14, 'ask_gemini', {
      query: 'Check schema',
      model_id: 'gemini-4-hydrogen',
    })
    expect(geminiOverride.isError).toBe(true)

    runResultOverride = {
      version: 1,
      format: 'safe-html',
      content: '<p>Gemini <strong>peer</strong> answer</p>',
      metadata: {
        conversationId: 'c_gemini_2',
        messageId: 'r_gemini_2',
        thoughtDurationSec: null,
        responseTimestamp: '2026-12-15T21:00:00.000Z',
      },
    }
    const geminiRes = await callTool(15, 'ask_gemini', { query: 'Compare approaches' })
    expect(geminiRes.isError).not.toBe(true)
    expect(geminiRes.content[0].text).toBe('Gemini **peer** answer')
    expect(geminiRes.structuredContent).toEqual({
      conversation_id: 'c_gemini_2',
      message_id: 'r_gemini_2',
      thought_duration_seconds: null,
      response_timestamp: '2026-12-15T21:00:00.000Z',
      status: 'completed',
      text: 'Gemini **peer** answer',
      run_id: 'run-1',
      engine_id: 'geminiweb',
      format: 'markdown',
    })
    expect(createdBodies.at(-1)).toEqual({
      contractVersion: 1,
      engineId: 'geminiweb',
      operation: 'generation.start',
      input: {
        prompt:
          'Compare approaches\n\n请直接以文本回答；如有参考链接，请附上链接。请不要创建需要下载的文件或图片。',
      },
    })

    const createsBeforeGeminiBatch = creates
    holdTurns = true
    const activeGeminiCalls = Array.from({ length: 3 }, (_, index) =>
      callTool(16 + index, 'ask_gemini', { query: `Gemini topic ${index}` }),
    )
    await vi.waitFor(() => expect(creates).toBe(createsBeforeGeminiBatch + 3))
    const fourthGemini = await callTool(19, 'ask_gemini', { query: 'Fourth Gemini topic' })
    expect(fourthGemini.isError).toBe(true)
    expect(JSON.parse(fourthGemini.content[0].text)).toMatchObject({
      code: 'concurrency_limit',
      error: expect.stringContaining('at most 3 concurrent Gemini turns'),
    })
    expect(creates).toBe(createsBeforeGeminiBatch + 3)

    // A 4th concurrent call on ChatGPT still fits in the 4-call server total while 3 Gemini calls are active.
    const fourthSlotChatgpt = callTool(20, 'ask_chatgpt', { query: 'Fourth total slot on ChatGPT' })
    await vi.waitFor(() => expect(creates).toBe(createsBeforeGeminiBatch + 4))
    const fifthTotal = await callTool(21, 'ask_chatgpt', { query: 'Fifth total call' })
    expect(fifthTotal.isError).toBe(true)
    expect(JSON.parse(fifthTotal.content[0].text)).toMatchObject({
      code: 'concurrency_limit',
      error: expect.stringContaining('at most 4 concurrent turns'),
    })

    holdTurns = false
    const settledBatch = await Promise.all([...activeGeminiCalls, fourthSlotChatgpt])
    settledBatch.forEach((item) => expect(item.structuredContent?.status).toBe('completed'))
  }, 30_000)
})
