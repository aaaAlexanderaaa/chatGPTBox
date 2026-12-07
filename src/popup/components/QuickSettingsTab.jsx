import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import {
  ChevronRight,
  Cpu,
  Database,
  Globe,
  Palette,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react'
import { SettingRow, SettingSection, Divider, ToggleRow } from './SettingComponents.jsx'
import { SelectField } from './SelectField.jsx'
import { SearchableSelect } from './SearchableSelect.jsx'
import { ThemeSwitcher } from '../../components/ThemeSwitcher.jsx'
import { applyPreferredLanguage, buildLanguageOptions } from './preferred-language.mjs'
import { buildEngineOptions, patchEngineSelection } from '../../config/engine-options.mjs'
import { getSelectionString } from '../../config/engine-selection.mjs'
import { BUILTIN_SITES } from '../../config/schema.mjs'
import { TriggerMode } from '../../config/constants.mjs'

function matchSiteFromUrl(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase()
    return BUILTIN_SITES.find((site) => {
      if (site.key === 'mp.weixin.qq') return host === 'mp.weixin.qq.com'
      return host === site.key || host.includes(`.${site.key}.`) || host.startsWith(`${site.key}.`)
    })
  } catch {
    return null
  }
}

/**
 * QuickSettingsTab - the popup's settings view: current-tab site toggle (when matched),
 * daily controls (engine, theme, trigger, language), and deep-links to all settings pages.
 */
export function QuickSettingsTab({ config, updateConfig, openFullSettings }) {
  const { t, i18n } = useTranslation()
  const [currentSite, setCurrentSite] = useState(null)

  useEffect(() => {
    let active = true
    if (typeof Browser.tabs?.query !== 'function') return
    void Browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        if (!active || !tabs?.[0]?.url) return
        setCurrentSite(matchSiteFromUrl(tabs[0].url))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const engineOptions = useMemo(() => buildEngineOptions(config, t), [config, t])
  const languageOptions = useMemo(() => buildLanguageOptions(t), [t])

  const selectedModelName = getSelectionString(config)

  const handleModelChange = (modelName) => {
    updateConfig(patchEngineSelection(modelName))
  }

  const toggleCurrentSite = (enabled) => {
    if (!currentSite) return
    const active = config.activeSiteAdapters || []
    updateConfig({
      activeSiteAdapters: enabled
        ? [...new Set([...active, currentSite.key])]
        : active.filter((k) => k !== currentSite.key),
    })
  }

  const sections = [
    {
      id: 'general',
      icon: SlidersHorizontal,
      label: t('General & Shortcuts'),
      hint: t('Trigger, language, toolbar, shortcuts'),
    },
    {
      id: 'appearance',
      icon: Palette,
      label: t('Appearance & Interaction'),
      hint: t('Theme, send key, window size'),
    },
    {
      id: 'engines',
      icon: Cpu,
      label: t('Engines & API'),
      hint: t('Providers, keys, web engines'),
    },
    {
      id: 'functions',
      icon: Wrench,
      label: t('Functions'),
      hint: t('Manage functions, order, and entries'),
    },
    {
      id: 'privacy',
      icon: ShieldCheck,
      label: t('Privacy & Redaction'),
      hint: t('Detector packs, glossary, YAML, sandbox'),
    },
    {
      id: 'sites',
      icon: Globe,
      label: t('Sites & Enhancements'),
      hint: t('Site rules, extractors, ChatGPT site'),
    },
    {
      id: 'gateway',
      icon: Plug,
      label: t('Local API & MCP'),
      hint: t('Bridge port, tokens, external access'),
    },
    {
      id: 'data',
      icon: Database,
      label: t('Data, History & Diagnostics'),
      hint: t('Backup, local chats, history sync, reset'),
    },
  ]

  return (
    <div className="space-y-4">
      {currentSite && (
        <>
          <SettingSection title={t('Current Tab')}>
            <ToggleRow
              label={t('Enable adapter on {{site}}', { site: t(currentSite.label) })}
              hint={currentSite.key}
              checked={(config.activeSiteAdapters || []).includes(currentSite.key)}
              onChange={toggleCurrentSite}
            />
          </SettingSection>
          <Divider />
        </>
      )}

      <SettingSection title={t('Engine')}>
        <SettingRow label={t('Default engine')} hint={t('Select provider / model')}>
          <SearchableSelect
            value={selectedModelName}
            onChange={handleModelChange}
            options={engineOptions}
            placeholder={t('Select…')}
            searchPlaceholder={t('Search…')}
            minWidth="220px"
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection title={t('Preferences')}>
        <SettingRow label={t('Theme')} hint={t('Appearance mode')}>
          <ThemeSwitcher
            value={config.themeMode}
            onChange={(value) => updateConfig({ themeMode: value })}
            showLabels={false}
            size="sm"
          />
        </SettingRow>

        <SettingRow label={t('Trigger Mode')} hint={t('When to show AI response')}>
          <SelectField
            value={config.triggerMode}
            onChange={(value) => updateConfig({ triggerMode: value })}
            options={Object.entries(TriggerMode).map(([value, desc]) => ({
              value,
              label: t(desc),
            }))}
          />
        </SettingRow>

        <SettingRow label={t('Preferred Language')} hint={t('Used for prompts and UI')}>
          <SelectField
            value={config.preferredLanguage || 'auto'}
            onChange={(key) => applyPreferredLanguage(key, { config, updateConfig, i18n })}
            options={languageOptions}
            minWidth="200px"
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection title={t('All Settings')}>
        <div className="rounded-xl border border-border bg-card/60 divide-y divide-border/60 overflow-hidden">
          {sections.map((section) => {
            const Icon = section.icon
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => openFullSettings?.(section.id)}
                className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-secondary/60 transition-colors"
              >
                <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground">{section.label}</span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {section.hint}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </button>
            )
          })}
        </div>
      </SettingSection>
    </div>
  )
}

QuickSettingsTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  openFullSettings: PropTypes.func,
}
