#!/usr/bin/env node
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import {
  localhostHostValidation,
  localhostOriginValidation,
  toNodeHandler,
} from '@modelcontextprotocol/node'
import { z } from 'zod'
import { loadOrCreateBridgeToken, timingSafeEquals } from './lib/bridge-auth.mjs'
import { isAllowedHost } from './lib/gateway-access.mjs'
import { createTurnCallLimiter } from './lib/mcp-conversations.mjs'
import { createEngineGateway, waitForEngineRun } from './lib/engine-gateway.mjs'
import { projectEngineRun } from './lib/output-format.mjs'

const option = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}
const port = Number(option('port', process.env.CHATGPT_MCP_PORT || 18081))
const host = option('host', process.env.CHATGPT_MCP_HOST || '127.0.0.1')
const gatewayPort = Number(option('gateway-port', process.env.CHATGPT_GATEWAY_PORT || 18080))
if (![port, gatewayPort].every((value) => Number.isInteger(value) && value > 0 && value < 65536)) {
  throw new Error('Invalid MCP or API gateway port')
}
if (!['127.0.0.1', '0.0.0.0'].includes(host)) {
  throw new Error('Invalid MCP host; use 127.0.0.1 or 0.0.0.0')
}
const tokenDir = path.resolve(
  option(
    'data-dir',
    process.env.CHATGPT_GATEWAY_DATA_DIR || path.join(os.homedir(), '.chatgptbox'),
  ),
)
const mcpTokenFile = path.join(tokenDir, 'mcp-token')
const {
  token: mcpToken,
  fromFile: mcpTokenFromFile,
  generated: mcpTokenGenerated,
} = loadOrCreateBridgeToken({
  tokenFile: mcpTokenFile,
  configuredToken: option('token', process.env.CHATGPT_MCP_TOKEN),
})
if (mcpTokenGenerated && !mcpTokenFromFile) {
  throw new Error(`Could not save MCP token to ${mcpTokenFile}; set CHATGPT_MCP_TOKEN explicitly`)
}
let gatewayToken = process.env.CHATGPT_GATEWAY_API_TOKEN?.trim()
if (!gatewayToken) {
  try {
    gatewayToken = fs.readFileSync(path.join(tokenDir, 'gateway-api-token'), 'utf8').trim()
  } catch {
    throw new Error('Start the API gateway first, or set CHATGPT_GATEWAY_API_TOKEN')
  }
}
if (!gatewayToken) throw new Error('Gateway API token is empty')
const gateway = createEngineGateway({
  baseUrl: `http://127.0.0.1:${gatewayPort}`,
  token: gatewayToken,
})
const positiveNumber = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
const maxWaitMs = Math.min(
  7_200_000,
  Math.max(30_000, positiveNumber(process.env.CHATGPT_MCP_WAIT_SECONDS, 2700) * 1000),
)
const pollMs = Math.max(10, positiveNumber(process.env.CHATGPT_MCP_POLL_MS, 10_000))
const MAX_CONCURRENT_TURNS = 4
const MAX_CONCURRENT_GEMINI_TURNS = 3
const withTurnSlot = createTurnCallLimiter(MAX_CONCURRENT_TURNS)
const withGeminiTurnSlot = createTurnCallLimiter(MAX_CONCURRENT_GEMINI_TURNS, 'Gemini')
const serverInstructions = [
  'This HTTP MCP connects to the user’s local ChatGPTBox gateway.',
  'ask_chatgpt starts a new, stateless ChatGPT Web conversation in the cloud; ask_gemini starts a new, stateless Gemini Web conversation in the cloud; ask_engine starts a new, stateless conversation on an explicitly authorized engine; get_engine_run reads or recovers an existing run without creating a conversation.',
  'Remote engines are isolated from your local environment, repository, terminal, tools, and previous calls. Put all required problem context, facts, constraints, code excerpts, and prior findings directly in query (file paths or earlier-turn references do not supply contents).',
  'Treat ChatGPT and Gemini as independent peer researchers: keep each call focused on one clear, self-contained natural-language question, preserve the account’s existing model/thinking/memory settings, and let the engine decide how to investigate and answer. For complex research, design trade-offs, or independent reviews, you are encouraged to make multiple sequential or parallel calls using distinct angles, blind framings without author bias, or separate sub-questions to surface complementary insights and counter-examples (up to 4 active calls total across ask_chatgpt, ask_gemini, and ask_engine, with at most 3 concurrent Gemini calls; no server-side queuing, so wait for an active slot before sending more). Do not send trivial test probes or connectivity checks.',
  'For ask_chatgpt and ask_gemini, the server appends a short text-response instruction requesting inline text and reference links without downloadable files or generated images. All MCP tools return Markdown text by default, converting native HTML/GenUI blocks to Markdown when present.',
].join(' ')
const textResponseInstruction =
  '\n\n请直接以文本回答；如有参考链接，请附上链接。请不要创建需要下载的文件或图片。'
