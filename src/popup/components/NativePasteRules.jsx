import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Search, Tag } from 'lucide-react'
import {
  normalizePasteRules,
  validatePasteRules,
  PASTE_LIMITS,
} from '../../native-chatgpt/paste-rules.mjs'
const SAVE_FAILURE = 'Rules could not be saved. Your draft is not the active policy; retry saving.'
const PAGE_SIZE = 40
let nextRuleUid = 0

function stripRuleUids(rules) {
  if (!Array.isArray(rules)) return rules
  return rules.map((rule) => {
    if (!rule || typeof rule !== 'object') return rule
    const rest = { ...rule }
    delete rest._uid
    return rest
  })
}

function attachRuleUids(rules, existing = null) {
  if (!Array.isArray(rules)) return rules
  return rules.map((rule, idx) => ({
    ...rule,
    _uid: existing?.[idx]?._uid || rule._uid || `rule-${++nextRuleUid}`,
  }))
}

function editable(value, existing = null) {
  let rules
  try {
    rules = normalizePasteRules(value)
  } catch (error) {
    return { rules: null, error }
  }
  try {
    validatePasteRules(rules, { detailedErrors: true })
    return { rules: attachRuleUids(rules, existing), error: null }
  } catch (error) {
    return { rules: attachRuleUids(rules, existing), error }
  }
}

function policyText(value) {
  try {
    return JSON.stringify(normalizePasteRules(value))
  } catch {
    return JSON.stringify(value)
  }
}

