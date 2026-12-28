import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { ChevronRight } from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { CHATGPT_WEB_HEALTH_TELEMETRY_KEY } from '../../services/clients/chatgpt-web/degradation-telemetry.mjs'
import { computePopupHealthLights } from '../health-lights.mjs'

const GEMINI_WEB_RUNTIME_KEY = 'geminiWebRuntimeV1'
const CHATGPT_WEB_CONVERSATION_META_KEY = 'chatgptWebConversationMeta'
const GEMINI_WEB_CONVERSATION_META_KEY = 'geminiWebConversationMeta'

function translateWithVars(t, key, vars) {
  const translated = t(key, vars)
  if (typeof translated !== 'string') return ''
  return translated.replace(/\{\{(\w+)\}\}/g, (match, name) =>
    Object.hasOwn(vars, name) && vars[name] !== undefined ? String(vars[name]) : match,
  )
}

function formatDegradationDetail(light, t) {
  const info = light?.degradationInfo
  if (info?.kind === 'history_sync_rate_limited') {
    return translateWithVars(
      t,
      '{{engine}} history sync paused after HTTP 429 (normal chat still works)',
      {
        engine: info.engine ? t(info.engine) : t('History sync'),
      },
    )
  }
  if (info?.kind === 'model_mismatch') {
    return translateWithVars(t, 'Requested {{requested}}, got {{actual}}', {
      requested: info.requestedModel || 'model',
      actual: info.actualModel || 'unknown',
    })
  }
  if (info?.kind === 'pow_friction') {
    const severityLabel = info.powSeverity === 'severe' ? t('Severe') : t('Elevated')
    if (info.powDifficulty) {
      return translateWithVars(t, 'Sentinel PoW difficulty {{difficulty}} ({{severity}})', {
        difficulty: info.powDifficulty,
        severity: severityLabel,
      })
    }
    return `${t('High Sentinel PoW friction')} (${severityLabel})`
  }
  return light?.degradationDetail || ''
}

function dotStyleForStatus(status) {
  if (status === 'ok') return { backgroundColor: 'var(--status-ok, #18794e)' }
  if (status === 'warn') return { backgroundColor: 'var(--status-warn, #9a4a00)' }
  if (status === 'danger') return { backgroundColor: 'var(--status-danger, #ce2c31)' }
  return { backgroundColor: 'var(--muted-foreground, #5b6470)', opacity: 0.45 }
}

function pillStyleForStatus(status) {
  if (status === 'warn') {
    return {
      color: 'var(--status-warn, #9a4a00)',
      backgroundColor: 'var(--status-warn-bg, #fff4d6)',
      borderColor: 'var(--status-warn-border, #e5b75a)',
    }
  }
  if (status === 'danger') {
    return {
      color: 'var(--status-danger, #ce2c31)',
      backgroundColor: 'var(--status-danger-bg, #feeaec)',
      borderColor: 'var(--status-danger-border, #f3aeb4)',
    }
  }
  return undefined
}

