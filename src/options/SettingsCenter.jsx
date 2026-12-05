import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { SlidersHorizontal, Cpu, Wrench, Globe, ShieldCheck } from 'lucide-react'
import { EXCLUDED_TRANSFER_KEYS, defaultConfig, setUserConfig } from '../config/storage.mjs'
import { sanitizeImportedConfig } from '../config/import-export.mjs'
import { useSettingsConfig, useApplyAppearance } from '../hooks/use-settings-config.mjs'
import { downloadJsonFile, pickJsonFile } from '../popup/file-transfer.mjs'
import { cn } from '../utils/cn.mjs'

import { GeneralTab } from '../popup/components/GeneralTab.jsx'
import { AppearanceTab } from '../popup/components/AppearanceTab.jsx'
import { EnginesTab } from '../popup/components/EnginesTab.jsx'
import { ChatgptWebTab } from '../popup/components/ChatgptWebTab.jsx'
import { GrokWebTab } from '../popup/components/GrokWebTab.jsx'
import { GeminiWebTab } from '../popup/components/GeminiWebTab.jsx'
import { DshEngineTab } from '../popup/components/DshEngineTab.jsx'
import { BehaviorTab } from '../popup/components/BehaviorTab.jsx'
import { ToolsTab } from '../popup/components/ToolsTab.jsx'
import { FeaturesTab } from '../popup/components/FeaturesTab.jsx'
import { AdvancedTab } from '../popup/components/AdvancedTab.jsx'

export const SETTINGS_SECTIONS = [
  {
    id: 'general',
    label: 'General & Appearance',
    icon: SlidersHorizontal,
    description: 'Language, triggers, theme, accents, and window behavior',
  },
  {
    id: 'engines',
    label: 'Engines & Models',
    icon: Cpu,
    description: 'Default engine, API providers, web engines, and local agent connections',
  },
  {
    id: 'functions',
    label: 'Functions',
    icon: Wrench,
    description: 'Reusable page, selection, and rewrite functions',
  },
  {
    id: 'sites',
    label: 'Sites & Integrations',
    icon: Globe,
    description: 'Site adapters, per-site engines, extractors, and ChatGPT site enhancements',
  },
  {
    id: 'advanced',
    label: 'Privacy, Bridge & Data',
    icon: ShieldCheck,
    description: 'Local API Server Bridge, privacy controls, backups, and reset',
  },
]

const ENGINE_SUBTABS = [
  { id: 'overview', label: 'Overview', alwaysEnabled: true },
  {
    id: 'chatgptweb',
    label: 'ChatGPT Web',
    configKey: 'chatgptWebEnabled',
    enabled: (config) => config.chatgptWebEnabled !== false,
    enableHint: 'ChatGPT Web is currently off.',
  },
  {
    id: 'geminiweb',
    label: 'Gemini Web',
    configKey: 'geminiWebEnabled',
    enabled: (config) => config.geminiWebEnabled === true,
    enableHint: 'Gemini Web is currently off.',
  },
  {
    id: 'grokweb',
    label: 'Grok Web',
    configKey: 'grokWebEnabled',
    enabled: (config) => config.grokWebEnabled === true,
    enableHint: 'Grok Web is currently off.',
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness',
    configKey: 'dshModuleEnabled',
    enabled: (config) => config.dshModuleEnabled === true,
    enableHint: 'DeepSeek Harness is currently off.',
  },
]

const ENGINE_SUBTAB_IDS = new Set(ENGINE_SUBTABS.map((item) => item.id))
const SECTION_IDS = new Set(SETTINGS_SECTIONS.map((item) => item.id))

function parseRouteFromSearch(searchStr) {
  const params = new URLSearchParams(searchStr)
  const rawTab = params.get('tab') || ''
  const rawEngine = params.get('engine') || ''

  if (rawTab === 'chatgptweb' || rawTab === 'geminiweb' || rawTab === 'grokweb' || rawTab === 'dsh') {
    return { section: 'engines', engineSubTab: rawTab }
  }
  if (rawTab === 'appearance' || rawTab === 'behavior') {
    return { section: 'general', engineSubTab: 'overview' }
  }
  if (rawTab === 'tools') {
    return { section: 'functions', engineSubTab: 'overview' }
  }
  if (rawTab === 'features') {
    return { section: 'sites', engineSubTab: 'overview' }
  }
  const section = SECTION_IDS.has(rawTab) ? rawTab : 'general'
  const engineSubTab =
    section === 'engines' && ENGINE_SUBTAB_IDS.has(rawEngine) ? rawEngine : 'overview'
  return { section, engineSubTab }
}