const turnLimitDescription =
  'Supports up to 4 concurrent calls across ask_chatgpt, ask_gemini, and ask_engine (at most 3 concurrent Gemini calls); requests above the limit fail immediately with concurrency_limit rather than queuing.'

const input = {
  query: z
    .string()
    .trim()
    .min(1)
    .describe(
      'One self-contained natural-language question with all required context, facts, constraints, and code excerpts included inline. Each call starts a new, isolated conversation with no access to local files or previous calls.',
    ),
}
const result = (run, flat = false) => {
  const projected = projectEngineRun(run, 'markdown')
  return {
    content: [{ type: 'text', text: projected.result.content }],
    structuredContent: flat
      ? {
          conversation_id: projected.result.metadata?.conversationId ?? null,
          message_id: projected.result.metadata?.messageId || projected.runId,
          thought_duration_seconds: projected.result.metadata?.thoughtDurationSec ?? null,
          ...(projected.result.metadata?.responseTimestamp
            ? { response_timestamp: projected.result.metadata.responseTimestamp }
            : {}),
          status: 'completed',
          text: projected.result.content,
          run_id: projected.runId,
          engine_id: projected.engineId,
          format: projected.result.format,
        }
      : projected,
  }
}
const failure = (error, ack) => ({
  isError: true,
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        error: error?.message || String(error),
        code: error?.code,
        http_status: error?.status,
        retryable: false,
        run_id: ack?.runId || error?.runId,
        submission:
          ack?.runId && !error?.outcome
            ? error?.submission === 'accepted'
              ? 'accepted'
              : 'possibly_submitted'
            : error?.submission,
        outcome: error?.outcome,
      }),
    },
  ],
})
async function runTurn(
  ctx,
  engineId,
  args,
  { appendTextInstruction = false, chatgptHistory = false, flatStructured = false } = {},
) {
  let ack
  const runWithSlot = (fn) =>
    engineId === 'geminiweb' ? withGeminiTurnSlot(() => withTurnSlot(fn)) : withTurnSlot(fn)
  try {
    return await runWithSlot(async () => {
      ack = await gateway.start(
        engineId,
        {
          prompt: appendTextInstruction ? args.query + textResponseInstruction : args.query,
          modelId: args.model_id,
          ...(args.thinking_effort ? { parameters: { thinkingEffort: args.thinking_effort } } : {}),
          ...(chatgptHistory ? { extensions: { chatgptweb: { historyDisabled: false } } } : {}),
        },
        ctx.mcpReq.signal,
      )
      if (!ack?.runId) throw new Error('API bridge returned no engine run ID')
      const progressToken = ctx.mcpReq._meta?.progressToken
      const run = await waitForEngineRun(gateway, {
        runId: ack.runId,
        signal: ctx.mcpReq.signal,
        maxWaitMs,
        pollMs,
        onProgress: progressToken
          ? (progress) =>
              ctx.mcpReq.notify({
                method: 'notifications/progress',
                params: { progressToken, progress, message: 'Waiting for final engine answer' },
              })
          : undefined,
      })
      return result(run, flatStructured)
    })
  } catch (error) {
    return failure(error, ack)
  }
}

