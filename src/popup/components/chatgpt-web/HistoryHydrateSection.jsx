import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import { Divider, SettingRow, ToggleSwitch } from '../SettingComponents.jsx'
import { parseIntWithClamp } from '../../../utils/index.mjs'
import {
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
} from '../../../config/limits.mjs'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

export function HistoryHydrateSection({ config, updateConfig, historySyncMeta, onMetaChanged }) {
  const { t } = useTranslation()
  const [historyHydrateBusy, setHistoryHydrateBusy] = useState(false)
  const [historyHydrateError, setHistoryHydrateError] = useState('')
  const [copiedHydrateId, setCopiedHydrateId] = useState('')

  const chatgptWebHistoryHydrateLimitValue = parseIntWithClamp(
    config.chatgptWebHistoryHydrateLimit,
    DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
    MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
    MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  )
  const chatgptWebHistoryHydrateOffsetValue = parseIntWithClamp(
    config.chatgptWebHistoryHydrateOffset,
    DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
    MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
    MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  )
  const chatgptWebHistoryHydrateRetryCountValue = parseIntWithClamp(
    config.chatgptWebHistoryHydrateRetryCount,
    DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  )

  const hydrateState = historySyncMeta?.hydrateState || {}
  const hydrateFailures = Object.values(historySyncMeta?.hydrateFailures || {})
    .filter((entry) => entry && entry.conversationId)
    .sort((left, right) => String(right.failedAt || '').localeCompare(String(left.failedAt || '')))
  const hydrateRunning =
    hydrateState.status === 'running' || hydrateState.status === 'pause_requested'
  const hydrateStopping = hydrateState.status === 'pause_requested'
  const isRateLimited = historySyncMeta?.safetyLock?.reason === 'rate_limited'

  const runHistoryHydrate = useCallback(
    async (resume = false) => {
      const rpm = Number(config.chatgptWebHistorySyncRpm) || DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM
      const prompt = t(
        'This will download conversation contents from the local list at up to {{rpm}} requests per minute. Already cached conversations are skipped. Continue?',
        { rpm },
      )
      if (!window.confirm(prompt)) return
      setHistoryHydrateBusy(true)
      setHistoryHydrateError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.ChatgptWebHydrateConversations,
          data: {
            resume,
            refreshListFirst: config.chatgptWebHistoryHydrateRefreshListFirst === true,
            includeArchived: config.chatgptWebHistoryHydrateIncludeArchived === true,
            order: config.chatgptWebHistoryHydrateOrder || 'updated',
            offset: config.chatgptWebHistoryHydrateOffset,
            limit: config.chatgptWebHistoryHydrateLimit,
            retryCount: config.chatgptWebHistoryHydrateRetryCount,
          },
        })
      } catch (error) {
        setHistoryHydrateError(error?.message || String(error))
      } finally {
        setHistoryHydrateBusy(false)
        void onMetaChanged()
      }
    },
    [config, onMetaChanged, t],
  )

  const stopHistoryHydrate = useCallback(async () => {
    setHistoryHydrateError('')
    try {
      await Browser.runtime.sendMessage({
        type: RuntimeMessage.ChatgptWebStopConversationHydrate,
      })
    } catch (error) {
      setHistoryHydrateError(error?.message || String(error))
    }
  }, [])

  const retryHydrateFailure = useCallback(
    async (conversationId) => {
      setHistoryHydrateBusy(true)
      setHistoryHydrateError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.ChatgptWebRetryHydrateFailure,
          data: { conversationId },
        })
      } catch (error) {
        setHistoryHydrateError(error?.message || String(error))
      } finally {
        setHistoryHydrateBusy(false)
        void onMetaChanged()
      }
    },
    [onMetaChanged],
  )

  const clearHydrateFailures = useCallback(async () => {
    setHistoryHydrateError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.ChatgptWebClearHydrateFailures })
      void onMetaChanged()
    } catch (error) {
      setHistoryHydrateError(error?.message || String(error))
    }
  }, [onMetaChanged])

  const resetHydrateCircuit = useCallback(async () => {
    setHistoryHydrateError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.ChatgptWebResetHydrateCircuit })
      void onMetaChanged()
    } catch (error) {
      setHistoryHydrateError(error?.message || String(error))
    }
  }, [onMetaChanged])

  const copyHydrateConversationId = useCallback(async (conversationId) => {
    try {
      await navigator.clipboard.writeText(conversationId)
      setCopiedHydrateId(conversationId)
      window.setTimeout(() => {
        setCopiedHydrateId((current) => (current === conversationId ? '' : current))
      }, 1500)
    } catch (error) {
      setHistoryHydrateError(error?.message || String(error))
    }
  }, [])

  return (
    <>
      <Divider />

      <div className="text-sm font-medium text-foreground">{t('Backup conversation contents')}</div>
      <p className="text-xs text-muted-foreground">
        {t(
          'Walks the local conversation list and downloads missing or stale bodies. Cached bodies are fetched again only when the list update time is newer. Does not change list synchronization.',
        )}
      </p>

      <SettingRow
        label={t('Refresh the conversation list before backing up contents')}
        hint={t(
          'Runs the existing full list sync first, then downloads bodies. List sync still uses 100 conversations per network page.',
        )}
        htmlFor="chatgpt-hydrate-refresh-first"
      >
        <ToggleSwitch
          id="chatgpt-hydrate-refresh-first"
          aria-label={t('Refresh the conversation list before backing up contents')}
          checked={config.chatgptWebHistoryHydrateRefreshListFirst === true}
          onChange={(value) => updateConfig({ chatgptWebHistoryHydrateRefreshListFirst: value })}
        />
      </SettingRow>

      <SettingRow
        label={t('Content backup limit')}
        hint={t(
          'Maximum conversation bodies to download in this job. 0 means no cap. Fresh cached conversations do not count.',
        )}
        htmlFor="chatgpt-hydrate-limit"
      >
        <input
          id="chatgpt-hydrate-limit"
          type="number"
          min={MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT}
          max={MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT}
          step={1}
          value={chatgptWebHistoryHydrateLimitValue}
          onChange={(event) => {
            updateConfig({
              chatgptWebHistoryHydrateLimit: parseIntWithClamp(
                event.target.value,
                chatgptWebHistoryHydrateLimitValue,
                MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
                MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
              ),
            })
          }}
          className={NUMBER_INPUT_CLASS}
        />
      </SettingRow>

      <SettingRow
        label={t('Content backup offset')}
        hint={t('Skip this many conversations from the start of the chosen local order.')}
        htmlFor="chatgpt-hydrate-offset"
      >
        <input
          id="chatgpt-hydrate-offset"
          type="number"
          min={MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET}
          max={MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET}
          step={1}
          value={chatgptWebHistoryHydrateOffsetValue}
          onChange={(event) => {
            updateConfig({
              chatgptWebHistoryHydrateOffset: parseIntWithClamp(
                event.target.value,
                chatgptWebHistoryHydrateOffsetValue,
                MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
                MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
              ),
            })
          }}
          className={NUMBER_INPUT_CLASS}
        />
      </SettingRow>

      <SettingRow
        label={t('Content backup order')}
        hint={t(
          'Sorts the local list only. ChatGPT list synchronization still uses newest updated first.',
        )}
        htmlFor="chatgpt-hydrate-order"
      >
        <select
          id="chatgpt-hydrate-order"
          value={config.chatgptWebHistoryHydrateOrder || 'updated'}
          onChange={(event) =>
            updateConfig({ chatgptWebHistoryHydrateOrder: event.target.value })
          }
          className={TEXT_INPUT_CLASS}
        >
          <option value="updated">{t('Newest updated')}</option>
          <option value="updated_asc">{t('Oldest updated')}</option>
          <option value="created">{t('Newest created')}</option>
          <option value="created_asc">{t('Oldest created')}</option>
        </select>
      </SettingRow>

      <SettingRow
        label={t('Retry failed contents')}
        hint={t(
          'How many extra attempts to make after a timeout or other content error before skipping that conversation.',
        )}
        htmlFor="chatgpt-hydrate-retry-count"
      >
        <input
          id="chatgpt-hydrate-retry-count"
          type="number"
          min={MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT}
          max={MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT}
          step={1}
          value={chatgptWebHistoryHydrateRetryCountValue}
          onChange={(event) => {
            updateConfig({
              chatgptWebHistoryHydrateRetryCount: parseIntWithClamp(
                event.target.value,
                chatgptWebHistoryHydrateRetryCountValue,
                MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
                MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
              ),
            })
          }}
          className={NUMBER_INPUT_CLASS}
        />
      </SettingRow>

      <SettingRow
        label={t('Include archived conversations in content backup')}
        hint={t('Archived conversations are never fetched by automatic synchronization.')}
        htmlFor="chatgpt-hydrate-include-archived"
      >
        <ToggleSwitch
          id="chatgpt-hydrate-include-archived"
          aria-label={t('Include archived conversations in content backup')}
          checked={config.chatgptWebHistoryHydrateIncludeArchived === true}
          onChange={(value) => updateConfig({ chatgptWebHistoryHydrateIncludeArchived: value })}
        />
      </SettingRow>

      <div
        className={`rounded-lg border p-3 text-xs space-y-2 ${
          hydrateState.status === 'circuit_open' || hydrateState.status === 'auth_failed'
            ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200'
            : 'border-border bg-secondary/30 text-muted-foreground'
        }`}
      >
        <div>
          {t('Status')}: {t(hydrateState.status || 'idle')}
        </div>
        <div>
          {t('Progress')}: {hydrateState.hydrated || 0} {t('hydrated')},{' '}
          {hydrateState.skippedFresh || 0} {t('skipped fresh')}, {hydrateState.failed || 0}{' '}
          {t('failed')}
          {hydrateState.currentConversationId ? ` · ${hydrateState.currentConversationId}` : ''}
        </div>
        {historySyncMeta?.lastHydrateError && (
          <div role="alert" className="text-destructive">
            {t(historySyncMeta.lastHydrateError)}
          </div>
        )}
        {historyHydrateError && (
          <div role="alert" className="text-destructive">
            {t(historyHydrateError)}
          </div>
        )}
        {hydrateState.status === 'circuit_open' && (
          <div>
            {t(
              'Content backup is paused after repeated failures. Resume the same job or reset the circuit first.',
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={
              historyHydrateBusy ||
              hydrateRunning ||
              hydrateState.status === 'circuit_open' ||
              isRateLimited
            }
            className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50"
            onClick={() => runHistoryHydrate(false)}
          >
            {t('Start content backup')}
          </button>
          {['paused', 'failed', 'circuit_open', 'auth_failed'].includes(hydrateState.status) && (
            <button
              type="button"
              disabled={historyHydrateBusy || hydrateRunning || isRateLimited}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={() => runHistoryHydrate(true)}
            >
              {t('Resume')}
            </button>
          )}
          {hydrateState.status === 'circuit_open' && (
            <button
              type="button"
              disabled={historyHydrateBusy}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={resetHydrateCircuit}
            >
              {t('Reset circuit')}
            </button>
          )}
          {hydrateRunning && (
            <button
              type="button"
              disabled={historyHydrateBusy || hydrateStopping}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={stopHistoryHydrate}
            >
              {hydrateStopping ? t('pause_requested') : t('Stop content backup')}
            </button>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border p-3 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium text-foreground">{t('Failed / skipped conversations')}</div>
          <button
            type="button"
            disabled={hydrateFailures.length === 0 || historyHydrateBusy || hydrateRunning}
            className="px-2 py-1 rounded-md border border-border disabled:opacity-50"
            onClick={clearHydrateFailures}
          >
            {t('Clear skipped list')}
          </button>
        </div>
        <p className="text-muted-foreground">
          {t(
            'These conversations stay skipped on later backups until you retry or clear them. Opening a chat still fetches that conversation.',
          )}
        </p>
        {hydrateFailures.length === 0 ? (
          <div className="text-muted-foreground">{t('No failed conversations')}</div>
        ) : (
          <div className="max-h-56 overflow-auto space-y-2">
            {hydrateFailures.map((entry) => (
              <div
                key={entry.conversationId}
                className="rounded-md border border-destructive/30 bg-destructive/5 p-2 space-y-1"
              >
                <div className="font-medium text-foreground">
                  {entry.title || entry.conversationId}
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono">
                  <span>{entry.conversationId}</span>
                  <button
                    type="button"
                    className="min-h-6 px-2 py-1 rounded border border-border"
                    onClick={() => copyHydrateConversationId(entry.conversationId)}
                  >
                    {copiedHydrateId === entry.conversationId
                      ? t('Copied')
                      : t('Copy conversation ID')}
                  </button>
                </div>
                <div className="text-destructive">{entry.error}</div>
                {entry.failedAt && <div className="text-muted-foreground">{entry.failedAt}</div>}
                <button
                  type="button"
                  disabled={historyHydrateBusy || hydrateRunning || isRateLimited}
                  className="px-2 py-1 rounded-md border border-border disabled:opacity-50"
                  onClick={() => retryHydrateFailure(entry.conversationId)}
                >
                  {t('Retry this conversation')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

HistoryHydrateSection.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  historySyncMeta: PropTypes.object.isRequired,
  onMetaChanged: PropTypes.func.isRequired,
}
