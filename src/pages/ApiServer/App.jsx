import { useState, useEffect, useRef, useCallback } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { getUserConfig, setUserConfig } from '../../config/storage.mjs'
import {
  extractChatgptWebConversationListItems,
  formatChatgptWebConversationListItem,
} from '../../services/clients/chatgpt-web/conversation-state.mjs'
import { CHATGPT_WEB_CONVERSATION_INDEX_KEY } from '../../services/clients/chatgpt-web/conversation-cache.mjs'
import {
  streamChatgptHistoryExport,
  importChatgptHistoryData,
} from '../../services/clients/chatgpt-web/history-transfer.mjs'
import { downloadChatgptHistoryVolumes } from '../../popup/file-transfer.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  forwardEngineBridgeFrame,
  engineBridgeFailure,
  observeEngineBridgeRun,
} from '../../engines/bridge-client.mjs'
import { useConfig } from '../../hooks/use-config.mjs'
import { useWindowTheme } from '../../hooks/use-window-theme.mjs'
import { applyDocumentAppearance } from '../../utils/appearance.mjs'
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
  const [conversationIdInput, setConversationIdInput] = useState('')
  const [conversationList, setConversationList] = useState([])
  const [conversationListLoading, setConversationListLoading] = useState(false)
  const [conversationRefreshLoading, setConversationRefreshLoading] = useState(false)
  const [conversationError, setConversationError] = useState('')
  const [conversationPayload, setConversationPayload] = useState(null)
  const [historyTransferBusy, setHistoryTransferBusy] = useState(false)

  const proxyPort = useRef(null)
  const reconnectTimer = useRef(null)
  const logsEndRef = useRef(null)
  const autoReconnect = useRef(true)
  const healthTimer = useRef(null)
  const keepaliveTimer = useRef(null)
  const fileInputRef = useRef(null)

  // -----------------------------------------------------------------------
  // Logging
  // -----------------------------------------------------------------------

  const addLog = useCallback((msg, type = 'info') => {
    setLogs((prev) => {
      const next = [...prev, { time: new Date().toISOString(), msg, type }]
      return next.slice(-MAX_LOG_ENTRIES)
    })
  }, [])

  // -----------------------------------------------------------------------
  // Load config
  // -----------------------------------------------------------------------

  useEffect(() => {
    // Prevent Chromium/Brave Memory Saver from silently discarding the bridge tab.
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

  // -----------------------------------------------------------------------
  // Build WebSocket URL from port
  // -----------------------------------------------------------------------

  const wsUrl = buildBridgeWsUrl(port, bridgeToken)
  const baseUrl = `http://127.0.0.1:${port}`

  // Reconnect timers are scheduled by whichever render created them, so `connect`
  // must not close over that render's port/token — a token saved afterwards would
  // never reach the socket and the retry loop would keep replaying the stale URL.
  // The live target lives in a ref that the save handlers update synchronously.
  const connectTarget = useRef({ port, token: bridgeToken, url: wsUrl })
  useEffect(() => {
    connectTarget.current = { port, token: bridgeToken, url: wsUrl }
  }, [port, bridgeToken, wsUrl])

  // -----------------------------------------------------------------------
  // Send data to API server via the background-proxied WebSocket
  // -----------------------------------------------------------------------

  const sendWs = useCallback((data) => {
    if (proxyPort.current) {
      proxyPort.current.postMessage({ action: 'send', payload: JSON.stringify(data) })
    }
  }, [])

  const fetchServerJson = useCallback(
    async (path, options = {}) => {
      const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: {
          ...options.headers,
          Authorization: `Bearer ${apiToken || bridgeToken}`,
        },
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error(
            t(
              'API token missing or invalid. Paste the token from ~/.chatgptbox/gateway-api-token into the API Bearer Token field above and press Save.',
            ),
          )
        }
        throw new Error(
          data?.error?.message || `Request failed with ${response.status} ${response.statusText}`,
        )
      }
      return data
    },
    [baseUrl, apiToken, bridgeToken, t],
  )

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

  // -----------------------------------------------------------------------
  // Handle incoming request from API server
  // -----------------------------------------------------------------------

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

  const loadConversationList = useCallback(async () => {
    setConversationListLoading(true)
    setConversationError('')
    try {
      const data = await fetchServerJson('/chatgpt/conversations?offset=0&limit=28&order=updated')
      const items = extractChatgptWebConversationListItems(data).map((item) => ({
        ...formatChatgptWebConversationListItem(item),
        rawItem: item,
      }))
      setConversationList(items)
      setConversationPayload(data)
      addLog(`Loaded ${items.length} ChatGPT conversations`)
    } catch (error) {
      setConversationError(error.message || String(error))
      addLog(`Conversation list failed: ${error.message || error}`, 'error')
    } finally {
      setConversationListLoading(false)
    }
  }, [addLog, fetchServerJson])

  useEffect(() => {
    const updateListStatus = (changes, area) => {
      const index = changes[CHATGPT_WEB_CONVERSATION_INDEX_KEY]?.newValue
      if (area !== 'local' || !index) return
      setConversationList((items) =>
        items.map((item) => {
          const entry = index[item.id]
          return entry
            ? {
                ...item,
                title: entry.title || item.title,
                updateTime: entry.updateTime || item.updateTime,
                pending: entry.pending === true,
                asyncStatus: entry.asyncStatus ?? null,
              }
            : item
        }),
      )
    }
    Browser.storage.onChanged.addListener(updateListStatus)
    return () => Browser.storage.onChanged.removeListener(updateListStatus)
  }, [])

  const refreshConversation = useCallback(async () => {
    const conversationId = conversationIdInput.trim()
    if (!conversationId) {
      setConversationError(t('Conversation ID is required'))
      return
    }

    setConversationRefreshLoading(true)
    setConversationError('')
    try {
      const data = await fetchServerJson(
        `/chatgpt/conversations/${encodeURIComponent(conversationId)}/refresh`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            preferResume: false,
          }),
        },
      )
      setConversationPayload(data)
      const refreshed = data?.conversation
      if (refreshed) {
        setConversationList((items) =>
          items.map((item) =>
            item.id === conversationId
              ? {
                  ...item,
                  title: refreshed.title || item.title,
                  updateTime: refreshed.updateTime || item.updateTime,
                  pending: data.pending === true,
                  asyncStatus: data.asyncStatus ?? null,
                }
              : item,
          ),
        )
      }
      addLog(
        `Conversation ${conversationId.slice(0, 8)}... refreshed: pending=${
          data?.pending === true
        }`,
      )
    } catch (error) {
      setConversationError(error.message || String(error))
      addLog(`Conversation refresh failed: ${error.message || error}`, 'error')
    } finally {
      setConversationRefreshLoading(false)
    }
  }, [addLog, conversationIdInput, fetchServerJson])

  // -----------------------------------------------------------------------
  // Connect via background-proxied WebSocket
  // -----------------------------------------------------------------------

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
        // The WebSocket API never surfaces the HTTP status, so a rejected token
        // and a dead server are indistinguishable here — name both.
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

  // -----------------------------------------------------------------------
  // Disconnect
  // -----------------------------------------------------------------------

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

  // -----------------------------------------------------------------------
  // Health check + diagnostics
  // -----------------------------------------------------------------------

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

  // -----------------------------------------------------------------------
  // Auto-connect on mount
  // -----------------------------------------------------------------------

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

  // Parked in reconnectTimer so disconnect() can cancel it. An untracked timer
  // here would survive a disable and resurrect the bridge 500ms later, leaving
  // the page connected with no visible control to stop it.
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

  // -----------------------------------------------------------------------
  // Scroll logs
  // -----------------------------------------------------------------------

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  // -----------------------------------------------------------------------
  // Port save
  // -----------------------------------------------------------------------

  const savePort = useCallback(() => {
    const n = parseInt(portInput, 10)
    if (Number.isNaN(n) || n < 1 || n > 65535) {
      addLog('Invalid port: must be 1–65535', 'error')
      return
    }
    setPort(n)
    // Updated here as well as in the effect so the reconnect below cannot race
    // the re-render.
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
    setConversationError('')
    addLog(next ? 'API token updated for page requests.' : 'API token cleared.')
  }, [apiTokenInput, addLog])

  // -----------------------------------------------------------------------
  // Toggle enable
  // -----------------------------------------------------------------------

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

  const handleExportCache = useCallback(async () => {
    setHistoryTransferBusy(true)
    try {
      const download = await downloadChatgptHistoryVolumes((writeVolume) =>
        streamChatgptHistoryExport({ writeVolume }),
      )
      if (!download.cancelled) {
        addLog(
          `Conversation cache exported: ${download.count} volumes, ${download.summary.partialSnapshotCount} partial snapshots, ${download.summary.currentBranchSnapshotCount} current-branch snapshots`,
        )
      }
    } catch (err) {
      addLog(`Failed to export cache: ${err.message}`, 'error')
    } finally {
      setHistoryTransferBusy(false)
    }
  }, [addLog])

  const handleImportCache = useCallback(
    async (e) => {
      const input = e.target
      const files = Array.from(input.files || [])
      if (!files.length) return
      setHistoryTransferBusy(true)
      try {
        const payloads = []
        for (const file of files) {
          payloads.push(JSON.parse(await file.text()))
        }
        const result = await importChatgptHistoryData(payloads)
        addLog(
          `Conversation cache imported successfully: ${result.after.conversationCount} conversations`,
        )
        void loadConversationList()
      } catch (err) {
        addLog(`Failed to import cache: ${err.message}`, 'error')
      } finally {
        input.value = ''
        setHistoryTransferBusy(false)
      }
    },
    [addLog, loadConversationList],
  )

  // -----------------------------------------------------------------------
  // Render
  // -----------------------------------------------------------------------

  const statusClass =
    status === 'connected'
      ? 'status-dot--connected'
      : status === 'connecting'
      ? 'status-dot--connecting'
      : status === 'disabled'
      ? 'status-dot--disabled'
      : 'status-dot--error'

  const showPort = port !== 18080
  const selectedConversationId = conversationIdInput.trim()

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

      <section className="api-server-status">
        <div className="status-row">
          <span className={`status-dot ${statusClass}`} />
          <span className="status-text">
            {t(`bridgeStatus.${status}`, { defaultValue: status })}
          </span>
          <span className="request-count">
            {t('{{count}} requests served', { count: requestCount })}
          </span>
        </div>

        <div className="control-row">
          <label className="toggle-label">
            <input type="checkbox" checked={!!enabled} onChange={toggleEnabled} />
            <span>{t('Enable API Server Bridge')}</span>
          </label>
        </div>

        <div className="url-row">
          <label className="port-label">{t('Port')}:</label>
          <input
            type="text"
            value={portInput}
            onChange={(e) => setPortInput(e.target.value)}
            placeholder="18080"
            disabled={status === 'connected'}
            className="port-input"
          />
          {status !== 'connected' && portInput !== String(port) && (
            <button onClick={savePort} className="btn-save">
              {t('Save')}
            </button>
          )}
          {enabled && status === 'connected' ? (
            <button onClick={disconnect} className="btn-disconnect">
              {t('Disconnect')}
            </button>
          ) : enabled && status !== 'disabled' ? (
            <button onClick={connect} className="btn-connect">
              {t('Connect')}
            </button>
          ) : null}
        </div>

        <div className="url-row">
          <label className="port-label">{t('Bridge Token')}:</label>
          <input
            type="password"
            value={bridgeTokenInput}
            onChange={(e) => setBridgeTokenInput(e.target.value)}
            placeholder={t('Printed by npm run api-server')}
            className="token-input"
            autoComplete="off"
          />
          {bridgeTokenInput.trim() !== bridgeToken && (
            <button onClick={saveBridgeToken} className="btn-save">
              {t('Save')}
            </button>
          )}
        </div>

        <div className="url-row">
          <label className="port-label">{t('API Bearer Token')}:</label>
          <input
            type="password"
            value={apiTokenInput}
            onChange={(e) => setApiTokenInput(e.target.value)}
            placeholder="~/.chatgptbox/gateway-api-token"
            className="token-input"
            autoComplete="off"
          />
          {apiTokenInput.trim() !== apiToken && (
            <button onClick={saveApiToken} className="btn-save">
              {t('Save')}
            </button>
          )}
        </div>
      </section>

      {serverHealth && (
        <section className="api-server-health">
          <h3>{t('Server Health')}</h3>
          <div className="health-grid">
            <div className="health-item">
              <span className="health-label">{t('Status')}</span>
              <span className={`health-value health-${serverHealth.status}`}>
                {serverHealth.status}
              </span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Uptime')}</span>
              <span className="health-value">{serverHealth.server?.uptime}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Bridge')}</span>
              <span className="health-value">{serverHealth.bridge?.type || 'none'}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Total Requests')}</span>
              <span className="health-value">{serverHealth.stats?.total_requests}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Errors')}</span>
              <span
                className={`health-value ${
                  serverHealth.stats?.total_errors > 0 ? 'health-degraded' : ''
                }`}
              >
                {serverHealth.stats?.total_errors}
              </span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Pending')}</span>
              <span className="health-value">{serverHealth.stats?.pending_requests}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Timeout')}</span>
              <span className="health-value">{serverHealth.timeouts?.request_seconds}s</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Thinking Timeout')}</span>
              <span className="health-value">
                {serverHealth.timeouts?.thinking_request_seconds}s
              </span>
            </div>
          </div>
        </section>
      )}

      {diag && !diag.chatgptTabOk && !diag.canFetchChatgpt && (
        <section className="api-server-warn">
          <strong>{t('ChatGPT Web models will not work yet.')}</strong>
          <p>
            {t(
              'This browser is blocking direct requests to chatgpt.com from the extension. Open chatgpt.com in a tab in this browser and sign in so requests can route through a background proxy tab.',
            )}{' '}
            <a href="https://chatgpt.com" target="_blank" rel="noreferrer">
              chatgpt.com
            </a>
          </p>
        </section>
      )}

      <section className="api-server-logs">
        <h3>
          {t('Log')}
          {logs.length > 0 && (
            <button className="btn-clear-logs" onClick={() => setLogs([])}>
              {t('Clear')}
            </button>
          )}
        </h3>
        <div className="log-container">
          {logs.length === 0 && <div className="log-empty">{t('No log entries yet.')}</div>}
          {logs.map((entry, i) => (
            <div key={i} className={`log-entry log-${entry.type}`}>
              <span className="log-time">{entry.time.split('T')[1].split('.')[0]}</span>
              <span className="log-msg">{entry.msg}</span>
            </div>
          ))}
          <div ref={logsEndRef} />
        </div>
      </section>

      <section className="api-server-usage">
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            {t('Usage & setup guide')}
          </summary>
          <ol style={{ marginTop: '10px' }}>
            <li>{t('Enable the API Server Bridge above or in Settings → Local API & MCP')}</li>
            <li>
              {t('Run in a terminal')}:{' '}
              <code>npm run api-server{showPort ? ` -- --port ${port}` : ''}</code>
            </li>
            <li>{t('Copy the bridge token it prints into the field above')}</li>
            <li>
              {t(
                'Copy the separate API token into the API token field for health and conversation requests',
              )}
            </li>
            <li>
              {t(
                'In Settings → Local API & MCP, allow external API access for the engines you need.',
              )}
            </li>
            <li>
              {t('Keep this page open to connect the API server to the enabled web engines.')}
            </li>
            <li>{t('Sign in to the website of each web engine you want to use.')}</li>
            <li>
              {t('Send requests to')} <code>http://127.0.0.1:{port}/v1/chat/completions</code>
            </li>
          </ol>
          <details>
            <summary>{t('Example curl command')}</summary>
            <pre>{`curl http://127.0.0.1:${port}/v1/chat/completions \\
  -H "Authorization: Bearer <API token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-6-thinking",
    "reasoning_effort": "xhigh",
    "messages": [{"role": "user", "content": "Hello!"}],
    "stream": false
  }'`}</pre>
          </details>
          <details>
            <summary>{t('Configuration')}</summary>
            <div className="config-help">
              <p>
                <strong>{t('Port')}:</strong>{' '}
                {t(
                  'Change the port above or in Settings → Local API & MCP, or start the server with',
                )}{' '}
                <code>--port &lt;number&gt;</code> /{' '}
                <code>CHATGPT_GATEWAY_PORT=&lt;number&gt;</code>.
              </p>
              <p>
                <strong>{t('Bridge Token')}:</strong> {t('Stored in')}{' '}
                <code>~/.chatgptbox/gateway-bridge-token</code>; {t('guards the bridge WebSocket.')}
              </p>
              <p>
                <strong>{t('API Bearer Token')}:</strong> {t('Stored in')}{' '}
                <code>~/.chatgptbox/gateway-api-token</code>;{' '}
                {t('sent by HTTP clients, MCP, and Drafts as')}{' '}
                <code>Authorization: Bearer &lt;API token&gt;</code>.
              </p>
              <p>
                <strong>{t('Status and health')}:</strong> {t('Visit')}{' '}
                <code>http://127.0.0.1:{port}/status</code> /{' '}
                <code>http://127.0.0.1:{port}/health</code>.
              </p>
            </div>
          </details>
        </details>
      </section>

      <section className="api-server-conversations">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '8px',
          }}
        >
          <h3 style={{ margin: 0 }}>{t('API Diagnostics & Cache Tools')}</h3>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                void Browser.tabs.create({
                  url: Browser.runtime.getURL('options.html?tab=gateway'),
                })
              }
            >
              {t('Gateway Settings')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                void Browser.tabs.create({
                  url: Browser.runtime.getURL(
                    'options.html?tab=data&section=chatgpt-history-library',
                  ),
                })
              }
            >
              {t('Open History Library')}
            </button>
          </div>
        </div>
        <details className="conversation-help">
          <summary>{t('API diagnostics and full cache backup')}</summary>
          <div className="conversation-toolbar">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void loadConversationList()}
              disabled={conversationListLoading || status !== 'connected'}
            >
              {conversationListLoading ? t('Loading…') : t('Refresh List')}
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleExportCache()}
              disabled={historyTransferBusy}
            >
              {t('Export Cache')}
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={historyTransferBusy}
            >
              {t('Import Cache')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              multiple
              onChange={handleImportCache}
              style={{ display: 'none' }}
            />

            <input
              type="text"
              value={conversationIdInput}
              onChange={(event) => setConversationIdInput(event.target.value)}
              placeholder={t('Conversation ID')}
              className="conversation-input"
            />

            <button
              type="button"
              className="btn-secondary"
              onClick={() => void refreshConversation()}
              disabled={conversationRefreshLoading || status !== 'connected'}
            >
              {conversationRefreshLoading ? t('Refreshing…') : t('Refresh Conversation')}
            </button>
          </div>

          {conversationError && <div className="conversation-error">{conversationError}</div>}

          <div className="conversation-grid">
            <div className="conversation-list">
              {conversationList.length === 0 ? (
                <div className="conversation-empty">{t('No conversation list loaded yet.')}</div>
              ) : (
                conversationList.map((item) => {
                  const active = item.id === selectedConversationId
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`conversation-item ${active ? 'conversation-item-active' : ''}`}
                      onClick={() => {
                        setConversationIdInput(item.id || '')
                        setConversationPayload(item.rawItem || item)
                      }}
                    >
                      <div className="conversation-item-top">
                        <span className="conversation-title">{item.title || t('Untitled')}</span>
                        <span
                          className={`conversation-badge ${
                            item.pending ? 'conversation-badge-pending' : 'conversation-badge-ready'
                          }`}
                        >
                          {item.pending
                            ? t('pending ({{status}})', { status: item.asyncStatus ?? '...' })
                            : t('ready')}
                        </span>
                      </div>
                      <div className="conversation-meta">{item.id}</div>
                      <div className="conversation-meta">
                        {t('Updated')}: {item.updateTime || item.createTime || t('unknown')}
                      </div>
                    </button>
                  )
                })
              )}
            </div>

            <div className="conversation-details">
              {conversationPayload?.text && (
                <div className="conversation-preview">
                  <div className="conversation-preview-label">{t('Extracted Text')}</div>
                  <pre>{conversationPayload.text}</pre>
                </div>
              )}

              <textarea
                readOnly
                rows={16}
                value={conversationPayload ? JSON.stringify(conversationPayload, null, 2) : ''}
                placeholder={t('Conversation details will appear here')}
                className="conversation-json"
              />
            </div>
          </div>
        </details>
        <details className="conversation-help">
          <summary>{t('Example commands')}</summary>
          <pre>{`curl http://127.0.0.1:${port}/status \\
  -H "Authorization: Bearer <API token>"

curl "http://127.0.0.1:${port}/chatgpt/conversations?offset=0&limit=100&order=updated&force_sync=true" \\
  -H "Authorization: Bearer <API token>"

curl -X POST http://127.0.0.1:${port}/chatgpt/conversations \\
  -H "Authorization: Bearer <API token>" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"query":"start a new thread from this note"}'

curl "http://127.0.0.1:${port}/chatgpt/conversations/<conversation-id>?think=true" \\
  -H "Authorization: Bearer <API token>"

curl -X POST http://127.0.0.1:${port}/chatgpt/conversations/<conversation-id>/messages \\
  -H "Authorization: Bearer <API token>" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"query":"continue from the cached thread","think":true}'

curl -X POST http://127.0.0.1:${port}/chatgpt/conversations/<conversation-id>/refresh \\
  -H "Authorization: Bearer <API token>" \\
  -H "Content-Type: application/json" \\
  -d '{"preferResume":false,"think":true}'`}</pre>
        </details>
      </section>
    </div>
  )
}

export default App
