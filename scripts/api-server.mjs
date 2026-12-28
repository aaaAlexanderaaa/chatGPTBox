/* eslint-env node */
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { handleEngineHttp } from './lib/engine-http.mjs'
import { ImageAttachmentStore } from './lib/image-attachments.mjs'
import { ImageSendOperations } from './lib/image-send-operations.mjs'
import { installGatewayProcessDiagnostics } from './lib/gateway-process-diagnostics.mjs'
import {
  isBridgeRequestAuthorized as checkBridgeAuth,
  loadOrCreateBridgeToken,
} from './lib/bridge-auth.mjs'
import { allowedClientOrigin, isAllowedHost, clientRole } from './lib/gateway-access.mjs'
import { OperationLedger } from './lib/operation-ledger.mjs'
import { matchGrokConversationRoute } from './lib/grok-conversation-routes.mjs'
import {
  InvalidPathEncodingError,
  decodeRequestId,
  parsePositiveInt,
  readBody,
  sendJson,
} from './lib/gateway-http-utils.mjs'
import { createGatewayBridgeSession } from './lib/gateway-bridge-session.mjs'
import { createGatewayWriteOperations } from './lib/gateway-write-operations.mjs'
import { createGatewayCompletionHandlers } from './lib/gateway-completions.mjs'
import { createGatewayChatgptHandlers } from './lib/gateway-chatgpt-routes.mjs'
import { createGatewayGrokHandlers } from './lib/gateway-grok-routes.mjs'

// ---------------------------------------------------------------------------
// Configuration: CLI args > env vars > defaults
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2)

function cliArg(name, fallback) {
  const prefix = `--${name}=`
  for (const a of argv) {
    if (a === `--${name}` && argv[argv.indexOf(a) + 1]) return argv[argv.indexOf(a) + 1]
    if (a.startsWith(prefix)) return a.slice(prefix.length)
  }
  return fallback
}

const PORT = parseInt(cliArg('port', process.env.CHATGPT_GATEWAY_PORT || '18080'), 10)
const HOST = cliArg('host', process.env.CHATGPT_GATEWAY_HOST || '127.0.0.1')
const DEFAULT_REQUEST_TIMEOUT_SECONDS = parsePositiveInt(
  cliArg('timeout-seconds', process.env.CHATGPT_GATEWAY_TIMEOUT_SECONDS || '180'),
  180,
  30,
  3600,
)
const DEFAULT_THINKING_REQUEST_TIMEOUT_SECONDS = parsePositiveInt(
  cliArg(
    'thinking-timeout-seconds',
    process.env.CHATGPT_GATEWAY_THINKING_TIMEOUT_SECONDS || '2700',
  ),
  2700,
  30,
  7200,
)

const GATEWAY_DATA_DIR = path.resolve(
  cliArg(
    'data-dir',
    process.env.CHATGPT_GATEWAY_DATA_DIR || path.join(os.homedir(), '.chatgptbox'),
  ),
)
const BRIDGE_TOKEN_FILE = path.join(GATEWAY_DATA_DIR, 'gateway-bridge-token')
const API_TOKEN_FILE = path.join(GATEWAY_DATA_DIR, 'gateway-api-token')
const OPERATION_LEDGER_FILE = path.join(GATEWAY_DATA_DIR, 'gateway-operations.json')

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`ChatGPT Web API Gateway

Usage:
  node scripts/api-server.mjs [options]
  npm run api-server -- [options]

Options:
  --port <number>   Port to listen on  (env: CHATGPT_GATEWAY_PORT, default: 18080)
  --host <address>  Address to bind to (env: CHATGPT_GATEWAY_HOST, default: 127.0.0.1)
  --timeout-seconds <number>
                    Timeout for regular requests
                    (env: CHATGPT_GATEWAY_TIMEOUT_SECONDS, default: 180)
  --thinking-timeout-seconds <number>
                    Timeout for thinking requests
                    (env: CHATGPT_GATEWAY_THINKING_TIMEOUT_SECONDS, default: 2700)
  --bridge-token <token>
                    Shared secret the extension bridge must present
                    (env: CHATGPT_GATEWAY_BRIDGE_TOKEN; generated and stored in
                    ~/.chatgptbox/gateway-bridge-token when unset)
  --api-token <token>
                    Bearer token for client HTTP APIs
                    (env: CHATGPT_GATEWAY_API_TOKEN; generated and stored in
                    ~/.chatgptbox/gateway-api-token when unset)
  --data-dir <path>  Directory for gateway tokens, send records and photo staging
                    (env: CHATGPT_GATEWAY_DATA_DIR; default: ~/.chatgptbox)
  -h, --help        Show this help message

Examples:
  node scripts/api-server.mjs --port 9090
  CHATGPT_GATEWAY_PORT=9090 npm run api-server
`)
  process.exit(0)
}

