/* eslint-env node */
import crypto from 'node:crypto'
import { WebSocketServer } from 'ws'
import { buildEngineBridgeFrame } from './engine-bridge.mjs'
import { isExtensionOrigin } from './gateway-access.mjs'
import { parsePositiveInt } from './gateway-http-utils.mjs'
import { EngineError, serializeEngineError } from '../../src/engines/contract.mjs'
import { isGeminiWebModel } from '../../src/config/gemini-web.mjs'
import { needsChatgptWebThinkingEffort } from '../../src/services/clients/chatgpt-web/thinking.mjs'

export function isValidBridgeMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string')
    return false
  if (msg.type === 'bridge_config') {
    return ['requestTimeoutSeconds', 'thinkingRequestTimeoutSeconds'].every(
      (key) => msg[key] == null || ['number', 'string'].includes(typeof msg[key]),
    )
  }
  if (['chunk', 'done', 'error', 'control_response', 'control_error'].includes(msg.type)) {
    if (typeof msg.id !== 'string' || !msg.id) return false
    if (['chunk', 'done'].includes(msg.type)) return typeof msg.answer === 'string'
    if (['error', 'control_error'].includes(msg.type))
      return msg.error == null || typeof msg.error === 'string'
  }
  return true
}

export function createGatewayBridgeSession({
  defaultRequestTimeoutSeconds,
  defaultThinkingRequestTimeoutSeconds,
  operationLedger,
  stats,
  log,
  logError,
  pingIntervalMs = 20000,
}) {
  let bridgeWs = null
  let bridgeReady = false
  let pendingBridgeWs = null
  let pairedBridgeOrigin = ''
  const pendingRequests = new Map()
  const pendingControlRequests = new Map()
  const socketTimers = new WeakMap()
  const bridgeRuntimeConfig = {
    requestTimeoutMs: defaultRequestTimeoutSeconds * 1000,
    thinkingRequestTimeoutMs: defaultThinkingRequestTimeoutSeconds * 1000,
  }

  function getRequestTimeoutMs(model) {
    return isGeminiWebModel(model) || needsChatgptWebThinkingEffort(model)
      ? bridgeRuntimeConfig.thinkingRequestTimeoutMs
      : bridgeRuntimeConfig.requestTimeoutMs
  }

  function applyBridgeRuntimeConfig(msg = {}) {
    bridgeRuntimeConfig.engineProtocol = msg.engineProtocol || null
    bridgeRuntimeConfig.installationId =
      typeof msg.installationId === 'string' ? msg.installationId : null
    if (isExtensionOrigin(msg.origin) && !pairedBridgeOrigin) pairedBridgeOrigin = msg.origin
    const requestTimeoutSeconds = parsePositiveInt(
      msg.requestTimeoutSeconds,
      defaultRequestTimeoutSeconds,
      30,
      3600,
    )
    const thinkingRequestTimeoutSeconds = parsePositiveInt(
      msg.thinkingRequestTimeoutSeconds,
      defaultThinkingRequestTimeoutSeconds,
      30,
      7200,
    )
    const nextRequestTimeoutMs = requestTimeoutSeconds * 1000
    const nextThinkingRequestTimeoutMs = thinkingRequestTimeoutSeconds * 1000
    const changed =
      bridgeRuntimeConfig.requestTimeoutMs !== nextRequestTimeoutMs ||
      bridgeRuntimeConfig.thinkingRequestTimeoutMs !== nextThinkingRequestTimeoutMs
    bridgeRuntimeConfig.requestTimeoutMs = nextRequestTimeoutMs
    bridgeRuntimeConfig.thinkingRequestTimeoutMs = nextThinkingRequestTimeoutMs
    if (changed) {
      log(
        `Bridge config updated: request_timeout=${requestTimeoutSeconds}s thinking_timeout=${thinkingRequestTimeoutSeconds}s`,
      )
    }
  }

  function isBridgeConnected() {
    return Boolean(bridgeWs && bridgeWs.readyState === 1)
  }

  function isBridgeReady() {
    return Boolean(bridgeWs && bridgeWs.readyState === 1 && bridgeReady)
  }

  function getBridgeType() {
    return bridgeWs && bridgeWs.readyState === 1 ? 'websocket' : 'none'
  }

  function sendToBridge(message) {
    try {
      message = buildEngineBridgeFrame(message, bridgeRuntimeConfig)
    } catch (error) {
      handleBridgeMessage({
        type: message.type === 'request' ? 'error' : 'control_error',
        id: message.id,
        error: error.message,
        engineError: serializeEngineError(error),
        dispatched: false,
      })
      return false
    }
    if (bridgeWs && bridgeWs.readyState === 1) {
      bridgeWs.send(JSON.stringify(message))
      return true
    }
    return false
  }

  function rejectAllPending(reason) {
    for (const [, req] of pendingRequests) {
      req.reject(new Error(reason))
    }
    pendingRequests.clear()

    for (const [, req] of pendingControlRequests) {
      clearTimeout(req.timeout)
      req.reject(
        new EngineError('BRIDGE_UNAVAILABLE', reason, { submission: 'possibly_submitted' }),
      )
    }
    pendingControlRequests.clear()
  }

  function handleBridgeMessage(msg) {
    if (msg.type === 'bridge_config') {
      applyBridgeRuntimeConfig(msg)
      return
    }

    if (msg.type === 'control_response' || msg.type === 'control_error') {
      const pendingControl = pendingControlRequests.get(msg.id)
      if (!pendingControl) return
      pendingControlRequests.delete(msg.id)
      clearTimeout(pendingControl.timeout)
      if (msg.type === 'control_response') {
        pendingControl.resolve(msg.data)
      } else {
        pendingControl.reject(
          Object.assign(
            new Error(msg.error || 'Unknown control error from extension'),
            msg.engineError || {},
            msg.dispatched === false ? { dispatched: false } : {},
          ),
        )
      }
      return
    }

    const pending = pendingRequests.get(msg.id)
    if (!pending) return

    if (msg.type === 'chunk') {
      pending.onChunk(msg.answer, msg)
    } else if (msg.type === 'done') {
      pending.onChunk(msg.answer, msg)
      pending.resolve(msg.answer, msg)
    } else if (msg.type === 'error') {
      stats.totalErrors++
      const error = Object.assign(
        new Error(msg.error || 'Unknown error from extension'),
        msg.engineError || {},
      )
      if (msg.dispatched === false) error.dispatched = false
      pending.reject(error)
    }
  }

  function sendControlRequestToBridge(
    action,
    payload,
    timeoutMs = bridgeRuntimeConfig.requestTimeoutMs,
    { role = 'api', operation } = {},
  ) {
    operation ||=
      payload?.operationId &&
      [...operationLedger.records.values(), ...operationLedger.transient.values()].find(
        (record) =>
          payload.operationId === record.operationId ||
          payload.operationId.startsWith(`${record.operationId}:upload:`),
      )
    if (!isBridgeConnected()) {
      return Promise.reject(
        new EngineError('BRIDGE_UNAVAILABLE', 'Extension bridge not connected', {
          submission: 'not_attempted',
        }),
      )
    }

    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingControlRequests.delete(id)
        reject(new Error(`Control request timed out after ${Math.round(timeoutMs / 1000)} seconds`))
      }, timeoutMs)

      pendingControlRequests.set(id, {
        resolve: (value) => {
          try {
            if (
              value?.runId &&
              ((value.phase === 'settled' &&
                (value.outcome === 'completed' || value.submission === 'not_attempted')) ||
                value.status === 'completed')
            ) {
              const original = [...operationLedger.records.values()].find(
                (item) => item.operationId === value.runId,
              )
              if (original?.runResolved === false)
                operationLedger.update(original, { runResolved: true })
            }
            resolve(value)
          } catch (error) {
            reject(error)
          }
        },
        reject,
        timeout,
      })

      try {
        if (operation && !operation.installationId && bridgeRuntimeConfig.installationId) {
          operationLedger.update(operation, { installationId: bridgeRuntimeConfig.installationId })
          operationLedger.flushSync?.()
        }
        const sent = sendToBridge({
          type: 'control_request',
          id,
          action,
          payload,
          callerRole: role,
          ...(operation?.installationId ? { installationId: operation.installationId } : {}),
        })
        if (!sent) {
          clearTimeout(timeout)
          pendingControlRequests.delete(id)
          reject(new Error('Extension bridge not connected'))
        }
      } catch (error) {
        clearTimeout(timeout)
        pendingControlRequests.delete(id)
        reject(error)
      }
    })
  }

  function attachWebSocketBridge(server, { host, port, isBridgeRequestAuthorized }) {
    const wss = new WebSocketServer({ noServer: true })

    wss.on('error', () => {
      logError('WebSocket bridge server error')
    })

    // Handled manually rather than with `{ server, path }` so an unauthenticated
    // upgrade is refused before the socket is ever accepted.
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy())
      try {
        let url
        try {
          url = new URL(req.url, `http://${req.headers.host || `${host}:${port}`}`)
        } catch {
          socket.destroy()
          return
        }

        if (url.pathname !== '/bridge') {
          socket.destroy()
          return
        }

        if (!isBridgeRequestAuthorized(req, url)) {
          logError(
            `Rejected unauthenticated bridge upgrade from origin "${req.headers.origin || 'none'}"`,
          )
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
          socket.destroy()
          return
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req)
        })
      } catch {
        logError('WebSocket bridge upgrade failed')
        socket.destroy()
      }
    })

    function stopHeartbeat(ws) {
      const timer = socketTimers.get(ws)
      if (timer) {
        clearInterval(timer)
        socketTimers.delete(ws)
      }
    }

    function startHeartbeat(ws) {
      let isAlive = true
      ws.on('pong', () => {
        isAlive = true
      })
      const pingInterval = setInterval(() => {
        if (ws.readyState !== 1) {
          stopHeartbeat(ws)
          return
        }
        if (!isAlive) {
          logError('WebSocket bridge missed heartbeat pong; terminating stale connection')
          stopHeartbeat(ws)
          ws.terminate()
          return
        }
        isAlive = false
        try {
          ws.ping()
        } catch {
          stopHeartbeat(ws)
          ws.terminate()
        }
      }, pingIntervalMs)
      socketTimers.set(ws, pingInterval)
    }

    function adoptBridge(ws, origin, configMsg = null) {
      const previousWs = bridgeWs
      if (previousWs && previousWs !== ws) {
        log('Replacing existing WebSocket bridge connection')
        rejectAllPending('Extension bridge replaced by a new connection')
        stopHeartbeat(previousWs)
        if (previousWs.readyState === 0 || previousWs.readyState === 1) {
          previousWs.close(1000, 'Replaced by new bridge')
        }
      }

      bridgeWs = ws
      pairedBridgeOrigin = isExtensionOrigin(origin) ? origin : ''
      if (configMsg) {
        applyBridgeRuntimeConfig(configMsg)
        bridgeReady = Boolean(
          bridgeRuntimeConfig.engineProtocol && bridgeRuntimeConfig.installationId,
        )
      } else {
        bridgeRuntimeConfig.engineProtocol = null
        bridgeRuntimeConfig.installationId = null
        bridgeReady = false
      }
    }

    wss.on('connection', (ws, req) => {
      const connOrigin = req.headers.origin || ''
      startHeartbeat(ws)

      // Reaching here means the token check passed, so a replacement can only come
      // from another authenticated bridge — normally the same page reconnecting.
      // When a healthy configured bridge is already active, hold the newcomer until
      // its bridge_config arrives so replacement is atomic with no protocol-null window.
      if (bridgeWs && bridgeWs.readyState === 1 && bridgeReady) {
        if (pendingBridgeWs && pendingBridgeWs !== ws) {
          stopHeartbeat(pendingBridgeWs)
          if (pendingBridgeWs.readyState === 0 || pendingBridgeWs.readyState === 1) {
            pendingBridgeWs.close(1000, 'Superseded pending bridge')
          }
        }
        pendingBridgeWs = ws
        log('New WebSocket bridge connected; awaiting bridge_config for atomic replacement')
      } else {
        log('Extension bridge connected (WebSocket)')
        adoptBridge(ws, connOrigin, null)
      }

      ws.on('close', () => {
        stopHeartbeat(ws)
        if (pendingBridgeWs === ws) {
          pendingBridgeWs = null
          return
        }
        if (bridgeWs !== ws) return
        log('Extension bridge disconnected (WebSocket)')
        bridgeWs = null
        bridgeReady = false
        bridgeRuntimeConfig.engineProtocol = null
        bridgeRuntimeConfig.installationId = null
        pairedBridgeOrigin = ''
        if (!isBridgeConnected()) {
          rejectAllPending('Extension bridge disconnected')
        }
      })

      ws.on('error', (err) => {
        logError(`WebSocket bridge error: ${err.message}`)
      })

      ws.on('message', (raw) => {
        let msg
        try {
          msg = JSON.parse(raw)
        } catch {
          return
        }
        if (!isValidBridgeMessage(msg)) return
        try {
          if (msg.type === 'ping') {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong' }))
            return
          }
          if (ws === pendingBridgeWs) {
            if (msg.type === 'bridge_config') {
              pendingBridgeWs = null
              const hasCompleteConfig = Boolean(
                msg.engineProtocol &&
                  typeof msg.installationId === 'string' &&
                  msg.installationId.trim(),
              )
              if (!hasCompleteConfig) {
                logError('Rejected incomplete pending WebSocket bridge_config; keeping active bridge')
                stopHeartbeat(ws)
                if (ws.readyState === 0 || ws.readyState === 1) {
                  ws.close(1008, 'Incomplete bridge_config')
                }
                return
              }
              adoptBridge(ws, connOrigin, msg)
            }
            return
          }
          if (ws !== bridgeWs) return
          if (msg.type === 'bridge_config') {
            applyBridgeRuntimeConfig(msg)
            bridgeReady = Boolean(
              bridgeRuntimeConfig.engineProtocol && bridgeRuntimeConfig.installationId,
            )
            return
          }
          handleBridgeMessage(msg)
        } catch {
          logError('WebSocket bridge message handler failed; closing this bridge')
          ws.terminate()
        }
      })
    })

    return wss
  }

  return {
    pendingRequests,
    pendingControlRequests,
    bridgeRuntimeConfig,
    getPairedBridgeOrigin: () => pairedBridgeOrigin,
    getRequestTimeoutMs,
    applyBridgeRuntimeConfig,
    isBridgeConnected,
    isBridgeReady,
    getBridgeType,
    sendToBridge,
    rejectAllPending,
    handleBridgeMessage,
    sendControlRequestToBridge,
    attachWebSocketBridge,
  }
}
