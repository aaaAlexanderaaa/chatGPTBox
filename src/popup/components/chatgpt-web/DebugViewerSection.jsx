import PropTypes from 'prop-types'
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { SettingSection, ToggleRow } from '../SettingComponents.jsx'
import { CHATGPT_WEB_DEBUG_LOG_KEY } from '../../../config/limits.mjs'

export function DebugViewerSection({ config, updateConfig }) {
  const { t } = useTranslation()
  const [webDebugLogs, setWebDebugLogs] = useState([])
  const [webDebugLoading, setWebDebugLoading] = useState(false)
  const [webDebugError, setWebDebugError] = useState('')
  const [selectedWebDebugIndex, setSelectedWebDebugIndex] = useState(-1)

  const loadWebDebugLogs = useCallback(async () => {
    setWebDebugLoading(true)
    setWebDebugError('')
    try {
      const data = await Browser.storage.local.get({ [CHATGPT_WEB_DEBUG_LOG_KEY]: [] })
      const logs = Array.isArray(data[CHATGPT_WEB_DEBUG_LOG_KEY])
        ? data[CHATGPT_WEB_DEBUG_LOG_KEY]
        : []
      setWebDebugLogs(logs)
    } catch (error) {
      setWebDebugError(error?.message || String(error))
    } finally {
      setWebDebugLoading(false)
    }
  }, [])

  const clearWebDebugLogs = useCallback(async () => {
    setWebDebugError('')
    try {
      await Browser.storage.local.set({ [CHATGPT_WEB_DEBUG_LOG_KEY]: [] })
      setWebDebugLogs([])
      setSelectedWebDebugIndex(-1)
    } catch (error) {
      setWebDebugError(error?.message || String(error))
    }
  }, [])

  const exportWebDebugLogs = useCallback(() => {
    try {
      const blob = new Blob(
        [
          JSON.stringify(
            {
              exportedAt: new Date().toISOString(),
              entries: webDebugLogs,
            },
            null,
            2,
          ),
        ],
        { type: 'application/json;charset=utf-8' },
      )
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `chatgpt-web-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      document.body.append(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (error) {
      setWebDebugError(error?.message || String(error))
    }
  }, [webDebugLogs])

  useEffect(() => {
    void loadWebDebugLogs()
  }, [loadWebDebugLogs])

  useEffect(() => {
    if (config.debugChatgptWebRequests !== true) return
    const timer = setInterval(() => {
      void loadWebDebugLogs()
    }, 1500)
    return () => clearInterval(timer)
  }, [config.debugChatgptWebRequests, loadWebDebugLogs])

  useEffect(() => {
    if (webDebugLogs.length === 0) {
      if (selectedWebDebugIndex !== -1) setSelectedWebDebugIndex(-1)
      return
    }
    if (selectedWebDebugIndex < 0 || selectedWebDebugIndex >= webDebugLogs.length) {
      setSelectedWebDebugIndex(webDebugLogs.length - 1)
    }
  }, [webDebugLogs, selectedWebDebugIndex])

  const selectedWebDebugEntry = useMemo(() => {
    if (selectedWebDebugIndex < 0 || selectedWebDebugIndex >= webDebugLogs.length) return null
    return webDebugLogs[selectedWebDebugIndex]
  }, [webDebugLogs, selectedWebDebugIndex])

  const orderedWebDebugIndexes = useMemo(
    () => webDebugLogs.map((_, index) => index).sort((a, b) => b - a),
    [webDebugLogs],
  )

  return (
    <SettingSection title={t('ChatGPT Web Debug Viewer')}>
      <ToggleRow
        label={t('Debug ChatGPT Web Requests')}
        checked={config.debugChatgptWebRequests === true}
        onChange={(value) => updateConfig({ debugChatgptWebRequests: value })}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void loadWebDebugLogs()}
          className="px-3 py-1.5 text-xs font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors"
        >
          {t('Refresh Logs')}
        </button>
        <button
          type="button"
          onClick={() => void clearWebDebugLogs()}
          className="px-3 py-1.5 text-xs font-medium text-destructive bg-destructive/10 rounded-lg hover:bg-destructive/20 transition-colors"
        >
          {t('Clear Logs')}
        </button>
        <button
          type="button"
          onClick={() => exportWebDebugLogs()}
          className="px-3 py-1.5 text-xs font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors"
          disabled={webDebugLogs.length === 0}
        >
          {t('Export Logs')}
        </button>
        <span className="text-xs text-muted-foreground">
          {webDebugLoading ? t('Loading...') : `${webDebugLogs.length} ${t('entries')}`}
        </span>
      </div>

      {webDebugError && <div className="text-xs text-destructive">{webDebugError}</div>}

      {(config.debugChatgptWebRequests === true || webDebugLogs.length > 0) && (
        <div className="space-y-2">
          <div className="max-h-40 overflow-auto border border-border rounded-lg bg-card">
            {orderedWebDebugIndexes.length === 0 && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                {t('No debug logs yet')}
              </div>
            )}
            {orderedWebDebugIndexes.map((entryIndex) => {
              const entry = webDebugLogs[entryIndex]
              const selected = entryIndex === selectedWebDebugIndex
              const stage = entry?.stage || 'unknown'
              const at = typeof entry?.at === 'string' ? entry.at : ''
              return (
                <button
                  key={`${entryIndex}-${at}`}
                  type="button"
                  onClick={() => setSelectedWebDebugIndex(entryIndex)}
                  className={`w-full px-3 py-2 text-left text-xs border-b border-border/50 last:border-b-0 ${
                    selected
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/50'
                  }`}
                >
                  <div className="font-medium">{stage}</div>
                  <div className="truncate">{at}</div>
                </button>
              )
            })}
          </div>

          <textarea
            readOnly
            rows={10}
            aria-label={t('ChatGPT Web Debug Viewer')}
            value={selectedWebDebugEntry ? JSON.stringify(selectedWebDebugEntry, null, 2) : ''}
            placeholder={t('Select a debug entry to inspect request/response details')}
            className="w-full px-3 py-2 text-xs font-mono bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground"
          />
        </div>
      )}
    </SettingSection>
  )
}

DebugViewerSection.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
