import PropTypes from 'prop-types'
import { useCallback, useEffect, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { Check, Copy, ExternalLink, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { parseIntWithClamp } from '../../utils/index.mjs'
import {
  CONFIG_LIMITS,
  DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
} from '../../config/limits.mjs'
import {
  DisclosureSection,
  NumberRow,
  SettingRow,
  SettingSection,
  ToggleRow,
} from '../../popup/components/SettingComponents.jsx'
import { EngineAccessPanel } from '../../popup/components/EngineAccessPanel.jsx'
import { Button } from '../../components/ui/Button.jsx'

const INPUT_CLASS =
  'h-9 px-3 text-sm bg-input border border-border rounded-lg text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary'

export function GatewayPage({ config, updateConfig, expandedSection = '', openNonce = 0 }) {
  const { t } = useTranslation()
  const [bridgeTabOpen, setBridgeTabOpen] = useState(false)
  const [showBridgeToken, setShowBridgeToken] = useState(false)
  const [showApiToken, setShowApiToken] = useState(false)
  const [bridgeTokenDraft, setBridgeTokenDraft] = useState(config.apiServerBridgeToken || '')
  const [apiTokenDraft, setApiTokenDraft] = useState(config.apiServerApiToken || '')
  const [copiedId, setCopiedId] = useState('')

  useEffect(() => {
    setBridgeTokenDraft(config.apiServerBridgeToken || '')
  }, [config.apiServerBridgeToken])

  useEffect(() => {
    setApiTokenDraft(config.apiServerApiToken || '')
  }, [config.apiServerApiToken])

  const commitBridgeToken = (raw = bridgeTokenDraft) => {
    const trimmed = String(raw || '').trim()
    setBridgeTokenDraft(trimmed)
    if (trimmed !== (config.apiServerBridgeToken || '')) {
      updateConfig({ apiServerBridgeToken: trimmed })
    }
  }

  const commitApiToken = (raw = apiTokenDraft) => {
    const trimmed = String(raw || '').trim()
    setApiTokenDraft(trimmed)
    if (trimmed !== (config.apiServerApiToken || '')) {
      updateConfig({ apiServerApiToken: trimmed })
    }
  }

  const port = parseIntWithClamp(
    config.apiServerPort,
    CONFIG_LIMITS.apiServerPort.default,
    CONFIG_LIMITS.apiServerPort.min,
    CONFIG_LIMITS.apiServerPort.max,
  )
  const requestTimeout = parseIntWithClamp(
    config.apiServerRequestTimeoutSeconds,
    DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
    MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
    MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  )
  const thinkingTimeout = parseIntWithClamp(
    config.apiServerThinkingTimeoutSeconds,
    DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
    MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
    MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  )

  const checkBridgeTab = useCallback(async () => {
    try {
      const urlPattern = `${Browser.runtime.getURL('ApiServer.html')}*`
      const tabs = await Browser.tabs.query({ url: [urlPattern] })
      setBridgeTabOpen(Array.isArray(tabs) && tabs.length > 0)
    } catch {
      setBridgeTabOpen(false)
    }
  }, [])

  useEffect(() => {
    void checkBridgeTab()
    const onFocus = () => void checkBridgeTab()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [checkBridgeTab])

  const openBridgeConsole = async () => {
    await Browser.runtime.sendMessage({ type: RuntimeMessage.OpenApiServer }).catch(() => {})
    setTimeout(() => void checkBridgeTab(), 400)
  }

  const copySnippet = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((curr) => (curr === id ? '' : curr)), 1800)
    } catch {
      // Ignore clipboard write errors
    }
  }

  const curlSnippet = `curl http://127.0.0.1:${port}/v1/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${
    config.apiServerApiToken || '<API_TOKEN>'
  }" \\\n  -d '{"model":"chatgptweb/gpt-6-thinking","messages":[{"role":"user","content":"Hello"}]}'`

  const startCmd =
    port === CONFIG_LIMITS.apiServerPort.default
      ? 'npm run api-server'
      : `CHATGPT_GATEWAY_PORT=${port} npm run api-server`

  return (
    <div className="space-y-5" id="api-server-bridge">
      {/* Bridge Status & Connection Settings */}
      <div className="settings-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary/35 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                bridgeTabOpen && config.apiServerEnabled
                  ? 'bg-emerald-500'
                  : bridgeTabOpen
                  ? 'bg-amber-500'
                  : 'bg-muted-foreground/40'
              }`}
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {bridgeTabOpen
                  ? config.apiServerEnabled
                    ? t('Bridge console tab open (auto-connect enabled)')
                    : t('Bridge console tab open (auto-connect paused)')
                  : t('Bridge console tab is closed')}
              </p>
              <p className="text-xs text-muted-foreground font-mono">
                http://127.0.0.1:{port}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void checkBridgeTab()}
              aria-label={t('Refresh status')}
              title={t('Refresh status')}
              className="p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <Button variant="secondary" size="sm" onClick={() => void openBridgeConsole()}>
              <ExternalLink className="w-3.5 h-3.5" />
              {bridgeTabOpen ? t('Focus Bridge Console') : t('Open Bridge Console')}
            </Button>
          </div>
        </div>

        <SettingSection
          title={t('Bridge Connection')}
          description={t(
            'Changes sync live with an open API Bridge tab. Both HTTP API and MCP share this local bridge.',
          )}
        >
          <ToggleRow
            label={t('Enable API Server Bridge')}
            hint={t('Automatically connects when the Bridge Console tab is open')}
            checked={config.apiServerEnabled === true}
            onChange={(enabled) => updateConfig({ apiServerEnabled: enabled })}
          />

          <NumberRow
            label={t('Local Port')}
            hint={t('Loopback port for the local Node.js API server (default 18080)')}
            value={port}
            min={CONFIG_LIMITS.apiServerPort.min}
            max={CONFIG_LIMITS.apiServerPort.max}
            step={1}
            onChange={(raw) =>
              updateConfig({
                apiServerPort: parseIntWithClamp(
                  raw,
                  port,
                  CONFIG_LIMITS.apiServerPort.min,
                  CONFIG_LIMITS.apiServerPort.max,
                ),
              })
            }
          />

          <SettingRow
            label={t('Bridge Token')}
            hint={t('Shared secret between the extension bridge tab and local Node server')}
            htmlFor="gateway-bridge-token"
          >
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <input
                id="gateway-bridge-token"
                type={showBridgeToken ? 'text' : 'password'}
                value={bridgeTokenDraft}
                onInput={(e) => setBridgeTokenDraft(e.currentTarget.value)}
                onBlur={() => commitBridgeToken()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitBridgeToken()
                  }
                }}
                placeholder={t('Printed by npm run api-server')}
                className={`${INPUT_CLASS} w-full sm:w-52 max-w-full`}
              />
              <button
                type="button"
                aria-label={showBridgeToken ? t('Hide') : t('Show')}
                onClick={() => setShowBridgeToken((v) => !v)}
                className="p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground shrink-0"
              >
                {showBridgeToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {bridgeTokenDraft.trim() !== (config.apiServerBridgeToken || '') && (
                <button
                  type="button"
                  onClick={() => commitBridgeToken()}
                  className="px-2.5 h-9 text-xs rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 shrink-0"
                >
                  {t('Save')}
                </button>
              )}
            </div>
          </SettingRow>

          <SettingRow
            label={t('API Bearer Token')}
            hint={t('Required Authorization header for external HTTP / MCP clients')}
            htmlFor="gateway-api-token"
          >
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <input
                id="gateway-api-token"
                type={showApiToken ? 'text' : 'password'}
                value={apiTokenDraft}
                onInput={(e) => setApiTokenDraft(e.currentTarget.value)}
                onBlur={() => commitApiToken()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitApiToken()
                  }
                }}
                placeholder="~/.chatgptbox/gateway-api-token"
                className={`${INPUT_CLASS} w-full sm:w-52 max-w-full`}
              />
              <button
                type="button"
                aria-label={showApiToken ? t('Hide') : t('Show')}
                onClick={() => setShowApiToken((v) => !v)}
                className="p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground shrink-0"
              >
                {showApiToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {apiTokenDraft.trim() !== (config.apiServerApiToken || '') && (
                <button
                  type="button"
                  onClick={() => commitApiToken()}
                  className="px-2.5 h-9 text-xs rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 shrink-0"
                >
                  {t('Save')}
                </button>
              )}
            </div>
          </SettingRow>
        </SettingSection>
      </div>

      {/* External Engine Access (Consolidated here from EnginesTab) */}
      <div className="settings-card">
        <EngineAccessPanel />
      </div>

      {/* Timeouts & History Drawer */}
      <DisclosureSection
        id="gateway-timeouts"
        title={t('Timeouts & Conversation History')}
        summary={`${requestTimeout}s / ${thinkingTimeout}s · ${
          config.apiServerKeepHistory ? t('Keep history') : t('Temporary chats')
        }`}
        forceOpen={expandedSection === 'gateway-timeouts'}
        openNonce={openNonce}
      >
        <ToggleRow
          label={t('Keep API Server chats in ChatGPT history')}
          hint={t(
            'ChatGPT-only. When enabled, bridge requests create visible chats in your ChatGPT history instead of temporary conversations.',
          )}
          checked={config.apiServerKeepHistory === true}
          onChange={(value) => updateConfig({ apiServerKeepHistory: value })}
        />

        <NumberRow
          label={t('API request timeout (s)')}
          hint={t('How long the local API Server waits before failing non-thinking requests')}
          value={requestTimeout}
          min={MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS}
          max={MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS}
          step={15}
          onChange={(raw) =>
            updateConfig({
              apiServerRequestTimeoutSeconds: parseIntWithClamp(
                raw,
                requestTimeout,
                MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
                MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
              ),
            })
          }
        />

        <NumberRow
          label={t('Thinking request timeout (s)')}
          hint={t('How long the local API Server waits before failing high-effort thinking requests')}
          value={thinkingTimeout}
          min={MIN_API_SERVER_THINKING_TIMEOUT_SECONDS}
          max={MAX_API_SERVER_THINKING_TIMEOUT_SECONDS}
          step={15}
          onChange={(raw) =>
            updateConfig({
              apiServerThinkingTimeoutSeconds: parseIntWithClamp(
                raw,
                thinkingTimeout,
                MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
                MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
              ),
            })
          }
        />
      </DisclosureSection>

      {/* Quick Start Snippets Drawer */}
      <DisclosureSection
        id="gateway-snippets"
        title={t('Quick Start Commands (CLI & MCP)')}
        summary={`127.0.0.1:${port}`}
        forceOpen={expandedSection === 'gateway-snippets'}
        openNonce={openNonce}
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">{t('Start local API server')}</span>
              <button
                type="button"
                onClick={() => void copySnippet('start', startCmd)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {copiedId === 'start' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'start' ? t('Copied') : t('Copy')}
              </button>
            </div>
            <pre className="rounded-lg border border-border bg-secondary/40 p-2.5 text-xs font-mono overflow-x-auto text-foreground">
              {startCmd}
            </pre>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">{t('Test request (curl)')}</span>
              <button
                type="button"
                onClick={() => void copySnippet('curl', curlSnippet)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {copiedId === 'curl' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedId === 'curl' ? t('Copied') : t('Copy')}
              </button>
            </div>
            <pre className="rounded-lg border border-border bg-secondary/40 p-2.5 text-xs font-mono overflow-x-auto text-foreground">
              {curlSnippet}
            </pre>
          </div>
        </div>
      </DisclosureSection>
    </div>
  )
}

GatewayPage.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