function buildUrlForRoute(section, engineSubTab) {
  const url = new URL(window.location.href)
  url.searchParams.set('tab', section)
  if (section === 'engines' && engineSubTab && engineSubTab !== 'overview') {
    url.searchParams.set('engine', engineSubTab)
  } else {
    url.searchParams.delete('engine')
  }
  if (section !== 'advanced') url.hash = ''
  return url
}

function SettingsCenter() {
  const { t } = useTranslation()
  const [config, updateConfig, configReadState] = useSettingsConfig()
  useApplyAppearance(config)

  const [route, setRoute] = useState(() => parseRouteFromSearch(window.location.search))
  const [importError, setImportError] = useState('')

  const navigate = useCallback((nextSection, nextEngine = 'overview', { replace = false } = {}) => {
    const resolvedSection = SECTION_IDS.has(nextSection) ? nextSection : 'general'
    const resolvedEngine =
      resolvedSection === 'engines' && ENGINE_SUBTAB_IDS.has(nextEngine) ? nextEngine : 'overview'
    setRoute({ section: resolvedSection, engineSubTab: resolvedEngine })
    const nextUrl = buildUrlForRoute(resolvedSection, resolvedEngine)
    if (nextUrl.href !== window.location.href) {
      if (replace) window.history.replaceState(null, '', nextUrl)
      else window.history.pushState(null, '', nextUrl)
    }
  }, [])

  // Normalize initial legacy deep links (?tab=tools, ?tab=chatgptweb, etc.) in place.
  useEffect(() => {
    const normalized = buildUrlForRoute(route.section, route.engineSubTab)
    if (normalized.href !== window.location.href) {
      window.history.replaceState(null, '', normalized)
    }
  }, [])

  // Keep browser Back/Forward synchronized with tab state.
  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRouteFromSearch(window.location.search))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (route.section !== 'advanced') return
    if (window.location.hash !== '#api-server-bridge') return
    const el = document.getElementById('api-server-bridge')
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [route.section])

  const version = useMemo(() => Browser.runtime.getManifest().version || '', [])

  const handleExport = () => {
    const exportable = {}
    for (const [key, value] of Object.entries(config)) {
      if (!EXCLUDED_TRANSFER_KEYS.has(key)) exportable[key] = value
    }
    downloadJsonFile(exportable, 'chatgptbox-config.json')
  }

  const handleImport = () => {
    void pickJsonFile().then(async (file) => {
      if (!file) return
      setImportError('')
      try {
        const text = await file.text()
        const imported = JSON.parse(text)
        const filtered = sanitizeImportedConfig(imported)
        await setUserConfig(filtered)
        window.location.reload()
      } catch (err) {
        console.error('Failed to import config:', err)
        setImportError(t(err?.message || 'Failed to import config file.'))
      }
    })
  }

  const handleReset = async () => {
    await setUserConfig(defaultConfig)
    window.location.reload()
  }

  const active =
    SETTINGS_SECTIONS.find((section) => section.id === route.section) || SETTINGS_SECTIONS[0]
  const activeEngineMeta =
    ENGINE_SUBTABS.find((item) => item.id === route.engineSubTab) || ENGINE_SUBTABS[0]
  const activeEngineDisabled =
    route.section === 'engines' &&
    !activeEngineMeta.alwaysEnabled &&
    !activeEngineMeta.enabled(config)

  const engineTabRefs = useRef({})
  const onEngineTabKeyDown = (event, index) => {
    let nextIndex = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ENGINE_SUBTABS.length
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + ENGINE_SUBTABS.length) % ENGINE_SUBTABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = ENGINE_SUBTABS.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextItem = ENGINE_SUBTABS[nextIndex]
    navigate('engines', nextItem.id)
    engineTabRefs.current[nextItem.id]?.focus()
  }

  return (
    <div className="settings-center" data-settings-center>
      <nav className="settings-nav" aria-label={t('Settings sections')}>
        <div className="settings-nav-items">
          {SETTINGS_SECTIONS.map((section) => {
            const Icon = section.icon
            const isActive = section.id === active.id
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => navigate(section.id)}
                aria-label={t(section.label)}
                aria-current={isActive ? 'page' : undefined}
                title={t(section.description)}
                className={cn('settings-nav-item', isActive && 'settings-nav-item--active')}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="settings-nav-label">{t(section.label)}</span>
              </button>
            )
          })}
        </div>
        <div className="settings-nav-footer">
          <span className="text-xs text-muted-foreground tabular-nums">v{version}</span>
        </div>
      </nav>

      <main className="settings-content scrollbar-thin">
        <div className="settings-content-inner">
          <header className="settings-content-header">
            <h2 className="text-lg font-semibold text-foreground">{t(active.label)}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">{t(active.description)}</p>
          </header>

          {active.id === 'general' && (
            <div className="space-y-5">
              <div className="settings-card">
                <GeneralTab config={config} updateConfig={updateConfig} />
              </div>
              <div className="settings-card">
                <AppearanceTab config={config} updateConfig={updateConfig} />
              </div>
              <div className="settings-card">
                <BehaviorTab config={config} updateConfig={updateConfig} />
              </div>
            </div>
          )}

          {active.id === 'engines' && (
            <div>
              <div
                className="engine-subnav"
                role="tablist"
                aria-label={t('Engine settings views')}
              >
                {ENGINE_SUBTABS.map((item, index) => {
                  const isActive = route.engineSubTab === item.id
                  const isOn = item.alwaysEnabled || item.enabled(config)
                  return (
                    <button
                      key={item.id}
                      id={`engine-subtab-${item.id}`}
                      ref={(node) => {
                        engineTabRefs.current[item.id] = node
                      }}
                      type="button"
                      role="tab"
                      tabIndex={isActive ? 0 : -1}
                      aria-selected={isActive}
                      aria-controls="engine-subtab-panel"
                      className={cn(
                        'engine-subnav-item',
                        isActive && 'engine-subnav-item--active',
                      )}
                      onClick={() => navigate('engines', item.id)}
                      onKeyDown={(event) => onEngineTabKeyDown(event, index)}
                    >
                      {!item.alwaysEnabled && (
                        <span
                          className={cn(
                            'engine-subnav-dot',
                            isOn && 'engine-subnav-dot--on',
                          )}
                          aria-hidden="true"
                        />
                      )}
                      <span>{t(item.label)}</span>
                    </button>
                  )
                })}
              </div>

              {activeEngineDisabled && (
                <div
                  className="mb-4 rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  style={{
                    background: 'var(--status-warn-bg)',
                    borderColor: 'var(--status-warn-border)',
                  }}
                >
                  <p className="text-xs font-medium" style={{ color: 'var(--status-warn)' }}>
                    {t(activeEngineMeta.enableHint)}
                  </p>
                  <button
                    type="button"
                    className="px-3 py-1.5 rounded-full text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
                    onClick={() => updateConfig({ [activeEngineMeta.configKey]: true })}
                  >
                    {t('Enable')}
                  </button>
                </div>
              )}

              <div
                id="engine-subtab-panel"
                role="tabpanel"
                aria-labelledby={`engine-subtab-${activeEngineMeta.id}`}
                className="settings-card"
              >
                {route.engineSubTab === 'overview' && (
                  <EnginesTab
                    config={config}
                    updateConfig={updateConfig}
                    onOpenEngineTab={(id) => navigate('engines', id)}
                  />
                )}
                {route.engineSubTab === 'chatgptweb' && (
                  <ChatgptWebTab config={config} updateConfig={updateConfig} />
                )}
                {route.engineSubTab === 'geminiweb' && (
                  <GeminiWebTab config={config} updateConfig={updateConfig} />
                )}
                {route.engineSubTab === 'grokweb' && (
                  <GrokWebTab config={config} updateConfig={updateConfig} />
                )}
                {route.engineSubTab === 'dsh' && (
                  <DshEngineTab config={config} updateConfig={updateConfig} />
                )}
              </div>
            </div>
          )}

          {active.id === 'functions' && (
            <div className="settings-card">
              <ToolsTab
                config={config}
                updateConfig={updateConfig}
                configReadState={configReadState}
              />
            </div>
          )}

          {active.id === 'sites' && (
            <div className="settings-card">
              <FeaturesTab
                config={config}
                updateConfig={updateConfig}
                configReadState={configReadState}
              />
            </div>
          )}

          {active.id === 'advanced' && (
            <div className="settings-card">
              <AdvancedTab
                config={config}
                updateConfig={updateConfig}
                onExport={handleExport}
                onImport={handleImport}
                importError={importError}
                onReset={handleReset}
                onOpenSites={() => navigate('sites')}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

export default SettingsCenter
