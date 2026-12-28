import './styles.css'
import PropTypes from 'prop-types'
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks'
import { Settings } from 'lucide-react'
import Browser from 'webextension-polyfill'
import { getPreferredLanguageKey } from '../config/storage.mjs'
import { changeLanguageSafely } from '../_locales/language-sync.mjs'
import { useTranslation } from 'react-i18next'
import { useSettingsConfig, useApplyAppearance } from '../hooks/use-settings-config.mjs'
import { QuickHubBar } from './QuickHubBar.jsx'
import { HealthLightsStrip } from './components/HealthLightsStrip.jsx'
import { QuickSettingsTab } from './components/QuickSettingsTab.jsx'

// Surface 3: 3-Second Control & Ambient Health-Light Hub.
// Single crisp, zero-FOUC, 1-screen control surface (no embedded Chat tab):
// Header -> 4 Primary Actions -> Current Site Strip -> Ambient Health Lights -> Compact Quick Controls.

export function openFullSettingsTab(tab, section) {
  const params = new URLSearchParams()
  if (tab) params.set('tab', tab)
  params.set('settings_only', 'true')
  const hash = section ? `#${encodeURIComponent(section)}` : ''
  const url = Browser.runtime.getURL(`options.html?${params.toString()}${hash}`)
  return Browser.tabs
    .query({ url: [Browser.runtime.getURL('options.html*')] })
    .then((existing) =>
      existing.length > 0
        ? Browser.tabs.update(existing[0].id, { url, active: true })
        : Browser.tabs.create({ url }),
    )
    .catch(() => Browser.runtime.openOptionsPage())
}

function Popup({ initialConfig = null } = {}) {
  const search = new URLSearchParams(window.location.search)
  const isPopupMode = search.get('popup') === 'true'
  const { t, i18n } = useTranslation()
  const [config, updateConfig] = useSettingsConfig(initialConfig)
  useApplyAppearance(config)
  const [siteState, setSiteState] = useState({ host: '', isRedactionSite: false })

  const handleSiteStateChange = useCallback((next) => {
    setSiteState((prev) =>
      prev.host === next.host && prev.isRedactionSite === next.isRedactionSite
        ? prev
        : { host: next.host, isRedactionSite: next.isRedactionSite },
    )
  }, [])

  useEffect(() => {
    getPreferredLanguageKey().then((lang) => {
      void changeLanguageSafely(i18n, lang)
    })
  }, [])

  // Standalone popup.html (no ?popup=true) was the old full-settings page;
  // that surface now lives in the options settings center.
  useEffect(() => {
    if (isPopupMode) return
    const params = new URLSearchParams(search)
    params.set('settings_only', 'true')
    window.location.replace(Browser.runtime.getURL(`options.html?${params.toString()}`))
  }, [])

  const version = useMemo(() => {
    try {
      return Browser.runtime.getManifest()?.version || ''
    } catch {
      return ''
    }
  }, [])

  if (!isPopupMode) return null

  return (
    <div
      className="bg-background text-foreground flex flex-col popup-container"
      data-popup-hub="true"
    >
      {/* Header: Logo + ChatGPTBox + version + 1-click Full Settings */}
      <header className="px-3.5 py-2.5 border-b border-border bg-card flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <img src="logo.png" alt="" className="w-5 h-5 rounded-md shrink-0" />
          <span className="text-sm font-semibold tracking-tight text-foreground truncate">
            ChatGPTBox
          </span>
          {version && (
            <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
              v{version}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void openFullSettingsTab(null)}
          aria-label={t('Open full settings')}
          title={t('Open full settings')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors shrink-0"
        >
          <Settings className="w-3.5 h-3.5 text-muted-foreground" />
          <span>{t('Full Settings')}</span>
        </button>
      </header>

      {/* Single-screen Control & Health Hub */}
      <main className="p-3 space-y-2.5 overflow-y-auto scrollbar-thin">
        <QuickHubBar
          config={config}
          updateConfig={updateConfig}
          onSiteStateChange={handleSiteStateChange}
        />

        <HealthLightsStrip
          config={config}
          host={siteState.host}
          isRedactionSite={siteState.isRedactionSite}
          onOpenSettings={(tab, section) => void openFullSettingsTab(tab, section)}
        />

        <QuickSettingsTab
          config={config}
          updateConfig={updateConfig}
          openFullSettings={(tab) => void openFullSettingsTab(tab)}
        />
      </main>
    </div>
  )
}

Popup.propTypes = {
  initialConfig: PropTypes.object,
}

export default Popup