if (Number.isNaN(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`Error: Invalid port "${cliArg('port', process.env.CHATGPT_GATEWAY_PORT)}".`)
  console.error('Port must be a number between 1 and 65535.')
  process.exit(1)
}

// Resolved after the early exits above: generating a token is a filesystem side
// effect, and `--help` must not have side effects.
const {
  token: BRIDGE_TOKEN,
  generated: BRIDGE_TOKEN_GENERATED,
  fromFile: BRIDGE_TOKEN_FROM_FILE,
} = loadOrCreateBridgeToken({
  tokenFile: BRIDGE_TOKEN_FILE,
  configuredToken: cliArg('bridge-token', process.env.CHATGPT_GATEWAY_BRIDGE_TOKEN),
})
const {
  token: API_TOKEN,
  generated: API_TOKEN_GENERATED,
  fromFile: API_TOKEN_FROM_FILE,
} = loadOrCreateBridgeToken({
  tokenFile: API_TOKEN_FILE,
  configuredToken: cliArg('api-token', process.env.CHATGPT_GATEWAY_API_TOKEN),
})
const EXTRA_CLIENT_ORIGINS = (process.env.CHATGPT_GATEWAY_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const processDiagnostics = installGatewayProcessDiagnostics({
  directory: GATEWAY_DATA_DIR,
  tokens: [BRIDGE_TOKEN, API_TOKEN],
})

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`)
}

function logError(msg) {
  console.error(`[${new Date().toISOString()}] ERROR: ${msg}`)
}

// ---------------------------------------------------------------------------
// Gateway stores, bridge session, and route handlers
// ---------------------------------------------------------------------------

const stats = { startedAt: Date.now(), totalRequests: 0, totalErrors: 0 }
const operationLedger = new OperationLedger({ file: OPERATION_LEDGER_FILE })
const attachmentStore = new ImageAttachmentStore(path.join(GATEWAY_DATA_DIR, 'gateway-attachments'))
const bridge = createGatewayBridgeSession({
  defaultRequestTimeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
  defaultThinkingRequestTimeoutSeconds: DEFAULT_THINKING_REQUEST_TIMEOUT_SECONDS,
  operationLedger,
  stats,
  log,
  logError,
})
const imageSendOperations = new ImageSendOperations({
  ledger: operationLedger,
  attachments: attachmentStore,
  dispatch: (...args) => bridge.sendControlRequestToBridge(...args),
})
const writeOps = createGatewayWriteOperations({ operationLedger, log, logError })
const completions = createGatewayCompletionHandlers({
  bridge,
  writeOps,
  operationLedger,
  stats,
  log,
})
const chatgptRoutes = createGatewayChatgptHandlers({
  bridge,
  writeOps,
  operationLedger,
  attachmentStore,
  imageSendOperations,
})
const grokRoutes = createGatewayGrokHandlers({ bridge, writeOps, operationLedger })

// ---------------------------------------------------------------------------
// Status & Health
// ---------------------------------------------------------------------------

function handleStatus(res) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(
    JSON.stringify({
      status: 'ok',
      bridge_connected: bridge.isBridgeConnected(),
      bridge_type: bridge.getBridgeType(),
      pending_requests: bridge.pendingRequests.size,
    }),
  )
}

function handleHealth(res) {
  const connected = bridge.isBridgeConnected()
  const uptimeMs = Date.now() - stats.startedAt
  const uptimeStr = `${Math.floor(uptimeMs / 3600000)}h ${Math.floor(
    (uptimeMs % 3600000) / 60000,
  )}m ${Math.floor((uptimeMs % 60000) / 1000)}s`

  const health = {
    status: connected ? 'healthy' : 'degraded',
    server: {
      uptime: uptimeStr,
      port: PORT,
      host: HOST,
    },
    bridge: {
      connected,
      type: bridge.getBridgeType(),
    },
    stats: {
      total_requests: stats.totalRequests,
      total_errors: stats.totalErrors,
      pending_requests: bridge.pendingRequests.size,
    },
    diagnostics: {},
    timeouts: {
      request_seconds: Math.round(bridge.bridgeRuntimeConfig.requestTimeoutMs / 1000),
      thinking_request_seconds: Math.round(
        bridge.bridgeRuntimeConfig.thinkingRequestTimeoutMs / 1000,
      ),
    },
  }

  if (!connected) {
    health.diagnostics.message =
      'No extension bridge is connected. The API server cannot process requests without it.'
    health.diagnostics.steps = [
      'Ensure the ChatGPTBox extension is installed and enabled.',
      'Open the API Server bridge page in the extension.',
      'Check that you are logged in at https://chatgpt.com.',
    ]
  }

  res.writeHead(connected ? 200 : 503, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(health, null, 2))
}

// ---------------------------------------------------------------------------
// HTTP router
// ---------------------------------------------------------------------------

async function handleHttpRequest(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (!isAllowedHost(req.headers.host, HOST, PORT)) {
    res.writeHead(403)
    res.end()
    return
  }
  let url
  try {
    url = new URL(req.url, `http://${HOST}:${PORT}`)
  } catch {
    sendJson(res, 400, { error: { message: 'Invalid request URL', type: 'invalid_request_error' } })
    return
  }
  const pairedBridgeOrigin = bridge.getPairedBridgeOrigin()
  const origin = req.headers.origin
  if (origin && !allowedClientOrigin(origin, pairedBridgeOrigin, EXTRA_CLIENT_ORIGINS)) {
    res.writeHead(403)
    res.end()
    return
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Bridge-Token, Idempotency-Key, X-Idempotency-Key, X-ChatGPTBox-Engine-Contract, X-ChatGPTBox-Output-Format',
    )
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Operation-Id, X-Idempotent-Replay, x-should-retry, X-ChatGPTBox-Output-Format',
    )
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  req.engineCallerRole = clientRole(req, {
    apiToken: API_TOKEN,
    bridgeToken: BRIDGE_TOKEN,
    pairedOrigin: pairedBridgeOrigin,
  })
  if (!req.engineCallerRole) {
    res.writeHead(401, {
      'Content-Type': 'application/json',
      'WWW-Authenticate': 'Bearer',
      'Cache-Control': 'no-store',
    })
    res.end(
      JSON.stringify({
        error: { message: 'API bearer token required', type: 'invalid_request_error' },
      }),
    )
    return
  }
  if (
    await handleEngineHttp(req, res, url, {
      readBody,
      begin: writeOps.beginWriteOperation,
      ledger: operationLedger,
      replay: writeOps.respondForControlWriteOperation,
      call: (command, role, operation) =>
        bridge.sendControlRequestToBridge('engine.request', command, undefined, {
          role,
          operation,
        }),
    })
  )
    return

  const conversationGetMatch = url.pathname.match(/^\/chatgpt\/conversations\/([^/]+)$/)
  const operationGetMatch = url.pathname.match(/^\/(?:chatgpt\/)?operations\/([^/]+)$/)
  const attachmentGetMatch = url.pathname.match(/^\/chatgpt\/attachments\/([^/]+)$/)
  const turnStatusMatch = url.pathname.match(/^\/chatgpt\/conversations\/([^/]+)\/turns\/([^/]+)$/)
  const conversationMessageMatch = url.pathname.match(
    /^\/chatgpt\/conversations\/([^/]+)\/messages$/,
  )
  const conversationRefreshMatch = url.pathname.match(
    /^\/chatgpt\/conversations\/([^/]+)\/refresh$/,
  )
  let grokRoute
  try {
    grokRoute = matchGrokConversationRoute(url.pathname)
  } catch (error) {
    if (error instanceof URIError) throw new InvalidPathEncodingError('Invalid URL path encoding')
    throw error
  }

  if (url.pathname === '/chatgpt/attachments' && req.method === 'POST') {
    await chatgptRoutes.handleAttachmentUpload(req, res)
  } else if (attachmentGetMatch && req.method === 'GET') {
    try {
      sendJson(res, 200, attachmentStore.info(attachmentStore.get(attachmentGetMatch[1])))
    } catch (error) {
      sendJson(res, 404, { error: { message: error.message } })
    }
  } else if (operationGetMatch && req.method === 'GET') {
    let id
    try {
      id = decodeURIComponent(operationGetMatch[1])
    } catch {
      sendJson(res, 400, { error: { message: 'Invalid operation ID' } })
      return
    }
    const record = operationLedger.find(id)
    sendJson(
      res,
      record ? 200 : 404,
      record
        ? record.phase
          ? imageSendOperations.snapshot(record)
          : operationLedger.snapshot(record)
        : {
            error: {
              message:
                'Operation is unknown or expired. Inspect the original conversation before creating a new send ID.',
              retryable: false,
            },
          },
    )
  } else if (url.pathname === '/chatgpt/projects' && req.method === 'GET') {
    await chatgptRoutes.handleChatgptProjects(url, res)
  } else if (url.pathname === '/v1/models' && req.method === 'GET') {
    await completions.handleModels(res)
  } else if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    await completions.handleChatCompletions(req, res, url)
  } else if (url.pathname === '/status' && req.method === 'GET') {
    handleStatus(res)
  } else if (url.pathname === '/health' && req.method === 'GET') {
    handleHealth(res)
  } else if (url.pathname === '/chatgpt/conversations' && req.method === 'POST') {
    await chatgptRoutes.handleChatgptConversationCreate(req, res)
  } else if (url.pathname === '/chatgpt/conversations' && req.method === 'GET') {
    await chatgptRoutes.handleChatgptConversationList(url, res)
  } else if (conversationGetMatch && req.method === 'GET') {
    await chatgptRoutes.handleChatgptConversationGet(
      decodeRequestId(conversationGetMatch[1]),
      url,
      res,
      req,
    )
  } else if (turnStatusMatch && req.method === 'GET') {
    await chatgptRoutes.handleChatgptTurnStatus(
      decodeRequestId(turnStatusMatch[1]),
      decodeRequestId(turnStatusMatch[2]),
      url,
      res,
      req,
    )
  } else if (conversationMessageMatch && req.method === 'POST') {
    await chatgptRoutes.handleChatgptConversationMessage(
      req,
      res,
      decodeRequestId(conversationMessageMatch[1]),
    )
  } else if (conversationRefreshMatch && req.method === 'POST') {
    await chatgptRoutes.handleChatgptConversationRefresh(
      req,
      res,
      decodeRequestId(conversationRefreshMatch[1]),
      url,
    )
  } else if (grokRoute?.kind === 'collection' && req.method === 'GET') {
    await grokRoutes.handleGrokConversationList(url, res)
  } else if (grokRoute?.kind === 'collection' && req.method === 'POST') {
    await grokRoutes.handleGrokConversationCreate(req, res)
  } else if (grokRoute?.kind === 'item' && req.method === 'GET') {
    await grokRoutes.handleGrokConversationGet(grokRoute.id, res)
  } else if (grokRoute?.kind === 'messages' && req.method === 'POST') {
    await grokRoutes.handleGrokConversationMessage(req, res, grokRoute.id)
  } else if (grokRoute?.kind === 'refresh' && req.method === 'POST') {
    await grokRoutes.handleGrokConversationRefresh(grokRoute.id, res)
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        error: { message: `Not found: ${url.pathname}`, type: 'invalid_request_error' },
      }),
    )
  }
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket Server startup
// ---------------------------------------------------------------------------

