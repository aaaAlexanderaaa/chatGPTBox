import PropTypes from 'prop-types'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { AlertTriangle, Download, Package, RotateCcw, Send, Upload } from 'lucide-react'
import { defaultConfig, getUserConfig, setUserConfig } from '../../config/storage.mjs'
import { exportConfigPayload, sanitizeImportedConfig } from '../../config/import-export.mjs'
import {
  exportPersonalSyncPack,
  mergePersonalSyncPack,
} from '../../config/personal-sync-pack.mjs'
import { normalizeOptionalHttpUrl } from '../../browser-assistant/personal-exits.mjs'
import { DOMAIN_CONFIG_KEYS, getResettableDefaults } from '../../config/schema.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { downloadJsonFile, pickJsonFile } from '../../popup/file-transfer.mjs'
import { createSession, getSessions } from '../../services/local-session.mjs'
import { CHATGPT_WEB_CONVERSATION_META_KEY } from '../../services/clients/chatgpt-web/conversation-cache.mjs'
import { getChatgptHistoryLibraryStats } from '../../services/clients/chatgpt-web/history-transfer.mjs'
import {
  GEMINI_WEB_CONVERSATION_INDEX_KEY,
  GEMINI_WEB_CONVERSATION_META_KEY,
  getGeminiHistoryLibraryStats,
} from '../../services/clients/gemini-web/history-cache.mjs'
import {
  DisclosureSection,
  Divider,
  SettingSection,
} from '../../popup/components/SettingComponents.jsx'
import { HistorySyncSection } from '../../popup/components/chatgpt-web/HistorySyncSection.jsx'
import { HistoryHydrateSection } from '../../popup/components/chatgpt-web/HistoryHydrateSection.jsx'
import { HistoryBackupSection } from '../../popup/components/chatgpt-web/HistoryBackupSection.jsx'
import { HistorySyncSection as GeminiHistorySyncSection } from '../../popup/components/gemini-web/HistorySyncSection.jsx'
import { HistoryHydrateSection as GeminiHistoryHydrateSection } from '../../popup/components/gemini-web/HistoryHydrateSection.jsx'
import { HistoryBackupSection as GeminiHistoryBackupSection } from '../../popup/components/gemini-web/HistoryBackupSection.jsx'
import { DebugViewerSection } from '../../popup/components/chatgpt-web/DebugViewerSection.jsx'
import { ProtocolProbeSection } from '../../popup/components/ProtocolProbeSection.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Input } from '../../components/ui/Input.jsx'

const DOMAIN_OPTIONS = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'engines', label: 'Engines' },
  { id: 'functions', label: 'Functions' },
  { id: 'privacy', label: 'Privacy & Redaction' },
  { id: 'sites', label: 'Sites' },
  { id: 'gateway', label: 'Local API & MCP' },
  { id: 'data', label: 'Diagnostics' },
].filter((item) => Array.isArray(DOMAIN_CONFIG_KEYS[item.id]))

