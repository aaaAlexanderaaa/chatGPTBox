import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Search } from 'lucide-react'
import { SettingSection, Divider } from './SettingComponents.jsx'
import { ChatgptWebSettingsSection } from './ChatgptWebSettingsSection.jsx'
import { CHATGPT_WEB_DEFAULT_MODEL_SLUG } from '../../config/limits.mjs'
import { EngineMethod } from '../../engines/contract.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  CHATGPT_WEB_HEALTH_TELEMETRY_KEY,
  clearChatgptWebHealthTelemetry,
  isChatgptWebHealthStale,
  readChatgptWebHealthTelemetry,
} from '../../services/clients/chatgpt-web/degradation-telemetry.mjs'

function formatObservedTime(observedAt, locale) {
  const ts = Number(observedAt)
  if (!Number.isFinite(ts) || ts <= 0) return ''
  try {
    return new Date(ts).toLocaleTimeString(locale || undefined, {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return new Date(ts).toISOString().slice(11, 16)
  }
}

export function ChatgptWebTab({
  config,
  updateConfig,
  onOpenData,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t, i18n } = useTranslation()
  const catalog = Array.isArray(config.chatgptWebAccountModels)
    ? config.chatgptWebAccountModels.filter(Boolean)
    : []
  const enabled = Array.isArray(config.chatgptWebEnabledModels)
    ? config.chatgptWebEnabledModels.filter(Boolean)
    : []
  const [refreshError, setRefreshError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [modelFilter, setModelFilter] = useState('')
  const [onlyEnabled, setOnlyEnabled] = useState(false)
  const [healthTelemetry, setHealthTelemetry] = useState(null)
  const signedIn = Boolean(config.accessToken)

  useEffect(() => {
    let active = true
    void readChatgptWebHealthTelemetry().then((telemetry) => {
      if (active) setHealthTelemetry(telemetry)
    })
    const storageChanges = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
    const onStorageChanged = (changes, area) => {
      if (area && area !== 'local') return
      if (!changes || !Object.hasOwn(changes, CHATGPT_WEB_HEALTH_TELEMETRY_KEY)) return
      const next = changes[CHATGPT_WEB_HEALTH_TELEMETRY_KEY]?.newValue
      setHealthTelemetry(next && typeof next === 'object' ? next : null)
    }
    storageChanges?.addListener?.(onStorageChanged)
    return () => {
      active = false
      storageChanges?.removeListener?.(onStorageChanged)
    }
  }, [])

  const activeHealthAlert = useMemo(() => {
    if (!healthTelemetry || isChatgptWebHealthStale(healthTelemetry)) return null
    const hasPowWarning =
      healthTelemetry.powSeverity === 'severe' || healthTelemetry.powSeverity === 'elevated'
    if (!healthTelemetry.modelMismatch && !hasPowWarning) return null
    return healthTelemetry
  }, [healthTelemetry])

  const toggleModel = (slug, on) => {
    const next = on ? [...new Set([...enabled, slug])] : enabled.filter((item) => item !== slug)
    updateConfig({ chatgptWebEnabledModels: next })
  }

  const refreshCatalog = async () => {
    setRefreshing(true)
    setRefreshError('')
    try {
      const reply = await Browser.runtime.sendMessage({
        type: RuntimeMessage.EngineRequest,
        data: {
          method: EngineMethod.Models,
          payload: { engineId: 'chatgptweb', query: { refresh: true } },
        },
      })
      if (!reply?.ok) {
        throw new Error(
          reply?.error?.message ||
            t('Could not fetch ChatGPT Web models. Type a model id if needed.'),
        )
      }
      const models = (reply.value?.items || []).map((item) => item?.id).filter(Boolean)
      if (models.length === 0) {
        throw new Error(t('Could not fetch ChatGPT Web models. Type a model id if needed.'))
      }
      updateConfig({
        chatgptWebAccountModels: models,
        chatgptWebEnabledModels: enabled.filter((slug) => models.includes(slug)),
      })
    } catch (error) {
      setRefreshError(
        error?.message || t('Could not fetch ChatGPT Web models. Type a model id if needed.'),
      )
    } finally {
      setRefreshing(false)
    }
  }

  const modelSlugs = catalog.length > 0 ? catalog : [CHATGPT_WEB_DEFAULT_MODEL_SLUG]
  const visibleSlugs = useMemo(() => {
    const q = modelFilter.trim().toLowerCase()
    return modelSlugs.filter((slug) => {
      if (onlyEnabled && !enabled.includes(slug)) return false
      if (!q) return true
      return slug.toLowerCase().includes(q)
    })
  }, [modelSlugs, modelFilter, onlyEnabled, enabled])

  return (
    <div className="space-y-4">
      <SettingSection
        title={t('Account and login')}
        description={t('ChatGPT Web uses your chatgpt.com session')}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {signedIn ? t('Signed in to ChatGPT Web') : t('Not signed in')}
            </p>
            <p className="text-xs text-muted-foreground">
              {catalog.length > 0
                ? t('Account catalog: {{count}} models', { count: catalog.length })
                : t('Account catalog unknown until you refresh after signing in')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!signedIn && (
              <button
                type="button"
                className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-secondary"
                onClick={() => void Browser.tabs.create({ url: 'https://chatgpt.com/' })}
              >
                {t('Open chatgpt.com to sign in')}
              </button>
            )}
            <button
              type="button"
              className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-secondary disabled:opacity-50"
              onClick={() => void refreshCatalog()}
              disabled={refreshing}
            >
              {refreshing ? t('Fetching…') : t('Refresh models')}
            </button>
          </div>
        </div>
        {activeHealthAlert && (
          <div
            role="status"
            data-chatgpt-web-health-alert="true"
            className="flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
            style={{
              color: 'var(--status-warn, #9a4a00)',
              backgroundColor: 'var(--status-warn-bg, #fff4d6)',
              borderColor: 'var(--status-warn-border, #e5b75a)',
            }}
          >
            <div className="space-y-0.5 min-w-0">
              {activeHealthAlert.modelMismatch && (
                <p className="font-medium">
                  {t('Silent model downgrade detected')}:{' '}
                  <span className="font-mono">{activeHealthAlert.requestedModel || 'unknown'}</span>{' '}
                  → <span className="font-mono">{activeHealthAlert.actualModel || 'unknown'}</span>
                </p>
              )}
              {(activeHealthAlert.powSeverity === 'severe' ||
                activeHealthAlert.powSeverity === 'elevated') && (
                <p className={activeHealthAlert.modelMismatch ? 'opacity-90' : 'font-medium'}>
                  {t('High Sentinel PoW friction')} (
                  {activeHealthAlert.powSeverity === 'severe' ? t('Severe') : t('Elevated')}
                  {activeHealthAlert.powDifficulty ? `, ${activeHealthAlert.powDifficulty}` : ''})
                </p>
              )}
              <p className="text-[11px] opacity-85">
                {formatObservedTime(activeHealthAlert.observedAt, i18n?.language)
                  ? `${formatObservedTime(activeHealthAlert.observedAt, i18n?.language)} · `
                  : ''}
                {t('Refresh chatgpt.com or switch models if quality drops.')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setHealthTelemetry(null)
                void clearChatgptWebHealthTelemetry()
              }}
              className="text-xs px-2 py-0.5 rounded border border-current/30 hover:bg-black/5 shrink-0"
            >
              {t('Dismiss')}
            </button>
          </div>
        )}
        {refreshError ? <p className="text-xs text-destructive">{refreshError}</p> : null}
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('Models')}
        description={t('Enabled models appear in pickers as chatgptweb/<slug>')}
      >
        {(modelSlugs.length > 8 || Boolean(modelFilter) || onlyEnabled) && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={modelFilter}
                onInput={(e) => setModelFilter(e.currentTarget.value)}
                placeholder={t('Filter models…')}
                aria-label={t('Filter models…')}
                className="w-full h-8 pl-8 pr-3 text-xs bg-input border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
              />
            </div>
            <button
              type="button"
              aria-pressed={onlyEnabled}
              onClick={() => setOnlyEnabled((v) => !v)}
              className={`px-2.5 h-8 rounded-lg text-xs border transition-colors shrink-0 ${
                onlyEnabled
                  ? 'border-primary bg-primary/10 text-primary font-medium'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('Enabled only')}
            </button>
          </div>
        )}
        {visibleSlugs.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
            <span>{t('No matching models')}</span>
            <button
              type="button"
              onClick={() => {
                setModelFilter('')
                setOnlyEnabled(false)
              }}
              className="text-primary hover:underline"
            >
              {t('Clear filter')}
            </button>
          </div>
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-1">
            {visibleSlugs.map((slug) => (
              <li key={slug}>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled.includes(slug)}
                    onChange={(event) => toggleModel(slug, event.target.checked)}
                  />
                  <span className="font-mono text-xs truncate">chatgptweb/{slug}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </SettingSection>

      <Divider />

      <ChatgptWebSettingsSection
        config={config}
        updateConfig={updateConfig}
        expandedSection={expandedSection}
        openNonce={openNonce}
      />

      {onOpenData && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/35 px-3.5 py-2.5 text-xs">
          <span className="text-muted-foreground">
            {t(
              'History sync, local history backups, protocol checks, and request logs live in Data, History & Diagnostics.',
            )}
          </span>
          <button
            type="button"
            onClick={onOpenData}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0"
          >
            <span>{t('Open Data, History & Diagnostics')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

ChatgptWebTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onOpenData: PropTypes.func,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