const server = http.createServer((req, res) => {
  req.on('error', () => res.destroy())
  res.on('error', () => res.destroy())
  // EventEmitter does not await an async request listener. Own the rejection at
  // this boundary, including URL/ID parsing and routes that await local storage.
  void handleHttpRequest(req, res).catch((error) => {
    const invalidPath = error instanceof InvalidPathEncodingError
    const payloadTooLarge = error?.statusCode === 413 || error?.status === 413
    if (!invalidPath && !payloadTooLarge) {
      stats.totalErrors++
      // Raw URLs and error messages can contain bridge tokens or request data.
      logError(`HTTP request handler failed (${error?.name || 'Error'})`)
    }
    if (res.destroyed || res.writableEnded) return
    try {
      if (res.headersSent) {
        res.destroy()
        return
      }
      // Preserve safe read retries; an operation ID means a write has started.
      if (res.hasHeader('X-Operation-Id')) res.setHeader('x-should-retry', 'false')
      const status = invalidPath ? 400 : payloadTooLarge ? 413 : 500
      sendJson(res, status, {
        error: {
          message: invalidPath
            ? 'Invalid URL path encoding'
            : payloadTooLarge
            ? error?.message || 'Request body too large'
            : 'Internal server error',
          type: invalidPath || payloadTooLarge ? 'invalid_request_error' : 'server_error',
          ...(payloadTooLarge ? { dispatched: false } : {}),
        },
      })
    } catch {
      res.destroy()
    }
  })
})