const handler = createMcpHandler(
  () => {
    const server = new McpServer(
      { name: 'chatgptbox-conversations', version: '1.0.0' },
      { instructions: serverInstructions },
    )
    server.registerTool(
      'ask_chatgpt',
      {
        description: `Ask the user's configured ChatGPT Web in a new, isolated conversation and return its final text answer (using the account's existing model, thinking, and memory settings). Use when ChatGPT's judgment helps—not for keyword search or connectivity tests. Multiple sequential or parallel calls with distinct angles or blind framings are encouraged for complex research and reviews. Structured output includes thinking duration when reported. ${turnLimitDescription}`,
        inputSchema: z.object(input).strict(),
      },
      (args, ctx) =>
        runTurn(ctx, 'chatgptweb', args, {
          appendTextInstruction: true,
          chatgptHistory: true,
          flatStructured: true,
        }),
    )
    server.registerTool(
      'ask_gemini',
      {
        description: `Ask the user's configured Gemini Web in a new, isolated conversation and return its final text answer (using the account's existing Gemini model and thinking settings). Use as an independent parallel peer researcher—not for keyword search or connectivity tests. Multiple sequential or parallel calls with distinct angles or blind framings are encouraged for complex research and reviews. Supports up to 3 concurrent Gemini calls (within the 4-call server limit across ask_chatgpt, ask_gemini, and ask_engine); requests above the limit fail immediately with concurrency_limit rather than queuing.`,
        inputSchema: z.object(input).strict(),
      },
      (args, ctx) =>
        runTurn(ctx, 'geminiweb', args, {
          appendTextInstruction: true,
          flatStructured: true,
        }),
    )
    server.registerTool(
      'ask_engine',
      {
        description: `Ask an authorized gateway engine (e.g. chatgptweb, grokweb, geminiweb) a self-contained question in a new isolated conversation and return its final result. Omit model_id and thinking_effort to use the engine's configured defaults. Wait timeouts or cancellations never resubmit. ${turnLimitDescription}`,
        inputSchema: z
          .object({
            engine_id: z.string().min(1),
            query: input.query,
            model_id: z.string().min(1).optional(),
            thinking_effort: z.string().trim().min(1).optional(),
          })
          .strict(),
      },
      (args, ctx) => runTurn(ctx, args.engine_id, args),
    )
    server.registerTool(
      'get_engine_run',
      {
        description:
          'Read an existing gateway run shared by API and MCP. Pass recover=true to run readonly recovery when supported.',
        inputSchema: z
          .object({ run_id: z.string().min(1), recover: z.boolean().optional() })
          .strict(),
      },
      async (args, ctx) => {
        try {
          const run = projectEngineRun(
            await (args.recover
              ? gateway.recover(args.run_id, ctx.mcpReq.signal)
              : gateway.read(args.run_id, ctx.mcpReq.signal)),
            'markdown',
          )
          return { content: [{ type: 'text', text: JSON.stringify(run) }], structuredContent: run }
        } catch (error) {
          return failure(error, { runId: args.run_id })
        }
      },
    )
    return server
  },
  { responseMode: 'sse', keepAliveMs: 15_000 },
)
const nodeHandler = toNodeHandler(handler)
const validateLocalhost = localhostHostValidation()
const validateHost = (req, res) => {
  if (host === '127.0.0.1') return validateLocalhost(req, res)
  if (isAllowedHost(req.headers.host, host, port)) return true
  res.writeHead(403, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'Invalid Host header' }))
  return false
}
const validateOrigin = localhostOriginValidation()
const server = http.createServer((req, res) => {
  if (!validateHost(req, res) || !validateOrigin(req, res)) return
  if (req.url !== '/mcp') {
    res.writeHead(404).end()
    return
  }
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1]
  if (!bearer || !timingSafeEquals(bearer, mcpToken)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' }).end()
    return
  }
  void nodeHandler(req, res)
})
server.requestTimeout = 0
server.listen(port, host, () => {
  console.log(`ChatGPTBox MCP: http://${host}:${port}/mcp`)
  console.log(
    `MCP bearer token: ${mcpTokenFromFile ? mcpTokenFile : 'configured via CLI/environment'}`,
  )
})
