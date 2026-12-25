import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Check, Download, Wand2 } from 'lucide-react'
import { buildAiRedactionPrompt } from '../../../redaction/declarative.mjs'
import { FORMAT_NAME_KEYS } from './privacy-helpers.mjs'

export function BulkConfigTab({
  savedInvalid,
  bulkText,
  setBulkText,
  bulkDirty,
  setBulkDirty,
  formattedCurrent,
  bulkParseResult,
  bulkError,
  bulkNotice,
  setBulkNotice,
  onApplyBulk,
  onExportYaml,
  onExportJson,
}) {
  const { t, i18n } = useTranslation()
  const [promptCopied, setPromptCopied] = useState(false)

  const handleCopyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAiRedactionPrompt(i18n.language))
      setPromptCopied(true)
      setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      // Ignore clipboard write errors
    }
  }

  return (
    <div id="bulk" className="space-y-3">
      {savedInvalid && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'Existing saved rules contain invalid data. Repair or reset them in Glossary or Advanced Regex before overwriting from Bulk Config.',
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t(
            'Paste simple lines (Original => [Alias]), YAML blocks (glossary: / regex:), or JSON directly.',
          )}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyAiPrompt()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-primary/40 bg-primary/5 text-primary hover:bg-primary/10 transition-colors"
          >
            {promptCopied ? <Check className="w-3.5 h-3.5" /> : <Wand2 className="w-3.5 h-3.5" />}
            {promptCopied ? t('Prompt copied') : t('Copy AI Rule Prompt')}
          </button>
          <button
            type="button"
            onClick={onExportYaml}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-border text-muted-foreground hover:text-foreground"
          >
            <Download className="w-3.5 h-3.5" />
            YAML
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-border text-muted-foreground hover:text-foreground"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>
        </div>
      </div>

      <textarea
        rows={9}
        spellCheck={false}
        aria-label={t('Declarative redaction configuration')}
        value={bulkText}
        onInput={(e) => {
          setBulkText(e.currentTarget.value)
          setBulkDirty(true)
          setBulkNotice('')
        }}
        placeholder={
          "glossary:\n  Acme Robotics => [Client A]\n  prod-db-01.internal => [Primary DB]\n\nregex:\n  - name: Ticket ID\n    pattern: 'SEC-\\d{6}'\n    replace: '[TICKET]'"
        }
        className="w-full max-h-[320px] resize-y rounded-lg border border-border bg-input p-3 font-mono text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        {bulkParseResult.ok ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            {t('Parsed {{format}}: {{glossary}} glossary, {{regex}} regex rules', {
              format: t(FORMAT_NAME_KEYS[bulkParseResult.format] || bulkParseResult.format),
              glossary: bulkParseResult.glossary.length,
              regex: bulkParseResult.rules.length,
            })}
          </p>
        ) : (
          <p role="alert" className="text-xs text-destructive">
            {Number.isInteger(bulkParseResult.ruleIndex)
              ? `${t('Rule')} ${bulkParseResult.ruleIndex + 1}: `
              : ''}
            {t(bulkParseResult.message)}
            {bulkParseResult.detail ? ` (${bulkParseResult.detail})` : ''}
          </p>
        )}

        <div className="flex items-center gap-2">
          {bulkDirty && (
            <button
              type="button"
              onClick={() => {
                setBulkText(formattedCurrent)
                setBulkDirty(false)
                setBulkNotice('')
              }}
              className="px-2.5 py-1.5 text-xs border border-border rounded-lg text-muted-foreground hover:text-foreground"
            >
              {t('Revert')}
            </button>
          )}
          <button
            type="button"
            disabled={!bulkParseResult.ok || savedInvalid}
            onClick={() => void onApplyBulk()}
            className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {t('Apply & Save')}
          </button>
        </div>
      </div>
      {bulkError && (
        <p role="alert" className="text-xs text-destructive">
          {t(bulkError)}
        </p>
      )}
      {bulkNotice && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(bulkNotice)}
        </p>
      )}
    </div>
  )
}

BulkConfigTab.propTypes = {
  savedInvalid: PropTypes.bool.isRequired,
  bulkText: PropTypes.string.isRequired,
  setBulkText: PropTypes.func.isRequired,
  bulkDirty: PropTypes.bool.isRequired,
  setBulkDirty: PropTypes.func.isRequired,
  formattedCurrent: PropTypes.string.isRequired,
  bulkParseResult: PropTypes.object.isRequired,
  bulkError: PropTypes.string.isRequired,
  bulkNotice: PropTypes.string.isRequired,
  setBulkNotice: PropTypes.func.isRequired,
  onApplyBulk: PropTypes.func.isRequired,
  onExportYaml: PropTypes.func.isRequired,
  onExportJson: PropTypes.func.isRequired,
}