function ChatgptHistoryLibraryContent({ config, updateConfig }) {
  const { t } = useTranslation()
  const [historySyncMeta, setHistorySyncMeta] = useState({})
  const [historyLibraryStats, setHistoryLibraryStats] = useState(null)
  const statsRead = useRef(null)
  const statsPending = useRef(false)

  const loadHistoryLibraryStats = useCallback(async () => {
    if (statsRead.current) {
      statsPending.current = true
      return statsRead.current
    }
    statsRead.current = (async () => {
      do {
        statsPending.current = false
        try {
          const stats = await getChatgptHistoryLibraryStats()
          setHistoryLibraryStats(stats || null)
        } catch {
          // Informational only
        }
      } while (statsPending.current)
    })()
    try {
      await statsRead.current
    } finally {
      statsRead.current = null
    }
  }, [])

  const loadHistorySyncMeta = useCallback(async () => {
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.ChatgptWebReconcileHydrate })
    } catch {
      // Background may be waking
    }
    const data = await Browser.storage.local.get({ [CHATGPT_WEB_CONVERSATION_META_KEY]: {} })
    setHistorySyncMeta(data[CHATGPT_WEB_CONVERSATION_META_KEY] || {})
    await loadHistoryLibraryStats()
  }, [loadHistoryLibraryStats])

  useEffect(() => {
    void loadHistorySyncMeta()
    let timer = null
    const listener = (changes) => {
      if (changes?.[CHATGPT_WEB_CONVERSATION_META_KEY]) {
        setHistorySyncMeta(changes[CHATGPT_WEB_CONVERSATION_META_KEY].newValue || {})
        if (timer === null) {
          timer = setTimeout(() => {
            timer = null
            void loadHistoryLibraryStats()
          }, 1500)
        }
      }
    }
    const storageChanges = Browser.storage.onChanged || Browser.storage.local.onChanged
    storageChanges.addListener(listener)
    return () => {
      storageChanges.removeListener(listener)
      if (timer !== null) clearTimeout(timer)
    }
  }, [loadHistoryLibraryStats, loadHistorySyncMeta])

  return (
    <div className="space-y-4">
      <SettingSection title={t('History sync')}>
        <HistorySyncSection
          config={config}
          updateConfig={updateConfig}
          historySyncMeta={historySyncMeta}
          historyLibraryStats={historyLibraryStats}
          onMetaChanged={loadHistorySyncMeta}
        />
        {config.chatgptWebHistorySyncEnabled === true && (
          <HistoryHydrateSection
            config={config}
            updateConfig={updateConfig}
            historySyncMeta={historySyncMeta}
            onMetaChanged={loadHistorySyncMeta}
          />
        )}
      </SettingSection>
      <Divider />
      <HistoryBackupSection
        onStatsChanged={loadHistoryLibraryStats}
        onMetaChanged={loadHistorySyncMeta}
      />
    </div>
  )
}

ChatgptHistoryLibraryContent.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}

function GeminiHistoryLibraryContent({ config, updateConfig }) {
  const { t } = useTranslation()
  const [historySyncMeta, setHistorySyncMeta] = useState({})
  const [historyLibraryStats, setHistoryLibraryStats] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const statsRead = useRef(null)
  const statsPending = useRef(false)

  const loadHistoryLibraryStats = useCallback(async () => {
    if (statsRead.current) {
      statsPending.current = true
      return statsRead.current
    }
    statsRead.current = (async () => {
      do {
        statsPending.current = false
        try {
          const stats = await getGeminiHistoryLibraryStats()
          setHistoryLibraryStats(stats || null)
          setRefreshKey((current) => current + 1)
        } catch {
          // Informational only
        }
      } while (statsPending.current)
    })()
    try {
      await statsRead.current
    } finally {
      statsRead.current = null
    }
  }, [])

  const loadHistorySyncMeta = useCallback(async () => {
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.GeminiWebReconcileHydrate })
    } catch {
      // Background may be waking
    }
    const data = await Browser.storage.local.get({ [GEMINI_WEB_CONVERSATION_META_KEY]: {} })
    setHistorySyncMeta(data?.[GEMINI_WEB_CONVERSATION_META_KEY] || {})
    await loadHistoryLibraryStats()
  }, [loadHistoryLibraryStats])

  useEffect(() => {
    void loadHistorySyncMeta()
    let timer = null
    const listener = (changes) => {
      if (changes?.[GEMINI_WEB_CONVERSATION_META_KEY]) {
        setHistorySyncMeta(changes[GEMINI_WEB_CONVERSATION_META_KEY].newValue || {})
      }
      if (
        changes?.[GEMINI_WEB_CONVERSATION_META_KEY] ||
        changes?.[GEMINI_WEB_CONVERSATION_INDEX_KEY]
      ) {
        if (timer === null) {
          timer = setTimeout(() => {
            timer = null
            void loadHistoryLibraryStats()
          }, 1500)
        }
      }
    }
    const storageChanges = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
    storageChanges?.addListener?.(listener)
    return () => {
      storageChanges?.removeListener?.(listener)
      if (timer !== null) clearTimeout(timer)
    }
  }, [loadHistoryLibraryStats, loadHistorySyncMeta])

  return (
    <div className="space-y-4">
      <SettingSection title={t('History sync')}>
        <GeminiHistorySyncSection
          config={config}
          updateConfig={updateConfig}
          historySyncMeta={historySyncMeta}
          historyLibraryStats={historyLibraryStats}
          onMetaChanged={loadHistorySyncMeta}
        />
        {config.geminiWebHistorySyncEnabled === true && (
          <GeminiHistoryHydrateSection
            config={config}
            updateConfig={updateConfig}
            historySyncMeta={historySyncMeta}
            onMetaChanged={loadHistorySyncMeta}
          />
        )}
      </SettingSection>
      <Divider />
      <GeminiHistoryBackupSection
        onStatsChanged={loadHistoryLibraryStats}
        onMetaChanged={loadHistorySyncMeta}
        refreshKey={refreshKey}
      />
    </div>
  )
}

