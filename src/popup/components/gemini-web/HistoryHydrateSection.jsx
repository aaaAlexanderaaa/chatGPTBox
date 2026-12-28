import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import { Divider, SettingRow, ToggleSwitch } from '../SettingComponents.jsx'
import { parseIntWithClamp } from '../../../utils/index.mjs'
import {
  DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
} from '../../../config/limits.mjs'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

export function HistoryHydrateSection({ config, updateConfig, historySyncMeta, onMetaChanged }) {
  const { t } = useTranslation()
  const [hydrateBusy, setHydrateBusy] = useState(false)
  const [hydrateError, setHydrateError] = useState('')
  const [copiedId, setCopiedId] = useState('')

  const geminiEnabled = config.geminiWebEnabled === true
  const limitValue = parseIntWithClamp(
    config.geminiWebHistoryHydrateLimit,
    DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
    MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
    MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  )
  const retryCountValue = parseIntWithClamp(
    config.geminiWebHistoryHydrateRetryCount,
    DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  )

  const hydrateState = historySyncMeta?.hydrateState || {}
  const hydrateFailures = Object.values(historySyncMeta?.hydrateFailures || {})
    .filter((entry) => entry && entry.conversationId)
    .sort((left, right) => String(right.failedAt || '').localeCompare(String(left.failedAt || '')))
  const hydrateRunning =
    hydrateState.status === 'running' || hydrateState.status === 'pause_requested'
  const isRateLimited = historySyncMeta?.safetyLock?.reason === 'rate_limited'

  const runHydrate = useCallback(
    async (resume = false) => {
      setHydrateBusy(true)
      setHydrateError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.GeminiWebHydrateConversations,
          data: {
            resume,
            refreshListFirst: config.geminiWebHistoryHydrateRefreshListFirst === true,
            order: config.geminiWebHistoryHydrateOrder || 'updated',
            limit: config.geminiWebHistoryHydrateLimit,
            retryCount: config.geminiWebHistoryHydrateRetryCount,
          },
        })
      } catch (error) {
        setHydrateError(error?.message || String(error))
      } finally {
        setHydrateBusy(false)
        void onMetaChanged()
      }
    },
    [config, onMetaChanged],
  )

  const pauseHydrate = useCallback(async () => {
    setHydrateError('')
    try {
      await Browser.runtime.sendMessage({
        type: RuntimeMessage.GeminiWebStopConversationHydrate,
      })
    } catch (error) {
      setHydrateError(error?.message || String(error))
    }
  }, [])

  const retryFailure = useCallback(
    async (conversationId) => {
      setHydrateBusy(true)
      setHydrateError('')
      try {
        await Browser.runtime.sendMessage({
          type: RuntimeMessage.GeminiWebRetryHydrateFailure,
          data: { conversationId },
        })
      } catch (error) {
        setHydrateError(error?.message || String(error))
      } finally {
        setHydrateBusy(false)
        void onMetaChanged()
      }
    },
    [onMetaChanged],
  )

  const clearFailures = useCallback(async () => {
    setHydrateError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.GeminiWebClearHydrateFailures })
      void onMetaChanged()
    } catch (error) {
      setHydrateError(error?.message || String(error))
    }
  }, [onMetaChanged])

  const resetCircuit = useCallback(async () => {
    setHydrateError('')
    try {
      await Browser.runtime.sendMessage({ type: RuntimeMessage.GeminiWebResetHydrateCircuit })
      void onMetaChanged()
    } catch (error) {
      setHydrateError(error?.message || String(error))
    }
  }, [onMetaChanged])

  const copyConversationId = useCallback(async (conversationId) => {
    try {
      await navigator.clipboard.writeText(conversationId)
      setCopiedId(conversationId)
      window.setTimeout(() => {
        setCopiedId((current) => (current === conversationId ? '' : current))
      }, 1500)
    } catch (error) {
      setHydrateError(error?.message || String(error))
    }
  }, [])

  return (
    <>
      <Divider />

      <div className="text-sm font-medium text-foreground">{t('Backup conversation contents')}</div>
      <p className="text-xs text-muted-foreground">
        {t(
          'Downloads missing and partial Gemini conversation bodies turn by turn through the shared read tab.',
        )}
      </p>

      <SettingRow
        label={t('Refresh list first')}
        hint={t('Updates the local Gemini conversation index before downloading missing bodies.')}
        htmlFor="gemini-hydrate-refresh-first"
      >
        <ToggleSwitch
          id="gemini-hydrate-refresh-first"
          aria-label={t('Refresh list first')}
          checked={config.geminiWebHistoryHydrateRefreshListFirst === true}
          onChange={(value) => updateConfig({ geminiWebHistoryHydrateRefreshListFirst: value })}
        />
      </SettingRow>

      <SettingRow
        label={t('Body backup order')}
        hint={t('Choose whether to hydrate newest or oldest missing conversations first.')}
        htmlFor="gemini-hydrate-order"
      >
        <select
          id="gemini-hydrate-order"
          value={config.geminiWebHistoryHydrateOrder || 'updated'}
          onChange={(event) => updateConfig({ geminiWebHistoryHydrateOrder: event.target.value })}
          className={TEXT_INPUT_CLASS}
        >
          <option value="updated">{t('Newest updated')}</option>
          <option value="oldest">{t('Oldest updated')}</option>
        </select>
      </SettingRow>

      <SettingRow
        label={t('Max conversations')}
        hint={t('Maximum conversation bodies to hydrate in one run. 0 means all missing and partial.')}
        htmlFor="gemini-hydrate-limit"
      >
        <input
          id="gemini-hydrate-limit"
          type="number"
          min={MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT}
          max={MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT}
          step={1}
          value={limitValue}
          onChange={(event) => {
            updateConfig({
              geminiWebHistoryHydrateLimit: parseIntWithClamp(
                event.target.value,
                limitValue,
                MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
                MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
              ),
            })
          }}
          className={NUMBER_INPUT_CLASS}
        />
      </SettingRow>

      <SettingRow
        label={t('Retry count')}
        hint={t('Extra attempts per conversation after transient errors before skipping it (0–5).')}
        htmlFor="gemini-hydrate-retry-count"
      >
        <input
          id="gemini-hydrate-retry-count"
          type="number"
          min={MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT}
          max={MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT}
          step={1}
          value={retryCountValue}
          onChange={(event) => {
            updateConfig({
              geminiWebHistoryHydrateRetryCount: parseIntWithClamp(
                event.target.value,
                retryCountValue,
                MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
                MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
              ),
            })
          }}
          className={NUMBER_INPUT_CLASS}
        />
      </SettingRow>

      <div
        className={`rounded-lg border p-3 text-xs space-y-2 ${
          hydrateState.status === 'circuit_open'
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
        {hydrateError && (
          <div role="alert" className="text-destructive">
            {t(hydrateError)}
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
              !geminiEnabled ||
              hydrateBusy ||
              hydrateRunning ||
              hydrateState.status === 'circuit_open' ||
              isRateLimited
            }
            className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground disabled:opacity-50"
            onClick={() => void runHydrate(false)}
          >
            {t('Start body backup')}
          </button>
          {['paused', 'failed', 'circuit_open'].includes(hydrateState.status) && (
            <button
              type="button"
              disabled={!geminiEnabled || hydrateBusy || hydrateRunning || isRateLimited}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={() => void runHydrate(true)}
            >
              {t('Resume')}
            </button>
          )}
          {hydrateState.status === 'circuit_open' && (
            <button
              type="button"
              disabled={hydrateBusy}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={() => void resetCircuit()}
            >
              {t('Reset circuit')}
            </button>
          )}
          {hydrateRunning && (
            <button
              type="button"
              disabled={hydrateState.status === 'pause_requested'}
              className="px-3 py-1.5 rounded-md border border-border disabled:opacity-50"
              onClick={() => void pauseHydrate()}
            >
              {hydrateState.status === 'pause_requested' ? t('pause_requested') : t('Pause')}
            </button>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border p-3 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium text-foreground">{t('Failed / skipped conversations')}</div>
          <button
            type="button"
            disabled={hydrateFailures.length === 0 || hydrateBusy || hydrateRunning}
            className="px-2 py-1 rounded-md border border-border disabled:opacity-50"
            onClick={() => void clearFailures()}
          >
            {t('Clear failed')}
          </button>
        </div>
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
                    onClick={() => void copyConversationId(entry.conversationId)}
                  >
                    {copiedId === entry.conversationId ? t('Copied') : t('Copy conversation ID')}
                  </button>
                </div>
                <div className="text-destructive">{t(entry.error)}</div>
                {entry.failedAt && <div className="text-muted-foreground">{entry.failedAt}</div>}
                <button
                  type="button"
                  disabled={!geminiEnabled || hydrateBusy || hydrateRunning || isRateLimited}
                  className="px-2 py-1 rounded-md border border-border disabled:opacity-50"
                  onClick={() => void retryFailure(entry.conversationId)}
                >
                  {t('Retry failed')}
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
