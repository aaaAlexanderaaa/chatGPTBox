import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FlaskConical,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  OUTBOUND_REDACTION_MODES,
  PRESET_REDACTION_SITES,
  REDACTION_BUILTIN_DEFAULTS,
  normalizeDomainHost,
  normalizeDomainList,
  normalizeNativePasteBuiltins,
  normalizeNativePasteRichTextPolicy,
  normalizeNativePasteScanLimit,
  normalizeOutboundRedactionMode,
} from '../../config/native-chatgpt.mjs'
import { buildEngineOptions } from '../../config/engine-options.mjs'
import { isLocalEngineSelection } from '../../services/outbound-redaction.mjs'
import { CONFIG_LIMITS } from '../../config/limits.mjs'
import {
  BUILTIN_DETECTORS,
  BUILTIN_PACKS,
  REDACTION_KINDS,
  scanPaste,
  redactPaste,
} from '../../redaction/engine.mjs'
import {
  PASTE_LIMITS,
  normalizePasteGlossary,
  normalizePasteRules,
  validatePasteGlossary,
} from '../../redaction/rules.mjs'
import {
  buildAiRedactionPrompt,
  formatDeclarativeRedactionConfig,
  parseDeclarativeRedactionConfig,
} from '../../redaction/declarative.mjs'
import { nativeText } from '../../native-chatgpt/strings.mjs'
import { NativePasteRules } from '../../popup/components/NativePasteRules.jsx'
import {
  DisclosureSection,
  NumberRow,
  SettingRow,
  ToggleRow,
} from '../../popup/components/SettingComponents.jsx'
import { Toggle } from '../../components/ui/Toggle.jsx'
import { downloadJsonFile } from '../../popup/file-transfer.mjs'

const GLOSSARY_PAGE_SIZE = 50
const SANDBOX_MATCH_PREVIEW_LIMIT = 12

const SAMPLE_SANDBOX_TEXT = [
  'Customer: Acme Robotics (contact: alice@acme.example, +86 13812345678)',
  'Host: prod-db-01.internal (10.24.8.12/24)',
  'Token: AKIAIOSFODNN7EXAMPLE',
].join('\n')

const FORMAT_NAME_KEYS = {
  yaml: 'YAML',
  json: 'JSON',
  lines: 'Line mappings',
  empty: 'Empty',
}