GeminiHistoryLibraryContent.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}

export function DataDiagnosticsPage({
  config,
  updateConfig,
  configReadState = 'ready',
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const syncPackDisabled = configReadState !== 'ready'
  const [selectedDomains, setSelectedDomains] = useState([])
  const [includeSecrets, setIncludeSecrets] = useState(false)
  const [importError, setImportError] = useState('')
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [resetNotice, setResetNotice] = useState('')
  const [localSessionCount, setLocalSessionCount] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [syncPackNotice, setSyncPackNotice] = useState('')
  const [syncPackError, setSyncPackError] = useState('')
  const [outboundWebhookDraft, setOutboundWebhookDraft] = useState(config.outboundWebhookUrl || '')
  const [sourceInboxDraft, setSourceInboxDraft] = useState(config.sourceInboxWebhookUrl || '')
  const [endpointNotice, setEndpointNotice] = useState('')
  const [endpointError, setEndpointError] = useState('')
  const [historyRateLimited, setHistoryRateLimited] = useState({
    chatgpt: false,
    gemini: false,
  })

  useEffect(() => {
    let active = true
    if (typeof Browser.storage?.local?.get === 'function') {
      void Browser.storage.local
        .get([CHATGPT_WEB_CONVERSATION_META_KEY, GEMINI_WEB_CONVERSATION_META_KEY])
        .then((data) => {
          if (!active) return
          setHistoryRateLimited({
            chatgpt:
              data?.[CHATGPT_WEB_CONVERSATION_META_KEY]?.safetyLock?.reason === 'rate_limited',
            gemini: data?.[GEMINI_WEB_CONVERSATION_META_KEY]?.safetyLock?.reason === 'rate_limited',
          })
        })
        .catch(() => {})
    }
    const listener = (changes) => {
      if (
        changes?.[CHATGPT_WEB_CONVERSATION_META_KEY] ||
        changes?.[GEMINI_WEB_CONVERSATION_META_KEY]
      ) {
        setHistoryRateLimited((prev) => ({
          chatgpt: changes?.[CHATGPT_WEB_CONVERSATION_META_KEY]
            ? changes[CHATGPT_WEB_CONVERSATION_META_KEY].newValue?.safetyLock?.reason ===
              'rate_limited'
            : prev.chatgpt,
          gemini: changes?.[GEMINI_WEB_CONVERSATION_META_KEY]
            ? changes[GEMINI_WEB_CONVERSATION_META_KEY].newValue?.safetyLock?.reason ===
              'rate_limited'
            : prev.gemini,
        }))
      }
    }
    const storageChanges = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
    storageChanges?.addListener?.(listener)
    return () => {
      active = false
      storageChanges?.removeListener?.(listener)
    }
  }, [])

  useEffect(() => {
    setOutboundWebhookDraft(config.outboundWebhookUrl || '')
  }, [config.outboundWebhookUrl])

  useEffect(() => {
    setSourceInboxDraft(config.sourceInboxWebhookUrl || '')
  }, [config.sourceInboxWebhookUrl])

  const refreshLocalSessions = useCallback(async () => {
    try {
      const list = await getSessions()
      setLocalSessionCount(Array.isArray(list) ? list.length : 0)
    } catch {
      setLocalSessionCount(null)
    }
  }, [])

  useEffect(() => {
    void refreshLocalSessions()
  }, [refreshLocalSessions])

  const toggleDomain = (domainId) => {
    setSelectedDomains((prev) =>
      prev.includes(domainId) ? prev.filter((id) => id !== domainId) : [...prev, domainId],
    )
  }

  const handleExportConfig = () => {
    const payload = exportConfigPayload(config, {
      domains: selectedDomains.length > 0 ? selectedDomains : null,
      includeSecrets,
    })
    const suffix =
      selectedDomains.length > 0 ? `-${selectedDomains.slice(0, 3).join('-')}` : ''
    downloadJsonFile(payload, `chatgptbox-config${suffix}.json`)
  }

  const handleImportConfig = () => {
    void pickJsonFile().then(async (file) => {
      if (!file) return
      setImportError('')
      try {
        const text = await file.text()
        const imported = JSON.parse(text)
        const filtered = sanitizeImportedConfig(imported, config)
        await setUserConfig(filtered)
        window.location.reload()
      } catch (err) {
        console.error('Failed to import config:', err)
        setImportError(t(err?.message || 'Failed to import config file.'))
      }
    })
  }

  const handleExportSyncPack = () => {
    if (syncPackDisabled) return
    setSyncPackNotice('')
    setSyncPackError('')
    try {
      const pack = exportPersonalSyncPack(config)
      downloadJsonFile(
        pack,
        `chatgptbox-personal-sync-pack-${new Date().toISOString().slice(0, 10)}.json`,
      )
      setSyncPackNotice(
        t(
          'Exported sync pack ({{functions}} functions, {{terms}} regex rules, {{glossary}} glossary terms).',
          {
            functions: pack.functions.length,
            terms: pack.redactionTerms.length,
            glossary: pack.redactionGlossary.length,
          },
        ),
      )
    } catch (error) {
      setSyncPackError(t(error?.message || 'Failed to export sync pack.'))
    }
  }

  const handleImportSyncPack = () => {
    if (syncPackDisabled) return
    void pickJsonFile().then(async (file) => {
      if (!file) return
      setSyncPackNotice('')
      setSyncPackError('')
      try {
        const parsed = JSON.parse(await file.text())
        const freshConfig = await getUserConfig()
        const { patch, stats } = mergePersonalSyncPack(parsed, freshConfig)
        await updateConfig(patch)
        const baseNotice = t(
          'Synced pack: +{{functionsAdded}} / ~{{functionsUpdated}} functions, +{{termsAdded}} / ~{{termsUpdated}} regex rules, +{{glossaryAdded}} / ~{{glossaryUpdated}} glossary terms.',
          stats,
        )
        const skippedCount = Number(stats?.functionsSkipped) || 0
        setSyncPackNotice(
          skippedCount > 0
            ? `${baseNotice} (${t('{{count}} reserved functions skipped', { count: skippedCount })})`
            : baseNotice,
        )
      } catch (error) {
        setSyncPackError(t(error?.message || 'Failed to import sync pack.'))
      }
    })
  }

  const handleSaveEndpoints = async (e) => {
    e?.preventDefault?.()
    setEndpointNotice('')
    setEndpointError('')
    try {
      const outboundWebhookUrl = normalizeOptionalHttpUrl(outboundWebhookDraft)
      const sourceInboxWebhookUrl = normalizeOptionalHttpUrl(sourceInboxDraft)
      await updateConfig({ outboundWebhookUrl, sourceInboxWebhookUrl })
      setOutboundWebhookDraft(outboundWebhookUrl)
      setSourceInboxDraft(sourceInboxWebhookUrl)
      setEndpointNotice(t('Exit endpoints saved.'))
    } catch (error) {
      setEndpointError(t(error?.message || 'Webhook URL must use http:// or https://.'))
    }
  }

  const handleClearEndpoints = async () => {
    setEndpointNotice('')
    setEndpointError('')
    setOutboundWebhookDraft('')
    setSourceInboxDraft('')
    await updateConfig({ outboundWebhookUrl: '', sourceInboxWebhookUrl: '' })
    setEndpointNotice(t('Exit endpoints cleared.'))
  }

  const handleExportLocalSessions = async () => {
    setSessionNotice('')
    try {
      const sessions = await getSessions()
      downloadJsonFile(
        {
          format: 'chatgptbox.local-sessions',
          version: 1,
          exportedAt: new Date().toISOString(),
          sessions,
        },
        `chatgptbox-local-chats-${new Date().toISOString().slice(0, 10)}.json`,
      )
      setSessionNotice(t('Exported {{count}} local conversations.', { count: sessions.length }))
    } catch (error) {
      setSessionNotice(error?.message || t('Could not export local conversations.'))
    }
  }

  const handleImportLocalSessions = () => {
    void pickJsonFile().then(async (file) => {
      if (!file) return
      setSessionNotice('')
      try {
        const parsed = JSON.parse(await file.text())
        const incoming = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.sessions)
          ? parsed.sessions
          : null
        if (!incoming) throw new Error('Invalid local conversations file.')
        let importedCount = 0
        for (const item of incoming) {
          if (!item || typeof item !== 'object' || typeof item.sessionId !== 'string') continue
          if (!Array.isArray(item.conversationRecords)) continue
          await createSession(item)
          importedCount++
        }
        await refreshLocalSessions()
        setSessionNotice(t('Imported {{count}} local conversations.', { count: importedCount }))
      } catch (error) {
        setSessionNotice(t(error?.message || 'Failed to import local conversations.'))
      }
    })
  }

  const handleSafeReset = async () => {
    setConfirmingReset(false)
    setResetNotice('')
    const resetPatch = getResettableDefaults(defaultConfig)
    const chromium = Browser.runtime.getManifest().manifest_version === 3
    let pasteGuardFailed = false
    if (
      chromium &&
      (config.chatgptNativePasteEnabled ||
        (Array.isArray(config.redactionEnabledSites) && config.redactionEnabledSites.length > 0))
    ) {
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.SetNativePasteEnabled,
          data: { enabled: false, sites: [] },
        })
      } catch {
        pasteGuardFailed = true
      }
    }
    await setUserConfig(resetPatch)
    if (pasteGuardFailed) {
      setResetNotice(t('Could not deactivate site paste guard during reset.'))
      return
    }
    window.location.reload()
  }

  return (
    <div className="space-y-5">
      {/* Configuration Backup & Transfer */}
      <div className="settings-card space-y-4">
        <SettingSection
          title={t('Configuration Export & Import')}
          description={t(
            'Export all settings or select specific modules. API keys are stripped by default so exports are safe to share, and importing a stripped file preserves your local keys.',
          )}
        >
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {t('Scope to export (leave unselected to export all settings):')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {DOMAIN_OPTIONS.map((item) => {
                const active = selectedDomains.includes(item.id)
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDomain(item.id)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      active
                        ? 'border-primary bg-primary/10 text-primary font-medium'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t(item.label)}
                  </button>
                )
              })}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={includeSecrets}
              onChange={(e) => setIncludeSecrets(e.currentTarget.checked)}
            />
            <span>{t('Include API provider keys in exported JSON (off by default)')}</span>
          </label>

          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={handleExportConfig} className="flex-1 min-w-[160px]">
              <Download className="w-4 h-4" />
              {selectedDomains.length > 0
                ? t('Export Selected ({{count}})', { count: selectedDomains.length })
                : t('Export Config')}
            </Button>
            <Button variant="secondary" onClick={handleImportConfig} className="flex-1 min-w-[160px]">
              <Upload className="w-4 h-4" />
              {t('Import Config')}
            </Button>
          </div>

          {importError && (
            <p
              role="alert"
              className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2"
            >
              {importError}
            </p>
          )}
        </SettingSection>
      </div>

      {/* Personal Sync Pack (Portable Skills + Redaction Bundle) */}
      <div id="personal-sync-pack" className="settings-card space-y-3">
        <SettingSection
          title={t('Personal Sync Pack')}
          description={t(
            'Import or export custom functions and redaction rules as a portable JSON bundle. API keys, tokens, and site activation flags are never included.',
          )}
        >
          <div className="flex flex-wrap gap-3">
            <Button
              variant="secondary"
              disabled={syncPackDisabled}
              onClick={handleImportSyncPack}
              className="flex-1 min-w-[160px]"
            >
              <Upload className="w-4 h-4" />
              {t('Import Sync Pack')}
            </Button>
            <Button
              variant="secondary"
              disabled={syncPackDisabled}
              onClick={handleExportSyncPack}
              className="flex-1 min-w-[160px]"
            >
              <Package className="w-4 h-4" />
              {t('Export Sync Pack')}
            </Button>
          </div>
          {syncPackNotice && (
            <p role="status" className="text-xs text-muted-foreground">
              {syncPackNotice}
            </p>
          )}
          {syncPackError && (
            <p
              role="alert"
              className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2"
            >
              {syncPackError}
            </p>
          )}
        </SettingSection>
      </div>

      {/* Personal Exit Endpoints (Opt-in Webhooks for Side Panel) */}
      <div id="personal-exit-endpoints" className="settings-card space-y-3">
        <SettingSection
          title={t('Personal Exit Endpoints')}
          description={t(
            'Optional opt-in webhooks for Side Panel exits. Nothing is sent automatically; payloads are posted only when you click Send.',
          )}
        >
          <form onSubmit={(e) => void handleSaveEndpoints(e)} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="outbound-webhook-url"
                className="block text-xs font-medium text-foreground"
              >
                {t('Reading Card Webhook URL')}
              </label>
              <Input
                id="outbound-webhook-url"
                type="url"
                value={outboundWebhookDraft}
                onInput={(e) => setOutboundWebhookDraft(e.currentTarget.value)}
                placeholder="https://example.com/webhooks/reading-card"
              />
              <p className="text-[11px] text-muted-foreground">
                {t('Optional http(s) endpoint for Side Panel reading cards (leave blank to disable).')}
              </p>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="source-inbox-webhook-url"
                className="block text-xs font-medium text-foreground"
              >
                {t('Source Candidate Inbox URL')}
              </label>
              <Input
                id="source-inbox-webhook-url"
                type="url"
                value={sourceInboxDraft}
                onInput={(e) => setSourceInboxDraft(e.currentTarget.value)}
                placeholder="https://example.com/webhooks/source-inbox"
              />
              <p className="text-[11px] text-muted-foreground">
                {t('Optional http(s) endpoint for Side Panel source candidates (leave blank to disable).')}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="secondary" size="sm">
                <Send className="w-3.5 h-3.5" />
                {t('Save Endpoints')}
              </Button>
              {(outboundWebhookDraft ||
                sourceInboxDraft ||
                config.outboundWebhookUrl ||
                config.sourceInboxWebhookUrl) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleClearEndpoints()}
                >
                  {t('Clear Endpoints')}
                </Button>
              )}
            </div>
          </form>
          {endpointNotice && (
            <p role="status" className="text-xs text-muted-foreground">
              {endpointNotice}
            </p>
          )}
          {endpointError && (
            <p
              role="alert"
              className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2"
            >
              {endpointError}
            </p>
          )}
        </SettingSection>
      </div>

      {/* Local Conversations Backup */}
      <div className="settings-card space-y-3">
        <SettingSection
          title={t('Local Conversations (Side Panel)')}
          description={t(
            'Back up or restore local chat sessions saved inside ChatGPTBox on this browser.',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground tabular-nums">
              {localSessionCount === null
                ? t('Reading local sessions…')
                : t('{{count}} local conversations stored', { count: localSessionCount })}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void handleExportLocalSessions()}>
                <Download className="w-3.5 h-3.5" />
                {t('Export Local Chats')}
              </Button>
              <Button variant="secondary" size="sm" onClick={handleImportLocalSessions}>
                <Upload className="w-3.5 h-3.5" />
                {t('Import Local Chats')}
              </Button>
            </div>
          </div>
          {sessionNotice && (
            <p role="status" className="text-xs text-muted-foreground">
              {sessionNotice}
            </p>
          )}
        </SettingSection>
      </div>

      {/* ChatGPT Web History Sync & Backup (Consolidated single home) */}
      <DisclosureSection
        id="chatgpt-history-library"
        title={t('ChatGPT Web History Library & Sync')}
        summary={[
          config.chatgptWebHistorySyncEnabled ? t('Sync enabled') : t('Sync off'),
          historyRateLimited.chatgpt ? t('Rate-limited (429)') : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        className={historyRateLimited.chatgpt ? 'border-amber-500/60' : undefined}
        forceOpen={expandedSection === 'chatgpt-history-library'}
        openNonce={openNonce}
      >
        <ChatgptHistoryLibraryContent config={config} updateConfig={updateConfig} />
      </DisclosureSection>

      {/* Gemini Web History Sync & Backup */}
      <DisclosureSection
        id="gemini-history-library"
        title={t('Gemini Web History Library & Sync')}
        summary={[
          config.geminiWebHistorySyncEnabled ? t('Sync enabled') : t('Sync off'),
          historyRateLimited.gemini ? t('Rate-limited (429)') : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        className={historyRateLimited.gemini ? 'border-amber-500/60' : undefined}
        forceOpen={expandedSection === 'gemini-history-library'}
        openNonce={openNonce}
      >
        <GeminiHistoryLibraryContent config={config} updateConfig={updateConfig} />
      </DisclosureSection>

      {/* Developer Diagnostics (Debug Viewer + Protocol Probe) */}
      <DisclosureSection
        id="developer-diagnostics"
        title={t('Developer Diagnostics & Protocol Checks')}
        summary={`${
          config.debugChatgptWebRequests ? t('Debug logging on') : t('Debug logging off')
        } · ${config.protocolProbeEnabled !== false ? t('Auto-scan on') : t('Auto-scan off')}`}
        forceOpen={expandedSection === 'developer-diagnostics'}
        openNonce={openNonce}
      >
        <DebugViewerSection config={config} updateConfig={updateConfig} />
        <Divider />
        <ProtocolProbeSection config={config} updateConfig={updateConfig} />
      </DisclosureSection>

      {/* Safe Reset */}
      <div className="settings-card space-y-3">
        <SettingSection title={t('Reset Settings')}>
          {confirmingReset ? (
            <div
              role="alert"
              className="rounded-xl border p-3.5 space-y-3"
              style={{
                background: 'var(--status-danger-bg)',
                borderColor: 'var(--status-danger-border)',
              }}
            >
              <p className="text-xs font-medium" style={{ color: 'var(--status-danger)' }}>
                {t('Reset preferences to defaults?')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'Preferences, custom API providers & keys, functions, and redaction rules will reset. Your web login sessions, gateway tokens, and local chat history stay intact.',
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" size="sm" onClick={() => void handleSafeReset()}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t('Confirm')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirmingReset(false)}>
                  {t('Cancel')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
                <p className="text-xs text-muted-foreground">
                  {t(
                    'Restores preferences and API providers to defaults while preserving web login sessions, gateway tokens, and local chat history.',
                  )}
                </p>
              </div>
              <Button variant="destructive" size="sm" onClick={() => setConfirmingReset(true)}>
                <RotateCcw className="w-3.5 h-3.5" />
                {t('Reset to Defaults')}
              </Button>
            </div>
          )}
          {resetNotice && (
            <p
              role="alert"
              className="text-xs rounded-lg border px-3 py-2"
              style={{
                color: 'var(--status-warn, #9a4a00)',
                backgroundColor: 'var(--status-warn-bg, #fff4d6)',
                borderColor: 'var(--status-warn-border, #e5b75a)',
              }}
            >
              {resetNotice}
            </p>
          )}
        </SettingSection>
      </div>
    </div>
  )
}

DataDiagnosticsPage.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  configReadState: PropTypes.string,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
