import { useState, useEffect, useRef, useCallback } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { getUserConfig, setUserConfig } from '../../config/storage.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  forwardEngineBridgeFrame,
  engineBridgeFailure,
  observeEngineBridgeRun,
} from '../../engines/bridge-client.mjs'
import { useConfig } from '../../hooks/use-config.mjs'
import { useWindowTheme } from '../../hooks/use-window-theme.mjs'
import { applyDocumentAppearance } from '../../utils/appearance.mjs'
import { BridgeSettingsCard } from './BridgeSettingsCard.jsx'
import { BridgeStatusCards } from './BridgeStatusCards.jsx'
import { BridgeLogTerminal } from './BridgeLogTerminal.jsx'
import { BridgeQuickLinksCard } from './BridgeQuickLinksCard.jsx'
import './styles.css'

const RECONNECT_DELAY = 3000
const MAX_LOG_ENTRIES = 200
const HEALTH_CHECK_INTERVAL = 15000
const PORT_KEEPALIVE_MS = 20_000

function buildBridgeWsUrl(targetPort, token) {
  return `ws://127.0.0.1:${targetPort}/bridge${token ? `?token=${encodeURIComponent(token)}` : ''}`
}

function App() {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(null)
  const [port, setPort] = useState(18080)
  const [portInput, setPortInput] = useState('18080')
  const [bridgeToken, setBridgeToken] = useState('')
  const [bridgeTokenInput, setBridgeTokenInput] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [apiTokenInput, setApiTokenInput] = useState('')
  const [status, setStatus] = useState('initializing')
  const [logs, setLogs] = useState([])
  const [requestCount, setRequestCount] = useState(0)
  const [serverHealth, setServerHealth] = useState(null)
  const [diag, setDiag] = useState(null)

  const proxyPort = useRef(null)
  const reconnectTimer = useRef(null)
  const autoReconnect = useRef(true)
  const healthTimer = useRef(null)
  const keepaliveTimer = useRef(null)

  const addLog = useCallback((msg, type = 'info') => {
    setLogs((prev) => {
      const next = [...prev, { time: new Date().toISOString(), msg, type }]
      return next.slice(-MAX_LOG_ENTRIES)
    })
  }, [])

  // Load config and prevent Chromium/Brave Memory Saver from silently discarding the bridge tab.
  useEffect(() => {
    if (
      typeof Browser.tabs?.getCurrent === 'function' &&
      typeof Browser.tabs?.update === 'function'
    ) {
      Browser.tabs
        .getCurrent()
        .then((tab) => {
          if (Number.isInteger(tab?.id)) {
            return Browser.tabs.update(tab.id, { autoDiscardable: false })
          }
        })
        .catch(() => {})
    }
    getUserConfig().then((config) => {
      const p = Number(config.apiServerPort) || 18080
      setPort(p)
      setPortInput(String(p))
      const token = config.apiServerBridgeToken || ''
      setBridgeToken(token)
      setBridgeTokenInput(token)
      const clientToken = config.apiServerApiToken || ''
      setApiToken(clientToken)
      setApiTokenInput(clientToken)
      setEnabled(config.apiServerEnabled === true)
    })
  }, [])

  // Follow the extension theme like every other surface
  const config = useConfig()
  const windowTheme = useWindowTheme()
  const resolvedTheme = config.themeMode === 'auto' ? windowTheme : config.themeMode
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    applyDocumentAppearance(document.documentElement, config, resolvedTheme)
  }, [
    resolvedTheme,
    config.accentColorLight,
    config.accentStrengthLight,
    config.accentColorDark,
    config.accentStrengthDark,
  ])

  const wsUrl = buildBridgeWsUrl(port, bridgeToken)
  const baseUrl = `http://127.0.0.1:${port}`

  // Reconnect timers are scheduled by whichever render created them, so `connect`
  // must not close over that render's port/token — the live target lives in a ref
  // that save handlers update synchronously.
  const connectTarget = useRef({ port, token: bridgeToken, url: wsUrl })
  useEffect(() => {
    connectTarget.current = { port, token: bridgeToken, url: wsUrl }
  }, [port, bridgeToken, wsUrl])

  const sendWs = useCallback((data) => {
    if (proxyPort.current) {
      proxyPort.current.postMessage({ action: 'send', payload: JSON.stringify(data) })
    }
  }, [])

  const syncBridgeConfig = useCallback(async (targetPort = proxyPort.current) => {
    if (!targetPort) return
    try {
      const runtimeConfig = await getUserConfig()
      const identity = await Browser.runtime.sendMessage({
        type: RuntimeMessage.EngineRequest,
        data: { method: 'engine.installation' },
      })
      if (!identity?.ok) throw new Error('Engine installation identity is unavailable')
      targetPort.postMessage({
        action: 'send',
        payload: JSON.stringify({
          type: 'bridge_config',
          engineProtocol: identity.value.protocol,
          installationId: identity.value.installationId,
          origin: location.origin,
          requestTimeoutSeconds: runtimeConfig.apiServerRequestTimeoutSeconds,
          thinkingRequestTimeoutSeconds: runtimeConfig.apiServerThinkingTimeoutSeconds,
        }),
      })
    } catch {
      /* ignore config sync errors */
    }
  }, [])

  const forwardBridgeRequest = useCallback(
    async (data) => {
      try {
        setRequestCount((count) => count + 1)
        let value = await forwardEngineBridgeFrame(data, (message) =>
          Browser.runtime.sendMessage(message),
        )
        if (data.type === 'request') {
          if (value.answer === undefined)
            value = await observeEngineBridgeRun(data, value, (message) =>
              Browser.runtime.sendMessage(message),
            )
          sendWs({
            type: 'done',
            id: data.id,
            answer: value.answer,
            runId: value.runId,
            format: value.format,
          })
        } else sendWs({ type: 'control_response', id: data.id, data: value })
      } catch (error) {
        addLog(`Engine request ${data.id}: ${error.message}`, 'error')
        sendWs(engineBridgeFailure(data, error))
      }
    },
    [addLog, sendWs],
  )
  const handleRequest = forwardBridgeRequest
  const handleControlRequest = forwardBridgeRequest

  const connect = useCallback(() => {
    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current)
      reconnectTimer.current = null
    }

    autoReconnect.current = true

    if (proxyPort.current) {
      proxyPort.current.postMessage({ action: 'close' })
      try {
        proxyPort.current.disconnect()
      } catch {
        /* ignore */
      }
      proxyPort.current = null
    }

    const target = connectTarget.current

    setStatus('connecting')
    // Never log the URL verbatim — it carries the bridge token.
    addLog(`Connecting to ws://127.0.0.1:${target.port}/bridge (via service worker)...`)
    if (!target.token) {
      addLog(
        'No bridge token set. The gateway will refuse the connection — copy the token printed by `npm run api-server` into the field above.',
        'warn',
      )
    }

    let pp
    try {
      pp = Browser.runtime.connect({ name: 'api-bridge-proxy' })
    } catch (err) {
      addLog(`Failed to open proxy channel: ${err.message}`, 'error')
      setStatus('disconnected')
      if (autoReconnect.current) {
        reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY)
      }
      return
    }

    proxyPort.current = pp

    pp.onMessage.addListener((msg) => {
      if (msg.type === 'open') {
        setStatus('connected')
        addLog('Connected to API server', 'success')
        void syncBridgeConfig(pp)

        if (keepaliveTimer.current) clearInterval(keepaliveTimer.current)
        keepaliveTimer.current = setInterval(() => {
          try {
            pp.postMessage({ action: 'keepalive' })
          } catch {
            /* port already dead — the onDisconnect handler will clean up */
          }
        }, PORT_KEEPALIVE_MS)
      } else if (msg.type === 'close') {
        if (proxyPort.current !== pp) return
        if (keepaliveTimer.current) {
          clearInterval(keepaliveTimer.current)
          keepaliveTimer.current = null
        }
        proxyPort.current = null
        setStatus('disconnected')
        addLog('WebSocket disconnected')
        if (autoReconnect.current) {
          reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY)
        }
      } else if (msg.type === 'error') {
        addLog(
          `Connection error: ${
            msg.message || 'unknown'
          } — is the API server running, and does the bridge token match the one it printed?`,
          'error',
        )
      } else if (msg.type === 'message') {
        let data
        try {
          data = JSON.parse(msg.data)
        } catch {
          return
        }
        if (data.type === 'request') {
          handleRequest(data)
        } else if (data.type === 'control_request') {
          handleControlRequest(data)
        }
      }
    })

    pp.onDisconnect.addListener(() => {
      if (proxyPort.current !== pp) return
      if (keepaliveTimer.current) {
        clearInterval(keepaliveTimer.current)
        keepaliveTimer.current = null
      }
      proxyPort.current = null
      setStatus('disconnected')
      addLog('Proxy channel closed')
      if (autoReconnect.current) {
        reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY)
      }
    })

    pp.postMessage({ action: 'connect', url: target.url })
  }, [addLog, handleControlRequest, handleRequest, syncBridgeConfig])

  const disconnect = useCallback(() => {
    autoReconnect.current = false

    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current)
      reconnectTimer.current = null
    }

    if (keepaliveTimer.current) {
      clearInterval(keepaliveTimer.current)
      keepaliveTimer.current = null
    }

    if (proxyPort.current) {
      proxyPort.current.postMessage({ action: 'close' })
      try {
        proxyPort.current.disconnect()
      } catch {
        /* ignore */
      }
      proxyPort.current = null
    }

    setStatus('disconnected')
    addLog('Disconnected')
  }, [addLog])

  // Health check + diagnostics
  useEffect(() => {
    if (status !== 'connected') {
      setServerHealth(null)
      setDiag(null)
      return
    }

    function checkHealth() {
      void syncBridgeConfig()
      fetch(`${baseUrl}/health`, {
        headers: { Authorization: `Bearer ${apiToken || bridgeToken}` },
      })
        .then((r) => {
          if (!r.ok) throw new Error(`Health check failed: ${r.status}`)
          return r.json()
        })
        .then((h) => setServerHealth(h))
        .catch(() => setServerHealth(null))
    }

    function runDiag() {
      Browser.runtime
        .sendMessage({ type: RuntimeMessage.ApiBridgeDiagnose })
        .then((result) => {
          setDiag(result)
          if (result && !result.chatgptTabOk && !result.canFetchChatgpt) {
            addLog(
              'Warning: Cannot reach chatgpt.com from background. Open chatgpt.com and log in so requests can be routed through the dedicated background proxy tab.',
              'warn',
            )
          }
        })
        .catch(() => setDiag(null))
    }

    checkHealth()
    runDiag()
    healthTimer.current = setInterval(checkHealth, HEALTH_CHECK_INTERVAL)
    return () => clearInterval(healthTimer.current)
  }, [status, baseUrl, apiToken, bridgeToken, addLog, syncBridgeConfig])

  // Auto-connect on mount
  useEffect(() => {
    if (enabled === null) return
    if (!enabled) {
      setStatus('disabled')
      addLog('API Server bridge is disabled in extension settings.', 'warn')
      return
    }
    connect()
    return () => disconnect()
  }, [enabled])

  const scheduleReconnect = useCallback(() => {
    if (!enabled) {
      setStatus('disabled')
      addLog('Saved. The bridge is disabled, so it will connect when you enable it.', 'warn')
      return
    }
    if (reconnectTimer.current) clearTimeout(reconnectTimer.current)
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = null
      autoReconnect.current = true
      connect()
    }, 500)
  }, [enabled, addLog, connect])

  // Stay in sync when Port, Tokens, Timeouts, or Enable toggle are updated from Settings.
  useEffect(() => {
    const storageChanges = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
    if (!storageChanges?.addListener) return
    const listener = (changes, area) => {
      if (area && area !== 'local') return
      let reconnectNeeded = false
      let nextPort = connectTarget.current.port
      let nextToken = connectTarget.current.token

      if (changes.apiServerPort?.newValue !== undefined) {
        const parsed = Number(changes.apiServerPort.newValue) || 18080
        if (parsed !== connectTarget.current.port) {
          nextPort = parsed
          setPort(parsed)
          setPortInput(String(parsed))
          reconnectNeeded = true
        }
      }
      if (changes.apiServerBridgeToken?.newValue !== undefined) {
        const next = String(changes.apiServerBridgeToken.newValue || '').trim()
        if (next !== connectTarget.current.token) {
          nextToken = next
          setBridgeToken(next)
          setBridgeTokenInput(next)
          reconnectNeeded = true
        }
      }
      if (changes.apiServerApiToken?.newValue !== undefined) {
        const next = String(changes.apiServerApiToken.newValue || '').trim()
        setApiToken(next)
        setApiTokenInput(next)
      }
      if (changes.apiServerEnabled?.newValue !== undefined) {
        const nextEnabled = changes.apiServerEnabled.newValue === true
        setEnabled((prev) => {
          if (prev === nextEnabled) return prev
          addLog(
            nextEnabled
              ? 'API Server bridge enabled from Settings.'
              : 'API Server bridge disabled from Settings.',
          )
          return nextEnabled
        })
      }
      if (
        changes.apiServerRequestTimeoutSeconds ||
        changes.apiServerThinkingTimeoutSeconds ||
        changes.apiServerKeepHistory
      ) {
        void syncBridgeConfig()
      }
      if (reconnectNeeded) {
        connectTarget.current = {
          port: nextPort,
          token: nextToken,
          url: buildBridgeWsUrl(nextPort, nextToken),
        }
        addLog(
          nextToken
            ? `Bridge settings updated (port ${nextPort}). Reconnecting…`
            : 'Bridge token cleared.',
        )
        disconnect()
        if (nextToken && changes.apiServerEnabled?.newValue !== false) {
          scheduleReconnect()
        }
      }
    }
    storageChanges.addListener(listener)
    return () => storageChanges.removeListener(listener)
  }, [addLog, disconnect, scheduleReconnect, syncBridgeConfig])

  const savePort = useCallback(() => {
    const n = parseInt(portInput, 10)
    if (Number.isNaN(n) || n < 1 || n > 65535) {
      addLog('Invalid port: must be 1–65535', 'error')
      return
    }
    setPort(n)
    connectTarget.current = { port: n, token: bridgeToken, url: buildBridgeWsUrl(n, bridgeToken) }
    setUserConfig({ apiServerPort: n })
    addLog(`Port updated to ${n}. Reconnecting...`)
    disconnect()
    scheduleReconnect()
  }, [portInput, bridgeToken, addLog, disconnect, scheduleReconnect])

  const saveBridgeToken = useCallback(() => {
    const next = bridgeTokenInput.trim()
    setBridgeToken(next)
    connectTarget.current = { port, token: next, url: buildBridgeWsUrl(port, next) }
    setUserConfig({ apiServerBridgeToken: next })
    addLog(next ? 'Bridge token updated. Reconnecting...' : 'Bridge token cleared.')
    disconnect()
    if (next) scheduleReconnect()
  }, [bridgeTokenInput, port, addLog, disconnect, scheduleReconnect])

  const saveApiToken = useCallback(() => {
    const next = apiTokenInput.trim()
    setApiToken(next)
    setUserConfig({ apiServerApiToken: next })
    addLog(next ? 'API token updated for page requests.' : 'API token cleared.')
  }, [apiTokenInput, addLog])

  const toggleEnabled = useCallback(() => {
    const next = !enabled
    setEnabled(next)
    setUserConfig({ apiServerEnabled: next })
    if (next) {
      addLog('API Server bridge enabled')
      connect()
    } else {
      addLog('API Server bridge disabled')
      disconnect()
      setStatus('disabled')
    }
  }, [enabled, addLog, connect, disconnect])

  return (
    <div className="api-server-container">
      <header className="api-server-header">
        <div className="api-server-brand">
          <img src="logo.png" alt="" className="api-server-logo" />
          <div>
            <h1>{t('API Server Bridge')}</h1>
            <p className="subtitle">{t('Local endpoints for web engines via this extension.')}</p>
          </div>
        </div>
      </header>

      <BridgeSettingsCard
        status={status}
        requestCount={requestCount}
        enabled={enabled}
        port={port}
        portInput={portInput}
        bridgeToken={bridgeToken}
        bridgeTokenInput={bridgeTokenInput}
        apiToken={apiToken}
        apiTokenInput={apiTokenInput}
        onToggleEnabled={toggleEnabled}
        onPortInputChange={setPortInput}
        onSavePort={savePort}
        onConnect={connect}
        onDisconnect={disconnect}
        onBridgeTokenInputChange={setBridgeTokenInput}
        onSaveBridgeToken={saveBridgeToken}
        onApiTokenInputChange={setApiTokenInput}
        onSaveApiToken={saveApiToken}
      />

      <BridgeStatusCards config={config} serverHealth={serverHealth} diag={diag} />

      <BridgeLogTerminal logs={logs} onClear={() => setLogs([])} />

      <BridgeQuickLinksCard port={port} />
    </div>
  )
}

export default App
