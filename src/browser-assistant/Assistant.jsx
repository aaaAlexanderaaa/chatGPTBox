import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import { X, ArrowLeft, Play, BookmarkPlus, ExternalLink } from 'lucide-react'
import Browser from 'webextension-polyfill'
import ConversationCard from '../components/ConversationCard'
import { getUserConfig, setUserConfig } from '../config/storage.mjs'
import { getSelectionString, listEnabledEngineSelections } from '../config/engine-selection.mjs'
import { getPreferredLanguage } from '../config/language.mjs'
import { initSession } from '../services/init-session.mjs'
import {
  INPUT_SCOPES,
  OUTPUT_MODES,
  SCOPE_LABELS,
  OUTPUT_LABELS,
  prepareFunctionRun,
  functionWithRefinements,
} from './functions.mjs'
import {
  acquireReadingSnapshot,
  acquireStructuredPageContext,
  captureInput,
  inferPhysicalContext,
} from './context.mjs'
import { resolveDualTrackEngine } from '../services/assistant-tasks.mjs'
import { AssistantResult } from './Result.jsx'
import {
  listFunctions,
  findFunction,
  canRunFunction,
  localizeFunction,
  saveFunctionPatch,
} from './catalog.mjs'
import {
  extractTemplateVariables,
  resolvePromptTemplateSnapshot,
} from '../utils/prompt-template-context.mjs'
import { i18nReady } from '../_locales/i18n-react.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { normalizeModelAnswer } from '../services/model-answer.mjs'
import { evaluateOutboundRedaction } from '../services/outbound-redaction.mjs'
import { useOutboundRedactionGuard } from './outbound-guard.jsx'

