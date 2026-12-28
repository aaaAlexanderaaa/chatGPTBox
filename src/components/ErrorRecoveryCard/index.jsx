// Inline actionable error recovery card.
// Classifies common auth, rate-limit, local-server, and write-hold errors into
// clear 1-click next actions while strictly honoring real-account safety (never
// auto-replaying uncertain writes).

import { useState } from 'react'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { Check, Copy, ExternalLink, RefreshCw, Settings } from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { copyTextWhenReady } from '../../utils/clipboard.mjs'

export function classifyErrorRecovery(rawError) {
  const text = String(rawError || '')
  const lower = text.toLowerCase()

  if (
    /uncertain|unresolved|write hold|do not replay|inspect before/i.test(text) ||
    lower.includes('binding_changed')
  ) {
    return {
      kind: 'write-hold',
      canAutoRetry: false,
      summary: 'A previous request may still be pending on the remote account. Inspect it before sending again.',
      settingsTab: 'engines',
    }
  }

  if (
    (lower.includes('grok.com') || lower.includes('grok web')) &&
    (lower.includes('login') ||
      lower.includes('not logged in') ||
      lower.includes('401') ||
      lower.includes('403') ||
      lower.includes('cloudflare'))
  ) {
    return {
      kind: 'web-auth',
      canAutoRetry: true,
      loginUrl: 'https://grok.com',
      loginLabel: 'Open Grok login',
      summary: 'Your Grok Web session needs to be refreshed.',
    }
  }

  if (
    lower.includes('gemini') &&
    (lower.includes('login') ||
      lower.includes('not logged in') ||
      lower.includes('page-check') ||
      lower.includes('rebind'))
  ) {
    return {
      kind: 'web-auth',
      canAutoRetry: false,
      loginUrl: 'https://gemini.google.com',
      loginLabel: 'Open Gemini',
      settingsTab: 'geminiweb',
      summary: 'Gemini Web needs a live account check in Settings before sending.',
    }
  }

  if (
    !lower.includes('grok.com') &&
    !lower.includes('grok web') &&
    !lower.includes('gemini') &&
    (lower.includes('cloudflare') ||
      lower.includes('chatgpt_web_token_expired') ||
      lower.includes('please login') ||
      lower.includes('not logged in') ||
      (lower.includes('chatgpt.com') && (lower.includes('401') || lower.includes('403'))))
  ) {
    return {
      kind: 'web-auth',
      canAutoRetry: true,
      loginUrl: 'https://chatgpt.com',
      loginLabel: 'Open ChatGPT login',
      summary: 'Your ChatGPT Web session needs a fresh login or security check.',
    }
  }

  if (
    lower.includes('11434') ||
    (lower.includes('ollama') && (lower.includes('failed to fetch') || lower.includes('econnrefused') || lower.includes('network')))
  ) {
    return {
      kind: 'local-offline',
      canAutoRetry: true,
      command: 'ollama serve',
      summary: 'Local Ollama server is not responding on port 11434.',
    }
  }

  if (lower.includes('18080')) {
    return {
      kind: 'local-offline',
      canAutoRetry: true,
      command: 'npm run api-server',
      summary: 'Local gateway bridge is not running.',
      settingsTab: 'gateway',
    }
  }

  if (
    lower.includes('api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('unauthorized') ||
    /\b401\b/.test(text) ||
    lower.includes('engine is unavailable') ||
    lower.includes('engine_disabled')
  ) {
    return {
      kind: 'api-auth',
      canAutoRetry: false,
      settingsTab: 'engines',
      summary: 'Check your API key or select an enabled model in Settings → Engines & API.',
    }
  }

  if (
    /\b429\b/.test(text) ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return {
      kind: 'transient',
      canAutoRetry: true,
      settingsTab: 'engines',
      summary: 'The provider rate-limited or timed out. Retry in a moment or switch models.',
    }
  }

  return {
    kind: 'generic',
    canAutoRetry: true,
    summary: '',
  }
}

export function ErrorRecoveryCard({ errorText, onRetry }) {
  const { t } = useTranslation()
  const [copiedCmd, setCopiedCmd] = useState(false)
  const recovery = classifyErrorRecovery(errorText)

  const openUrlInTab = (url) => {
    void Browser.runtime
      .sendMessage({ type: RuntimeMessage.OpenUrl, data: { url } })
      .catch(() => {
        if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer')
      })
  }

  const openSettings = (tab = 'engines') => {
    const url = Browser.runtime.getURL(`options.html?tab=${encodeURIComponent(tab)}&settings_only=true`)
    openUrlInTab(url)
  }

  const hasActions = Boolean(
    recovery.loginUrl ||
      recovery.command ||
      recovery.settingsTab ||
      (onRetry && recovery.canAutoRetry),
  )

  if (!hasActions && !recovery.summary) return null

  return (
    <div
      className="chatgptbox-error-recovery"
      style={{
        marginTop: '8px',
        padding: '8px 10px',
        borderRadius: '8px',
        border: '1px solid var(--border, #d7e0ea)',
        background: 'var(--secondary, #f6f8fb)',
        fontSize: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      }}
    >
      {recovery.summary && (
        <div style={{ color: 'var(--foreground, #1c2024)' }}>{t(recovery.summary)}</div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
        {recovery.loginUrl && (
          <button
            type="button"
            onClick={() => openUrlInTab(recovery.loginUrl)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '7px',
              border: '1px solid var(--primary, #0071e3)',
              background: 'var(--primary, #0071e3)',
              color: 'var(--primary-foreground, #ffffff)',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            <ExternalLink size={12} />
            {t(recovery.loginLabel || 'Open login')}
          </button>
        )}
        {recovery.command && (
          <button
            type="button"
            onClick={() => {
              void copyTextWhenReady(() => recovery.command)
                .then(() => {
                  setCopiedCmd(true)
                  setTimeout(() => setCopiedCmd(false), 1800)
                })
                .catch(() => {})
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '7px',
              border: '1px solid var(--border, #d7e0ea)',
              background: 'var(--card, #ffffff)',
              color: 'var(--foreground, #1c2024)',
              fontSize: '12px',
              fontFamily: 'var(--font-mono, ui-monospace, monospace)',
              cursor: 'pointer',
            }}
          >
            {copiedCmd ? <Check size={12} /> : <Copy size={12} />}
            {copiedCmd ? t('Copied') : recovery.command}
          </button>
        )}
        {recovery.settingsTab && (
          <button
            type="button"
            onClick={() => openSettings(recovery.settingsTab)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '7px',
              border: '1px solid var(--border, #d7e0ea)',
              background: 'var(--card, #ffffff)',
              color: 'var(--foreground, #1c2024)',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            <Settings size={12} />
            {t('Open Settings')}
          </button>
        )}
        {onRetry && recovery.canAutoRetry && (
          <button
            type="button"
            onClick={onRetry}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '7px',
              border: '1px solid var(--border, #d7e0ea)',
              background: 'var(--card, #ffffff)',
              color: 'var(--foreground, #1c2024)',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={12} />
            {t('Retry')}
          </button>
        )}
      </div>
    </div>
  )
}

ErrorRecoveryCard.propTypes = {
  errorText: PropTypes.string.isRequired,
  onRetry: PropTypes.func,
}
