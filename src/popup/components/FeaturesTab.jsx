import PropTypes from 'prop-types'
import { Globe, MapPin, Plus, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { DisclosureSection, SettingRow, ToggleRow } from './SettingComponents.jsx'
import { SearchableSelect } from './SearchableSelect.jsx'
import { ContentExtractor } from '../sections/ContentExtractor.jsx'
import { buildEngineOptions } from '../../config/engine-options.mjs'
import { engineSelectionLabel, getSelectionString } from '../../config/engine-selection.mjs'
import { BUILTIN_SITES } from '../../config/schema.mjs'
import {
  normalizeDomainHost,
  normalizeDomainList,
  normalizeSitePreferences,
} from '../../config/native-chatgpt.mjs'
import { NativeChatgptSettings } from './NativeChatgptSettings.jsx'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

/**
 * FeaturesTab - Sites & Enhancements:
 * 1. ChatGPT native enhancements (Enhancement Dock: Draft rewrite + Default Model Lock + Privacy link)
 * 2. Muted Websites (suppress automatic selection capsule & draft guard)
 * 3. Per-Domain & Per-Site Engine Overrides (sitePreferences + siteEngineOverrides)
 * 4. Collapsed Custom Site Regex & Content Extraction rules
 */
export function FeaturesTab({
  config,
  updateConfig,
  configReadState,
  onOpenPrivacy,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const [siteQuery, setSiteQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState('all')
  const [expandedOverrides, setExpandedOverrides] = useState({})
  const [muteHostInput, setMuteHostInput] = useState('')
  const [domainInput, setDomainInput] = useState('')

  const mutedSites = useMemo(() => normalizeDomainList(config.mutedSites || []), [config.mutedSites])
  const sitePreferences = useMemo(
    () => normalizeSitePreferences(config.sitePreferences || {}),
    [config.sitePreferences],
  )
  const domainOverrideEntries = useMemo(
    () => Object.entries(sitePreferences).filter(([, pref]) => Boolean(pref?.engine)),
    [sitePreferences],
  )

  const matchesQuery = (site) => {
    if (siteFilter === 'overridden' && !config.siteEngineOverrides?.[site.key]?.modelName) {
      return false
    }
    const q = siteQuery.trim().toLowerCase()
    if (!q) return true
    return (
      site.key.toLowerCase().includes(q) ||
      site.label.toLowerCase().includes(q) ||
      t(site.label).toLowerCase().includes(q)
    )
  }

  const contentSites = useMemo(
    () => BUILTIN_SITES.filter((s) => matchesQuery(s)),
    [siteQuery, siteFilter, config.siteEngineOverrides, t],
  )

  const overriddenCount = useMemo(
    () => BUILTIN_SITES.filter((s) => Boolean(config.siteEngineOverrides?.[s.key]?.modelName)).length,
    [config.siteEngineOverrides],
  )

  const defaultEngineLabel = useMemo(() => {
    const name = getSelectionString(config)
    return name ? engineSelectionLabel(name, t) : t('Default engine')
  }, [config, t])

  const setSiteEngine = (key, opt) => {
    const overrides = { ...(config.siteEngineOverrides || {}) }
    if (!opt || !opt.value) delete overrides[key]
    else overrides[key] = { modelName: opt.value, apiMode: null }
    updateConfig({ siteEngineOverrides: overrides })
  }

  const siteEngineValue = (key) => {
    const override = config.siteEngineOverrides?.[key]
    if (!override) return ''
    return override.modelName || ''
  }

  const optionsForSelection = (selectedValue) => [
    {
      value: '',
      label: `${t('Follow default')} (${defaultEngineLabel})`,
    },
    ...buildEngineOptions(config, t, { selectedModelName: selectedValue }),
  ]

  const setDomainEngine = (host, engineValue) => {
    const normalized = normalizeDomainHost(host)
    if (!normalized) return
    const next = { ...sitePreferences }
    const existing = next[normalized] ? { ...next[normalized] } : {}
    if (!engineValue) {
      delete existing.engine
      if (Object.keys(existing).length === 0) delete next[normalized]
      else next[normalized] = existing
    } else {
      next[normalized] = { ...existing, engine: engineValue }
    }
    updateConfig({ sitePreferences: next })
  }

  const addDomainOverride = () => {
    const host = normalizeDomainHost(domainInput)
    if (!host) return
    const defaultEngine = getSelectionString(config)
    setDomainEngine(host, sitePreferences[host]?.engine || defaultEngine)
    setDomainInput('')
  }

  const customExtractorCount = (config.customContentExtractors || []).filter((e) => e.name).length
  const hasCustomRegex = Boolean(
    (config.siteRegex && config.siteRegex !== 'match nothing') || config.useSiteRegexOnly === true,
  )

  return (
    <div className="space-y-5">
      <div className="settings-card">
        <NativeChatgptSettings
          config={config}
          updateConfig={updateConfig}
          configReadState={configReadState}
          showPasteRules={false}
          onOpenPrivacy={onOpenPrivacy}
        />
      </div>

      {/* Muted Websites */}
      <div className="settings-card space-y-3" id="muted-sites">
        <div>
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('Muted Websites')}{' '}
            <span className="tabular-nums normal-case">({mutedSites.length})</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t(
              'Suppress automatic selection capsules and draft guard on these domains. Popup, Command Bar, and Side Panel remain available.',
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={muteHostInput}
            onInput={(e) => setMuteHostInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                const host = normalizeDomainHost(muteHostInput)
                if (host) {
                  updateConfig({ mutedSites: normalizeDomainList([...mutedSites, host]) })
                  setMuteHostInput('')
                }
              }
            }}
            placeholder={t('e.g. docs.google.com')}
            className="flex-1 h-8 px-2.5 text-xs bg-input border border-border rounded-lg text-foreground"
          />
          <button
            type="button"
            onClick={() => {
              const host = normalizeDomainHost(muteHostInput)
              if (host) {
                updateConfig({ mutedSites: normalizeDomainList([...mutedSites, host]) })
                setMuteHostInput('')
              }
            }}
            className="h-8 px-3 text-xs font-medium rounded-lg bg-secondary hover:bg-secondary/80 text-foreground"
          >
            {t('Mute')}
          </button>
        </div>
        {mutedSites.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {mutedSites.map((host) => (
              <span
                key={host}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-secondary border border-border text-foreground"
              >
                {host}
                <button
                  type="button"
                  aria-label={t('Unmute')}
                  onClick={() =>
                    updateConfig({ mutedSites: mutedSites.filter((item) => item !== host) })
                  }
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Per-Domain & Per-Site Engine Overrides */}
      <div className="settings-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              {t('Per-Site Engine Overrides')}{' '}
              <span className="tabular-nums normal-case">
                ({overriddenCount + domainOverrideEntries.length})
              </span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t(
                'Assign a specific model to a domain or built-in reading site. Other sites follow your Fast/Deep and default engines.',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1" role="group" aria-label={t('Filter sites')}>
              {[
                { id: 'all', label: t('All'), count: BUILTIN_SITES.length },
                { id: 'overridden', label: t('Custom model'), count: overriddenCount },
              ].map((pill) => {
                const selected = siteFilter === pill.id
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSiteFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      selected
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {pill.label}{' '}
                    <span className="tabular-nums opacity-80">({pill.count})</span>
                  </button>
                )
              })}
            </div>
            <div className="relative w-48 max-w-full">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={siteQuery}
                onInput={(e) => setSiteQuery(e.target.value)}
                placeholder={t('Filter sites…')}
                aria-label={t('Filter sites…')}
                className="w-full h-8 pl-8 pr-7 text-xs bg-input border border-border rounded-full focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground"
              />
              {siteQuery && (
                <button
                  type="button"
                  aria-label={t('Clear search')}
                  onClick={() => setSiteQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Custom domain overrides (sitePreferences) */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={domainInput}
              onInput={(e) => setDomainInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addDomainOverride()
                }
              }}
              placeholder={t('Add custom domain (e.g. arxiv.org)')}
              className="flex-1 h-8 px-2.5 text-xs bg-input border border-border rounded-lg text-foreground"
            />
            <button
              type="button"
              onClick={addDomainOverride}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium rounded-lg bg-secondary hover:bg-secondary/80 text-foreground"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Add')}
            </button>
          </div>
          {domainOverrideEntries.length > 0 && (
            <div className="rounded-xl border border-border divide-y divide-border/70 bg-card">
              {domainOverrideEntries.map(([host, pref]) => (
                <div
                  key={host}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="text-xs font-mono text-foreground">{host}</span>
                  <div className="flex items-center gap-2">
                    <SearchableSelect
                      value={pref.engine || ''}
                      onChange={(value) => setDomainEngine(host, value)}
                      options={optionsForSelection(pref.engine || '')}
                      minWidth="210px"
                      searchPlaceholder={t('Search…')}
                    />
                    <button
                      type="button"
                      aria-label={t('Remove')}
                      onClick={() => setDomainEngine(host, '')}
                      className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-secondary"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Built-in knowledge & reading sites (siteEngineOverrides) */}
        {contentSites.length === 0 ? (
          <div className="p-4 text-xs text-muted-foreground rounded-xl border border-border">
            {t('No results')}
          </div>
        ) : (
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-muted-foreground">
              {t('Content & Knowledge Sites')} ({contentSites.length})
            </h4>
            <div className="rounded-xl border border-border divide-y divide-border/70 bg-card max-h-[340px] overflow-y-auto">
              {contentSites.map((site) => {
                const key = site.key
                const overrideValue = siteEngineValue(key)
                const showOverride = Boolean(overrideValue) || Boolean(expandedOverrides[key])
                return (
                  <div
                    key={key}
                    className="px-3 py-2 space-y-1.5 first:rounded-t-xl last:rounded-b-xl hover:bg-secondary/35 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-6 h-6 rounded-md bg-secondary flex items-center justify-center border border-border/70 shrink-0">
                          <Globe className="w-3.5 h-3.5 text-muted-foreground" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">
                            {t(site.label)}
                            <span className="ml-2 text-[11px] font-normal font-mono text-muted-foreground">
                              {key}
                            </span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!showOverride && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedOverrides((prev) => ({ ...prev, [key]: true }))
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                          >
                            <MapPin className="w-3 h-3" />
                            {t('Override model')}
                          </button>
                        )}
                      </div>
                    </div>
                    {showOverride && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pl-8 pt-0.5 pb-0.5">
                        <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {t('Engine on this site')}
                        </span>
                        <SearchableSelect
                          value={overrideValue}
                          onChange={(value) => {
                            setSiteEngine(
                              key,
                              optionsForSelection(overrideValue).find((opt) => opt.value === value),
                            )
                            if (!value) setExpandedOverrides((prev) => ({ ...prev, [key]: false }))
                          }}
                          options={optionsForSelection(overrideValue)}
                          minWidth="220px"
                          searchPlaceholder={t('Search…')}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Collapsed Custom Site Regex Matching */}
      <DisclosureSection
        id="site-matching"
        title={t('Custom Site Regex Matching')}
        summary={hasCustomRegex ? t('Custom regex set') : t('Built-in rules')}
        forceOpen={expandedSection === 'site-matching'}
        openNonce={openNonce}
      >
        <SettingRow
          label={t('Custom Site Regex')}
          hint={t('Optional regex hostname matcher for per-site engine routing')}
          htmlFor="site-matching-regex"
        >
          <input
            id="site-matching-regex"
            type="text"
            value={config.siteRegex || ''}
            onChange={(e) => updateConfig({ siteRegex: e.target.value })}
            className={TEXT_INPUT_CLASS}
          />
        </SettingRow>

        <ToggleRow
          label={t(
            'Exclusively use Custom Site Regex for website matching, ignoring built-in rules',
          )}
          checked={config.useSiteRegexOnly === true}
          onChange={(value) => updateConfig({ useSiteRegexOnly: value })}
        />
      </DisclosureSection>

      {/* Collapsed Content Extraction */}
      <DisclosureSection
        id="content-extraction"
        title={t('Content Extraction & Page Context Limit')}
        summary={`${customExtractorCount} ${t('custom')} · ${(
          Number(config.pageContextMaxChars) || 30000
        ).toLocaleString()} ${t('chars')}`}
        forceOpen={expandedSection === 'content-extraction'}
        openNonce={openNonce}
      >
        <ContentExtractor config={config} updateConfig={updateConfig} />
      </DisclosureSection>
    </div>
  )
}

FeaturesTab.propTypes = {
  configReadState: PropTypes.oneOf(['loading', 'ready', 'error']),
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onOpenPrivacy: PropTypes.func,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
