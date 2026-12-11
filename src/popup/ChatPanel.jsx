import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ExternalLink, MessageSquare, PanelRightOpen } from 'lucide-react'
import { v4 as uuidv4 } from 'uuid'
import ConversationCard from '../components/ConversationCard'
import { useConfig } from '../hooks/use-config.mjs'
import { initSession } from '../services/init-session.mjs'
import { createSession } from '../services/local-session.mjs'
import { getSelectionString } from '../config/engine-selection.mjs'
import { evaluateOutboundRedaction } from '../services/outbound-redaction.mjs'
import { readInputDraft, writeInputDraft, removeInputDraft } from '../services/input-drafts.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { cockpitHrefForSession } from '../components/ConversationCard/dsh-decision-state.mjs'

// Popup chat surface (roadmap B / D-19): the popup is first an unblocking
// surface — dsh waiting decisions pin to the top, answerable in two clicks
// from anywhere in the browser — and second a quick-ask chat for pages
// where the floating window cannot live. Draft autosave is a hard
// requirement: no keystroke is ever lost to a blur.

const DSH_PORT_NAME = 'dsh-gateway'

function useDshWaiting(enabled) {
  const [sessions, setSessions] = useState([])
  const [updates, setUpdates] = useState({})
  const [status, setStatus] = useState('connecting')

  useEffect(() => {
    if (!enabled) return
    let port
    let retryTimer = null
    let cancelled = false
    const connect = () => {
      if (cancelled) return
      try {
        port = Browser.runtime.connect({ name: DSH_PORT_NAME })
      } catch {
        return
      }
      port.onMessage.addListener((message) => {
        if (!message || typeof message !== 'object') return
        if (message.type === 'sessions') {
          setSessions(message.items || [])
          setUpdates({})
        } else if (message.type === 'session') {
          setUpdates((prev) => ({ ...prev, [message.summary.sessionId]: message.summary }))
        } else if (message.type === 'hello' || message.type === 'connection') {
          setStatus(message.status)
        }
      })
      port.onDisconnect.addListener(() => {
        if (cancelled) return
        retryTimer = setTimeout(connect, 1000)
      })
    }
    connect()
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      try {
        port?.disconnect()
      } catch {
        // already gone
      }
    }
  }, [enabled])

  const merged = useMemo(() => {
    const byId = new Map(sessions.map((s) => [s.sessionId, s]))
    for (const [id, update] of Object.entries(updates)) {
      byId.set(id, { ...(byId.get(id) || { sessionId: id }), ...update })
    }
    return [...byId.values()]
  }, [sessions, updates])

  const waiting = merged.flatMap((session) =>
    (session.pendingDecisions || []).map((decision) => ({
      ...decision,
      sessionTitle: session.title || session.sessionId.slice(0, 8),
    })),
  )
  return { waiting, status }
}

function WaitingCard({ decision, sessionTitle }) {
  const { t } = useTranslation()
  const cockpitHref = cockpitHrefForSession(Browser.runtime.getURL('dsh.html'), decision.sessionId)
  const respond = (kind, extra) => {
    void Browser.runtime
      .sendMessage({
        type: RuntimeMessage.DshModuleRespond,
        data: {
          kind,
          rpcId: decision.rpcId,
          sessionId: decision.sessionId,
          ...extra,
        },
      })
      .catch(() => {})
  }

  return (
    <div
      className="rounded-lg border p-2.5"
      style={{
        borderColor: 'var(--status-warn-border, #e5a93c)',
        background: 'var(--status-warn-bg, #fff4d6)',
      }}
    >
      <div
        className="flex items-center gap-2 text-xs font-semibold"
        style={{ color: 'var(--status-warn, #9a4a00)' }}
      >
        <AlertTriangle size={13} />
        {decision.kind === 'approval'
          ? `${t('Waiting for you')} · ${decision.toolName}`
          : t('The agent is asking')}
        <span className="font-normal text-muted-foreground truncate ml-auto">{sessionTitle}</span>
      </div>
      {decision.kind === 'approval' && (
        <pre className="mt-1.5 mb-2 max-h-24 overflow-auto text-[11px] whitespace-pre-wrap bg-secondary rounded-md p-1.5">
          {decision.args || '(arguments not captured)'}
        </pre>
      )}
      {decision.kind === 'question' && (
        <p className="mt-1.5 mb-2 text-xs">
          {(decision.questions || []).map((q) => q.question).join(' / ') ||
            t('Open DeepSeek Harness')}
        </p>
      )}
      {decision.kind === 'approval' ? (
        <div className="flex gap-2">
          <button
            type="button"
            className="text-xs px-2.5 py-1 rounded-md font-medium"
            style={{ background: 'var(--status-warn-solid, #9a4a00)', color: '#ffffff' }}
            onClick={() =>
              respond('approval', { approvalId: decision.approvalId, outcome: 'allowed-once' })
            }
          >
            {t('Allow once')}
          </button>
          <button
            type="button"
            className="text-xs px-2.5 py-1 rounded-md border border-border bg-card text-foreground hover:bg-secondary"
            onClick={() =>
              respond('approval', { approvalId: decision.approvalId, outcome: 'rejected' })
            }
          >
            {t('Reject')}
          </button>
          <a
            href={cockpitHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] text-muted-foreground hover:text-foreground self-center ml-auto inline-flex items-center gap-1"
          >
            <ExternalLink size={11} /> {t('Open DeepSeek Harness')}
          </a>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            className="text-xs px-2.5 py-1 rounded-md border border-border bg-card text-foreground hover:bg-secondary"
            onClick={() => respond('question-cancel', {})}
          >
            {t('Dismiss')}
          </button>
          <a
            href={cockpitHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] text-muted-foreground hover:text-foreground self-center inline-flex items-center gap-1"
          >
            <ExternalLink size={11} /> {t('Answer in DeepSeek Harness')}
          </a>
        </div>
      )}
    </div>
  )
}

