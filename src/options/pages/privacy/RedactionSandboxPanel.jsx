import PropTypes from 'prop-types'
import { useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Copy, FlaskConical } from 'lucide-react'
import { REDACTION_KINDS, redactPaste, scanPaste } from '../../../redaction/engine.mjs'
import { nativeText } from '../../../native-chatgpt/strings.mjs'
import { SAMPLE_SANDBOX_TEXT, SANDBOX_MATCH_PREVIEW_LIMIT } from './privacy-helpers.mjs'

export function RedactionSandboxPanel({ builtins, activeGlossary, activeRules, scanLimit }) {
  const { t, i18n } = useTranslation()
  const [sandboxInput, setSandboxInput] = useState('')
  const [showAllSandboxMatches, setShowAllSandboxMatches] = useState(false)

  const sandboxResult = useMemo(() => {
    if (!sandboxInput) return null
    const started = performance.now()
    const scan = scanPaste(sandboxInput, activeRules, {
      glossary: activeGlossary,
      builtins,
      maxChars: scanLimit,
      detailedErrors: true,
    })
    const elapsedMs = Math.max(0.1, performance.now() - started)
    if (!scan.complete) {
      return { ok: false, reason: scan.reason, elapsedMs }
    }
    try {
      const output = redactPaste(sandboxInput, scan.matches, undefined, {
        maxChars: scanLimit,
        builtins,
      })
      return { ok: true, matches: scan.matches, output, elapsedMs }
    } catch (error) {
      return { ok: false, reason: error?.message || 'Redaction failed.', elapsedMs }
    }
  }, [sandboxInput, activeGlossary, activeRules, builtins, scanLimit])

  const visibleSandboxMatches =
    sandboxResult?.ok && sandboxResult.matches
      ? showAllSandboxMatches
        ? sandboxResult.matches
        : sandboxResult.matches.slice(0, SANDBOX_MATCH_PREVIEW_LIMIT)
      : []
  const hiddenSandboxMatchCount =
    sandboxResult?.ok && sandboxResult.matches
      ? Math.max(0, sandboxResult.matches.length - visibleSandboxMatches.length)
      : 0

  return (
    <div className="settings-card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-primary" />
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('Live Test Sandbox')}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {sandboxResult && sandboxResult.ok && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t('{{count}} matches · {{ms}} ms', {
                count: sandboxResult.matches.length,
                ms: sandboxResult.elapsedMs.toFixed(1),
              })}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setSandboxInput(SAMPLE_SANDBOX_TEXT)
              setShowAllSandboxMatches(false)
            }}
            className="text-xs text-primary hover:underline"
          >
            {t('Load sample')}
          </button>
          {sandboxInput && (
            <button
              type="button"
              onClick={() => {
                setSandboxInput('')
                setShowAllSandboxMatches(false)
              }}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {t('Clear')}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground" htmlFor="redaction-sandbox-input">
            {t('Sample text (runs locally, never saved)')}
          </label>
          <textarea
            id="redaction-sandbox-input"
            rows={4}
            value={sandboxInput}
            onInput={(e) => {
              setSandboxInput(e.currentTarget.value)
              setShowAllSandboxMatches(false)
            }}
            placeholder={t('Paste sample text here to verify what will be redacted…')}
            className="w-full rounded-lg border border-border bg-input p-2.5 text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{t('Redacted preview')}</span>
            {sandboxResult?.ok && sandboxResult.output && (
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(sandboxResult.output).catch(() => {})}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <Copy className="w-3 h-3" />
                {t('Copy')}
              </button>
            )}
          </div>
          <div className="min-h-[6.2rem] max-h-40 overflow-auto rounded-lg border border-border bg-secondary/40 p-2.5 text-xs font-mono whitespace-pre-wrap break-words text-foreground">
            {!sandboxInput ? (
              <span className="text-muted-foreground">
                {t('Preview appears immediately as you type or load a sample.')}
              </span>
            ) : sandboxResult?.ok ? (
              sandboxResult.output
            ) : (
              <span className="text-destructive">
                {nativeText(i18n.language)(t(sandboxResult?.reason || ''))}
              </span>
            )}
          </div>
        </div>
      </div>

      {visibleSandboxMatches.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {visibleSandboxMatches.map((m) => (
            <span
              key={m.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[11px] text-foreground"
            >
              <span className="text-muted-foreground">{t(REDACTION_KINDS[m.kind] || m.kind)}</span>
              <span>→</span>
              <code className="font-mono text-primary">{m.replacement || t('(delete)')}</code>
            </span>
          ))}
          {hiddenSandboxMatchCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAllSandboxMatches(true)}
              className="rounded-full border border-primary/40 bg-primary/5 px-2.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
            >
              {t('+{{count}} more', { count: hiddenSandboxMatchCount })}
            </button>
          )}
          {showAllSandboxMatches &&
            sandboxResult?.matches?.length > SANDBOX_MATCH_PREVIEW_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllSandboxMatches(false)}
                className="text-[11px] text-muted-foreground hover:text-foreground px-1"
              >
                {t('Collapse')}
              </button>
            )}
        </div>
      )}
    </div>
  )
}

RedactionSandboxPanel.propTypes = {
  builtins: PropTypes.object.isRequired,
  activeGlossary: PropTypes.array.isRequired,
  activeRules: PropTypes.array.isRequired,
  scanLimit: PropTypes.number.isRequired,
}