export function HealthLightsStrip({
  config,
  host = '',
  isRedactionSite = false,
  onOpenSettings,
}) {
  const { t } = useTranslation()
  const [bridgeTabOpen, setBridgeTabOpen] = useState(false)
  const [chatgptHistorySyncRateLimited, setChatgptHistorySyncRateLimited] = useState(false)
  const [geminiRuntimePaused, setGeminiRuntimePaused] = useState(false)
  const [geminiHistorySyncRateLimited, setGeminiHistorySyncRateLimited] = useState(false)
  const [chatgptWebHealth, setChatgptWebHealth] = useState(null)

  useEffect(() => {
    let active = true
    if (config?.apiServerEnabled === true && typeof Browser.tabs?.query === 'function') {
      const bridgePattern = Browser.runtime?.getURL?.('ApiServer.html*') || '*ApiServer.html*'
      void Browser.tabs
        .query({ url: [bridgePattern] })
        .then((tabs) => {
          if (!active) return
          const found =
            Array.isArray(tabs) &&
            tabs.some((tab) => String(tab?.url || '').includes('ApiServer.html'))
          setBridgeTabOpen(found)
        })
        .catch(() => {
          if (active) setBridgeTabOpen(false)
        })
    } else {
      setBridgeTabOpen(false)
    }
    return () => {
      active = false
    }
  }, [config?.apiServerEnabled])

  useEffect(() => {
    let active = true
    if (config?.geminiWebEnabled === true && typeof Browser.storage?.local?.get === 'function') {
      void Browser.storage.local
        .get([GEMINI_WEB_RUNTIME_KEY, GEMINI_WEB_CONVERSATION_META_KEY])
        .then((raw) => {
          if (!active) return
          const geminiMeta = raw?.[GEMINI_WEB_CONVERSATION_META_KEY]
          setGeminiRuntimePaused(Boolean(raw?.[GEMINI_WEB_RUNTIME_KEY]?.accountPause))
          setGeminiHistorySyncRateLimited(geminiMeta?.safetyLock?.reason === 'rate_limited')
        })
        .catch(() => {
          if (active) {
            setGeminiRuntimePaused(false)
            setGeminiHistorySyncRateLimited(false)
          }
        })
    } else {
      setGeminiRuntimePaused(false)
      setGeminiHistorySyncRateLimited(false)
    }
    return () => {
      active = false
    }
  }, [config?.geminiWebEnabled])

  useEffect(() => {
    let active = true
    if (config?.chatgptWebEnabled !== false && typeof Browser.storage?.local?.get === 'function') {
      void Browser.storage.local
        .get([CHATGPT_WEB_HEALTH_TELEMETRY_KEY, CHATGPT_WEB_CONVERSATION_META_KEY])
        .then((raw) => {
          if (!active) return
          const value = raw?.[CHATGPT_WEB_HEALTH_TELEMETRY_KEY]
          const meta = raw?.[CHATGPT_WEB_CONVERSATION_META_KEY]
          setChatgptWebHealth(value && typeof value === 'object' ? value : null)
          setChatgptHistorySyncRateLimited(meta?.safetyLock?.reason === 'rate_limited')
        })
        .catch(() => {
          if (active) {
            setChatgptWebHealth(null)
            setChatgptHistorySyncRateLimited(false)
          }
        })
    } else {
      setChatgptWebHealth(null)
      setChatgptHistorySyncRateLimited(false)
    }
    return () => {
      active = false
    }
  }, [config?.chatgptWebEnabled])

  const lights = useMemo(
    () =>
      computePopupHealthLights({
        config,
        bridgeTabOpen,
        chatgptHistorySyncRateLimited,
        geminiRuntimePaused,
        geminiHistorySyncRateLimited,
        chatgptWebHealth,
        isRedactionSite,
        host,
      }),
    [
      config,
      bridgeTabOpen,
      chatgptHistorySyncRateLimited,
      geminiRuntimePaused,
      geminiHistorySyncRateLimited,
      chatgptWebHealth,
      isRedactionSite,
      host,
    ],
  )

  const handleLightClick = (light) => {
    if (light.action === 'open-bridge') {
      void Browser.runtime
        .sendMessage({ type: RuntimeMessage.OpenApiServer, data: {} })
        .catch(() =>
          Browser.tabs
            ?.create?.({ url: Browser.runtime.getURL('ApiServer.html') })
            .catch(() => {}),
        )
      return
    }
    if (light.targetSection) {
      onOpenSettings?.(light.targetPage, light.targetSection)
    } else {
      onOpenSettings?.(light.targetPage)
    }
  }

  return (
    <div
      className="rounded-xl border border-border bg-card divide-y divide-border/60 overflow-hidden"
      role="region"
      aria-label={t('System health')}
    >
      {lights.map((light) => {
        const isAlert = light.status === 'warn' || light.status === 'danger'
        const badgeLabel = isAlert
          ? t(light.badge)
          : light.id === 'engines'
          ? light.badge
          : t(light.badge)
        const degradationText = formatDegradationDetail(light, t)
        const baseTooltip =
          light.id === 'engines' && (light.fastSelection || light.deepSelection)
            ? `${t('Fast')}: ${light.fastSelection || '—'} · ${t('Deep')}: ${
                light.deepSelection || '—'
              }`
            : badgeLabel
        const tooltip = degradationText ? `${baseTooltip} — ${degradationText}` : baseTooltip
        const ariaLabel = degradationText
          ? `${t(light.title)}: ${badgeLabel}. ${degradationText}`
          : `${t(light.title)}: ${badgeLabel}`
        return (
          <button
            key={light.id}
            type="button"
            data-health-light={light.id}
            data-health-status={light.status}
            title={tooltip}
            aria-label={ariaLabel}
            onClick={() => handleLightClick(light)}
            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-secondary/60 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={dotStyleForStatus(light.status)}
                aria-hidden="true"
              />
              <span className="text-xs font-medium text-foreground truncate">{t(light.title)}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 min-w-0 max-w-[60%]">
              {isAlert ? (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium truncate"
                  style={pillStyleForStatus(light.status)}
                >
                  {badgeLabel}
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground truncate">{badgeLabel}</span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/70 shrink-0" />
            </span>
          </button>
        )
      })}
    </div>
  )
}

HealthLightsStrip.propTypes = {
  config: PropTypes.object,
  host: PropTypes.string,
  isRedactionSite: PropTypes.bool,
  onOpenSettings: PropTypes.func,
}
