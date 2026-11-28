import PropTypes from 'prop-types'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { SettingRow, SettingSection, ToggleRow } from './SettingComponents.jsx'
import { parseIntWithClamp } from '../../utils/index.mjs'
import {
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
} from '../../config/limits.mjs'
import { CHATGPT_WEB_CONVERSATION_META_KEY } from '../../services/clients/chatgpt-web/conversation-cache.mjs'
import { CHATGPT_WEB_THINKING_EFFORTS } from '../../services/clients/chatgpt-web/thinking.mjs'
import { getChatgptHistoryLibraryStats } from '../../services/clients/chatgpt-web/history-transfer.mjs'
import { HistorySyncSection } from './chatgpt-web/HistorySyncSection.jsx'
import { HistoryHydrateSection } from './chatgpt-web/HistoryHydrateSection.jsx'
import { DebugViewerSection } from './chatgpt-web/DebugViewerSection.jsx'
import { HistoryBackupSection } from './chatgpt-web/HistoryBackupSection.jsx'

const TEXT_INPUT_CLASS =
  'w-56 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

export function ChatgptWebSettingsSection({ config, updateConfig, isPopupMode = false }) {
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
          /* stats are informational; job controls still work without them */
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
      /* background may be waking; storage still has the last persisted status */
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
        if (timer === null)
          timer = setTimeout(() => {
            timer = null
            void loadHistoryLibraryStats()
          }, 1500)
      }
    }
    const storageChanges = Browser.storage.onChanged || Browser.storage.local.onChanged
    storageChanges.addListener(listener)
    return () => {
      storageChanges.removeListener(listener)
      if (timer !== null) clearTimeout(timer)
    }
  }, [loadHistoryLibraryStats, loadHistorySyncMeta])

  const chatgptWebConversationPollTimeoutValue = parseIntWithClamp(
    config.chatgptWebConversationPollTimeoutSeconds,
    DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
    MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
    MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  )
  const chatgptWebConversationPollIntervalValue = parseIntWithClamp(
    config.chatgptWebConversationPollIntervalSeconds,
    DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
    MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
    MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  )

  return (
    <div className="space-y-4">
      <SettingSection title={t('Official site history')}>
        <ToggleRow
          label={t('Keep ChatGPTBox chats in ChatGPT history')}
          hint={t(
            'When enabled, ChatGPTBox conversations stay visible in your official ChatGPT conversation list',
          )}
          checked={config.disableWebModeHistory !== true}
          onChange={(enabled) => updateConfig({ disableWebModeHistory: !enabled })}
        />
      </SettingSection>

      <details className="space-y-3">
        <summary className="text-xs font-medium text-muted-foreground uppercase tracking-wider cursor-pointer">
          {t('ChatGPT Web History')}
        </summary>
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
      </details>

      <SettingSection
        title={t('Requests and polling')}
        description={t('How ChatGPTBox waits for thinking results')}
      >
        <SettingRow
          label={t('ChatGPT Web poll interval (s)')}
          hint={t(
            'How often ChatGPTBox checks the official conversation state while waiting for high-effort thinking results',
          )}
          htmlFor="chatgpt-poll-interval"
        >
          <input
            id="chatgpt-poll-interval"
            type="number"
            min={MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS}
            max={MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS}
            step={1}
            value={chatgptWebConversationPollIntervalValue}
            onChange={(e) => {
              const value = parseIntWithClamp(
                e.target.value,
                chatgptWebConversationPollIntervalValue,
                MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
                MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
              )
              updateConfig({ chatgptWebConversationPollIntervalSeconds: value })
            }}
            className={NUMBER_INPUT_CLASS}
          />
        </SettingRow>

        <SettingRow
          label={t('ChatGPT Web result timeout (s)')}
          hint={t(
            'How long ChatGPTBox waits for a final result when thinking sessions finish streaming before the official conversation state is ready',
          )}
          htmlFor="chatgpt-poll-timeout"
        >
          <input
            id="chatgpt-poll-timeout"
            type="number"
            min={MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS}
            max={MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS}
            step={15}
            value={chatgptWebConversationPollTimeoutValue}
            onChange={(e) => {
              const value = parseIntWithClamp(
                e.target.value,
                chatgptWebConversationPollTimeoutValue,
                MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
                MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
              )
              updateConfig({ chatgptWebConversationPollTimeoutSeconds: value })
            }}
            className={NUMBER_INPUT_CLASS}
          />
        </SettingRow>

        <SettingRow
          label={t('Thinking effort')}
          hint={t('Sent with ChatGPT Web thinking models')}
          htmlFor="chatgpt-thinking-effort"
        >
          <select
            id="chatgpt-thinking-effort"
            value={config.chatgptWebThinkingEffort || 'xhigh'}
            onChange={(event) => updateConfig({ chatgptWebThinkingEffort: event.target.value })}
            className={TEXT_INPUT_CLASS}
          >
            {CHATGPT_WEB_THINKING_EFFORTS.map((effort) => (
              <option key={effort} value={effort}>
                {effort}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingSection>

      {!isPopupMode && (
        <SettingSection title={t('ChatGPT Web Endpoint')}>
          <SettingRow
            label={t('Custom ChatGPT Web API Url')}
            hint={t('Leave empty to use the official endpoint')}
            htmlFor="chatgpt-custom-url"
          >
            <input
              id="chatgpt-custom-url"
              type="text"
              value={config.customChatGptWebApiUrl || ''}
              onChange={(e) => updateConfig({ customChatGptWebApiUrl: e.target.value })}
              className={TEXT_INPUT_CLASS}
            />
          </SettingRow>

          <SettingRow label={t('Custom ChatGPT Web API Path')} htmlFor="chatgpt-custom-path">
            <input
              id="chatgpt-custom-path"
              type="text"
              value={config.customChatGptWebApiPath || ''}
              onChange={(e) => updateConfig({ customChatGptWebApiPath: e.target.value })}
              className={TEXT_INPUT_CLASS}
            />
          </SettingRow>
        </SettingSection>
      )}

      {!isPopupMode && <DebugViewerSection config={config} updateConfig={updateConfig} />}

      {!isPopupMode && (
        <HistoryBackupSection
          onStatsChanged={loadHistoryLibraryStats}
          onMetaChanged={loadHistorySyncMeta}
        />
      )}
    </div>
  )
}

ChatgptWebSettingsSection.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  isPopupMode: PropTypes.bool,
}