function downloadTextFile(text, filename, mime = 'text/yaml;charset=utf-8') {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

let nextGlossaryUid = 0

function attachGlossaryUids(items) {
  return items.map((item) => ({
    ...item,
    _uid: item._uid || `glossary-${++nextGlossaryUid}`,
  }))
}

function stripGlossaryUids(items) {
  return items.map((item) => {
    const rest = { ...item }
    delete rest._uid
    return rest
  })
}

function parseSavedGlossary(raw) {
  if (raw === undefined) return { items: [], invalid: false }
  try {
    return { items: normalizePasteGlossary(raw), invalid: false }
  } catch {
    return { items: [], invalid: true }
  }
}

function parseSavedRegexRules(raw) {
  if (raw === undefined) return { items: [], invalid: false }
  try {
    return { items: normalizePasteRules(raw), invalid: false }
  } catch {
    return { items: [], invalid: true }
  }
}

export function PrivacyRedactionPage({
  config,
  updateConfig,
  configReadState = 'ready',
  expandedSection = '',
  openNonce = 0,
}) {
  const { t, i18n } = useTranslation()
  const chromium = Browser.runtime.getManifest().manifest_version === 3
  const [toggleSaving, setToggleSaving] = useState(false)
  const [toggleNotice, setToggleNotice] = useState('')
  const [activeTab, setActiveTab] = useState('glossary')
  const [expandedPacks, setExpandedPacks] = useState({})
  const [newSiteHost, setNewSiteHost] = useState('')
  const [siteSaving, setSiteSaving] = useState(false)
  const [siteNotice, setSiteNotice] = useState('')
  const protectedSites = useMemo(
    () => normalizeDomainList(config.redactionEnabledSites || []),
    [config.redactionEnabledSites],
  )
  const outboundMode = normalizeOutboundRedactionMode(config.outboundRedactionMode)
  const localEngineOptions = useMemo(
    () =>
      buildEngineOptions(config, t).filter((opt) => isLocalEngineSelection(opt.value, config)),
    [config, t],
  )
  const updateProtectedSites = async (nextSites) => {
    if (!chromium || siteSaving) return
    const normalized = normalizeDomainList(nextSites)
    setSiteSaving(true)
    setSiteNotice('')
    try {
      const res = await Browser.runtime.sendMessage({
        type: RuntimeMessage.SetRedactionEnabledSites,
        data: { sites: normalized },
      })
      setSiteNotice(
        res?.reloadRequired
          ? t('Saved. Refresh matching tabs so paste checking activates on those pages.')
          : t('Saved.'),
      )
    } catch (error) {
      setSiteNotice(error?.message || t('Could not register paste checking for these sites.'))
    } finally {
      setSiteSaving(false)
    }
  }

  useEffect(() => {
    if (expandedSection === 'bulk') setActiveTab('bulk')
    else if (expandedSection === 'regex') setActiveTab('regex')
    else if (expandedSection === 'glossary') setActiveTab('glossary')
  }, [expandedSection, openNonce])

  // L1 built-in detector state
  const builtins = useMemo(
    () => normalizeNativePasteBuiltins(config.chatgptNativePasteBuiltins),
    [config.chatgptNativePasteBuiltins],
  )
  const richTextPolicy = normalizeNativePasteRichTextPolicy(config.chatgptNativePasteRichTextPolicy)
  const scanLimit = normalizeNativePasteScanLimit(config.chatgptNativePasteScanLimit)

  // L2 glossary draft + high-scale filter/window state
  const savedGlossaryState = useMemo(
    () => parseSavedGlossary(config.chatgptNativePasteGlossary),
    [config.chatgptNativePasteGlossary],
  )
  const savedRegexState = useMemo(
    () => parseSavedRegexRules(config.chatgptNativePasteTerms),
    [config.chatgptNativePasteTerms],
  )
  const savedGlossary = savedGlossaryState.items
  const savedGlossaryJson = useMemo(() => JSON.stringify(savedGlossary), [savedGlossary])
  const lastSavedGlossaryJson = useRef(null)
  const [glossaryDraft, setGlossaryDraft] = useState(() => attachGlossaryUids(savedGlossary))
  const [glossaryDirty, setGlossaryDirty] = useState(false)
  const [glossaryError, setGlossaryError] = useState('')
  const [glossaryNotice, setGlossaryNotice] = useState('')
  const [glossaryQuery, setGlossaryQuery] = useState('')
  const [activeGlossaryUid, setActiveGlossaryUid] = useState(null)
  const [glossaryVisibleLimit, setGlossaryVisibleLimit] = useState(GLOSSARY_PAGE_SIZE)
  const glossaryScrollRef = useRef(null)

  useEffect(() => {
    if (lastSavedGlossaryJson.current !== null) {
      const ownSave = savedGlossaryJson === lastSavedGlossaryJson.current
      lastSavedGlossaryJson.current = null
      if (ownSave) return
    }
    if (!glossaryDirty) setGlossaryDraft(attachGlossaryUids(savedGlossary))
  }, [savedGlossary, savedGlossaryJson, glossaryDirty])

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

  // L3 bulk declarative YAML/lines/JSON draft state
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
  const [promptCopied, setPromptCopied] = useState(false)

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

  // Live Test Sandbox state
  const [sandboxInput, setSandboxInput] = useState('')
  const [showAllSandboxMatches, setShowAllSandboxMatches] = useState(false)
  const sandboxResult = useMemo(() => {
    if (!sandboxInput) return null
    const started = performance.now()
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
  }, [
    sandboxInput,
    activeTab,
    bulkParseResult,
    glossaryDraft,
    savedGlossary,
    savedRegexState.items,
    builtins,
    scanLimit,
  ])

  const enabledDetectorCount = Object.values(builtins).filter(Boolean).length
  const totalDetectorCount = Object.keys(REDACTION_BUILTIN_DEFAULTS).length
  const customRegexCount = savedRegexState.items.length

  if (configReadState !== 'ready') {
    return (
      <div className="settings-card space-y-3">
        <p role={configReadState === 'error' ? 'alert' : 'status'} className="text-sm text-foreground">
          {t(
            configReadState === 'error'
              ? 'Saved website settings could not be read. Reload settings before changing ChatGPT enhancements.'
              : 'Loading saved website settings…',
          )}
        </p>
        {configReadState === 'error' && (
          <button
            type="button"
            onClick={() => location.reload()}
            className="px-3 py-1.5 text-sm border border-border rounded-lg text-foreground"
          >
            {t('Reload settings')}
          </button>
        )}
      </div>
    )
  }

  const handleToggleMaster = async (enabled) => {
    if (toggleSaving || !chromium) return
    setToggleSaving(true)
    setToggleNotice('')
    try {
      await Browser.runtime.sendMessage({
        type: RuntimeMessage.SetNativePasteEnabled,
        data: { enabled },
      })
      setToggleNotice('Reload ChatGPT to apply local paste checking.')
    } catch {
      setToggleNotice(
        'Local paste checking is unconfirmed. Do not rely on it; reload the extension and try again.',
      )
    } finally {
      setToggleSaving(false)
    }
  }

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

  const handleAddGlossaryRow = () => {
    const uid = `glossary-${++nextGlossaryUid}`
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
      setActiveGlossaryUid(null)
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
      setActiveGlossaryUid(null)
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
      setActiveGlossaryUid(null)
      setBulkDirty(false)
      setBulkNotice('Configuration applied and saved.')
    } catch (error) {
      lastSavedGlossaryJson.current = null
      setBulkError(error?.message || 'Rules could not be saved. Your draft is not the active policy; retry saving.')
    }
  }

  const handleSaveRegex = async (patch) => {
    await updateConfig(patch)
    setBulkDirty(false)
  }

  const handleCopyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAiRedactionPrompt(i18n.language))
      setPromptCopied(true)
      setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      // Ignore clipboard write errors
    }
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

  const richTextSummary =
    richTextPolicy === 'plain' ? t('Silent plain text') : t('Always review rich text')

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
    <div className="space-y-5">
      {/* Master Control & Scope Card */}
      <div className="settings-card space-y-3">
        {chromium ? (
          <ToggleRow
            label={t('Local paste check')}
            hint={t(
              'Scans pasted text locally before inserting into chatgpt.com (Main & Projects).',
            )}
            checked={config.chatgptNativePasteEnabled === true}
            onChange={handleToggleMaster}
          />
        ) : (
          <div className="rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {t(
              'Automatic paste interception on chatgpt.com requires Chromium Manifest V3. You can still manage rules and test them in the sandbox below.',
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-foreground">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                (config.chatgptNativePasteEnabled || protectedSites.length > 0) && chromium
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/50'
              }`}
            />
            {protectedSites.length > 0
              ? config.chatgptNativePasteEnabled
                ? t('Scope: chatgpt.com + {{count}} more site(s)', {
                    count: protectedSites.length,
                  })
                : t('Scope: {{count}} protected site(s)', {
                    count: protectedSites.length,
                  })
              : t('Scope: chatgpt.com (Main & Projects)')}
          </span>
          <span className="rounded-full border border-border bg-secondary/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
            {t('{{count}}/{{total}} built-in detectors', {
              count: enabledDetectorCount,
              total: totalDetectorCount,
            })}
          </span>
          <span className="rounded-full border border-border bg-secondary/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
            {t('{{glossary}} glossary · {{regex}} regex', {
              glossary: savedGlossary.length,
              regex: customRegexCount,
            })}
          </span>
        </div>

        {typeof config.chatgptNativePasteActivationError === 'string' &&
          config.chatgptNativePasteActivationError && (
            <p role="alert" className="text-xs text-destructive">
              {t(config.chatgptNativePasteActivationError)}
            </p>
          )}
        {toggleNotice && (
          <p role="status" className="text-xs text-muted-foreground">
            {t(toggleNotice)}
          </p>
        )}
      </div>

      {/* All-Site Paste Protection & Outbound Redaction Policy */}
      <div className="settings-card space-y-4" id="all-site-redaction">
        <div>
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('All-Site Paste Protection & Outbound Policy')}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t(
              'Extend local paste redaction to other AI websites and guard prompts sent through ChatGPTBox surfaces.',
            )}
          </p>
        </div>

        {chromium ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-foreground">{t('Protected AI websites')}</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_REDACTION_SITES.filter((item) => item.host !== 'chatgpt.com').map((item) => {
                const active = protectedSites.includes(item.host)
                return (
                  <button
                    key={item.host}
                    type="button"
                    disabled={siteSaving}
                    onClick={() =>
                      void updateProtectedSites(
                        active
                          ? protectedSites.filter((h) => h !== item.host)
                          : [...protectedSites, item.host],
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      active
                        ? 'bg-primary/15 border-primary/40 text-primary font-medium'
                        : 'bg-secondary/50 border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {item.label} ({item.host})
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newSiteHost}
                disabled={siteSaving}
                onInput={(e) => setNewSiteHost(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    const host = normalizeDomainHost(newSiteHost)
                    if (host) {
                      void updateProtectedSites([...protectedSites, host])
                      setNewSiteHost('')
                    }
                  }
                }}
                placeholder={t('Add custom domain (e.g. ai.company.internal)')}
                className="flex-1 h-8 px-2.5 text-xs bg-input border border-border rounded-lg text-foreground"
              />
              <button
                type="button"
                disabled={siteSaving}
                onClick={() => {
                  const host = normalizeDomainHost(newSiteHost)
                  if (host) {
                    void updateProtectedSites([...protectedSites, host])
                    setNewSiteHost('')
                  }
                }}
                className="h-8 px-3 text-xs font-medium rounded-lg bg-secondary hover:bg-secondary/80 text-foreground"
              >
                {t('Add')}
              </button>
            </div>

            {protectedSites.filter((h) => !PRESET_REDACTION_SITES.some((p) => p.host === h)).length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {protectedSites
                  .filter((h) => !PRESET_REDACTION_SITES.some((p) => p.host === h))
                  .map((host) => (
                    <span
                      key={host}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-secondary border border-border text-foreground"
                    >
                      {host}
                      <button
                        type="button"
                        disabled={siteSaving}
                        aria-label={t('Remove')}
                        onClick={() =>
                          void updateProtectedSites(protectedSites.filter((item) => item !== host))
                        }
                        className="text-muted-foreground hover:text-foreground"
                      >
                        ×
                      </button>
                    </span>
                  ))}
              </div>
            )}

            {siteNotice && (
              <p role="status" className="text-xs text-muted-foreground pt-1">
                {siteNotice}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t(
              'Automatic webpage paste checking is available on Chromium MV3 builds. Outbound prompt redaction below works in all browsers.',
            )}
          </p>
        )}

        <SettingRow
          label={t('Outbound prompt redaction')}
          hint={t('Check prompts sent via Command Bar, Inline Bubble, and Side Panel before cloud egress')}
        >
          <select
            value={outboundMode}
            onChange={(e) => updateConfig({ outboundRedactionMode: e.currentTarget.value })}
            className="h-9 px-3 text-sm bg-input border border-border rounded-lg text-foreground"
          >
            {OUTBOUND_REDACTION_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(
                  mode === 'off'
                    ? 'Off'
                    : mode === 'warn'
                    ? 'Warn & confirm before sending'
                    : mode === 'redact'
                    ? 'Auto-redact non-secrets, confirm secrets'
                    : 'Local Ollama only when sensitive',
                )}
              </option>
            ))}
          </select>
        </SettingRow>

        <SettingRow
          label={t('Local fallback model')}
          hint={t('Used when switching sensitive prompts to a local Ollama model')}
        >
          <select
            value={config.localFallbackEngine || ''}
            onChange={(e) => updateConfig({ localFallbackEngine: e.currentTarget.value })}
            className="h-9 px-3 text-sm bg-input border border-border rounded-lg text-foreground"
          >
            <option value="">{t('Auto-detect enabled Ollama model')}</option>
            {localEngineOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label || opt.value}
              </option>
            ))}
          </select>
        </SettingRow>
      </div>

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

      {/* L2-L4 Rules Workbench (Bounded scrollable views keep 100+ rules crisp and scannable) */}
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

        {/* Tab 1: Glossary & Aliases (Compact table + filter + top action bar + scroll cap) */}
        {activeTab === 'glossary' && (
          <div className="space-y-3">
            {savedGlossaryState.invalid && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <span>{t('Saved glossary data is invalid. Reset or save valid entries to recover.')}</span>
                <button
                  type="button"
                  onClick={() => void handleResetInvalidGlossary()}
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
                  onClick={() => void handleSaveGlossary()}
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
        )}

        {/* Tab 2: Bulk Config (AI-Ready) */}
        {activeTab === 'bulk' && (
          <div className="space-y-3">
            {(savedGlossaryState.invalid || savedRegexState.invalid) && (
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
                  {promptCopied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {promptCopied ? t('Prompt copied') : t('Copy AI Rule Prompt')}
                </button>
                <button
                  type="button"
                  onClick={handleExportYaml}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-border text-muted-foreground hover:text-foreground"
                >
                  <Download className="w-3.5 h-3.5" />
                  YAML
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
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
                  disabled={!bulkParseResult.ok || savedGlossaryState.invalid || savedRegexState.invalid}
                  onClick={() => void handleApplyBulk()}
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
        )}

        {/* Tab 3: Advanced Regex (RE2) — kept mounted so switching tabs preserves unsaved drafts */}
        <div className={activeTab === 'regex' ? '' : 'hidden'}>
          <NativePasteRules
            value={config.chatgptNativePasteTerms}
            onSave={handleSaveRegex}
            compact
          />
        </div>
      </div>

      {/* Live Test Sandbox */}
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
                  onClick={() =>
                    navigator.clipboard?.writeText(sandboxResult.output).catch(() => {})
                  }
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
                <span className="text-muted-foreground">
                  {t(REDACTION_KINDS[m.kind] || m.kind)}
                </span>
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

      {/* Advanced Paste Behavior Drawer */}
      <DisclosureSection
        id="redaction-advanced"
        title={t('Paste Behavior & Limits')}
        summary={`${richTextSummary} · ${scanLimit.toLocaleString()} ${t('chars')}`}
        forceOpen={expandedSection === 'redaction-advanced'}
        openNonce={openNonce}
      >
        <SettingRow
          label={t('Rich-text paste without matches')}
          hint={t(
            'Choose how formatted text (HTML/RTF) is handled when no sensitive data is detected.',
          )}
        >
          <select
            aria-label={t('Rich-text paste without matches')}
            value={richTextPolicy}
            onChange={(e) =>
              updateConfig({ chatgptNativePasteRichTextPolicy: e.currentTarget.value })
            }
            className="h-9 w-full sm:w-64 max-w-full px-3 text-sm bg-input border border-border rounded-lg text-foreground"
          >
            <option value="plain">{t('Insert plain text silently (Recommended)')}</option>
            <option value="review">{t('Always open review window for rich text')}</option>
          </select>
        </SettingRow>
        <NumberRow
          label={t('Scan length limit')}
          hint={t('Pastes longer than this skip rule scanning and ask for explicit confirmation.')}
          value={scanLimit}
          min={CONFIG_LIMITS.chatgptNativePasteScanLimit.min}
          max={CONFIG_LIMITS.chatgptNativePasteScanLimit.max}
          step={5000}
          onChange={(val) => {
            const num = Number(val)
            if (!Number.isFinite(num)) return
            updateConfig({
              chatgptNativePasteScanLimit: Math.min(
                CONFIG_LIMITS.chatgptNativePasteScanLimit.max,
                Math.max(CONFIG_LIMITS.chatgptNativePasteScanLimit.min, Math.round(num)),
              ),
            })
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t(
            'Rules stay local on this device and are included in configuration exports. Pasted originals are never saved.',
          )}
        </p>
      </DisclosureSection>
    </div>
  )
}

PrivacyRedactionPage.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  configReadState: PropTypes.oneOf(['loading', 'ready', 'error']),
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
