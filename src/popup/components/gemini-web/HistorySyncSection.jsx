import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import { SettingRow, ToggleSwitch } from '../SettingComponents.jsx'
import { parseIntWithClamp } from '../../../utils/index.mjs'
import {
  DEFAULT_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  DEFAULT_GEMINI_WEB_HISTORY_SYNC_RPM,
  MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MAX_GEMINI_WEB_HISTORY_SYNC_RPM,
  MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MIN_GEMINI_WEB_HISTORY_SYNC_RPM,
} from '../../../config/limits.mjs'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

function formatHistoryTimestamp(value, t) {
  if (typeof value === 'string' && value.trim()) return value
  return t('Never')
}

export function HistorySyncSection({
  config,
  updateConfig,
  historySyncMeta,
  historyLibraryStats,
  onMetaChanged,
}) {
  const { t } = useTranslation()
  const [historySyncBusy, setHistorySyncBusy] = useState(false)
  const [historySyncError, setHistorySyncError] = useState('')

  const geminiEnabled = config.geminiWebEnabled === true
  const rpmValue = parseIntWithClamp(
    config.geminiWebHistorySyncRpm,
    DEFAULT_GEMINI_WEB_HISTORY_SYNC_RPM,
    MIN_GEMINI_WEB_HISTORY_SYNC_RPM,
    MAX_GEMINI_WEB_HISTORY_SYNC_RPM,
  )
  const intervalHoursValue = parseIntWithClamp(
    config.geminiWebHistorySyncIntervalHours,
    DEFAULT_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  )

  const requestStats = historySyncMeta?.requestStats || {}
  const recentRequests = Array.isArray(requestStats.recent) ? requestStats.recent : []
  const cutoffMinute = Date.now() - 60_000
  const requestsLastMinute = recentRequests.filter(
    (entry) => Date.parse(entry?.at || '') >= cutoffMinute,
  ).length
  const requestsLastDay = Object.values(requestStats.hourly || {}).reduce(
    (total, count) => total + (Number(count) || 0),
    0,
  )
  const isRateLimited = historySyncMeta?.safetyLock?.reason === 'rate_limited'
  const syncStatus = historySyncMeta?.syncState?.status || 'idle'
  const isSyncActive = syncStatus === 'running' || syncStatus === 'pause_requested'

  const runHistorySync = useCallback(
    async (resume = false) => {
      setHistorySyncBusy(true)
      setHistorySyncError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.GeminiWebSyncConversations,
          data: {
            mode: 'full',
            automatic: false,
            reason: resume ? 'manual_resume' : 'manual_full_sync',
            resume,
          },
        })
      } catch (error) {
        setHistorySyncError(error?.message || String(error))
      } finally {
        setHistorySyncBusy(false)
        void onMetaChanged()
      }
    },
    [onMetaChanged],
  )

  const stopHistorySync = useCallback(async () => {
    setHistorySyncError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.GeminiWebStopConversationSync })
    } catch (error) {
      setHistorySyncError(error?.message || String(error))
    }
  }, [])

  const unlockHistorySync = useCallback(async () => {
    setHistorySyncError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.GeminiWebUnlockConversationSync })
      void onMetaChanged()
    } catch (error) {
      setHistorySyncError(error?.message || String(error))
    }
  }, [onMetaChanged])

  return (
    <>
      {!geminiEnabled && (
        <div
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            color: 'var(--status-warn, #9a4a00)',
            backgroundColor: 'var(--status-warn-bg, #fff4d6)',
            borderColor: 'var(--status-warn-border, #e5b75a)',
          }}
        >
          {t('Gemini Web is disabled. Enable it in Settings → Engines & API.')}
        </div>
      )}

      <SettingRow
        label={t('Enable Gemini history synchronization')}
        hint={t(
          'Disabled by default. Reuses the single Gemini read tab without competing with active chats.',
        )}
        htmlFor="gemini-history-sync-enabled"
      >
        <ToggleSwitch
          id="gemini-history-sync-enabled"
          aria-label={t('Enable Gemini history synchronization')}
          checked={config.geminiWebHistorySyncEnabled === true}
          onChange={(value) => updateConfig({ geminiWebHistorySyncEnabled: value })}
        />
      </SettingRow>

      {historyLibraryStats && (
        <div className="rounded-lg border border-border bg-secondary/30 p-3 text-xs space-y-1 text-muted-foreground">
          <div className="font-medium text-foreground">{t('Library')}</div>
          <div>
            {t('{{conversationCount}} conversations ({{pinnedCount}} pinned)', {
              conversationCount: historyLibraryStats.conversationCount || 0,
              pinnedCount: historyLibraryStats.pinnedCount || 0,
            })}
          </div>
          <div>
            {t(
              'Bodies: {{snapshotCount}} cached ({{completeSnapshotCount}} complete, {{partialSnapshotCount}} partial), {{missingBodyCount}} missing',
              {
                snapshotCount: historyLibraryStats.snapshotCount || 0,
                completeSnapshotCount: historyLibraryStats.completeSnapshotCount || 0,
                partialSnapshotCount: historyLibraryStats.partialSnapshotCount || 0,
                missingBodyCount: historyLibraryStats.missingBodyCount || 0,
              },
            )}
          </div>
          <div>
            {t('Last list sync')}: {formatHistoryTimestamp(historySyncMeta?.lastSyncAt, t)}
          </div>
          <div>
            {t('Last incremental sync')}:{' '}
            {formatHistoryTimestamp(historySyncMeta?.lastIncrementalSyncAt, t)}
          </div>
        </div>
      )}

      {isRateLimited && (
        <div
          role="alert"
          data-gemini-history-rate-limited="true"
          className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-xs space-y-2 text-amber-800 dark:text-amber-200"
        >
          <div className="font-medium">
            {t(
              'Gemini history synchronization was paused after HTTP 429. Normal Gemini chats still work; unlock manually after reviewing settings.',
            )}
          </div>
          {historySyncMeta?.lastSyncError && (
            <div className="text-destructive">{t(historySyncMeta.lastSyncError)}</div>
          )}
          {historySyncError && <div className="text-destructive">{t(historySyncError)}</div>}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground"
              onClick={unlockHistorySync}
            >
              {t('Unlock after reviewing settings')}
            </button>
          </div>
        </div>
      )}

      {config.geminiWebHistorySyncEnabled === true && (
        <>
          <SettingRow
            label={t('Automatic history synchronization')}
            hint={t('Automatic synchronization incrementally updates recent Gemini conversations.')}
            htmlFor="gemini-history-auto-sync-mode"
          >
            <select
              id="gemini-history-auto-sync-mode"
              value={config.geminiWebHistoryAutoSyncMode || 'off'}
              onChange={(event) =>
                updateConfig({ geminiWebHistoryAutoSyncMode: event.target.value })
              }
              className={TEXT_INPUT_CLASS}
            >
              <option value="off">{t('Off')}</option>
              <option value="adaptive">{t('Adaptive (6–24 hours)')}</option>
              <option value="fixed">{t('Fixed interval')}</option>
            </select>
          </SettingRow>

          {config.geminiWebHistoryAutoSyncMode === 'fixed' && (
            <SettingRow
              label={t('Automatic sync interval (hours)')}
              hint={t('Interval between automatic incremental list updates (1–168 hours).')}
              htmlFor="gemini-history-sync-interval-hours"
            >
              <input
                id="gemini-history-sync-interval-hours"
                type="number"
                min={MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS}
                max={MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS}
                step={1}
                value={intervalHoursValue}
                onChange={(event) => {
                  const value = parseIntWithClamp(
                    event.target.value,
                    intervalHoursValue,
                    MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
                    MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
                  )
                  updateConfig({ geminiWebHistorySyncIntervalHours: value })
                }}
                className={NUMBER_INPUT_CLASS}
              />
            </SettingRow>
          )}

          <SettingRow
            label={t('Automatic and bulk history RPM')}
            hint={t('Limits background and bulk Gemini history requests (1–20 RPM), not normal chats.')}
            htmlFor="gemini-history-sync-rpm"
          >
            <input
              id="gemini-history-sync-rpm"
              type="number"
              min={MIN_GEMINI_WEB_HISTORY_SYNC_RPM}
              max={MAX_GEMINI_WEB_HISTORY_SYNC_RPM}
              step={1}
              value={rpmValue}
              onChange={(event) => {
                const value = parseIntWithClamp(
                  event.target.value,
                  rpmValue,
                  MIN_GEMINI_WEB_HISTORY_SYNC_RPM,
                  MAX_GEMINI_WEB_HISTORY_SYNC_RPM,
                )
                updateConfig({ geminiWebHistorySyncRpm: value })
              }}
              className={NUMBER_INPUT_CLASS}
            />
          </SettingRow>

          <SettingRow
            label={t('Synchronize only while idle')}
            hint={t('Defers automatic Gemini history requests while a Gemini chat is active.')}
            htmlFor="gemini-history-sync-idle-only"
          >
            <ToggleSwitch
              id="gemini-history-sync-idle-only"
              aria-label={t('Synchronize only while idle')}
              checked={config.geminiWebHistorySyncOnlyWhenIdle !== false}
              onChange={(value) => updateConfig({ geminiWebHistorySyncOnlyWhenIdle: value })}
            />
          </SettingRow>

          <div
            data-gemini-history-sync-status={syncStatus}
            className="rounded-lg border border-border bg-secondary/30 p-3 text-xs space-y-2 text-muted-foreground"
          >
            <div>
              {t('Status')}: {t(syncStatus)}
            </div>
            <div>
              {t('Progress')}: {historySyncMeta?.syncState?.itemsFetched || 0} {t('conversations')},{' '}
              {historySyncMeta?.syncState?.pagesCompleted || 0} {t('pages')}
            </div>
            <div>
              {t('Requests')}: {requestStats.total || 0} {t('total')}, {requestStats.list || 0}{' '}
              {t('list')}, {requestStats.detail || 0} {t('detail')}, {requestStats.rateLimited || 0}{' '}
              HTTP 429
            </div>
            <div>
              {t('last minute')}: {requestsLastMinute} / {rpmValue}; {t('last 24 hours')}:{' '}
              {requestsLastDay}
            </div>
            {!isRateLimited && historySyncMeta?.lastSyncError && (
              <div role="alert" className="text-destructive">
                {t(historySyncMeta.lastSyncError)}
              </div>
            )}
            {!isRateLimited && historySyncError && (
              <div role="alert" className="text-destructive">
                {t(historySyncError)}
              </div>
            )}
            {!isRateLimited && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={!geminiEnabled || historySyncBusy || isSyncActive}
                  className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50"
                  onClick={() => void runHistorySync(false)}
                >
                  {t('Start full list sync')}
                </button>
                {['paused', 'failed'].includes(syncStatus) && (
                  <button
                    type="button"
                    disabled={!geminiEnabled || historySyncBusy || isSyncActive}
                    className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
                    onClick={() => void runHistorySync(true)}
                  >
                    {t('Resume')}
                  </button>
                )}
                {isSyncActive && (
                  <button
                    type="button"
                    disabled={syncStatus === 'pause_requested'}
                    className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
                    onClick={() => void stopHistorySync()}
                  >
                    {syncStatus === 'pause_requested' ? t('pause_requested') : t('Stop')}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}

HistorySyncSection.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  historySyncMeta: PropTypes.object.isRequired,
  historyLibraryStats: PropTypes.object,
  onMetaChanged: PropTypes.func.isRequired,
}