bridge.attachWebSocketBridge(server, {
  host: HOST,
  port: PORT,
  isBridgeRequestAuthorized: (req, url) => checkBridgeAuth(req, url, BRIDGE_TOKEN),
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logError(`Port ${PORT} is already in use.`)
    logError(`Try a different port: node scripts/api-server.mjs --port <number>`)
    logError(`Or set CHATGPT_GATEWAY_PORT=<number> in your environment.`)
  } else if (err.code === 'EACCES') {
    logError(`Permission denied for port ${PORT}. Try a port above 1024.`)
  } else {
    logError(`Server error: ${err.message}`)
  }
  process.exit(1)
})

server.listen(PORT, HOST, () => {
  processDiagnostics.listening()
  log(`ChatGPT Web API Gateway listening on http://${HOST}:${PORT}`)
  log(`Process: pid=${process.pid} node=${process.version}`)
  log(`Process log: ${processDiagnostics.file}`)
  log(``)
  log(`Endpoints:`)
  log(`  POST http://${HOST}:${PORT}/v1/chat/completions  (OpenAI-compatible)`)
  log(`  GET  http://${HOST}:${PORT}/v1/models`)
  log(`  GET  http://${HOST}:${PORT}/status`)
  log(`  GET  http://${HOST}:${PORT}/health`)
  log(`  POST http://${HOST}:${PORT}/chatgpt/conversations`)
  log(`  GET  http://${HOST}:${PORT}/chatgpt/conversations`)
  log(`  GET  http://${HOST}:${PORT}/chatgpt/conversations/:id`)
  log(`  GET  http://${HOST}:${PORT}/chatgpt/conversations/:id/turns/:messageId`)
  log(`  POST http://${HOST}:${PORT}/chatgpt/conversations/:id/messages`)
  log(`  POST http://${HOST}:${PORT}/chatgpt/conversations/:id/refresh`)
  log(``)
  log(`Bridge transport:`)
  log(`  WebSocket  ws://${HOST}:${PORT}/bridge`)
  log(``)
  log(`Bridge token${BRIDGE_TOKEN_GENERATED ? ' (generated)' : ''}: ${BRIDGE_TOKEN}`)
  if (BRIDGE_TOKEN_FROM_FILE) log(`  Stored in ${BRIDGE_TOKEN_FILE}`)
  log(`  Paste it into the extension's API Server page to pair the bridge.`)
  log(
    `API token${API_TOKEN_GENERATED ? ' (generated)' : ''}: ${
      API_TOKEN_FROM_FILE ? `stored in ${API_TOKEN_FILE}` : 'configured via CLI/environment'
    }`,
  )
  log('  Use Authorization: Bearer <API token> for client HTTP requests.')
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
    log(``)
    logError(
      `Warning: bound to ${HOST}, so this gateway is reachable from other machines. ` +
        `Protect both the API and bridge tokens and use a trusted network.`,
    )
  }
  log(``)
  log(`Next: Open the extension's API Server page to connect the bridge.`)
})
