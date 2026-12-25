import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { BUILTIN_DETECTORS, BUILTIN_PACKS } from '../../../redaction/engine.mjs'
import { validatePasteGlossary } from '../../../redaction/rules.mjs'
import {
  formatDeclarativeRedactionConfig,
  parseDeclarativeRedactionConfig,
} from '../../../redaction/declarative.mjs'
import { NativePasteRules } from '../../../popup/components/NativePasteRules.jsx'
import { Toggle } from '../../../components/ui/Toggle.jsx'
import { downloadJsonFile } from '../../../popup/file-transfer.mjs'
import {
  attachGlossaryUids,
  downloadTextFile,
  stripGlossaryUids,
} from './privacy-helpers.mjs'
import { GlossaryEditorTab } from './GlossaryEditorTab.jsx'
import { BulkConfigTab } from './BulkConfigTab.jsx'

export function RulesWorkbenchPanel({
  config,
  updateConfig,
  builtins,
  savedGlossaryState,
  savedRegexState,
  activeTab,
  setActiveTab,
  onEffectiveRulesChange,
}) {
  const { t } = useTranslation()
  const [expandedPacks, setExpandedPacks] = useState({})

  const savedGlossary = savedGlossaryState.items
  const savedGlossaryJson = useMemo(() => JSON.stringify(savedGlossary), [savedGlossary])
  const lastSavedGlossaryJson = useRef(null)

  const [glossaryDraft, setGlossaryDraft] = useState(() => attachGlossaryUids(savedGlossary))
  const [glossaryDirty, setGlossaryDirty] = useState(false)
  const [glossaryError, setGlossaryError] = useState('')
  const [glossaryNotice, setGlossaryNotice] = useState('')

  useEffect(() => {
    if (lastSavedGlossaryJson.current !== null) {
      const ownSave = savedGlossaryJson === lastSavedGlossaryJson.current
      lastSavedGlossaryJson.current = null
      if (ownSave) return
    }
    if (!glossaryDirty) setGlossaryDraft(attachGlossaryUids(savedGlossary))
  }, [savedGlossary, savedGlossaryJson, glossaryDirty])

  const formattedCurrent = useMemo(
    () =>
      formatDeclarativeRedactionConfig({
        glossary: savedGlossary,
        rules: savedRegexState.items,
      }),
    [savedGlossary, savedRegexState.items],
  )
  const [bulkText, setBulkText] = useState(formattedCurrent)
  const [bulkDirty, setBulkDirty] = useState(false)
  const [bulkNotice, setBulkNotice] = useState('')
  const [bulkError, setBulkError] = useState('')

  useEffect(() => {
    if (!bulkDirty) setBulkText(formattedCurrent)
  }, [formattedCurrent, bulkDirty])

  const bulkParseResult = useMemo(() => {
    try {
      const parsed = parseDeclarativeRedactionConfig(bulkText)
      return { ok: true, ...parsed }
    } catch (error) {
      return {
        ok: false,
        message: error?.message || 'Invalid configuration.',
        detail: error?.detail || '',
        ruleIndex: error?.ruleIndex,
      }
    }
  }, [bulkText])

  // Keep the live sandbox synchronized with unsaved edits in Glossary / Bulk tabs.
  const effectivePreview = useMemo(() => {
    const activeGlossary =
      activeTab === 'bulk' && bulkParseResult.ok
        ? bulkParseResult.glossary
        : activeTab === 'glossary'
        ? (() => {
            try {
              return validatePasteGlossary(
                stripGlossaryUids(glossaryDraft).filter((g) => g.term.trim()),
              )
            } catch {
              return savedGlossary
            }
          })()
        : savedGlossary
    const activeRules =
      activeTab === 'bulk' && bulkParseResult.ok
        ? bulkParseResult.rules
        : savedRegexState.items
    return { glossary: activeGlossary, rules: activeRules }
  }, [activeTab, bulkParseResult, glossaryDraft, savedGlossary, savedRegexState.items])

  useEffect(() => {
    onEffectiveRulesChange?.(effectivePreview)
  }, [effectivePreview, onEffectiveRulesChange])

  const setPackEnabled = (pack, nextEnabled) => {
    const next = { ...builtins }
    for (const detectorId of pack.detectors) next[detectorId] = nextEnabled
    updateConfig({ chatgptNativePasteBuiltins: next })
  }

  const setDetectorEnabled = (detectorId, nextEnabled) => {
    updateConfig({
      chatgptNativePasteBuiltins: { ...builtins, [detectorId]: nextEnabled },
    })
  }

  const handleSaveGlossary = async () => {
    setGlossaryError('')
    setGlossaryNotice('')
    try {
      const cleaned = validatePasteGlossary(
        stripGlossaryUids(glossaryDraft).filter((item) => item.term.trim().length > 0),
      )
      const nextJson = JSON.stringify(cleaned)
      lastSavedGlossaryJson.current = nextJson === savedGlossaryJson ? null : nextJson
      await updateConfig({ chatgptNativePasteGlossary: cleaned })
      setGlossaryDraft(attachGlossaryUids(cleaned))
      setGlossaryDirty(false)
      setBulkDirty(false)
      setGlossaryNotice('Glossary saved.')
    } catch (error) {
      lastSavedGlossaryJson.current = null
      setGlossaryError(error?.message || 'Invalid glossary entry.')
    }
  }

  const handleResetInvalidGlossary = async () => {
    setGlossaryError('')
    setGlossaryNotice('')
    try {
      lastSavedGlossaryJson.current = savedGlossaryJson === '[]' ? null : '[]'
      await updateConfig({ chatgptNativePasteGlossary: [] })
      setGlossaryDraft([])
      setGlossaryDirty(false)
      setBulkDirty(false)
      setGlossaryNotice('Glossary saved.')
    } catch (error) {
      lastSavedGlossaryJson.current = null
      setGlossaryError(error?.message || 'Invalid glossary entry.')
    }
  }

  const handleApplyBulk = async () => {
    if (!bulkParseResult.ok || savedGlossaryState.invalid || savedRegexState.invalid) return
    setBulkNotice('')
    setBulkError('')
    try {
      const nextGlossaryJson = JSON.stringify(bulkParseResult.glossary)
      lastSavedGlossaryJson.current =
        nextGlossaryJson === savedGlossaryJson ? null : nextGlossaryJson
      await updateConfig({
        chatgptNativePasteGlossary: bulkParseResult.glossary,
        chatgptNativePasteTerms: bulkParseResult.rules,
      })
      setGlossaryDraft(attachGlossaryUids(bulkParseResult.glossary))
      setGlossaryDirty(false)
      setBulkDirty(false)
      setBulkNotice('Configuration applied and saved.')
    } catch (error) {
      lastSavedGlossaryJson.current = null
      setBulkError(
        error?.message ||
          'Rules could not be saved. Your draft is not the active policy; retry saving.',
      )
    }
  }

  const handleSaveRegex = async (patch) => {
    await updateConfig(patch)
    setBulkDirty(false)
  }

  const handleExportYaml = () => {
    const yaml = formatDeclarativeRedactionConfig({
      glossary: savedGlossary,
      rules: savedRegexState.items,
    })
    downloadTextFile(yaml || '# Empty redaction rules\n', 'chatgptbox-redaction-rules.yaml')
  }

  const handleExportJson = () => {
    downloadJsonFile(
      {
        version: 1,
        builtins,
        glossary: savedGlossary,
        regex: savedRegexState.items,
      },
      'chatgptbox-redaction-rules.json',
    )
  }

  const customRegexCount = savedRegexState.items.length

  return (
    <>
      {/* L1 Built-in Detector Packs */}
      <div className="settings-card space-y-3">
        <div>
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('Built-in Detector Packs')}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t('Zero-config local detectors with checksum verification for IDs and payment cards.')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {BUILTIN_PACKS.map((pack) => {
            const activeInPack = pack.detectors.filter((id) => builtins[id]).length
            const packOn = activeInPack > 0
            const isExpanded = Boolean(expandedPacks[pack.id])
            const packDetectors = BUILTIN_DETECTORS.filter((d) => d.pack === pack.id)
            return (
              <div
                key={pack.id}
                className="rounded-xl border border-border bg-secondary/25 p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-foreground leading-snug">
                      {t(pack.label)}
                    </span>
                    <Toggle
                      aria-label={t(pack.label)}
                      checked={packOn}
                      onChange={(next) => setPackEnabled(pack, next)}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {t(pack.description)}
                  </p>
                </div>

                <div className="pt-1 border-t border-border/60">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpandedPacks((prev) => ({ ...prev, [pack.id]: !prev[pack.id] }))
                    }
                    className="w-full flex items-center justify-between text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <span className="inline-flex items-center gap-1">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      {t('Detectors')}
                    </span>
                    <span className="tabular-nums">
                      {activeInPack}/{pack.detectors.length}
                    </span>
                  </button>
                  {isExpanded && (
                    <div className="mt-2 space-y-1.5">
                      {packDetectors.map((detector) => (
                        <label
                          key={detector.id}
                          className="flex items-start gap-2 text-xs text-foreground cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 accent-primary"
                            checked={Boolean(builtins[detector.id])}
                            onChange={(e) =>
                              setDetectorEnabled(detector.id, e.currentTarget.checked)
                            }
                          />
                          <span className="leading-snug">{t(detector.label)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* L2-L4 Rules Workbench */}
      <div className="settings-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              {t('Custom Rules Workbench')}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t(
                'Use plain glossary pairs for names, bulk YAML/lines for AI-generated lists, or RE2 regex for complex patterns.',
              )}
            </p>
          </div>
          <div
            role="tablist"
            aria-label={t('Rule editing mode')}
            className="inline-flex rounded-lg border border-border bg-secondary/50 p-0.5 gap-0.5"
          >
            {[
              { id: 'glossary', label: t('Glossary & Aliases'), count: savedGlossary.length },
              { id: 'bulk', label: t('Bulk Config (AI-Ready)') },
              { id: 'regex', label: t('Advanced Regex'), count: customRegexCount },
            ].map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    selected
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className="ml-1.5 text-[11px] text-muted-foreground tabular-nums">
                      {tab.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {activeTab === 'glossary' && (
          <GlossaryEditorTab
            savedGlossaryInvalid={savedGlossaryState.invalid}
            glossaryDraft={glossaryDraft}
            setGlossaryDraft={setGlossaryDraft}
            setGlossaryDirty={setGlossaryDirty}
            glossaryError={glossaryError}
            glossaryNotice={glossaryNotice}
            setGlossaryNotice={setGlossaryNotice}
            onSaveGlossary={handleSaveGlossary}
            onResetInvalidGlossary={handleResetInvalidGlossary}
          />
        )}

        {activeTab === 'bulk' && (
          <BulkConfigTab
            savedInvalid={savedGlossaryState.invalid || savedRegexState.invalid}
            bulkText={bulkText}
            setBulkText={setBulkText}
            bulkDirty={bulkDirty}
            setBulkDirty={setBulkDirty}
            formattedCurrent={formattedCurrent}
            bulkParseResult={bulkParseResult}
            bulkError={bulkError}
            bulkNotice={bulkNotice}
            setBulkNotice={setBulkNotice}
            onApplyBulk={handleApplyBulk}
            onExportYaml={handleExportYaml}
            onExportJson={handleExportJson}
          />
        )}

        {/* Tab 3: Advanced Regex (RE2) — kept mounted so switching tabs preserves unsaved drafts */}
        <div id="regex" className={activeTab === 'regex' ? '' : 'hidden'}>
          <NativePasteRules
            value={config.chatgptNativePasteTerms}
            onSave={handleSaveRegex}
            compact
          />
        </div>
      </div>
    </>
  )
}

RulesWorkbenchPanel.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  builtins: PropTypes.object.isRequired,
  savedGlossaryState: PropTypes.shape({
    items: PropTypes.array.isRequired,
    invalid: PropTypes.bool.isRequired,
  }).isRequired,
  savedRegexState: PropTypes.shape({
    items: PropTypes.array.isRequired,
    invalid: PropTypes.bool.isRequired,
  }).isRequired,
  activeTab: PropTypes.string.isRequired,
  setActiveTab: PropTypes.func.isRequired,
  onEffectiveRulesChange: PropTypes.func,
}