export function NativePasteRules({ value, onSave, compact = false }) {
  const { t } = useTranslation()
  const stored = policyText(value)
  const savedDraft = useMemo(() => editable(JSON.parse(stored)), [stored])
  const [draft, setDraft] = useState(savedDraft)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [showSyntaxHelp, setShowSyntaxHelp] = useState(false)
  const [filterQuery, setFilterQuery] = useState('')
  const [onlyEnabled, setOnlyEnabled] = useState(false)
  const [labelOpen, setLabelOpen] = useState({})
  const [activeRowUid, setActiveRowUid] = useState(null)
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE)
  const listScrollRef = useRef(null)
  const savedPolicy = useRef(null)
  const reconciledPolicy = useRef(stored)
  const activePolicy = useRef(stored)
  activePolicy.current = stored
  useEffect(() => {
    if (reconciledPolicy.current === stored) return
    reconciledPolicy.current = stored
    const next = savedDraft
    const nextJson = JSON.stringify(stripRuleUids(next.rules))
    const ownSave = nextJson === savedPolicy.current
    if (ownSave) {
      savedPolicy.current = null
      // A late receipt must not overwrite edits made after Save completed.
      if (!dirty || JSON.stringify(stripRuleUids(draft.rules)) === nextJson) {
        if (!dirty) setDraft((prev) => ({ ...next, rules: attachRuleUids(next.rules, prev.rules) }))
        setDirty(false)
        setConflict(false)
      }
      return
    }
    if (dirty && !ownSave) {
      setConflict(true)
      setNotice('')
      return
    }
    setDraft((prev) => ({ ...next, rules: attachRuleUids(next.rules, prev.rules) }))
    setDirty(false)
    setConflict(false)
    // Chrome storage can reorder dictionary keys; compare normalized rule values.
    if (!ownSave) setNotice('')
    savedPolicy.current = null
  }, [stored])
  const change = (index, key, nextValue) => {
    setDirty(true)
    const target = draft.rules[index]
    if (target?._uid) setActiveRowUid(target._uid)
    setDraft({
      rules: draft.rules.map((rule, i) => {
        if (i !== index) return rule
        const updated = { ...rule, [key]: nextValue }
        if (key === 'name' && !String(nextValue).trim()) delete updated.name
        if (key === 'enabled' && nextValue === true) delete updated.enabled
        return updated
      }),
      error: null,
    })
    setNotice('')
  }

  const indexedRules = useMemo(() => {
    if (!Array.isArray(draft.rules)) return []
    const q = filterQuery.trim().toLowerCase()
    return draft.rules
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule, index }) => {
        if (draft.error?.ruleIndex === index) return true
        if (activeRowUid && rule._uid === activeRowUid) return true
        if (onlyEnabled && rule.enabled === false) return false
        if (!q) return true
        return `${rule.name || ''} ${rule.pattern || ''} ${rule.replacement || ''}`
          .toLowerCase()
          .includes(q)
      })
  }, [draft.rules, draft.error?.ruleIndex, activeRowUid, filterQuery, onlyEnabled])

  const shownRules = useMemo(() => {
    const sliced = indexedRules.slice(0, visibleLimit)
    if (
      Number.isInteger(draft.error?.ruleIndex) &&
      !sliced.some((entry) => entry.index === draft.error.ruleIndex)
    ) {
      const errEntry = indexedRules.find((entry) => entry.index === draft.error.ruleIndex)
      if (errEntry) return [...sliced, errEntry]
    }
    return sliced
  }, [indexedRules, visibleLimit, draft.error?.ruleIndex])
  const hasMore = indexedRules.length > shownRules.length

  const compactInputClass =
    'w-full min-w-0 h-8 px-2 text-xs bg-input border border-border rounded-md text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary'
  const buttonClass =
    'px-3 py-1.5 text-xs font-medium border border-border rounded-lg text-foreground hover:bg-secondary/60 disabled:opacity-50 transition-colors'

  const handleAddRule = () => {
    const uid = `rule-${++nextRuleUid}`
    setFilterQuery('')
    setOnlyEnabled(false)
    setActiveRowUid(uid)
    setDraft({
      rules: [...draft.rules, { _uid: uid, pattern: '', flags: '', replacement: '[REDACTED]' }],
      error: null,
    })
    setVisibleLimit((prev) => Math.max(prev, draft.rules.length + 1))
    setDirty(true)
    setNotice('')
    requestAnimationFrame(() => {
      const scroller = listScrollRef.current
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight
        const inputs = scroller.querySelectorAll('[data-native-rule-row] input')
        const lastRowFirstInput = inputs[inputs.length - 3]
        lastRowFirstInput?.focus?.()
      }
    })
  }

  const handleSaveRules = async () => {
    setSaving(true)
    setNotice('')
    let validated = false
    try {
      const next = validatePasteRules(stripRuleUids(draft.rules), { detailedErrors: true })
      validated = true
      savedPolicy.current = JSON.stringify(next) === stored ? null : JSON.stringify(next)
      await onSave({ chatgptNativePasteTerms: next })
      setDraft({
        rules: next.map((item, idx) => ({
          ...item,
          _uid: draft.rules[idx]?._uid || `rule-${++nextRuleUid}`,
        })),
        error: null,
      })
      const superseded =
        activePolicy.current !== stored && activePolicy.current !== JSON.stringify(next)
      setDirty(superseded)
      setConflict(superseded)
      setActiveRowUid(null)
      setNotice(superseded ? '' : 'Rules saved.')
    } catch (error) {
      savedPolicy.current = null
      setDraft({ ...draft, error: validated ? new Error(SAVE_FAILURE) : error })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-label={t('Regex replacement rules')} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {!compact && (
            <h4 className="text-sm font-medium text-foreground">{t('Regex replacement rules')}</h4>
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              'RE2 syntax; no / delimiters. Flags: i, m, s. Each rule matches globally, left to right without overlapping itself.',
            )}{' '}
            {t(
              'Rules are stored locally and included in full configuration backups. Pasted originals are not saved.',
            )}
          </p>
        </div>
        <button
          type="button"
          className="text-xs text-primary hover:underline shrink-0"
          aria-expanded={showSyntaxHelp}
          onClick={() => setShowSyntaxHelp((prev) => !prev)}
        >
          {showSyntaxHelp ? t('Hide syntax help') : t('Syntax help')}
        </button>
      </div>
      {showSyntaxHelp && (
        <div className="rounded-lg border border-border bg-secondary/40 p-3 space-y-1 text-xs text-muted-foreground">
          <p>
            {t(
              'Replacement: fixed text, empty to delete, $$ for $, $& for the match, $1 or $<name> for a capture. Captures can retain sensitive text; review the result.',
            )}
          </p>
          <p>
            {t(
              'Up to 100 rules, 512 UTF-16 units per pattern, 256 per template and 16 captures. Lookaround and pattern backreferences are unsupported.',
            )}
          </p>
        </div>
      )}
      {Array.isArray(value) && value.some((item) => typeof item === 'string') && (
        <p className="text-xs text-muted-foreground">
          {t(
            'Legacy terms are escaped as literal patterns with [REDACTED] replacement. Save to upgrade; custom identity aliases are no longer generated for these rules.',
          )}
        </p>
      )}
      {savedDraft.error && (
        <p role="alert" className="text-sm text-destructive">
          {t(savedDraft.error.message)}
          {savedDraft.error.detail ? ` (${savedDraft.error.detail})` : ''}{' '}
          {t('Invalid saved rules block checked insertion until repaired and saved.')}
        </p>
      )}
      {draft.error && draft.error !== savedDraft.error && (
        <p role="alert" className="text-sm text-destructive">
          {Number.isInteger(draft.error.ruleIndex) && (
            <>
              {t('Rule')} {draft.error.ruleIndex + 1}:{' '}
            </>
          )}
          {t(draft.error.message)}
          {draft.error.detail ? ` (${draft.error.detail})` : ''}{' '}
          {draft.error.message !== SAVE_FAILURE &&
            t('This draft was not saved. Fix it before saving; the saved rules still apply.')}
        </p>
      )}
      {conflict && (
        <div
          role="alert"
          className="rounded-lg border border-border bg-secondary/50 p-3 space-y-2 text-sm text-foreground"
        >
          <p>
            {t(
              'Saved rules changed in another window. Your unsaved draft is kept. Choose which version to use before saving.',
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              className={buttonClass}
              onClick={() => {
                savedPolicy.current = null
                setDraft((prev) => editable(JSON.parse(stored), prev.rules))
                setDirty(false)
                setConflict(false)
                setActiveRowUid(null)
                setNotice('')
              }}
            >
              {t('Use saved rules')}
            </button>
            <button
              type="button"
              disabled={saving}
              className={buttonClass}
              onClick={() => {
                setConflict(false)
                setNotice('Draft kept. Saving will replace the current saved rules.')
              }}
            >
              {t('Keep my draft')}
            </button>
          </div>
        </div>
      )}
      {draft.rules === null ? (
        <>
          <pre className="max-h-32 overflow-auto rounded-lg border border-border bg-secondary/40 p-2 text-xs text-muted-foreground">
            {stored.slice(0, 2000)}
            {stored.length > 2000 ? '…' : ''}
          </pre>
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setDraft({ rules: [], error: null })
              setDirty(true)
              setNotice('Changes are not saved. Save rules to replace the invalid policy.')
            }}
          >
            {t('Reset invalid rules')}
          </button>
        </>
      ) : (
        <>
          {/* Top toolbar stays pinned above scrollable rules so Add/Save/Filter stay one click away */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              {(draft.rules.length > 3 || Boolean(filterQuery) || onlyEnabled) && (
                <>
                  <div className="relative flex-1 min-w-[160px] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={filterQuery}
                      onInput={(e) => {
                        setFilterQuery(e.currentTarget.value)
                        setActiveRowUid(null)
                        setVisibleLimit(PAGE_SIZE)
                      }}
                      placeholder={t('Filter regex rules…')}
                      aria-label={t('Filter regex rules…')}
                      className="w-full h-8 pl-8 pr-2.5 text-xs bg-input border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
                    />
                  </div>
                  <button
                    type="button"
                    aria-pressed={onlyEnabled}
                    onClick={() => {
                      setOnlyEnabled((v) => !v)
                      setActiveRowUid(null)
                    }}
                    className={`px-2.5 h-8 rounded-lg text-xs border transition-colors ${
                      onlyEnabled
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t('Enabled only')}
                  </button>
                </>
              )}
              {draft.rules.length > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filterQuery.trim() || onlyEnabled
                    ? t('{{matched}} matches of {{total}}', {
                        matched: indexedRules.length,
                        total: draft.rules.length,
                      })
                    : t('{{count}} rules', { count: draft.rules.length })}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || draft.rules.length >= PASTE_LIMITS.rules}
                className={buttonClass}
                onClick={handleAddRule}
              >
                {t('Add rule')}
              </button>
              <button
                type="button"
                disabled={saving || conflict}
                className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
                onClick={() => void handleSaveRules()}
              >
                {t('Save rules')}
              </button>
            </div>
          </div>

          {draft.rules.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('No custom rules. Built-in email, phone and known-key checks still apply.')}
            </p>
          ) : indexedRules.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs text-muted-foreground">
              <span>{t('No matching rules.')}</span>
              <button
                type="button"
                onClick={() => {
                  setFilterQuery('')
                  setOnlyEnabled(false)
                  setActiveRowUid(null)
                }}
                className="text-primary hover:underline"
              >
                {t('Clear filter')}
              </button>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-card overflow-hidden">
              <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 py-1.5 border-b border-border bg-secondary/40 text-[11px] font-medium text-muted-foreground">
                <span className="sm:col-span-5">{t('Matching pattern')}</span>
                <span className="sm:col-span-1 text-center">{t('Flags')}</span>
                <span className="sm:col-span-3">{t('Replacement text')}</span>
                <span className="sm:col-span-3 text-right">{t('Actions')}</span>
              </div>
              <div ref={listScrollRef} className="max-h-[340px] overflow-y-auto divide-y divide-border/60">
                {shownRules.map(({ rule, index }) => {
                  const rowUid = rule._uid || `idx-${index}`
                  const isEnabled = rule.enabled !== false
                  const showLabelRow = Boolean(labelOpen[rowUid] || rule.name)
                  return (
                    <fieldset
                      key={rowUid}
                      disabled={saving}
                      data-native-rule-row
                      className={`min-w-0 px-3 py-2 space-y-1.5 hover:bg-secondary/25 transition-colors ${
                        isEnabled ? '' : 'opacity-60'
                      }`}
                    >
                      <legend className="sr-only">
                        {t('Rule')} {index + 1}
                      </legend>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                        <div className="sm:col-span-5 flex items-center gap-1.5 min-w-0">
                          <span className="text-[11px] font-mono text-muted-foreground w-5 shrink-0 tabular-nums">
                            {index + 1}.
                          </span>
                          <input
                            aria-label={`${t('Matching pattern')} ${index + 1}`}
                            className={`${compactInputClass} font-mono`}
                            value={rule.pattern}
                            spellCheck={false}
                            aria-invalid={draft.error?.ruleIndex === index}
                            onInput={(event) => change(index, 'pattern', event.currentTarget.value)}
                            placeholder={t('e.g. Acme (Corp|Inc)')}
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <input
                            aria-label={`${t('Flags')} ${index + 1}`}
                            className={`${compactInputClass} font-mono sm:text-center`}
                            value={rule.flags}
                            spellCheck={false}
                            onInput={(event) => change(index, 'flags', event.currentTarget.value)}
                            placeholder="i"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            aria-label={`${t('Replacement text (empty deletes the match)')} ${
                              index + 1
                            }`}
                            className={compactInputClass}
                            value={rule.replacement}
                            spellCheck={false}
                            onInput={(event) =>
                              change(index, 'replacement', event.currentTarget.value)
                            }
                            placeholder={t('[Client]')}
                          />
                        </div>
                        <div className="sm:col-span-3 flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title={t('Optional rule label')}
                            aria-label={t('Optional rule label')}
                            aria-pressed={showLabelRow}
                            onClick={() =>
                              setLabelOpen((prev) => ({ ...prev, [rowUid]: !prev[rowUid] }))
                            }
                            className={`p-1.5 rounded border text-xs ${
                              showLabelRow
                                ? 'border-primary/40 bg-primary/10 text-primary'
                                : 'border-border text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            <Tag className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            className="px-2 py-1 text-[11px] border border-border rounded text-muted-foreground hover:text-foreground"
                            onClick={() => change(index, 'enabled', !isEnabled)}
                          >
                            {isEnabled ? t('Disable') : t('Enable')}
                          </button>
                          <button
                            type="button"
                            className="px-2 py-1 text-[11px] border border-border rounded text-muted-foreground hover:text-destructive"
                            aria-label={t('Remove rule') + ' ' + (index + 1)}
                            onClick={() => {
                              setLabelOpen((prev) => {
                                if (!prev[rowUid]) return prev
                                const next = { ...prev }
                                delete next[rowUid]
                                return next
                              })
                              if (activeRowUid === rowUid) setActiveRowUid(null)
                              setDraft({
                                rules: draft.rules.filter((_, i) => i !== index),
                                error: null,
                              })
                              setDirty(true)
                              setNotice('')
                            }}
                          >
                            {t('Remove rule')}
                          </button>
                        </div>
                      </div>
                      {showLabelRow && (
                        <div className="pl-6 flex items-center gap-2">
                          <span className="text-[11px] text-muted-foreground shrink-0">
                            {t('Label')}:
                          </span>
                          <input
                            aria-label={`${t('Label')} ${index + 1}`}
                            className="h-7 flex-1 max-w-xs px-2 text-xs bg-input border border-border rounded text-foreground"
                            value={rule.name || ''}
                            onInput={(event) => change(index, 'name', event.currentTarget.value)}
                            placeholder={t('Optional rule label')}
                          />
                        </div>
                      )}
                    </fieldset>
                  )
                })}
              </div>
              {hasMore && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border bg-secondary/30 text-xs">
                  <span className="text-muted-foreground tabular-nums">
                    {t('Showing {{shown}} of {{total}}', {
                      shown: shownRules.length,
                      total: indexedRules.length,
                    })}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                      className="text-primary hover:underline"
                    >
                      {t('Show more')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(indexedRules.length)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {t('Show all')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(notice)}
        </p>
      )}
    </section>
  )
}
NativePasteRules.propTypes = {
  value: PropTypes.any,
  onSave: PropTypes.func.isRequired,
  compact: PropTypes.bool,
}
