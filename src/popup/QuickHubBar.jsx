// Mouse-first Assistant Hub bar for Surface 3 (Toolbar Popup).
// Gives zero-shortcut 1-click access to Side Panel (emphasized primary),
// Command Bar, Region Screenshot, Element Picker, current-site Mute,
// current-site Paste Redaction (with reload prompt), and URL history badge.

import { useEffect, useState } from 'preact/hooks'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import {
  Camera,
  Command,
  History,
  MousePointerClick,
  PanelRightOpen,
  RotateCw,
  Shield,
  VolumeX,
} from 'lucide-react'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { normalizeDomainHost, normalizeDomainList } from '../config/domain-utils.mjs'
import { queryUrlSessions } from '../services/assistant-tasks.mjs'
import { cn } from '../utils/cn.mjs'

export function QuickHubBar({ config, updateConfig, onSiteStateChange }) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState(null)
  const [historyCount, setHistoryCount] = useState(0)
  const [actionHint, setActionHint] = useState('')
  const [reloadTabNeeded, setReloadTabNeeded] = useState(false)
  const [redactionSaving, setRedactionSaving] = useState(false)

  const isChromium = (() => {
    try {
      return Browser.runtime.getManifest().manifest_version === 3
    } catch {
      return true
    }
  })()

  useEffect(() => {
    let cancelled = false
    if (typeof Browser.tabs?.query !== 'function') return undefined
    void Browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        if (cancelled || !tabs?.[0]) return
        const tab = tabs[0]
        setActiveTab(tab)
        if (tab.url && /^https?:\/\//i.test(tab.url)) {
          void queryUrlSessions(tab.url)
            .then((list) => {
              if (!cancelled) setHistoryCount(Array.isArray(list) ? list.length : 0)
            })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const host = (() => {
    try {
      return activeTab?.url ? normalizeDomainHost(new URL(activeTab.url).hostname) : ''
    } catch {
      return ''
    }
  })()

  const isWebTab = Boolean(activeTab?.id && /^https?:\/\//i.test(activeTab?.url || ''))
  const isMuted = Boolean(host && Array.isArray(config?.mutedSites) && config.mutedSites.includes(host))
  const isRedactionSite = Boolean(
    host &&
      (host === 'chatgpt.com'
        ? config?.chatgptNativePasteEnabled === true
        : Array.isArray(config?.redactionEnabledSites) && config.redactionEnabledSites.includes(host)),
  )

  useEffect(() => {
    onSiteStateChange?.({ host, isRedactionSite, isMuted, activeTab })
  }, [host, isRedactionSite, isMuted, activeTab, onSiteStateChange])

  const openSidePanelNow = () => {
    // Must stay synchronously inside the click gesture stack for Chrome's sidePanel.open()
    // eslint-disable-next-line no-undef
    if (typeof chrome !== 'undefined' && chrome.sidePanel?.open && activeTab?.id && activeTab?.windowId) {
      // eslint-disable-next-line no-undef
      chrome.sidePanel
        .open({ windowId: activeTab.windowId, tabId: activeTab.id })
        .then(() => window.close())
        .catch(() => {
          void Browser.tabs.create({ url: Browser.runtime.getURL('IndependentPanel.html') })
          window.close()
        })
      return
    }
    void Browser.tabs.create({ url: Browser.runtime.getURL('IndependentPanel.html') })
    window.close()
  }

  const sendToActiveTab = async (message) => {
    if (!isWebTab) {
      setActionHint(t('Open a regular webpage to use page tools.'))
      return
    }
    try {
      await Browser.tabs.sendMessage(activeTab.id, message)
      window.close()
    } catch {
      setActionHint(t('Refresh this page once to activate page tools.'))
    }
  }

  const toggleMuteSite = async () => {
    if (!host) return
    const current = Array.isArray(config?.mutedSites) ? config.mutedSites : []
    const next = isMuted
      ? current.filter((item) => item !== host)
      : normalizeDomainList([...current, host])
    await updateConfig({ mutedSites: next })
  }

  const toggleRedactionSite = async () => {
    if (!host || !isChromium || redactionSaving) return
    setRedactionSaving(true)
    setActionHint('')
    setReloadTabNeeded(false)
    try {
      if (host === 'chatgpt.com') {
        const res = await Browser.runtime.sendMessage({
          type: RuntimeMessage.SetNativePasteEnabled,
          data: { enabled: !isRedactionSite },
        })
        if (res?.reloadRequired) setReloadTabNeeded(true)
      } else {
        const current = Array.isArray(config?.redactionEnabledSites)
          ? config.redactionEnabledSites
          : []
        const next = isRedactionSite
          ? current.filter((item) => item !== host)
          : normalizeDomainList([...current, host])
        const res = await Browser.runtime.sendMessage({
          type: RuntimeMessage.SetRedactionEnabledSites,
          data: { sites: next },
        })
        if (res?.reloadRequired) setReloadTabNeeded(true)
      }
    } catch (error) {
      setActionHint(error?.message || t('Could not update site paste redaction.'))
    } finally {
      setRedactionSaving(false)
    }
  }

  const reloadCurrentTab = async () => {
    if (!activeTab?.id) return
    await Browser.tabs.reload(activeTab.id).catch(() => {})
    setReloadTabNeeded(false)
    window.close()
  }

  return (
    <div className="space-y-2 shrink-0">
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          data-hub-action="side-panel"
          onClick={openSidePanelNow}
          className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border border-primary bg-primary text-primary-foreground hover:opacity-95 shadow-sm transition-opacity text-[11px] font-semibold"
          title={t('Open page-aware Side Panel')}
        >
          <PanelRightOpen className="w-4 h-4" />
          <span className="truncate max-w-full">{t('Side Panel')}</span>
        </button>
        <button
          type="button"
          data-hub-action="command-bar"
          onClick={() =>
            void sendToActiveTab({
              type: RuntimeMessage.CreateChat,
              data: { itemId: 'openCommandBar' },
            })
          }
          className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border border-border bg-card hover:bg-secondary text-foreground transition-colors text-[11px] font-medium"
          title={t('Open on-page Command Bar')}
        >
          <Command className="w-4 h-4 text-primary" />
          <span className="truncate max-w-full">{t('Command Bar')}</span>
        </button>
        <button
          type="button"
          data-hub-action="screenshot"
          onClick={() =>
            void sendToActiveTab({
              type: RuntimeMessage.TriggerRegionCapture,
              data: {},
            })
          }
          className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border border-border bg-card hover:bg-secondary text-foreground transition-colors text-[11px] font-medium"
          title={t('Capture screenshot region with optional masking')}
        >
          <Camera className="w-4 h-4 text-primary" />
          <span className="truncate max-w-full">{t('Screenshot')}</span>
        </button>
        <button
          type="button"
          data-hub-action="pick-block"
          onClick={() =>
            void sendToActiveTab({
              type: RuntimeMessage.TriggerElementPicker,
              data: {},
            })
          }
          className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border border-border bg-card hover:bg-secondary text-foreground transition-colors text-[11px] font-medium"
          title={t('Pick a specific block on this page')}
        >
          <MousePointerClick className="w-4 h-4 text-primary" />
          <span className="truncate max-w-full">{t('Pick Block')}</span>
        </button>
      </div>

      {host && (
        <div
          className="flex items-center flex-wrap gap-1.5 px-2.5 py-1.5 rounded-xl border border-border bg-card text-[11px]"
          data-current-site-strip={host}
        >
          <span className="font-mono text-muted-foreground truncate max-w-[118px]" title={host}>
            {host}
          </span>
          <button
            type="button"
            onClick={() => void toggleMuteSite()}
            aria-pressed={isMuted}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition-colors',
              isMuted
                ? 'font-medium'
                : 'border-border bg-secondary/70 text-muted-foreground hover:text-foreground',
            )}
            style={
              isMuted
                ? {
                    color: 'var(--status-warn, #9a4a00)',
                    backgroundColor: 'var(--status-warn-bg, #fff4d6)',
                    borderColor: 'var(--status-warn-border, #e5b75a)',
                  }
                : undefined
            }
          >
            <VolumeX className="w-3 h-3" />
            <span>{t(isMuted ? 'Muted' : 'Mute site')}</span>
          </button>
          {isChromium && (
            <button
              type="button"
              disabled={redactionSaving}
              aria-pressed={isRedactionSite}
              onClick={() => void toggleRedactionSite()}
              className={cn(
                'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition-colors',
                isRedactionSite
                  ? 'font-medium'
                  : 'border-border bg-secondary/70 text-muted-foreground hover:text-foreground',
              )}
              style={
                isRedactionSite
                  ? {
                      color: 'var(--status-ok, #18794e)',
                      backgroundColor: 'var(--status-ok-bg, #e9f9ee)',
                      borderColor: 'var(--status-ok-border, #a6e3bb)',
                    }
                  : undefined
              }
            >
              <Shield className="w-3 h-3" />
              <span>{t(isRedactionSite ? 'Redaction on' : 'Site redaction')}</span>
            </button>
          )}
          {historyCount > 0 && (
            <button
              type="button"
              onClick={openSidePanelNow}
              aria-label={t('Page history ({{count}})', { count: historyCount })}
              title={t('Open previous conversations on this page')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-secondary/70 text-primary hover:bg-secondary ml-auto font-medium tabular-nums"
            >
              <History className="w-3 h-3" />
              <span>{historyCount}</span>
            </button>
          )}
        </div>
      )}

      {reloadTabNeeded && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[11px]"
          style={{
            color: 'var(--status-warn, #9a4a00)',
            backgroundColor: 'var(--status-warn-bg, #fff4d6)',
            borderColor: 'var(--status-warn-border, #e5b75a)',
          }}
        >
          <span>{t('Reload this page for paste redaction changes to take effect.')}</span>
          <button
            type="button"
            onClick={() => void reloadCurrentTab()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary text-primary-foreground font-medium shrink-0"
          >
            <RotateCw className="w-3 h-3" />
            {t('Reload')}
          </button>
        </div>
      )}

      {actionHint && (
        <p role="alert" className="text-[11px] px-1" style={{ color: 'var(--status-warn, #9a4a00)' }}>
          {actionHint}
        </p>
      )}
    </div>
  )
}

QuickHubBar.propTypes = {
  config: PropTypes.object,
  updateConfig: PropTypes.func.isRequired,
  onSiteStateChange: PropTypes.func,
}