WaitingCard.propTypes = {
  decision: PropTypes.object.isRequired,
  sessionTitle: PropTypes.string.isRequired,
}

export function ChatPanel() {
  const { t } = useTranslation()
  const config = useConfig()
  const dshEnabled = config.dshModuleEnabled === true
  const { waiting, status } = useDshWaiting(dshEnabled)
  const [session, setSession] = useState(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [pendingRedaction, setPendingRedaction] = useState(null)
  const latestSessionRef = useRef(null)
  const isGeneratingRef = useRef(false)
  const draftFlushRef = useRef(null)
  const redactionCountersRef = useRef({})
  const redactionResolverRef = useRef(null)

  useEffect(
    () => () => {
      redactionResolverRef.current?.('cancel')
      redactionResolverRef.current = null
    },
    [],
  )

  const resolvePopupRedaction = (choice) => {
    const resolver = redactionResolverRef.current
    redactionResolverRef.current = null
    setPendingRedaction(null)
    resolver?.(choice)
  }

  const handleBeforeSend = async ({
    question,
    attachments = [],
    session: activeSession,
    isRetry = false,
  }) => {
    const mode = config?.outboundRedactionMode
    if (!mode || mode === 'off') return { question, attachments, outboundConversationRecords: null }
    const engineSelection = getSelectionString(activeSession)
    let check
    try {
      check = evaluateOutboundRedaction(question, {
        config,
        engineSelection,
        conversationRecords: activeSession?.conversationRecords,
        isRetry,
        counters: redactionCountersRef.current,
      })
    } catch (error) {
      check = {
        action: 'block',
        reason: error?.message || t('Outbound redaction blocked this message.'),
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
      redactionResolverRef.current = resolve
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
    return { cancel: true }
  }

  useEffect(() => {
    if (!config.modelName && !config.apiMode) return
    const next = initSession({
      modelName: config.modelName,
      apiMode: config.apiMode,
      extraCustomModelName: config.customModelName,
    })
    latestSessionRef.current = next
    isGeneratingRef.current = false
    setIsGenerating(false)
    setSession(next)
  }, [config.modelName, config.apiMode, config.customModelName])

  const continueInPanel = async () => {
    if (isGeneratingRef.current) return
    try {
      await draftFlushRef.current?.()
    } catch {
      /* continue handoff even if pending flush fails */
    }
    if (isGeneratingRef.current) return
    const activeSession = latestSessionRef.current || session
    const hasHistory = activeSession?.conversationRecords?.length > 0
    const draftText = await readInputDraft('inputbox-draft:popup-draft').catch(() => '')
    const hasDraft = typeof draftText === 'string' && draftText.length > 0
    const shouldSeedStore = hasHistory || hasDraft
    if (shouldSeedStore) {
      const nextSessionId = uuidv4()
      const storedSession = {
        ...(activeSession ||
          initSession({
            modelName: config.modelName,
            apiMode: config.apiMode,
            extraCustomModelName: config.customModelName,
          })),
        sessionName: new Date().toLocaleString(),
        autoClean: false,
        sessionId: nextSessionId,
      }
      await createSession(storedSession)
      if (hasDraft) {
        await writeInputDraft(`inputbox-draft:independent-draft-${nextSessionId}`, draftText).catch(
          () => {},
        )
        await removeInputDraft('inputbox-draft:popup-draft').catch(() => {})
      }
    }
    const url =
      Browser.runtime.getURL('IndependentPanel.html') + (shouldSeedStore ? '?from=store' : '')
    await Browser.runtime
      .sendMessage({ type: RuntimeMessage.OpenUrl, data: { url } })
      .catch(() => Browser.tabs.create({ url }))
  }

  return (
    <div className="flex flex-col h-full">
      {dshEnabled && waiting.length > 0 && (
        <div className="px-3 pt-3 space-y-2 shrink-0">
          {waiting.map((decision) => (
            <WaitingCard
              key={`${decision.kind}:${decision.approvalId ?? decision.rpcId}`}
              decision={decision}
              sessionTitle={decision.sessionTitle}
            />
          ))}
        </div>
      )}

      {pendingRedaction && (
        <div
          role="alert"
          className="mx-3 mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs space-y-2 shrink-0"
        >
          <div className="font-medium text-foreground">
            {pendingRedaction.check.action === 'block'
              ? pendingRedaction.check.reason ||
                t('Outbound redaction blocked this message.')
              : t('Sensitive content detected ({{count}} match(es)) before sending.', {
                  count: pendingRedaction.check.matches?.length || 0,
                })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {pendingRedaction.check.redactedText && (
              <button
                type="button"
                onClick={() => resolvePopupRedaction('redacted')}
                className="px-2.5 py-1 rounded-md bg-primary text-primary-foreground text-[11px] font-medium"
              >
                {t('Redact & Send')}
              </button>
            )}
            {pendingRedaction.check.localFallbackEngine && (
              <button
                type="button"
                onClick={() => resolvePopupRedaction('local')}
                className="px-2.5 py-1 rounded-md border border-border bg-card text-foreground text-[11px]"
              >
                {t('Use local model')}
              </button>
            )}
            {pendingRedaction.check.action !== 'block' && !pendingRedaction.check.hasSecrets && (
              <button
                type="button"
                onClick={() => resolvePopupRedaction('original')}
                className="px-2.5 py-1 rounded-md border border-border bg-card text-foreground text-[11px]"
              >
                {t('Send original')}
              </button>
            )}
            <button
              type="button"
              onClick={() => resolvePopupRedaction('cancel')}
              className="px-2.5 py-1 rounded-md border border-border bg-card text-muted-foreground text-[11px]"
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 chatgptbox-container">
        {session && (
          <ConversationCard
            session={session}
            notClampSize={true}
            pageMode={true}
            draftKey="popup-draft"
            draftFlushRef={draftFlushRef}
            beforeSend={handleBeforeSend}
            onUpdate={(_port, nextSession, items = []) => {
              if (nextSession) latestSessionRef.current = nextSession
              const last = Array.isArray(items) ? items.at(-1) : null
              const busy = Boolean(last && last.type === 'answer' && !last.done)
              isGeneratingRef.current = busy
              setIsGenerating((prev) => (prev === busy ? prev : busy))
            }}
          />
        )}
      </div>

      <div className="px-3 py-1.5 border-t border-border bg-card/70 flex items-center justify-between gap-2 shrink-0">
        {dshEnabled && status !== 'online' && waiting.length === 0 ? (
          <p className="text-[11px] text-muted-foreground truncate">
            <MessageSquare size={11} className="inline mr-1" />
            {t('DeepSeek Harness is offline — quick ask uses your default engine.')}
          </p>
        ) : (
          <span className="text-[11px] text-muted-foreground truncate">
            {t('Drafts stay saved while switching tabs')}
          </span>
        )}
        <button
          type="button"
          disabled={isGenerating}
          title={
            isGenerating
              ? t('Wait for or stop the current response before continuing in Panel')
              : undefined
          }
          onClick={() => void continueInPanel()}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline shrink-0 disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
        >
          <PanelRightOpen size={12} />
          {t('Continue in Panel')}
        </button>
      </div>
    </div>
  )
}
