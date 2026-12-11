import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import ConversationItem from '../components/ConversationItem'
import { copyTextWhenReady } from '../utils/clipboard.mjs'
import { parseReadingResult } from './functions.mjs'
import { annotationLocation } from './context.mjs'
import { applyInputReplacement, revealAnnotation, showAnnotations } from './effects.mjs'
import { normalizeModelAnswer, unwrapAnswerFence } from '../services/model-answer.mjs'
import { readEditableText } from '../utils/editable-text.mjs'
import { computeSmartTextDiff } from './diff-view.mjs'

function rewriteText(text) {
  // Only unwrap our native renderer's transport envelope. Ordinary HTML and
  // fenced HTML source can be the intended replacement and must remain literal.
  if (text.startsWith('<div class="chatgptbox-genui">')) {
    const template = document.createElement('template')
    template.innerHTML = text
    if (template.content.childNodes.length === 1)
      return readEditableText(template.content.firstElementChild)
  }
  return unwrapAnswerFence(text)
}

export function AssistantResult({ run, text, resultId, outcome = 'completed' }) {
  const { t, i18n } = useTranslation()
  const [error, setError] = useState('')
  const [marked, setMarked] = useState(false)
  const [applied, setApplied] = useState(false)
  const [copied, setCopied] = useState(false)
  const [showCleanOnly, setShowCleanOnly] = useState(false)
  const cleanup = useRef(null)
  const undo = useRef(null)
  const copyTimer = useRef(null)
  const annotationTheme = useMemo(() => {
    const doc = run.snapshot?.document
    const hostTheme = doc?.querySelector?.('[data-chatgptbox-assistant]')?.dataset?.theme
    if (hostTheme === 'dark' || hostTheme === 'light') return hostTheme
    return doc?.defaultView?.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light'
  }, [run.snapshot])
  const answer = useMemo(() => normalizeModelAnswer(text), [text])
  const replacement = useMemo(() => rewriteText(answer.text), [answer.text])
  const diffResult = useMemo(
    () =>
      run.fn.output === 'replacement' ? computeSmartTextDiff(run.material || '', replacement) : null,
    [run.fn.output, run.material, replacement],
  )
  useEffect(
    () => () => {
      cleanup.current?.()
      undo.current?.dispose?.()
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    [],
  )
  const reading = useMemo(() => {
    if (run.fn.output !== 'annotations') return null
    try {
      const result = parseReadingResult(text)
      return {
        ...result,
        annotations: result.annotations.map((item) => {
          try {
            annotationLocation(run.snapshot, item)
            return { ...item, valid: true }
          } catch (error) {
            return { ...item, valid: false, error: error.message }
          }
        }),
      }
    } catch (error) {
      return { error: error.message }
    }
  }, [run, text])
  // Auto-apply valid page highlights immediately on completion so the user
  // sees hoverable marginalia on the page without an extra click.
  useEffect(() => {
    if (
      outcome !== 'completed' ||
      !reading ||
      reading.error ||
      run.snapshot?.kind === 'video-subtitles'
    )
      return
    const validItems = reading.annotations.filter((item) => item.valid)
    if (!validItems.length) return
    try {
      cleanup.current?.()
      cleanup.current = showAnnotations(run.snapshot, validItems, resultId || run.id, {
        theme: annotationTheme,
        lang: i18n.language || 'en',
        onClear: () => {
          cleanup.current = null
          setMarked(false)
        },
      })
      setMarked(true)
    } catch {
      // Browser without CSS Custom Highlight API falls back to manual "View source"
    }
  }, [outcome, reading, run, resultId])
  const act = (action) => {
    try {
      action()
      setError('')
    } catch (error) {
      setError(error.message)
    }
  }
  return (
    <div className="box-assistant-result">
      {answer.reasoning && (
        <details className="box-assistant-note">
          <summary>{t('Thinking')}</summary>
          <pre>{answer.reasoning}</pre>
        </details>
      )}
      {error && (
        <p className="box-assistant-error" role="alert">
          {t(error)}
        </p>
      )}
      {outcome !== 'completed' ? (
        <>
          <p className="box-assistant-note" role="status">
            {t(
              outcome === 'stopped'
                ? 'Stopped waiting. Cancellation was requested; the remote task may still be running. This is partial content.'
                : 'This response is incomplete. Run again explicitly before applying a result.',
            )}
          </p>
          <ConversationItem content={text} type="answer" />
        </>
      ) : answer.pending || !answer.text ? (
        <p className="box-assistant-note" role="status">
          {t(
            'The model returned thinking without a final answer. Continue the conversation to request the result.',
          )}
        </p>
      ) : run.fn.output === 'replacement' ? (
        <>
          <div className="box-diff-header">
            <h4>{t(diffResult?.isBlankDraft ? 'Draft preview' : 'Compare rewrite')}</h4>
            <div className="box-diff-controls">
              {diffResult && !diffResult.isBlankDraft && (
                <>
                  <span className="box-diff-stats">
                    <span className="box-diff-stat-add">+{diffResult.stats.addedChars}</span>
                    {' / '}
                    <span className="box-diff-stat-del">-{diffResult.stats.removedChars}</span>
                  </span>
                  <button
                    type="button"
                    className="box-diff-toggle"
                    onClick={() => setShowCleanOnly((prev) => !prev)}
                  >
                    {t(showCleanOnly ? 'Show diff' : 'Clean text')}
                  </button>
                </>
              )}
            </div>
          </div>
          {showCleanOnly || diffResult?.isBlankDraft ? (
            <div className="box-diff-surface">
              <pre className="box-diff-pre">{replacement}</pre>
            </div>
          ) : (
            <div className="box-diff-surface" aria-label={t('Compare rewrite')}>
              <pre className="box-diff-pre">
                {diffResult?.parts.map((part, idx) =>
                  part.removed ? (
                    <del key={idx} className="box-diff-del">
                      {part.value}
                    </del>
                  ) : part.added ? (
                    <ins key={idx} className="box-diff-ins">
                      {part.value}
                    </ins>
                  ) : (
                    <span key={idx}>{part.value}</span>
                  ),
                )}
              </pre>
            </div>
          )}
          <div className="box-assistant-actions">
            <button
              className="is-primary"
              disabled={applied}
              onClick={() =>
                act(() => {
                  undo.current = applyInputReplacement(run.context.input, replacement)
                  setApplied(true)
                })
              }
            >
              {t(
                applied
                  ? 'Applied'
                  : diffResult?.isBlankDraft
                  ? 'Insert draft'
                  : 'Apply rewrite',
              )}
            </button>
            <button
              disabled={!applied}
              onClick={() =>
                act(() => {
                  undo.current()
                  setApplied(false)
                })
              }
            >
              {t('Undo')}
            </button>
            <button
              type="button"
              onClick={() => {
                void copyTextWhenReady(() => replacement)
                  .then(() => {
                    setError('')
                    setCopied(true)
                    if (copyTimer.current) clearTimeout(copyTimer.current)
                    copyTimer.current = setTimeout(() => setCopied(false), 2000)
                  })
                  .catch(() => setError('Could not copy the result'))
              }}
            >
              {t(copied ? 'Copied' : 'Copy')}
            </button>
          </div>
        </>
      ) : reading?.error ? (
        <>
          <p className="box-assistant-note" role="status">
            {t(reading.error)}
          </p>
          <ConversationItem content={answer.text || text} type="answer" />
        </>
      ) : reading ? (
        <>
          <ConversationItem content={reading.guide} type="answer" />
          {run.snapshot.kind === 'video-subtitles' && (
            <p className="box-assistant-note">
              {t(
                'Use View source to seek to a subtitle. Page highlighting is unavailable for video subtitles.',
              )}
            </p>
          )}
          <div className="box-assistant-actions">
            {run.snapshot.kind !== 'video-subtitles' && (
              <button
                disabled={!reading.annotations.some((item) => item.valid)}
                onClick={() =>
                  act(() => {
                    cleanup.current?.()
                    if (marked) {
                      cleanup.current = null
                      setMarked(false)
                    } else {
                      cleanup.current = showAnnotations(
                        run.snapshot,
                        reading.annotations.filter((item) => item.valid),
                        resultId || run.id,
                        {
                          theme: annotationTheme,
                          lang: i18n.language || 'en',
                          onClear: () => {
                            cleanup.current = null
                            setMarked(false)
                          },
                        },
                      )
                      setMarked(true)
                    }
                  })
                }
              >
                {t(marked ? 'Clear marks' : 'Show on page')}
              </button>
            )}
          </div>
          <ol className="box-assistant-annotations">
            {reading.annotations.map((item, index) => (
              <li key={index}>
                <blockquote>{item.quote}</blockquote>
                <p>{item.reason}</p>
                {item.valid ? (
                  <button onClick={() => act(() => revealAnnotation(run.snapshot, item))}>
                    {t('View source')}
                  </button>
                ) : (
                  <small className="box-assistant-error">{t(item.error)}</small>
                )}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <ConversationItem content={text} type="answer" />
      )}
    </div>
  )
}
AssistantResult.propTypes = {
  run: PropTypes.object.isRequired,
  text: PropTypes.string.isRequired,
  resultId: PropTypes.string,
  outcome: PropTypes.string,
}
