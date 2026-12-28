import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import { SettingRow, ToggleSwitch } from '../SettingComponents.jsx'
import { parseIntWithClamp } from '../../../utils/index.mjs'
import {
  DEFAULT_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM,
  MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MAX_CHATGPT_WEB_HISTORY_SYNC_RPM,
  MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MIN_CHATGPT_WEB_HISTORY_SYNC_RPM,
} from '../../../config/limits.mjs'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

function formatHistoryLibraryTimestamp(value, t) {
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

  const chatgptWebHistorySyncRpmValue = parseIntWithClamp(
    config.chatgptWebHistorySyncRpm,
    DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM,
    MIN_CHATGPT_WEB_HISTORY_SYNC_RPM,
    MAX_CHATGPT_WEB_HISTORY_SYNC_RPM,
  )
  const chatgptWebHistorySyncIntervalHoursValue = parseIntWithClamp(
    config.chatgptWebHistorySyncIntervalHours,
    DEFAULT_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  )

  const historyRequestStats = historySyncMeta?.requestStats || {}
  const historyRecentRequests = Array.isArray(historyRequestStats.recent)
    ? historyRequestStats.recent
    : []
  const historyRequestCutoffMinute = Date.now() - 60_000
  const historyRequestsLastMinute = historyRecentRequests.filter(
    (entry) => Date.parse(entry?.at || '') >= historyRequestCutoffMinute,
  ).length
  const historyRequestsLastDay = Object.values(historyRequestStats.hourly || {}).reduce(
    (total, count) => total + (Number(count) || 0),
    0,
  )
  const currentHistorySyncRequestCount = Math.max(
    0,
    (Number(historyRequestStats.total) || 0) -
      (Number(historySyncMeta?.syncState?.requestCountAtStart) || 0),
  )
  const isRateLimited = historySyncMeta?.safetyLock?.reason === 'rate_limited'
  const syncStatus = historySyncMeta?.syncState?.status || 'idle'
  const isSyncActive = syncStatus === 'running' || syncStatus === 'pause_requested'

  const runHistorySync = useCallback(
    async (resume = false) => {
      const rpm = Number(config.chatgptWebHistorySyncRpm) || DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM
      const includeArchived = config.chatgptWebHistorySyncArchived === true
      const knownConversationCount =
        Number(historySyncMeta?.lastSyncItemCount) ||
        Number(historySyncMeta?.syncState?.expectedTotal) ||
        0
      const estimatedRequestCount = knownConversationCount
        ? Math.ceil(knownConversationCount / 100) + (includeArchived ? 1 : 0)
        : null
      const prompt = t(
        'This will synchronize the complete ChatGPT conversation list at up to {{rpm}} requests per minute, with 100 conversations per request. Estimated list requests: {{requests}}. Conversation contents will not be downloaded. Continue?',
        { rpm, requests: estimatedRequestCount || t('unknown') },
      )
      if (!window.confirm(prompt)) return
      setHistorySyncBusy(true)
      setHistorySyncError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.ChatgptWebSyncConversations,
          data: {
            mode: 'full',
            automatic: false,
            reason: resume ? 'manual_resume' : 'manual_full_sync',
            includeArchived,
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
    [config, historySyncMeta, onMetaChanged, t],
  )

  const stopHistorySync = useCallback(async () => {
    setHistorySyncError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.ChatgptWebStopConversationSync })
    } catch (error) {
      setHistorySyncError(error?.message || String(error))
    }
  }, [])

  const unlockHistorySync = useCallback(async () => {
    setHistorySyncError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.ChatgptWebUnlockConversationSync })
      void onMetaChanged()
    } catch (error) {
      setHistorySyncError(error?.message || String(error))
    }
  }, [onMetaChanged])

  return (
    <>
      <SettingRow
        label={t('Enable ChatGPT history synchronization')}
        hint={t('Disabled by default. Enabling it does not start a full synchronization.')}
        htmlFor="chatgpt-history-sync-enabled"
      >
        <ToggleSwitch
          id="chatgpt-history-sync-enabled"
          aria-label={t('Enable ChatGPT history synchronization')}
          checked={config.chatgptWebHistorySyncEnabled === true}
          onChange={(value) => updateConfig({ chatgptWebHistorySyncEnabled: value })}
        />
      </SettingRow>

      {historyLibraryStats && (
        <div className="rounded-lg border border-border bg-secondary/30 p-3 text-xs space-y-1 text-muted-foreground">
          <div className="font-medium text-foreground">{t('Library')}</div>
          <div>
            {t(
              '{{conversationCount}} conversations ({{activeCount}} active, {{archivedCount}} archived)',
              {
                conversationCount: historyLibraryStats.conversationCount || 0,
                activeCount: historyLibraryStats.activeCount || 0,
                archivedCount: historyLibraryStats.archivedCount || 0,
              },
            )}
          </div>
          <div>
            {t(
              'Bodies: {{snapshotCount}} cached, {{missingBodyCount}} missing ({{missingActiveBodyCount}} active, {{missingArchivedBodyCount}} archived)',
              {
                snapshotCount: historyLibraryStats.snapshotCount || 0,
                missingBodyCount: historyLibraryStats.missingBodyCount || 0,
                missingActiveBodyCount: historyLibraryStats.missingActiveBodyCount || 0,
                missingArchivedBodyCount: historyLibraryStats.missingArchivedBodyCount || 0,
              },
            )}
          </div>
          <div>
            {t(
              'History coverage: {{partialSnapshotCount}} partial, {{currentBranchSnapshotCount}} current branch',
              {
                partialSnapshotCount: historyLibraryStats.partialSnapshotCount || 0,
                currentBranchSnapshotCount: historyLibraryStats.currentBranchSnapshotCount || 0,
              },
            )}
          </div>
          {!!historyLibraryStats.unknownCoverageSnapshotCount && (
            <div>
              {t('Coverage is unknown for {{count}} older snapshots.', {
                count: historyLibraryStats.unknownCoverageSnapshotCount,
              })}
            </div>
          )}
          {historyLibraryStats.snapshotCountEstimated && (
            <div>
              {t(
                'This browser estimates cached bodies from the index. Export checks the stored contents.',
              )}
            </div>
          )}
          <div>
            {t('Extra snapshots not in the list: {{extraSnapshotCount}}', {
              extraSnapshotCount: historyLibraryStats.extraSnapshotCount || 0,
            })}
          </div>
          <div>
            {t('Last list sync')}: {formatHistoryLibraryTimestamp(historyLibraryStats.lastSyncAt, t)}
          </div>
          <div>
            {t('Last archived sync')}:{' '}
            {formatHistoryLibraryTimestamp(historyLibraryStats.lastArchivedSyncAt, t)}
          </div>
          <div>
            {t('Last incremental sync')}:{' '}
            {formatHistoryLibraryTimestamp(historyLibraryStats.lastIncrementalSyncAt, t)}
          </div>
          <div>
            {t('Last hydrate')}:{' '}
            {formatHistoryLibraryTimestamp(historyLibraryStats.lastHydrateAt, t)}
          </div>
        </div>
      )}

      {isRateLimited && (
        <div
          role="alert"
          data-chatgpt-history-rate-limited="true"
          className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-xs space-y-2 text-amber-800 dark:text-amber-200"
        >
          <div className="font-medium">
            {t(
              'Automatic history requests were stopped after HTTP 429. They will remain disabled until you unlock them manually.',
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

      {config.chatgptWebHistorySyncEnabled === true && (
        <>
          <SettingRow
            label={t('Automatic history synchronization')}
            hint={t('Automatic synchronization fetches only the newest 100 conversations.')}
            htmlFor="chatgpt-history-auto-sync-mode"
          >
            <select
              id="chatgpt-history-auto-sync-mode"
              value={config.chatgptWebHistoryAutoSyncMode || 'off'}
              onChange={(event) =>
                updateConfig({ chatgptWebHistoryAutoSyncMode: event.target.value })
              }
              className={TEXT_INPUT_CLASS}
            >
              <option value="off">{t('Off')}</option>
              <option value="adaptive">{t('Adaptive (6–24 hours)')}</option>
              <option value="fixed">{t('Fixed interval')}</option>
            </select>
          </SettingRow>

          {config.chatgptWebHistoryAutoSyncMode === 'fixed' && (
            <SettingRow
              label={t('Automatic sync interval (hours)')}
              hint={t('Each automatic synchronization requests one page only.')}
              htmlFor="chatgpt-history-sync-interval-hours"
            >
              <input
                id="chatgpt-history-sync-interval-hours"
                type="number"
                min={MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS}
                max={MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS}
                step={1}
                value={chatgptWebHistorySyncIntervalHoursValue}
                onChange={(event) => {
                  const value = parseIntWithClamp(
                    event.target.value,
                    chatgptWebHistorySyncIntervalHoursValue,
                    MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
                    MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
                  )
                  updateConfig({ chatgptWebHistorySyncIntervalHours: value })
                }}
                className={NUMBER_INPUT_CLASS}
              />
            </SettingRow>
          )}

          <SettingRow
            label={t('Automatic and bulk history RPM')}
            hint={t('Limits background and bulk history requests, not normal chats.')}
            htmlFor="chatgpt-history-sync-rpm"
          >
            <input
              id="chatgpt-history-sync-rpm"
              type="number"
              min={MIN_CHATGPT_WEB_HISTORY_SYNC_RPM}
              max={MAX_CHATGPT_WEB_HISTORY_SYNC_RPM}
              step={1}
              value={chatgptWebHistorySyncRpmValue}
              onChange={(event) => {
                const value = parseIntWithClamp(
                  event.target.value,
                  chatgptWebHistorySyncRpmValue,
                  MIN_CHATGPT_WEB_HISTORY_SYNC_RPM,
                  MAX_CHATGPT_WEB_HISTORY_SYNC_RPM,
                )
                updateConfig({ chatgptWebHistorySyncRpm: value })
              }}
              className={NUMBER_INPUT_CLASS}
            />
          </SettingRow>
          {chatgptWebHistorySyncRpmValue > 20 && (
            <div className="text-xs text-amber-700 dark:text-amber-300">
              {t('RPM values above 20 may increase the risk of account rate limiting.')}
            </div>
          )}

          <SettingRow
            label={t('Include archived conversations in full sync')}
            hint={t('Archived conversations are never fetched by automatic synchronization.')}
            htmlFor="chatgpt-history-sync-archived"
          >
            <ToggleSwitch
              id="chatgpt-history-sync-archived"
              aria-label={t('Include archived conversations in full sync')}
              checked={config.chatgptWebHistorySyncArchived === true}
              onChange={(value) => updateConfig({ chatgptWebHistorySyncArchived: value })}
            />
          </SettingRow>

          <SettingRow
            label={t('Synchronize only while idle')}
            hint={t('Defers automatic history requests while a ChatGPTBox chat is active.')}
            htmlFor="chatgpt-history-sync-idle-only"
          >
            <ToggleSwitch
              id="chatgpt-history-sync-idle-only"
              aria-label={t('Synchronize only while idle')}
              checked={config.chatgptWebHistorySyncOnlyWhenIdle !== false}
              onChange={(value) => updateConfig({ chatgptWebHistorySyncOnlyWhenIdle: value })}
            />
          </SettingRow>

          <div className="rounded-lg border border-border bg-secondary/30 p-3 text-xs space-y-2 text-muted-foreground">
            <div>
              {t('Status')}: {t(syncStatus)}
            </div>
            <div>
              {t('Progress')}: {historySyncMeta?.syncState?.itemsFetched || 0}{' '}
              {historySyncMeta?.syncState?.expectedTotal
                ? `/ ${historySyncMeta.syncState.expectedTotal} `
                : ''}
              {t('conversations')}, {historySyncMeta?.syncState?.pagesCompleted || 0} {t('pages')}
            </div>
            <div>
              {t('Requests')}: {historySyncMeta?.requestStats?.total || 0} {t('total')},{' '}
              {historySyncMeta?.requestStats?.list || 0} {t('list')},{' '}
              {historySyncMeta?.requestStats?.detail || 0} {t('detail')},{' '}
              {historySyncMeta?.requestStats?.rateLimited || 0} HTTP 429
            </div>
            <div>
              {t('Current sync')}: {currentHistorySyncRequestCount}; {t('last minute')}:{' '}
              {historyRequestsLastMinute} / {chatgptWebHistorySyncRpmValue}; {t('last 24 hours')}:{' '}
              {historyRequestsLastDay}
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
                  disabled={historySyncBusy || isSyncActive}
                  className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50"
                  onClick={() => runHistorySync(false)}
                >
                  {t('Start full list sync')}
                </button>
                {['paused', 'failed'].includes(syncStatus) && (
                  <button
                    type="button"
                    disabled={historySyncBusy || isSyncActive}
                    className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
                    onClick={() => runHistorySync(true)}
                  >
                    {t('Resume')}
                  </button>
                )}
                {isSyncActive && (
                  <button
                    type="button"
                    disabled={syncStatus === 'pause_requested'}
                    className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
                    onClick={stopHistorySync}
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
