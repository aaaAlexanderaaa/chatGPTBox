import PropTypes from 'prop-types'
import { useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Plus, Search, Trash2 } from 'lucide-react'
import { PASTE_LIMITS } from '../../../redaction/rules.mjs'
import { GLOSSARY_PAGE_SIZE, createGlossaryUid } from './privacy-helpers.mjs'

export function GlossaryEditorTab({
  savedGlossaryInvalid,
  glossaryDraft,
  setGlossaryDraft,
  setGlossaryDirty,
  glossaryError,
  glossaryNotice,
  setGlossaryNotice,
  onSaveGlossary,
  onResetInvalidGlossary,
}) {
  const { t } = useTranslation()
  const [glossaryQuery, setGlossaryQuery] = useState('')
  const [activeGlossaryUid, setActiveGlossaryUid] = useState(null)
  const [glossaryVisibleLimit, setGlossaryVisibleLimit] = useState(GLOSSARY_PAGE_SIZE)
  const glossaryScrollRef = useRef(null)

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase()
    return glossaryDraft
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (activeGlossaryUid && item._uid === activeGlossaryUid) return true
        if (!q) return true
        return (
          (item.term || '').toLowerCase().includes(q) ||
          (item.replacement || '').toLowerCase().includes(q)
        )
      })
  }, [glossaryDraft, glossaryQuery, activeGlossaryUid])

  const shownGlossary = filteredGlossary.slice(0, glossaryVisibleLimit)
  const hasMoreGlossary = filteredGlossary.length > glossaryVisibleLimit

  const handleAddGlossaryRow = () => {
    const uid = createGlossaryUid()
    setGlossaryQuery('')
    setActiveGlossaryUid(uid)
    setGlossaryDraft((prev) => [{ _uid: uid, term: '', replacement: '[REDACTED]' }, ...prev])
    setGlossaryDirty(true)
    setGlossaryNotice('')
    requestAnimationFrame(() => {
      const scroller = glossaryScrollRef.current
      if (scroller) {
        scroller.scrollTop = 0
        scroller.querySelector('input')?.focus?.()
      }
    })
  }

  return (
    <div id="glossary" className="space-y-3">
      {savedGlossaryInvalid && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span>{t('Saved glossary data is invalid. Reset or save valid entries to recover.')}</span>
          <button
            type="button"
            onClick={() => {
              setActiveGlossaryUid(null)
              void onResetInvalidGlossary()
            }}
            className="px-2.5 py-1 rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10 font-medium"
          >
            {t('Reset invalid glossary')}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
          {glossaryDraft.length > 3 || Boolean(glossaryQuery) ? (
            <div className="relative flex-1 min-w-[170px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={glossaryQuery}
                onInput={(e) => {
                  setGlossaryQuery(e.currentTarget.value)
                  setActiveGlossaryUid(null)
                  setGlossaryVisibleLimit(GLOSSARY_PAGE_SIZE)
                }}
                placeholder={t('Filter terms or aliases…')}
                aria-label={t('Filter terms or aliases…')}
                className="w-full h-8 pl-8 pr-2.5 text-xs bg-input border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
              />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t(
                'Plain literal terms are auto-escaped and matched longest-first. No regex syntax required.',
              )}
            </p>
          )}
          {glossaryDraft.length > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {glossaryQuery.trim()
                ? t('{{matched}} matches of {{total}}', {
                    matched: filteredGlossary.length,
                    total: glossaryDraft.length,
                  })
                : t('{{count}} entries', { count: glossaryDraft.length })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={glossaryDraft.length >= PASTE_LIMITS.glossary}
            onClick={handleAddGlossaryRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-border rounded-lg text-foreground hover:bg-secondary/60 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('Add mapping')}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveGlossaryUid(null)
              void onSaveGlossary()
            }}
            className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 transition-opacity"
          >
            {t('Save glossary')}
          </button>
        </div>
      </div>

      {glossaryDraft.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-4 text-center space-y-2">
          <p className="text-xs text-muted-foreground">
            {t(
              'No glossary mappings yet. Add customer names, project codenames, or internal hosts.',
            )}
          </p>
          <button
            type="button"
            onClick={handleAddGlossaryRow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border text-foreground hover:bg-secondary/60"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('Add glossary mapping')}
          </button>
        </div>
      ) : filteredGlossary.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs text-muted-foreground">
          <span>{t('No matching terms.')}</span>
          <button
            type="button"
            onClick={() => {
              setGlossaryQuery('')
              setActiveGlossaryUid(null)
            }}
            className="text-primary hover:underline"
          >
            {t('Clear filter')}
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-card overflow-hidden">
          <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 py-1.5 border-b border-border bg-secondary/40 text-[11px] font-medium text-muted-foreground">
            <span className="sm:col-span-5">{t('Original term')}</span>
            <span className="sm:col-span-4">{t('Replacement alias')}</span>
            <span className="sm:col-span-3 text-right">{t('Options')}</span>
          </div>
          <div
            ref={glossaryScrollRef}
            className="max-h-[320px] overflow-y-auto divide-y divide-border/60"
          >
            {shownGlossary.map(({ item, idx }) => (
              <div
                key={item._uid || idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center px-3 py-1.5 hover:bg-secondary/25 transition-colors"
              >
                <input
                  type="text"
                  aria-label={t('Original term')}
                  value={item.term}
                  onInput={(e) => {
                    const val = e.currentTarget.value
                    if (item._uid) setActiveGlossaryUid(item._uid)
                    setGlossaryDraft((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, term: val } : row)),
                    )
                    setGlossaryDirty(true)
                    setGlossaryNotice('')
                  }}
                  placeholder={t('e.g. Acme Robotics')}
                  className="sm:col-span-5 h-8 px-2 text-xs bg-input border border-border rounded-md text-foreground"
                />
                <input
                  type="text"
                  aria-label={t('Replacement alias')}
                  value={item.replacement}
                  onInput={(e) => {
                    const val = e.currentTarget.value
                    if (item._uid) setActiveGlossaryUid(item._uid)
                    setGlossaryDraft((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, replacement: val } : row)),
                    )
                    setGlossaryDirty(true)
                    setGlossaryNotice('')
                  }}
                  placeholder={t('[Client A]')}
                  className="sm:col-span-4 h-8 px-2 text-xs font-mono bg-input border border-border rounded-md text-foreground"
                />
                <div className="sm:col-span-3 flex items-center justify-end gap-1">
                  <button
                    type="button"
                    title={t('Case-sensitive')}
                    aria-pressed={item.caseSensitive === true}
                    onClick={() => {
                      setGlossaryDraft((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, caseSensitive: !row.caseSensitive } : row,
                        ),
                      )
                      setGlossaryDirty(true)
                    }}
                    className={`px-1.5 py-1 text-[11px] rounded border ${
                      item.caseSensitive
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Aa
                  </button>
                  <button
                    type="button"
                    title={t('Whole word only')}
                    aria-pressed={item.wholeWord === true}
                    onClick={() => {
                      setGlossaryDraft((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, wholeWord: !row.wholeWord } : row,
                        ),
                      )
                      setGlossaryDirty(true)
                    }}
                    className={`px-1.5 py-1 text-[11px] rounded border ${
                      item.wholeWord
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    W
                  </button>
                  <button
                    type="button"
                    aria-label={t('Remove')}
                    onClick={() => {
                      if (activeGlossaryUid === item._uid) setActiveGlossaryUid(null)
                      setGlossaryDraft((prev) => prev.filter((_, i) => i !== idx))
                      setGlossaryDirty(true)
                      setGlossaryNotice('')
                    }}
                    className="p-1.5 rounded text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          {hasMoreGlossary && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border bg-secondary/30 text-xs">
              <span className="text-muted-foreground tabular-nums">
                {t('Showing {{shown}} of {{total}}', {
                  shown: shownGlossary.length,
                  total: filteredGlossary.length,
                })}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGlossaryVisibleLimit((prev) => prev + GLOSSARY_PAGE_SIZE)}
                  className="text-primary hover:underline"
                >
                  {t('Show more')}
                </button>
                <button
                  type="button"
                  onClick={() => setGlossaryVisibleLimit(filteredGlossary.length)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {t('Show all')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {glossaryError && (
        <p role="alert" className="text-xs text-destructive">
          {t(glossaryError)}
        </p>
      )}
      {glossaryNotice && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(glossaryNotice)}
        </p>
      )}
    </div>
  )
}

GlossaryEditorTab.propTypes = {
  savedGlossaryInvalid: PropTypes.bool.isRequired,
  glossaryDraft: PropTypes.array.isRequired,
  setGlossaryDraft: PropTypes.func.isRequired,
  setGlossaryDirty: PropTypes.func.isRequired,
  glossaryError: PropTypes.string.isRequired,
  glossaryNotice: PropTypes.string.isRequired,
  setGlossaryNotice: PropTypes.func.isRequired,
  onSaveGlossary: PropTypes.func.isRequired,
  onResetInvalidGlossary: PropTypes.func.isRequired,
}
