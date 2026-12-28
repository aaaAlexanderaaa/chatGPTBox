import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { Menu, Search, SlidersHorizontal, X } from 'lucide-react'
import { useSettingsConfig, useApplyAppearance } from '../hooks/use-settings-config.mjs'
import { cn } from '../utils/cn.mjs'
import {
  ALL_PAGE_MAP,
  ENGINE_PAGES,
  SETTINGS_NAV_GROUPS,
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_SECTIONS,
  buildUrlForPage,
  isSearchItemModified,
  parseRouteFromLocation,
  parseSectionFromLocation,
} from './settings-search-index.mjs'

import { GeneralTab } from '../popup/components/GeneralTab.jsx'
import { AppearanceTab } from '../popup/components/AppearanceTab.jsx'
import { EnginesTab } from '../popup/components/EnginesTab.jsx'
import { ChatgptWebTab } from '../popup/components/ChatgptWebTab.jsx'
import { GrokWebTab } from '../popup/components/GrokWebTab.jsx'
import { GeminiWebTab } from '../popup/components/GeminiWebTab.jsx'
import { ToolsTab } from '../popup/components/ToolsTab.jsx'
import { FeaturesTab } from '../popup/components/FeaturesTab.jsx'
import { PrivacyRedactionPage } from './pages/PrivacyRedactionPage.jsx'
import { GatewayPage } from './pages/GatewayPage.jsx'
import { DataDiagnosticsPage } from './pages/DataDiagnosticsPage.jsx'

export { SETTINGS_SECTIONS }

