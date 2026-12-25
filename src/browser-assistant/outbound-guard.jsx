// On-demand outbound redaction guard hook & inline confirmation banner for
// content-script UI surfaces (BrowserAssistant follow-ups, FloatingToolbar,
// Region Screenshot, DecisionCard).
// Lives in src/browser-assistant/ (content-script-ui.js) — NEVER imported by
// src/components/ (shared.js) so re2js stays strictly out of shared.js.

import { useCallback, useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import FloatingToolbar from '../components/FloatingToolbar'
import DecisionCard from '../components/DecisionCard'
import { registerGuardedFloatingToolbar } from '../components/ConversationCard/CardHeader.jsx'
import { getUserConfig } from '../config/storage.mjs'
import { getSelectionString } from '../config/engine-selection.mjs'
import { evaluateOutboundRedaction } from '../services/outbound-redaction.mjs'

const BANNER_STYLE = {
  margin: '8px 12px',
  padding: '10px 12px',
  borderRadius: '10px',
  border: '1px solid var(--status-warn-border, #e5a93c)',
  background: 'var(--status-warn-bg, #fff4d6)',
  color: 'var(--foreground, #1c2024)',
  fontSize: '12px',
  lineHeight: '1.45',
}

const BTN_STYLE = {
  appearance: 'none',
  border: '1px solid var(--border, #d7e0ea)',
  background: 'var(--card, #ffffff)',
  color: 'var(--foreground, #1c2024)',
  borderRadius: '7px',
  padding: '4px 9px',
  font: 'inherit',
  fontSize: '11.5px',
  cursor: 'pointer',
}

const PRIMARY_BTN_STYLE = {
  ...BTN_STYLE,
  background: 'var(--primary, #2563eb)',
  borderColor: 'var(--primary, #2563eb)',
  color: 'var(--primary-foreground, #ffffff)',
  fontWeight: 600,
}

export function OutboundGuardBanner({ pendingRedaction, onResolve }) {
  const { t } = useTranslation()
  if (!pendingRedaction?.check) return null
  const { check } = pendingRedaction
  return (
    <div role="alert" style={BANNER_STYLE}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontWeight: 600,
          color: 'var(--status-warn, #9a4a00)',
          marginBottom: '4px',
        }}
      >
        <ShieldAlert size={14} />
        <span>
          {check.action === 'block'
            ? t('Outbound redaction blocked this message.')
            : t('Sensitive content detected ({{count}} match(es)) before sending.', {
                count: check.matches?.length || 0,
              })}
        </span>
      </div>
      {check.reason && <p style={{ margin: '0 0 8px' }}>{t(check.reason)}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        {(check.redactedText || check.redactedConversationRecords) && (
          <button
            type="button"
            style={PRIMARY_BTN_STYLE}
            onClick={() => onResolve('redacted')}
          >
            {t('Redact & Send')}
          </button>
        )}
        {check.localFallbackEngine && (
          <button type="button" style={BTN_STYLE} onClick={() => onResolve('local')}>
            {t('Use local model')}
          </button>
        )}
        {check.action !== 'block' && !check.hasSecrets && (
          <button type="button" style={BTN_STYLE} onClick={() => onResolve('original')}>
            {t('Send original')}
          </button>
        )}
        <button type="button" style={BTN_STYLE} onClick={() => onResolve('cancel')}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  )
}

OutboundGuardBanner.propTypes = {
  pendingRedaction: PropTypes.object,
  onResolve: PropTypes.func.isRequired,
}

export function useOutboundRedactionGuard({ hostname = '', skipInitial = false } = {}) {
  const [pendingRedaction, setPendingRedaction] = useState(null)
  const countersRef = useRef({})
  const resolverRef = useRef(null)

  useEffect(
    () => () => {
      resolverRef.current?.('cancel')
      resolverRef.current = null
    },
    [],
  )

  const resolveRedaction = useCallback((choice) => {
    const resolver = resolverRef.current
    resolverRef.current = null
    setPendingRedaction(null)
    resolver?.(choice)
  }, [])

  const beforeSend = useCallback(
    async ({ question, attachments = [], session, isInitial = false, isRetry = false }) => {
      if (skipInitial && isInitial) {
        return { question, attachments }
      }
      const latest = await getUserConfig().catch(() => ({}))
      const engineSelection = getSelectionString(session)
      const resolvedHost =
        hostname ||
        (() => {
          try {
            return session?.sourceUrl
              ? new URL(session.sourceUrl).hostname
              : typeof location !== 'undefined'
              ? location.hostname
              : ''
          } catch {
            return ''
          }
        })()

      let check
      try {
        check = evaluateOutboundRedaction(question, {
          config: latest,
          hostname: resolvedHost,
          engineSelection,
          conversationRecords: session?.conversationRecords,
          isRetry,
          counters: countersRef.current,
        })
      } catch (error) {
        check = {
          action: 'block',
          reason: error?.message || 'Outbound redaction blocked this message.',
          matches: [],
        }
      }

      if (check.action === 'allow') {
        return { question: check.text ?? question, attachments, outboundConversationRecords: null }
      }
      if (check.action === 'redacted') {
        return {
          question: check.redactedText,
          displayQuestion: check.redactedText,
          attachments,
          outboundConversationRecords: check.redactedConversationRecords || null,
        }
      }
      if (check.action === 'switch_local' && check.localFallbackEngine) {
        return {
          question,
          attachments,
          engineSelection: check.localFallbackEngine,
          outboundConversationRecords: null,
        }
      }

      const choice = await new Promise((resolve) => {
        resolverRef.current?.('cancel')
        resolverRef.current = resolve
        setPendingRedaction({ check })
      })

      if (choice === 'redacted' && (check.redactedText || check.redactedConversationRecords)) {
        return {
          question: check.redactedText ?? question,
          displayQuestion: check.redactedText ?? question,
          attachments,
          outboundConversationRecords: check.redactedConversationRecords || null,
        }
      }
      if (choice === 'local' && check.localFallbackEngine) {
        return {
          question,
          attachments,
          engineSelection: check.localFallbackEngine,
          outboundConversationRecords: null,
        }
      }
      if (choice === 'original' && check.action !== 'block' && !check.hasSecrets) {
        return { question, attachments, outboundConversationRecords: null }
      }
      return {
        cancel: true,
        ...(check.action === 'block' && check.reason ? { reason: check.reason } : {}),
      }
    },
    [hostname, skipInitial],
  )

  const banner = pendingRedaction ? (
    <OutboundGuardBanner pendingRedaction={pendingRedaction} onResolve={resolveRedaction} />
  ) : null

  return { beforeSend, pendingRedaction, resolveRedaction, banner }
}

export function GuardedFloatingToolbar(props) {
  const { beforeSend, banner } = useOutboundRedactionGuard({
    hostname: typeof location !== 'undefined' ? location.hostname : '',
  })
  return <FloatingToolbar {...props} beforeSend={beforeSend} topBanner={banner} />
}

registerGuardedFloatingToolbar(GuardedFloatingToolbar)

export function GuardedDecisionCard(props) {
  const { beforeSend, banner } = useOutboundRedactionGuard({
    hostname: typeof location !== 'undefined' ? location.hostname : '',
  })
  return <DecisionCard {...props} beforeSend={beforeSend} topBanner={banner} />
}
