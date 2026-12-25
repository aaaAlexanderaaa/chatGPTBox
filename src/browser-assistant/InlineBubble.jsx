// Inline Shadow DOM Streaming Result Bubble backed by background assistant-task-service.
// Closing the bubble never destroys a running task — it continues in the background
// and appears in the Side Panel's async task inbox.

import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import {
  BookmarkPlus,
  Check,
  Copy,
  Cpu,
  PanelRightOpen,
  RefreshCw,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react'
import MarkdownRender from '../components/MarkdownRender/markdown.jsx'
import { copyTextWhenReady } from '../utils/clipboard.mjs'
import { getUserConfig, setUserConfig } from '../config/storage.mjs'
import {
  engineSelectionLabel,
  listEnabledEngineSelections,
} from '../config/engine-selection.mjs'
import {
  cancelAssistantTask,
  requestAssistantTaskHandoff,
  resolveDualTrackEngine,
  startAssistantTask,
  subscribeAssistantTasks,
} from '../services/assistant-tasks.mjs'
import { evaluateOutboundRedaction } from '../services/outbound-redaction.mjs'
import { saveFunctionPatch } from './catalog.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'

export const INLINE_BUBBLE_CSS = `
.cb-bubble {
  width: min(460px, calc(100vw - 24px));
  max-height: min(68vh, 560px);
  display: flex;
  flex-direction: column;
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  border-radius: 14px;
  box-shadow: var(--cb-shadow);
  overflow: hidden;
  font-family: var(--cb-font);
  font-size: 14px;
  line-height: 1.55;
}
.cb-bubble-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--cb-border);
  background: var(--cb-bg-subtle);
}
.cb-bubble-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
}
.cb-bubble-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--cb-accent-soft);
  color: var(--cb-accent-ink);
  white-space: nowrap;
}
.cb-bubble-body {
  flex: 1;
  min-height: 80px;
  overflow-y: auto;
  padding: 12px 14px;
}
.cb-bubble .chatgptbox-container {
  margin-bottom: 0;
}
.cb-bubble .markdown-body {
  background: transparent;
  padding: 0;
}
.cb-bubble-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--cb-fg-muted);
  margin-bottom: 8px;
}
.cb-bubble-guard {
  border: 1px solid var(--cb-warn);
  background: var(--cb-warn-bg);
  color: var(--cb-fg);
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12px;
}
.cb-bubble-guard-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: var(--cb-warn);
  margin-bottom: 6px;
}
.cb-bubble-guard-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.cb-bubble-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-top: 1px solid var(--cb-border);
  background: var(--cb-bg-subtle);
}
.cb-bubble-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--cb-border);
  background: var(--cb-bg);
  color: var(--cb-fg);
  border-radius: 8px;
  padding: 4px 9px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.cb-bubble-btn:hover {
  background: var(--cb-bg-frame);
}
.cb-bubble-btn.is-primary {
  background: var(--cb-primary);
  border-color: var(--cb-primary);
  color: var(--cb-primary-fg);
}
.cb-bubble-btn.is-danger {
  background: var(--cb-danger-bg);
  border-color: var(--cb-danger);
  color: var(--cb-danger);
}
.cb-bubble-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.cb-bubble-select {
  border: 1px solid var(--cb-border);
  background: var(--cb-bg);
  color: var(--cb-fg);
  border-radius: 8px;
  padding: 4px 6px;
  font: inherit;
  font-size: 12px;
  max-width: 150px;
}
.cb-bubble-save-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-top: 1px solid var(--cb-border);
  background: var(--cb-bg);
}
.cb-bubble-save-input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--cb-border);
  background: var(--cb-bg-subtle);
  color: var(--cb-fg);
  border-radius: 7px;
  padding: 5px 8px;
  font: inherit;
  font-size: 12px;
}
.cb-bubble-error {
  color: var(--cb-danger);
  background: var(--cb-danger-bg);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
}
`

const PHASE_LABELS = {
  preparing: 'Preparing request...',
  submitted: 'Request submitted...',
  thinking: 'Thinking...',
  streaming: 'Generating...',
  completed: 'Completed',
  stopped: 'Stopped',
  incomplete: 'Incomplete response',
  failed: 'Request failed',
}

export function formatMarkdownWithSource(answer, { title, url }) {
  const safeTitle = String(title || url || 'Source').replace(/[[\]]/g, '')
  const header = url ? `> Source: [${safeTitle}](${url})\n\n` : ''
  return `${header}${String(answer || '').trim()}`
}

export function InlineBubble({
  title,
  prompt,
  instruction,
  scope = 'selection',
  functionId = '',
  intent = 'fast',
  sourceUrl = '',
  sourceTitle = '',
  fnEngine = '',
  siteEngine = '',
  attachments = [],
  initialConfig,
  onClose,
}) {
  const { t } = useTranslation()
  const [config, setConfig] = useState(initialConfig)
  const [task, setTask] = useState(null)
  const [taskId, setTaskId] = useState(null)
  const [guardCheck, setGuardCheck] = useState(null)
  const [error, setError] = useState('')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [copiedMode, setCopiedMode] = useState('')
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState(title || '')
  const [savedNotice, setSavedNotice] = useState(false)
  const startedAtRef = useRef(Date.now())
  const dispatchedRef = useRef(false)
  const sectionRef = useRef(null)

  const engineOptions = useMemo(() => listEnabledEngineSelections(config), [config])
  const hostname = useMemo(() => {
    try {
      return sourceUrl ? new URL(sourceUrl).hostname : ''
    } catch {
      return ''
    }
  }, [sourceUrl])
  const resolvedEngines = useMemo(
    () =>
      resolveDualTrackEngine({
        config,
        intent,
        scope,
        fnEngine,
        siteEngine,
        hostname,
      }),
    [config, intent, scope, fnEngine, siteEngine, hostname],
  )
  const initialEngine = resolvedEngines.engine
  const deepEngine = resolvedEngines.deepEngine
  const [activeEngine, setActiveEngine] = useState(initialEngine)

  useEffect(() => {
    sectionRef.current?.focus?.({ preventScroll: true })
  }, [])

  const dispatchWithText = async (finalPrompt, targetEngine) => {
    setError('')
    setGuardCheck(null)
    startedAtRef.current = Date.now()
    setElapsedSec(0)
    setActiveEngine(targetEngine)
    try {
      const created = await startAssistantTask({
        functionName: title || '',
        displayPrompt: instruction || title || 'Ask AI',
        prompt: finalPrompt,
        engine: targetEngine,
        fnEngine,
        siteEngine,
        intent,
        sourceUrl,
        sourceTitle,
        scope,
        functionId,
        attachments,
      })
      setTaskId(created.taskId)
      setTask(created)
    } catch (err) {
      setError(err?.message || 'Failed to start task')
    }
  }

  const initiateRun = async (targetEngine, { bypassGuard = false } = {}) => {
    const latest = await getUserConfig().catch(() => config)
    setConfig(latest)
    if (!bypassGuard) {
      const check = evaluateOutboundRedaction(prompt, {
        config: latest,
        hostname: (() => {
          try {
            return sourceUrl ? new URL(sourceUrl).hostname : ''
          } catch {
            return ''
          }
        })(),
        engineSelection: targetEngine,
      })
      if (check.action === 'allow') {
        await dispatchWithText(check.text ?? prompt, targetEngine)
        return
      }
      if (check.action === 'redacted') {
        await dispatchWithText(check.redactedText, targetEngine)
        return
      }
      if (check.action === 'switch_local' && check.localFallbackEngine) {
        await dispatchWithText(prompt, check.localFallbackEngine)
        return
      }
      setGuardCheck({ check, targetEngine })
      return
    }
    await dispatchWithText(prompt, targetEngine)
  }

  useEffect(() => {
    if (dispatchedRef.current) return
    dispatchedRef.current = true
    void initiateRun(initialEngine)
  }, [])

  useEffect(() => {
    if (!taskId) return undefined
    return subscribeAssistantTasks(
      (event) => {
        if (event.type === 'task_update' && event.task?.taskId === taskId) {
          setTask(event.task)
        } else if (event.type === 'task_packet' && event.taskId === taskId) {
          setTask((prev) => {
            if (!prev) return prev
            const packet = event.packet || {}
            const nextAnswer =
              typeof packet.answer === 'string' && packet.answer.length > 0
                ? packet.answer
                : prev.answer
            const nextFinal =
              typeof packet.finalContent === 'string' && packet.finalContent.length > 0
                ? packet.finalContent
                : prev.finalContent
            return {
              ...prev,
              status: event.status || prev.status,
              answer: nextAnswer,
              finalContent: nextFinal,
              error: packet.error || prev.error,
            }
          })
        } else if (event.type === 'tasks_snapshot' && Array.isArray(event.tasks)) {
          const match = event.tasks.find((item) => item.taskId === taskId)
          if (match) setTask(match)
        }
      },
      { watchTaskId: taskId },
    )
  }, [taskId])

  const isRunning =
    task && ['preparing', 'submitted', 'thinking', 'streaming'].includes(task.status)

  useEffect(() => {
    if (!isRunning) return undefined
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)))
    }, 1000)
    return () => clearInterval(timer)
  }, [isRunning])

  const answerText = task?.finalContent || task?.answer || ''
  const canUpgradeDeep = Boolean(deepEngine && deepEngine !== activeEngine)

  const handleCopy = (withSource) => {
    const text = withSource
      ? formatMarkdownWithSource(answerText, { title: sourceTitle, url: sourceUrl })
      : answerText
    void copyTextWhenReady(() => text)
      .then(() => {
        setCopiedMode(withSource ? 'md' : 'plain')
        setTimeout(() => setCopiedMode(''), 1800)
      })
      .catch(() => {})
  }

  const handleHandoff = async () => {
    if (!taskId) return
    try {
      await requestAssistantTaskHandoff(taskId, { openSidePanel: true })
      onClose?.()
    } catch (err) {
      setError(err?.message || 'Could not hand off to Side Panel')
    }
  }

  const handleQuickSave = async () => {
    const name = saveName.trim()
    const body = (instruction || '').trim()
    if (!name || !body) return
    try {
      const latest = await getUserConfig()
      const { patch } = saveFunctionPatch(latest, {
        id: `custom-${Date.now()}`,
        name,
        prompt: body,
        scope: ['url', 'selection', 'page', 'input'].includes(scope) ? scope : 'selection',
        output: 'chat',
        engine: '',
        source: 'custom',
      })
      await setUserConfig(patch)
      await Browser.runtime.sendMessage({ type: RuntimeMessage.RefreshMenu }).catch(() => {})
      setSavedNotice(true)
      setSaveOpen(false)
    } catch (err) {
      setError(err?.message || 'Failed to save command')
    }
  }

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="cb-bubble"
      role="dialog"
      aria-modal="false"
      aria-label={title || t('ChatGPTBox')}
    >
      <header className="cb-bubble-header">
        <div className="cb-bubble-title">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title || t('Ask AI')}
          </span>
          <span className="cb-bubble-badge">
            {engineSelectionLabel(activeEngine, t) || activeEngine}
          </span>
        </div>
        <button
          type="button"
          className="cb-bubble-btn"
          aria-label={t('Close')}
          title={
            isRunning
              ? t('Close bubble (task continues in Side Panel inbox)')
              : t('Close')
          }
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>

      <div className="cb-bubble-body">
        {guardCheck && (
          <div className="cb-bubble-guard" role="alert">
            <div className="cb-bubble-guard-title">
              <ShieldAlert size={15} />
              <span>
                {t('Sensitive content detected before sending ({{count}} matches)', {
                  count: guardCheck.check.matches?.length || 0,
                })}
              </span>
            </div>
            <div>
              {guardCheck.check.reason ||
                (guardCheck.check.action === 'block'
                  ? t('Outbound redaction policy blocks sending raw sensitive data to cloud engines.')
                  : t('Choose whether to send redacted text, switch to a local model, or proceed.'))}
            </div>
            <div className="cb-bubble-guard-actions">
              {guardCheck.check.redactedText && (
                <button
                  type="button"
                  className="cb-bubble-btn is-primary"
                  onClick={() =>
                    void dispatchWithText(guardCheck.check.redactedText, guardCheck.targetEngine)
                  }
                >
                  {t('Send redacted')}
                </button>
              )}
              {guardCheck.check.localFallbackEngine && (
                <button
                  type="button"
                  className="cb-bubble-btn"
                  onClick={() =>
                    void dispatchWithText(prompt, guardCheck.check.localFallbackEngine)
                  }
                >
                  {t('Use local model')}
                </button>
              )}
              {guardCheck.check.action !== 'block' && !guardCheck.check.hasSecrets && (
                <button
                  type="button"
                  className="cb-bubble-btn"
                  onClick={() => void initiateRun(guardCheck.targetEngine, { bypassGuard: true })}
                >
                  {t('Send original once')}
                </button>
              )}
              <button type="button" className="cb-bubble-btn" onClick={onClose}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        )}

        {task && (
          <div className="cb-bubble-status" role="status">
            <span>{t(PHASE_LABELS[task.status] || task.status)}</span>
            {isRunning && <span>· {elapsedSec}s</span>}
            {isRunning && (
              <button
                type="button"
                className="cb-bubble-btn is-danger"
                style={{ marginLeft: 'auto' }}
                onClick={() => void cancelAssistantTask(taskId)}
              >
                <Square size={12} />
                {t('Stop')}
              </button>
            )}
          </div>
        )}

        {(error || task?.error) && (
          <div className="cb-bubble-error" role="alert">
            {error || task.error}
          </div>
        )}

        {answerText && (
          <div className="chatgptbox-container" style={{ background: 'transparent' }}>
            <div className="markdown-body">
              <MarkdownRender streaming={Boolean(isRunning)}>{answerText}</MarkdownRender>
            </div>
          </div>
        )}
      </div>

      {saveOpen && (
        <div className="cb-bubble-save-bar">
          <input
            type="text"
            className="cb-bubble-save-input"
            value={saveName}
            placeholder={t('Command name (e.g. Explain metrics)')}
            onInput={(e) => setSaveName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                void handleQuickSave()
              }
            }}
          />
          <button
            type="button"
            className="cb-bubble-btn is-primary"
            disabled={!saveName.trim()}
            onClick={() => void handleQuickSave()}
          >
            {t('Save')}
          </button>
          <button type="button" className="cb-bubble-btn" onClick={() => setSaveOpen(false)}>
            {t('Cancel')}
          </button>
        </div>
      )}

      <footer className="cb-bubble-footer">
        <button
          type="button"
          className="cb-bubble-btn"
          disabled={!answerText}
          onClick={() => handleCopy(false)}
        >
          {copiedMode === 'plain' ? <Check size={13} /> : <Copy size={13} />}
          {t(copiedMode === 'plain' ? 'Copied' : 'Copy')}
        </button>
        <button
          type="button"
          className="cb-bubble-btn"
          disabled={!answerText}
          onClick={() => handleCopy(true)}
        >
          {copiedMode === 'md' ? <Check size={13} /> : <Copy size={13} />}
          {t(copiedMode === 'md' ? 'Copied' : 'Copy w/ source')}
        </button>
        {canUpgradeDeep && (
          <button
            type="button"
            className="cb-bubble-btn"
            disabled={isRunning}
            onClick={() => void initiateRun(deepEngine)}
          >
            <Cpu size={13} />
            {t('Deep thinking')}
          </button>
        )}
        {engineOptions.length > 1 && (
          <select
            className="cb-bubble-select"
            aria-label={t('Retry with another model')}
            value={activeEngine}
            disabled={isRunning}
            onChange={(e) => {
              if (e.target.value && e.target.value !== activeEngine) {
                void initiateRun(e.target.value)
              }
            }}
          >
            {engineOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label || opt.value}
              </option>
            ))}
          </select>
        )}
        {taskId && (
          <button type="button" className="cb-bubble-btn" onClick={() => void handleHandoff()}>
            <PanelRightOpen size={13} />
            {t('Side Panel')}
          </button>
        )}
        {!isRunning && task && (
          <button
            type="button"
            className="cb-bubble-btn"
            aria-label={t('Retry')}
            title={t('Retry')}
            onClick={() => void initiateRun(activeEngine)}
          >
            <RefreshCw size={13} />
          </button>
        )}
        {instruction && !functionId && (
          <button
            type="button"
            className="cb-bubble-btn"
            disabled={savedNotice}
            onClick={() => setSaveOpen((prev) => !prev)}
          >
            <BookmarkPlus size={13} />
            {t(savedNotice ? 'Saved' : 'Save /cmd')}
          </button>
        )}
      </footer>
    </section>
  )
}

InlineBubble.propTypes = {
  title: PropTypes.string,
  prompt: PropTypes.string.isRequired,
  instruction: PropTypes.string,
  scope: PropTypes.string,
  functionId: PropTypes.string,
  intent: PropTypes.string,
  sourceUrl: PropTypes.string,
  sourceTitle: PropTypes.string,
  fnEngine: PropTypes.string,
  siteEngine: PropTypes.string,
  attachments: PropTypes.array,
  initialConfig: PropTypes.object.isRequired,
  onClose: PropTypes.func.isRequired,
}