function SettingsCenter() {
  const { t } = useTranslation()
  const [config, updateConfig, configReadState] = useSettingsConfig()
  useApplyAppearance(config)

  const [activePage, setActivePage] = useState(() =>
    parseRouteFromLocation(window.location.search, window.location.hash),
  )
  const [expandedTarget, setExpandedTarget] = useState(() => ({
    id: parseSectionFromLocation(window.location.search, window.location.hash),
    nonce: 0,
  }))
  const expandedSection = expandedTarget.id
  const openNonce = expandedTarget.nonce
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyModified, setOnlyModified] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 760px)').matches
      : false,
  )
  const searchInputRef = useRef(null)
  const mobileMenuTriggerRef = useRef(null)
  const mobileCloseRef = useRef(null)
  const navRef = useRef(null)
  const contentRef = useRef(null)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 760px)')
    const onChange = (e) => {
      setIsMobileViewport(e.matches)
      if (!e.matches) setMobileMenuOpen(false)
    }
    setIsMobileViewport(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    if (!navRef.current) return
    navRef.current.inert = isMobileViewport && !mobileMenuOpen
  }, [isMobileViewport, mobileMenuOpen])

  const closeMobileMenu = useCallback((restoreFocus = false) => {
    setMobileMenuOpen(false)
    if (restoreFocus) {
      requestAnimationFrame(() => mobileMenuTriggerRef.current?.focus())
    }
  }, [])

  const navigate = useCallback((nextPage, { sectionId = '', replace = false } = {}) => {
    const resolved = ALL_PAGE_MAP.has(nextPage) ? nextPage : 'general'
    setActivePage(resolved)
    setExpandedTarget((prev) => ({ id: sectionId || '', nonce: prev.nonce + 1 }))
    setMobileMenuOpen(false)
    const nextUrl = buildUrlForPage(resolved)
    if (nextUrl.href !== window.location.href) {
      if (replace) window.history.replaceState(null, '', nextUrl)
      else window.history.pushState(null, '', nextUrl)
    }
    if (!sectionId) {
      contentRef.current?.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [])

  // Normalize initial legacy deep links (?tab=tools, ?tab=advanced#api-server-bridge, etc.) in place.
  useEffect(() => {
    const normalized = buildUrlForPage(activePage)
    if (normalized.href !== window.location.href) {
      window.history.replaceState(null, '', normalized)
    }
  }, [])

  // Keep browser Back/Forward and in-tab hash navigation synchronized.
  useEffect(() => {
    const onLocationChange = () => {
      const nextPage = parseRouteFromLocation(window.location.search, window.location.hash)
      const nextSection = parseSectionFromLocation(window.location.search, window.location.hash)
      setActivePage(nextPage)
      setExpandedTarget((prev) => ({
        id: nextSection,
        nonce: prev.nonce + 1,
      }))
      if (window.location.hash) {
        const normalized = buildUrlForPage(nextPage)
        if (normalized.href !== window.location.href) {
          window.history.replaceState(null, '', normalized)
        }
      }
    }
    window.addEventListener('popstate', onLocationChange)
    window.addEventListener('hashchange', onLocationChange)
    return () => {
      window.removeEventListener('popstate', onLocationChange)
      window.removeEventListener('hashchange', onLocationChange)
    }
  }, [])

  // Scroll smoothly to target disclosure drawer after search jump.
  useEffect(() => {
    if (!expandedSection) return
    const timer = setTimeout(() => {
      const target = document.getElementById(expandedSection)
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
    return () => clearTimeout(timer)
  }, [activePage, expandedSection, openNonce])

  // Global Cmd/Ctrl+K shortcut focuses settings search.
  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (isMobileViewport) setMobileMenuOpen(true)
        requestAnimationFrame(() => searchInputRef.current?.focus())
      } else if (event.key === 'Escape' && mobileMenuOpen) {
        closeMobileMenu(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileMenuOpen, isMobileViewport, closeMobileMenu])

  const version = useMemo(() => {
    try {
      return Browser.runtime.getManifest().version || ''
    } catch {
      return ''
    }
  }, [])

  const modifiedCount = useMemo(
    () => SETTINGS_SEARCH_ITEMS.filter((item) => isSearchItemModified(item, config)).length,
    [config],
  )

  const hasModifiedToken = /(?:^|\s)@modified(?=\s|$)/i.test(searchQuery)
  const effectiveOnlyModified = onlyModified || hasModifiedToken
  const normalizedQuery = searchQuery
    .replace(/(?:^|\s)@modified(?=\s|$)/gi, ' ')
    .trim()
    .toLowerCase()
  const searchActive = Boolean(normalizedQuery) || effectiveOnlyModified
  const searchResults = useMemo(() => {
    if (!searchActive) return []
    return SETTINGS_SEARCH_ITEMS.filter((item) => {
      if (effectiveOnlyModified && !isSearchItemModified(item, config)) return false
      if (!normalizedQuery) return true
      const label = item.label.toLowerCase()
      const translated = t(item.label).toLowerCase()
      const pageLabel = (ALL_PAGE_MAP.get(item.page)?.label || '').toLowerCase()
      const translatedPage = t(ALL_PAGE_MAP.get(item.page)?.label || '').toLowerCase()
      return (
        label.includes(normalizedQuery) ||
        translated.includes(normalizedQuery) ||
        item.keywords.toLowerCase().includes(normalizedQuery) ||
        pageLabel.includes(normalizedQuery) ||
        translatedPage.includes(normalizedQuery)
      )
    })
  }, [searchActive, normalizedQuery, effectiveOnlyModified, config, t])

  const activeMeta = ALL_PAGE_MAP.get(activePage) || SETTINGS_SECTIONS[0]
  const activeEngineMeta = ENGINE_PAGES.find((e) => e.id === activePage) || null
  const activeEngineDisabled = Boolean(activeEngineMeta && !activeEngineMeta.enabled(config))

  const sidebarContent = (
    <>
      <div className="settings-nav-search">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            placeholder={t('Search settings…')}
            aria-label={t('Search settings…')}
            className="w-full h-8 pl-8 pr-7 text-xs bg-card border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label={t('Clear search')}
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between mt-2">
          <button
            type="button"
            aria-pressed={effectiveOnlyModified}
            onClick={() => {
              if (hasModifiedToken) {
                setSearchQuery((prev) => prev.replace(/(?:^|\s)@modified(?=\s|$)/gi, ' ').trim())
                setOnlyModified(false)
              } else {
                setOnlyModified((prev) => !prev)
              }
            }}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors',
              effectiveOnlyModified
                ? 'border-primary bg-primary/10 text-primary font-medium'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{t('Modified')}</span>
            {modifiedCount > 0 && <span className="tabular-nums">({modifiedCount})</span>}
          </button>
          <span className="text-[10px] text-muted-foreground hidden sm:inline font-mono">⌘K</span>
        </div>
      </div>

      <div className="settings-nav-items">
        {searchActive ? (
          <div className="space-y-1">
            {searchResults.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">{t('No matching settings')}</p>
            ) : (
              searchResults.map((item) => {
                const pageMeta = ALL_PAGE_MAP.get(item.page)
                const modified = isSearchItemModified(item, config)
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigate(item.page, { sectionId: item.sectionId || '' })
                      setSearchQuery('')
                      setOnlyModified(false)
                    }}
                    className="w-full rounded-lg px-2.5 py-2 text-left hover:bg-card transition-colors border border-transparent hover:border-border"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground truncate">
                        {t(item.label)}
                      </span>
                      {modified && (
                        <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                      )}
                    </div>
                    <span className="block text-[11px] text-muted-foreground truncate">
                      {t(pageMeta?.label || item.page)}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        ) : (
          SETTINGS_NAV_GROUPS.map((group) => (
            <div key={group.id} className="settings-nav-group">
              <p className="settings-nav-group-label">{t(group.label)}</p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon
                  const isActive = item.id === activePage
                  const visibleChildren = item.children
                    ? item.children.filter(
                        (child) => child.enabled(config) || child.id === activePage,
                      )
                    : []
                  return (
                    <div key={item.id}>
                      <button
                        type="button"
                        onClick={() => navigate(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        title={t(item.description)}
                        className={cn(
                          'settings-nav-item w-full',
                          isActive && 'settings-nav-item--active',
                        )}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="settings-nav-label truncate">{t(item.label)}</span>
                      </button>
                      {visibleChildren.length > 0 && (
                        <div className="settings-nav-children">
                          {visibleChildren.map((child) => {
                            const childActive = child.id === activePage
                            const childOn = child.enabled(config)
                            return (
                              <button
                                key={child.id}
                                type="button"
                                onClick={() => navigate(child.id)}
                                aria-current={childActive ? 'page' : undefined}
                                className={cn(
                                  'settings-nav-item settings-nav-item--child w-full',
                                  childActive && 'settings-nav-item--active',
                                )}
                              >
                                <span
                                  className={cn(
                                    'engine-subnav-dot',
                                    childOn && 'engine-subnav-dot--on',
                                  )}
                                  aria-hidden="true"
                                />
                                <span className="settings-nav-label truncate">
                                  {t(child.label)}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="settings-nav-footer">
        <span className="text-xs text-muted-foreground tabular-nums">v{version}</span>
      </div>
    </>
  )

  return (
    <div className="settings-center" data-settings-center>
      {/* Mobile / Narrow (<760px) Header Bar */}
      <div className="settings-mobile-bar">
        <button
          ref={mobileMenuTriggerRef}
          type="button"
          aria-expanded={mobileMenuOpen}
          onClick={() => {
            setMobileMenuOpen(true)
            requestAnimationFrame(() => mobileCloseRef.current?.focus())
          }}
          aria-label={t('Open settings menu')}
          className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-border bg-card text-xs font-medium text-foreground"
        >
          <Menu className="w-4 h-4" />
          <span>{t(activeMeta.label)}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(true)
            requestAnimationFrame(() => searchInputRef.current?.focus())
          }}
          aria-label={t('Search settings…')}
          className="p-2 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground"
        >
          <Search className="w-4 h-4" />
        </button>
      </div>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="settings-mobile-backdrop"
          onClick={() => closeMobileMenu(true)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar Navigation (Desktop fixed, Mobile slide-over) */}
      <nav
        ref={navRef}
        className={cn('settings-nav', mobileMenuOpen && 'settings-nav--open')}
        aria-label={t('Settings sections')}
        aria-hidden={isMobileViewport && !mobileMenuOpen ? true : undefined}
      >
        <div className="settings-nav-mobile-header">
          <span className="text-xs font-semibold text-foreground">{t('Settings')}</span>
          <button
            ref={mobileCloseRef}
            type="button"
            aria-label={t('Close menu')}
            onClick={() => closeMobileMenu(true)}
            className="p-1 rounded-md text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {sidebarContent}
      </nav>

      {/* Main Page Content */}
      <main ref={contentRef} className="settings-content scrollbar-thin">
        <div className="settings-content-inner">
          <header className="settings-content-header">
            <h2 className="text-lg font-semibold text-foreground">{t(activeMeta.label)}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">{t(activeMeta.description)}</p>
          </header>

          {activeEngineDisabled && activeEngineMeta && (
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

          {activePage === 'general' && (
            <GeneralTab config={config} updateConfig={updateConfig} />
          )}

          {activePage === 'appearance' && (
            <AppearanceTab
              config={config}
              updateConfig={updateConfig}
              expandedSection={expandedSection}
              openNonce={openNonce}
            />
          )}

          {activePage === 'functions' && (
            <div className="settings-card">
              <ToolsTab
                config={config}
                updateConfig={updateConfig}
                configReadState={configReadState}
              />
            </div>
          )}

          {activePage === 'engines' && (
            <div className="settings-card">
              <EnginesTab
                config={config}
                updateConfig={updateConfig}
                onOpenEngineTab={(id) => navigate(id)}
                expandedSection={expandedSection}
                openNonce={openNonce}
              />
            </div>
          )}

          {activePage === 'chatgptweb' && (
            <div className="settings-card">
              <ChatgptWebTab
                config={config}
                updateConfig={updateConfig}
                onOpenData={() => navigate('data', { sectionId: 'chatgpt-history-library' })}
                expandedSection={expandedSection}
                openNonce={openNonce}
              />
            </div>
          )}

          {activePage === 'geminiweb' && (
            <div className="settings-card">
              <GeminiWebTab
                config={config}
                updateConfig={updateConfig}
                onOpenData={() => navigate('data', { sectionId: 'gemini-history-library' })}
                expandedSection={expandedSection}
                openNonce={openNonce}
              />
            </div>
          )}

          {activePage === 'grokweb' && (
            <div className="settings-card">
              <GrokWebTab config={config} updateConfig={updateConfig} />
            </div>
          )}

          {activePage === 'privacy' && (
            <PrivacyRedactionPage
              config={config}
              updateConfig={updateConfig}
              configReadState={configReadState}
              expandedSection={expandedSection}
              openNonce={openNonce}
            />
          )}

          {activePage === 'sites' && (
            <FeaturesTab
              config={config}
              updateConfig={updateConfig}
              configReadState={configReadState}
              onOpenPrivacy={() => navigate('privacy')}
              expandedSection={expandedSection}
              openNonce={openNonce}
            />
          )}

          {activePage === 'gateway' && (
            <GatewayPage
              config={config}
              updateConfig={updateConfig}
              expandedSection={expandedSection}
              openNonce={openNonce}
            />
          )}

          {activePage === 'data' && (
            <DataDiagnosticsPage
              config={config}
              updateConfig={updateConfig}
              configReadState={configReadState}
              expandedSection={expandedSection}
              openNonce={openNonce}
            />
          )}
        </div>
      </main>
    </div>
  )
}

export default SettingsCenter