export function BrowserAssistant({
  context: initialContext,
  initialConfig,
  siteEngine,
  onClose,
  functionId,
  initialPrompt = '',
  autoRun = false,
}) {
  const { t, i18n } = useTranslation()
  const [context, setContext] = useState(initialContext)
  const [config, setConfig] = useState(initialConfig)
  const [fn, setFn] = useState(() => {
    const inferred = inferPhysicalContext(context)
    const explicit = functionId ? findFunction(initialConfig, functionId, context) : null
    const inferredDefault = findFunction(initialConfig, inferred.defaultFunctionId, context)
    const catalogList = listFunctions(initialConfig, { context })
    const base =
      explicit ||
      (inferredDefault &&
        inferredDefault.enabled !== false &&
        canRunFunction(inferredDefault, context) &&
        inferredDefault) ||
      catalogList.find(
        (item) =>
          canRunFunction(item, context) &&
          item.scope === inferred.scope &&
          item.output === inferred.output,
      ) ||
      catalogList.find(
        (item) => canRunFunction(item, context) && item.scope === inferred.scope,
      ) ||
      findFunction(initialConfig, 'preset.page-overview', context)
    if (typeof initialPrompt === 'string' && initialPrompt.trim() && base) {
      return { ...base, prompt: initialPrompt.trim(), customized: true }
    }
    return base
  })
  const displayFn = localizeFunction(fn, t)
  const [temporaryEngine, setTemporaryEngine] = useState('')
  const [run, setRun] = useState(null)
  const [session, setSession] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refinements, setRefinements] = useState([])
  const [actualEngine, setActualEngine] = useState('')
  const [pendingRedaction, setPendingRedaction] = useState(null)
  const redactionCountersRef = useRef({})
  const contextHostname = useMemo(() => {
    try {
      return context.url ? new URL(context.url).hostname : ''
    } catch {
      return ''
    }
  }, [context.url])
  const { beforeSend: followupBeforeSend, banner: followupGuardBanner } =
    useOutboundRedactionGuard({ hostname: contextHostname, skipInitial: true })
  const instructionRef = useRef(null)
  const dialogRef = useRef(null)
  const starting = useRef(false)
  const engineOptions = listEnabledEngineSelections(config)
  const functions = listFunctions(config, { entry: 'function-picker', context })
  const inferredContext = useMemo(() => inferPhysicalContext(context), [context])
  const resolvedTrack = useMemo(
    () =>
      resolveDualTrackEngine({
        intent: inferredContext.track,
        scope: fn.scope,
        output: fn.output,
        fnEngine: fn.engine || '',
        siteEngine: siteEngine || '',
        temporaryEngine,
        hostname: contextHostname,
        config,
      }),
    [
      inferredContext.track,
      fn.scope,
      fn.output,
      fn.engine,
      siteEngine,
      temporaryEngine,
      contextHostname,
      config,
    ],
  )
  const effectiveTemporaryEngine =
    temporaryEngine ||
    (!fn.engine && !siteEngine && resolvedTrack.engine && resolvedTrack.engine !== config.modelName
      ? resolvedTrack.engine
      : '')
  const snapshots = useRef(new Map())
  const templateVariables = useRef({})
  const [request, setRequest] = useState(null)
  const [reading, setReading] = useState(null)
  const [readingAttempt, setReadingAttempt] = useState(0)
  const readingKey = useMemo(() => ({}), [context, fn.scope, readingAttempt])
  const needsReading = fn.scope === 'page' || fn.output === 'annotations'
  useEffect(() => {
    if (!needsReading) return
    let disposed = false
    let cached = snapshots.current.get(fn.scope)
    if (!cached || cached.context !== context) {
      const maxChars = Number(config?.pageContextMaxChars) || 30000
      cached = {
        context,
        promise:
          fn.scope === 'page'
            ? acquireStructuredPageContext(context, {
                maxChars,
                customExtractors: config?.customContentExtractors || [],
              })
            : acquireReadingSnapshot(context, fn.scope, { maxChars }),
      }
      snapshots.current.set(fn.scope, cached)
    }
    cached.promise.then(
      (snapshot) => !disposed && setReading({ key: readingKey, snapshot }),
      (error) => !disposed && setReading({ key: readingKey, error: error.message }),
    )
    return () => {
      disposed = true
    }
  }, [readingKey, needsReading, fn.scope])
  const preview = useMemo(() => {
    try {
      if (needsReading) {
        if (reading?.key !== readingKey) return { loading: true }
        if (reading.error) return { error: reading.error }
        const snapshot = reading.snapshot
        return {
          snapshot,
          text:
            fn.output !== 'annotations' && typeof snapshot.markdown === 'string' && snapshot.markdown
              ? snapshot.markdown
              : snapshot.blocks.map((item) => `[${item.ref}] ${item.text}`).join('\n\n'),
        }
      }
      return {
        text:
          fn.scope === 'url'
            ? context.url
            : fn.scope === 'input'
            ? context.input?.selectedText || context.input?.text || ''
            : context.selection,
      }
    } catch (error) {
      return { error: error.message }
    }
  }, [context, fn.scope, needsReading, reading, readingKey])
  const edit = (patch) => {
    setFn((prev) => ({ ...localizeFunction(prev, t), ...patch, customized: true }))
    setSaved(false)
    setPendingRedaction(null)
  }
  const preparationKey = useMemo(
    () => ({}),
    [fn, preview, temporaryEngine, effectiveTemporaryEngine, siteEngine, config],
  )
  // Recompute on edits, then consume exactly this object on Run. No DOM reads at dispatch.
  useEffect(() => {
    let disposed = false
    setRequest(null)
    if (preview.loading) return
    void (async () => {
      try {
        await i18nReady
        if (preview.error) throw new Error(preview.error)
        const language = await getPreferredLanguage()
        let variables = {}
        const keys = fn.template ? extractTemplateVariables(fn.prompt) : []
        if (keys.some((key) => ['fullhtml', 'bodyhtml'].includes(key)))
          throw new Error(
            'Raw HTML is unavailable in page functions. Choose explicit page variables instead.',
          )
        const prepared = prepareFunctionRun({
          fn: localizeFunction(fn, i18n.t.bind(i18n)),
          context,
          temporaryEngine: effectiveTemporaryEngine,
          siteEngine,
          config,
          snapshot: preview.snapshot,
          language,
          resolveTemplate: (template, material) => {
            const result = resolvePromptTemplateSnapshot(template, {
              selection: material,
              material,
              customExtractors: config.customContentExtractors,
              allowFullHtml: false,
              pageContext: { title: context.title, url: context.url, language, content: material },
              frozenVariables: templateVariables.current,
            })
            for (const [key, value] of Object.entries(result.variables))
              if (!['selection', 'content', 'title', 'url', 'language'].includes(key))
                templateVariables.current[key] = value
            variables = result.variables
            return result.text
          },
        })
        const extras = Object.entries(variables).filter(
          ([key]) => !['selection', 'content', 'title', 'url', 'language'].includes(key),
        )
        if (!disposed) setRequest({ key: preparationKey, prepared, extras })
      } catch (error) {
        if (!disposed) setRequest({ key: preparationKey, error: error.message })
      }
    })()
    return () => {
      disposed = true
    }
  }, [preparationKey])
  const readyRequest = request?.key === preparationKey ? request : null
  const hasExtras = !!readyRequest?.extras?.length
  const launchPreparedRun = (prepared, latest, { overridePrompt, overrideEngine } = {}) => {
    const finalEngine = overrideEngine || prepared.engine
    const finalPrepared =
      overridePrompt !== undefined || overrideEngine !== undefined
        ? {
            ...prepared,
            prompt: overridePrompt !== undefined ? overridePrompt : prepared.prompt,
            engine: finalEngine,
          }
        : prepared
    setPendingRedaction(null)
    setError('')
    setBusy(true)
    setSession(
      initSession({ modelName: finalEngine, extraCustomModelName: latest.customModelName }),
    )
    setRun(finalPrepared)
    setRefinements([])
    setActualEngine(finalEngine)
  }

  const start = async () => {
    if (starting.current || !readyRequest?.prepared) return
    starting.current = true
    setBusy(true)
    setError('')
    setPendingRedaction(null)
    try {
      if (context.document.location.href !== context.url)
        throw new Error('The page changed. Open the assistant again.')
      const latest = await getUserConfig()
      const prepared = readyRequest.prepared
      // Validate availability against current settings without changing the previewed payload.
      if (!listEnabledEngineSelections(latest).some((item) => item.value === prepared.engine))
        throw new Error(
          'This engine is unavailable. Choose an enabled engine in Settings → Engines & API.',
        )
      const hostname = (() => {
        try {
          return context.url ? new URL(context.url).hostname : ''
        } catch {
          return ''
        }
      })()
      const check = evaluateOutboundRedaction(prepared.prompt, {
        config: latest,
        hostname,
        engineSelection: prepared.engine,
        counters: redactionCountersRef.current,
      })
      if (check.action === 'allow') {
        launchPreparedRun(prepared, latest, { overridePrompt: check.text ?? prepared.prompt })
      } else if (check.action === 'redacted') {
        launchPreparedRun(prepared, latest, { overridePrompt: check.redactedText })
      } else if (check.action === 'switch_local' && check.localFallbackEngine) {
        launchPreparedRun(prepared, latest, { overrideEngine: check.localFallbackEngine })
      } else if (check.action === 'block') {
        throw new Error(
          check.reason ||
            'Outbound redaction blocked this request. Configure a local model or redact sensitive items.',
        )
      } else {
        setPendingRedaction({ prepared, latest, check })
        setBusy(false)
      }
    } catch (error) {
      setError(error.message)
      setBusy(false)
    } finally {
      starting.current = false
    }
  }
  const changeRun = (output = run.fn.output) => {
    if (run.fn.scope === 'input') {
      try {
        if (context.document.location.href !== context.url)
          throw new Error('The page changed. Open the assistant again.')
        const input = captureInput(context.input?.element, context.document)
        if (!input?.element.isConnected)
          throw new Error('The selected input is no longer available')
        setContext({ ...context, input })
      } catch (error) {
        setError(error.message)
        return
      }
    }
    edit({
      ...functionWithRefinements(run.fn, refinements, t('Additional user instructions:')),
      output,
    })
    if (actualEngine && actualEngine !== run.engine) setTemporaryEngine(actualEngine)
    setRun(null)
    setBusy(false)
  }
  const openSave = () => {
    if (!saving && run) {
      edit({
        prompt: functionWithRefinements(run.fn, refinements, t('Additional user instructions:'))
          .prompt,
      })
      if (actualEngine && actualEngine !== run.engine) setTemporaryEngine(actualEngine)
    }
    setSaving(!saving)
  }
  const save = async () => {
    setError('')
    try {
      const latest = await getUserConfig()
      const { item, patch } = saveFunctionPatch(latest, {
        ...localizeFunction(fn, t),
        engine: temporaryEngine || fn.engine || '',
      })
      await setUserConfig(patch)
      await Browser.runtime.sendMessage({ type: RuntimeMessage.RefreshMenu }).catch(() => {})
      setConfig({ ...latest, ...patch })
      setFn({ ...item, source: 'custom' })
      setSaving(false)
      setSaved(true)
    } catch (error) {
      setError(error.message)
    }
  }
  useEffect(() => {
    if (run) dialogRef.current?.focus({ preventScroll: true })
    else if (!autoRun) instructionRef.current?.focus({ preventScroll: true })
  }, [run?.id])
  const autoStarted = useRef(false)
  useEffect(() => {
    if (autoRun && readyRequest?.prepared && !autoStarted.current) {
      autoStarted.current = true
      void start()
    }
  }, [autoRun, readyRequest])
  return (
    <section
      className="box-assistant"
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label={t('Functions')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <header className="box-assistant-header">
        <div>
          <strong>ChatGPTBox</strong>
          <small title={context.url}>{context.title || context.url}</small>
        </div>
        <button
          className="box-assistant-icon"
          aria-label={t('Close')}
          title={t('Close')}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="box-assistant-content">
        {run ? (
          <>
            <div className="box-assistant-run-summary">
              <span>
                {t(SCOPE_LABELS[run.fn.scope])} · {run.material.length} {t('chars')} ·{' '}
                {actualEngine || run.engine}
              </span>
              <label>
                {t('Use result as')}
                <select
                  value={run.fn.output}
                  disabled={busy}
                  onChange={(event) => changeRun(event.target.value)}
                >
                  {OUTPUT_MODES.map((output) => (
                    <option
                      key={output}
                      value={output}
                      disabled={
                        (output === 'replacement' && run.fn.scope !== 'input') ||
                        (output === 'annotations' && !['page', 'selection'].includes(run.fn.scope))
                      }
                    >
                      {t(OUTPUT_LABELS[output])}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy} onClick={() => changeRun()}>
                <ArrowLeft size={14} />
                {t('Change instruction')}
              </button>
            </div>
            <div className="chatgptbox-container box-assistant-chat">
              <ConversationCard
                key={run.id}
                session={session}
                question={run.prompt}
                selection=""
                notClampSize={true}
                disconnectOnUnmount={true}
                beforeSend={followupBeforeSend}
                topBanner={followupGuardBanner}
                onUpdate={(_port, currentSession, items) => {
                  setActualEngine(getSelectionString(currentSession))
                  // The initial material is not rendered as a question item.
                  // Provider records may contain rewritten/truncated copies of
                  // that material, so never derive saved prompts from them.
                  const next = items
                    .filter((item) => item.type === 'question')
                    .map((item) => item.content)
                  setRefinements((previous) =>
                    JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
                  )
                  const last = items.at(-1)
                  setBusy(!!last && last.type === 'answer' && !last.done)
                }}
                renderAnswer={
                  run.fn.output === 'chat'
                    ? undefined
                    : (item, index) =>
                        item.type !== 'answer' ? null : item.done ? (
                          <AssistantResult
                            key={`${run.id}-${item.content}`}
                            run={run}
                            text={
                              item.outcome && item.outcome !== 'completed'
                                ? item.content
                                : item.finalContent ?? item.content
                            }
                            outcome={item.outcome || 'completed'}
                            resultId={`${run.id}-${index}`}
                          />
                        ) : run.fn.output === 'replacement' &&
                          !item.isLoading &&
                          item.content &&
                          normalizeModelAnswer(item.content).text.trim() ? (
                          <div key={`${run.id}-streaming`} className="box-assistant-result">
                            <p className="box-assistant-note" role="status">
                              {t('Streaming rewrite preview...')}
                            </p>
                            <div className="box-diff-surface">
                              <pre className="box-diff-pre">
                                {normalizeModelAnswer(item.content).text}
                              </pre>
                            </div>
                          </div>
                        ) : (
                          <p key={`${run.id}-pending`} className="box-assistant-note" role="status">
                            {t(
                              run.fn.output === 'annotations'
                                ? 'Preparing reading guide...'
                                : 'Preparing rewrite preview...',
                            )}
                          </p>
                        )
                }
              />
            </div>
          </>
        ) : (
          <>
            <label>
              {t('What would you like help with?')}
              <textarea
                ref={instructionRef}
                rows={4}
                value={displayFn.prompt}
                onChange={(event) => edit({ prompt: event.target.value })}
              />
            </label>
            <div className="box-assistant-context" role="status">
              <span>
                {t(SCOPE_LABELS[fn.scope])} → {t(OUTPUT_LABELS[fn.output])}
              </span>
              <span>
                {effectiveTemporaryEngine || fn.engine || siteEngine || config.modelName}
                {resolvedTrack.track === 'fast' || resolvedTrack.track === 'deep'
                  ? ` · ${t(resolvedTrack.track === 'deep' ? 'Deep track' : 'Fast track')}`
                  : ''}
              </span>
            </div>
            <details className="box-assistant-settings">
              <summary>{t('Material, result and connection')}</summary>
              <label className="box-assistant-picker">
                {t('Saved functions')}
                <select
                  value={fn.id}
                  onChange={(event) => {
                    const item = functions.find((item) => item.id === event.target.value)
                    if (!item) return
                    setFn(item)
                    setTemporaryEngine('')
                    setSaved(false)
                    setError('')
                  }}
                >
                  {!functions.some((item) => item.id === fn.id) && (
                    <option value={fn.id}>{displayFn.name}</option>
                  )}
                  {functions
                    .filter((item) => canRunFunction(item, context))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {localizeFunction(item, t).name} · {t(OUTPUT_LABELS[item.output])}
                      </option>
                    ))}
                  {functions.some((item) => !canRunFunction(item, context)) && (
                    <optgroup label={t('Select text or focus an input to use these functions')}>
                      {functions
                        .filter((item) => !canRunFunction(item, context))
                        .map((item) => (
                          <option key={item.id} value={item.id} disabled>
                            {localizeFunction(item, t).name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </label>
              <div className="box-assistant-fields">
                <label>
                  {t('Material to send')}
                  <select
                    value={fn.scope}
                    onChange={(event) =>
                      edit({
                        scope: event.target.value,
                        output:
                          event.target.value === 'input'
                            ? 'replacement'
                            : fn.output === 'replacement' ||
                              (fn.output === 'annotations' && event.target.value === 'url')
                            ? 'chat'
                            : fn.output,
                      })
                    }
                  >
                    {INPUT_SCOPES.map((scope) => (
                      <option
                        key={scope}
                        value={scope}
                        disabled={
                          (scope === 'selection' && !context.selection) ||
                          (scope === 'input' && !context.input)
                        }
                      >
                        {t(SCOPE_LABELS[scope])}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('Result')}
                  <select
                    value={fn.output}
                    onChange={(event) => edit({ output: event.target.value })}
                  >
                    {OUTPUT_MODES.map((output) => (
                      <option
                        key={output}
                        value={output}
                        disabled={
                          (output === 'replacement' && fn.scope !== 'input') ||
                          (output === 'annotations' && !['page', 'selection'].includes(fn.scope))
                        }
                      >
                        {t(OUTPUT_LABELS[output])}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                {t('AI connection')}
                <select
                  value={temporaryEngine}
                  onChange={(event) => {
                    setTemporaryEngine(event.target.value)
                    setSaved(false)
                  }}
                >
                  <option value="">
                    {fn.engine || siteEngine || config.modelName} (
                    {t('Follow function or page default')})
                  </option>
                  {engineOptions.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.value}
                    </option>
                  ))}
                </select>
              </label>
            </details>
            <details className="box-assistant-preview">
              <summary>
                {t('Preview material')} · {t(SCOPE_LABELS[fn.scope])} · {preview.text?.length || 0}{' '}
                {t('chars')}
              </summary>
              <pre>
                {preview.text ||
                  t(
                    preview.loading
                      ? 'Reading page material...'
                      : preview.error || 'No material is available for this input scope',
                  )}
              </pre>
              {preview.snapshot?.source && <p>{t(preview.snapshot.source)}</p>}
              {preview.error && (
                <button
                  onClick={() => {
                    snapshots.current.delete(fn.scope)
                    setReadingAttempt((value) => value + 1)
                  }}
                >
                  {t('Retry reading material')}
                </button>
              )}
            </details>
            {fn.scope === 'url' && !hasExtras && (
              <p className="box-assistant-note">
                {t(
                  'Only the link is sent. Whether the AI can read it depends on the selected connection.',
                )}
              </p>
            )}
            {preview.snapshot?.truncated && (
              <p className="box-assistant-note">
                {t('Page text was shortened to the preview shown above.')}
              </p>
            )}
            <details className="box-assistant-preview">
              <summary>{t('Preview complete request')}</summary>
              <pre>
                {readyRequest?.prepared?.prompt ||
                  t(readyRequest?.error || 'Preparing request preview...')}
              </pre>
            </details>
            {hasExtras && (
              <div className="box-assistant-note" role="status">
                <p>
                  {t('This template also reads page information beyond the selected material:')}
                </p>
                {readyRequest.extras.map(([key, value]) => (
                  <details key={key}>
                    <summary>
                      {key} · {value.length} {t('chars')}
                    </summary>
                    <pre>{value}</pre>
                  </details>
                ))}
              </div>
            )}
            {pendingRedaction && (
              <div className="box-assistant-note" role="alert">
                <p>
                  {t('Sensitive content detected ({{count}} match(es)) before sending.', {
                    count: pendingRedaction.check.matches?.length || 0,
                  })}
                </p>
                <div className="box-assistant-actions">
                  {pendingRedaction.check.redactedText && (
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() =>
                        launchPreparedRun(pendingRedaction.prepared, pendingRedaction.latest, {
                          overridePrompt: pendingRedaction.check.redactedText,
                        })
                      }
                    >
                      {t('Redact & Send')}
                    </button>
                  )}
                  {pendingRedaction.check.localFallbackEngine && (
                    <button
                      type="button"
                      onClick={() =>
                        launchPreparedRun(pendingRedaction.prepared, pendingRedaction.latest, {
                          overrideEngine: pendingRedaction.check.localFallbackEngine,
                        })
                      }
                    >
                      {t('Use local model')}
                    </button>
                  )}
                  {!pendingRedaction.check.hasSecrets && (
                    <button
                      type="button"
                      onClick={() =>
                        launchPreparedRun(pendingRedaction.prepared, pendingRedaction.latest)
                      }
                    >
                      {t('Send original')}
                    </button>
                  )}
                  <button type="button" onClick={() => setPendingRedaction(null)}>
                    {t('Cancel')}
                  </button>
                </div>
              </div>
            )}
            <div className="box-assistant-actions box-assistant-primary-actions">
              <button
                className="is-primary"
                disabled={busy || !readyRequest?.prepared}
                onClick={start}
              >
                <Play size={14} />
                {t(busy ? 'Starting...' : 'Run')}
              </button>
              <button onClick={openSave}>
                <BookmarkPlus size={14} />
                {t(saved ? 'Saved' : 'Save as function')}
              </button>
              <a
                href={Browser.runtime.getURL('options.html?tab=functions')}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} />
                {t('Manage functions')}
              </a>
            </div>
          </>
        )}
        {run && !busy && (
          <div className="box-assistant-actions">
            <button onClick={openSave}>
              <BookmarkPlus size={14} />
              {t(saved ? 'Saved' : 'Save as function')}
            </button>
          </div>
        )}
        {saving && (
          <div className="box-assistant-save">
            <label>
              {t('Function name')}
              <input
                value={displayFn.name}
                onChange={(event) => edit({ name: event.target.value })}
              />
            </label>
            <label>
              {t('Instruction')}
              <textarea
                rows={3}
                value={displayFn.prompt}
                onChange={(event) => edit({ prompt: event.target.value })}
              />
            </label>
            <button onClick={save}>{t('Save')}</button>
          </div>
        )}
        {error && (
          <p className="box-assistant-error" role="alert">
            {t(error)}
          </p>
        )}
      </div>
    </section>
  )
}
BrowserAssistant.propTypes = {
  context: PropTypes.object.isRequired,
  initialConfig: PropTypes.object.isRequired,
  siteEngine: PropTypes.string,
  onClose: PropTypes.func.isRequired,
  functionId: PropTypes.string,
  initialPrompt: PropTypes.string,
  autoRun: PropTypes.bool,
}
