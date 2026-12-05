import PropTypes from 'prop-types'
import { Globe, MapPin, Search, X } from 'lucide-react'
import { useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import {
  ToggleSwitch,
  SettingRow,
  SettingSection,
  ToggleRow,
  Divider,
} from './SettingComponents.jsx'
import { SearchableSelect } from './SearchableSelect.jsx'
import { ContentExtractor } from '../sections/ContentExtractor.jsx'
import { buildEngineOptions } from '../../config/engine-options.mjs'
import { engineSelectionLabel, getSelectionString } from '../../config/engine-selection.mjs'
import { NativeChatgptSettings } from './NativeChatgptSettings.jsx'

const TEXT_INPUT_CLASS =
  'w-56 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const RETIRED_SITES = new Set(['neeva'])

const SITE_DISPLAY_NAMES = {
  google: 'Google Search',
  bing: 'Bing',
  yahoo: 'Yahoo',
  duckduckgo: 'DuckDuckGo',
  startpage: 'Startpage',
  baidu: 'Baidu',
  kagi: 'Kagi',
  yandex: 'Yandex',
  naver: 'Naver',
  brave: 'Brave',
  searx: 'Searx',
  ecosia: 'Ecosia',
  presearch: 'Presearch',
  github: 'GitHub',
  gitlab: 'GitLab',
  youtube: 'YouTube',
  reddit: 'Reddit',
  quora: 'Quora',
  stackoverflow: 'Stack Overflow',
  arxiv: 'arXiv',
  bilibili: 'Bilibili',
  zhihu: 'Zhihu',
  juejin: 'Juejin',
  'mp.weixin.qq': 'WeChat Articles',
  followin: 'Followin',
}

/**
 * FeaturesTab - Sites & Integrations: ChatGPT native site enhancements,
 * searchable per-site rules (engine override expands when enabled), custom
 * site matching + search-engine queries, and content extraction rules.
 */
export function FeaturesTab({ config, updateConfig, configReadState }) {
  const { t } = useTranslation()
  const [siteQuery, setSiteQuery] = useState('')

  const siteKeys = useMemo(() => {
    const stored = Array.isArray(config.siteAdapters) ? config.siteAdapters : []
    const known = Object.keys(SITE_DISPLAY_NAMES)
    return [...new Set([...stored, ...known])].filter((key) => !RETIRED_SITES.has(key))
  }, [config.siteAdapters])

  const filteredSiteKeys = useMemo(() => {
    const q = siteQuery.trim().toLowerCase()
    if (!q) return siteKeys
    return siteKeys.filter((key) => {
      const display = (SITE_DISPLAY_NAMES[key] || key).toLowerCase()
      const translated = t(SITE_DISPLAY_NAMES[key] || key).toLowerCase()
      return key.toLowerCase().includes(q) || display.includes(q) || translated.includes(q)
    })
  }, [siteKeys, siteQuery, t])

  const activeCount = useMemo(
    () => siteKeys.filter((key) => (config.activeSiteAdapters || []).includes(key)).length,
    [siteKeys, config.activeSiteAdapters],
  )

  const defaultEngineLabel = useMemo(() => {
    const name = getSelectionString(config)
    return name ? engineSelectionLabel(name, t) : t('Default engine')
  }, [config, t])

  const toggleSiteAdapter = (key, enabled) => {
    const activeSiteAdapters = config.activeSiteAdapters || []
    if (enabled) {
      updateConfig({ activeSiteAdapters: [...activeSiteAdapters, key] })
    } else {
      updateConfig({ activeSiteAdapters: activeSiteAdapters.filter((k) => k !== key) })
    }
  }

  const isSiteEnabled = (key) => (config.activeSiteAdapters || []).includes(key)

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

  const optionsForSite = (key) => [
    {
      value: '',
      label: `${t('Follow default')} (${defaultEngineLabel})`,
    },
    ...buildEngineOptions(config, t, { selectedModelName: siteEngineValue(key) }),
  ]

  return (
    <div className="space-y-6">
      <NativeChatgptSettings
        config={config}
        updateConfig={updateConfig}
        configReadState={configReadState}
      />

      <Divider />

      {/* Site Integrations */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              {t('Site Rules')}{' '}
              <span className="tabular-nums normal-case">
                ({activeCount}/{siteKeys.length})
              </span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t('Enable a site to inject ChatGPTBox or assign a per-site engine override.')}
            </p>
          </div>
          <div className="relative w-56 max-w-full">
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

        <div className="rounded-xl border border-border divide-y divide-border/70 bg-card">
          {filteredSiteKeys.length === 0 ? (
            <div className="p-4 text-xs text-muted-foreground">{t('No results')}</div>
          ) : (
            filteredSiteKeys.map((key) => {
              const enabled = isSiteEnabled(key)
              const overrideValue = siteEngineValue(key)
              const showOverride = enabled || Boolean(overrideValue)
              return (
                <div
                  key={key}
                  className="px-3.5 py-2.5 space-y-2 first:rounded-t-xl last:rounded-b-xl hover:bg-secondary/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-secondary flex items-center justify-center border border-border/70 shrink-0">
                        <Globe className="w-3.5 h-3.5 text-muted-foreground" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">
                          {t(SITE_DISPLAY_NAMES[key] || key)}
                        </p>
                        <p className="text-[11px] text-muted-foreground font-mono truncate">{key}</p>
                      </div>
                    </div>
                    <ToggleSwitch
                      aria-label={t(SITE_DISPLAY_NAMES[key] || key)}
                      checked={enabled}
                      onChange={(next) => toggleSiteAdapter(key, next)}
                    />
                  </div>
                  {showOverride && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pl-9 pt-0.5">
                      <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> {t('Engine on this site')}
                      </span>
                      <SearchableSelect
                        value={overrideValue}
                        onChange={(value) =>
                          setSiteEngine(
                            key,
                            optionsForSite(key).find((opt) => opt.value === value),
                          )
                        }
                        options={optionsForSite(key)}
                        minWidth="220px"
                        searchPlaceholder={t('Search…')}
                      />
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>

      <Divider />

      <SettingSection
        title={t('Site Matching')}
        description={t('Match extra search pages and customize DOM selectors')}
      >
        <SettingRow
          label={t('Custom Site Regex')}
          hint={t('Match extra sites where the search-engine panel is injected')}
        >
          <input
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

        <SettingRow
          label={t('Input Query')}
          hint={t('Selector used to read the search box of a matched site')}
        >
          <input
            type="text"
            value={config.inputQuery || ''}
            onChange={(e) => updateConfig({ inputQuery: e.target.value })}
            className={TEXT_INPUT_CLASS}
          />
        </SettingRow>

        <SettingRow label={t('Prepend Query')}>
          <input
            type="text"
            value={config.prependQuery || ''}
            onChange={(e) => updateConfig({ prependQuery: e.target.value })}
            className={TEXT_INPUT_CLASS}
          />
        </SettingRow>

        <SettingRow label={t('Append Query')}>
          <input
            type="text"
            value={config.appendQuery || ''}
            onChange={(e) => updateConfig({ appendQuery: e.target.value })}
            className={TEXT_INPUT_CLASS}
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <ContentExtractor config={config} updateConfig={updateConfig} />
    </div>
  )
}

FeaturesTab.propTypes = {
  configReadState: PropTypes.oneOf(['loading', 'ready', 'error']),
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
