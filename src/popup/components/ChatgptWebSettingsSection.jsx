import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import {
  DisclosureSection,
  SettingRow,
  SettingSection,
  ToggleRow,
} from './SettingComponents.jsx'
import { parseIntWithClamp } from '../../utils/index.mjs'
import {
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
} from '../../config/limits.mjs'
import { CHATGPT_WEB_THINKING_EFFORTS } from '../../services/clients/chatgpt-web/thinking.mjs'
import { formatThinkingEffortLabel } from '../../native-chatgpt/model-lock-policy.mjs'

const TEXT_INPUT_CLASS =
  'w-full sm:w-56 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const DEFAULT_CHATGPT_WEB_URL = 'https://chatgpt.com'
const DEFAULT_CHATGPT_WEB_PATH = '/backend-api/f/conversation'

const NUMBER_INPUT_CLASS =
  'w-28 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-right text-foreground'

export function ChatgptWebSettingsSection({
  config,
  updateConfig,
  isPopupMode = false,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()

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

  const customUrl = (config.customChatGptWebApiUrl || '').trim()
  const customPath = (config.customChatGptWebApiPath || '').trim()
  const hasCustomEndpoint = Boolean(
    (customUrl && customUrl !== DEFAULT_CHATGPT_WEB_URL) ||
      (customPath && customPath !== DEFAULT_CHATGPT_WEB_PATH),
  )

  return (
    <div className="space-y-4">
      <SettingSection title={t('Behavior & Thinking')}>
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
                {formatThinkingEffortLabel(effort, t)}
              </option>
            ))}
          </select>
        </SettingRow>

        <ToggleRow
          label={t('Keep ChatGPTBox chats in ChatGPT history')}
          hint={t(
            'When enabled, ChatGPTBox conversations stay visible in your official ChatGPT conversation list',
          )}
          checked={config.disableWebModeHistory !== true}
          onChange={(enabled) => updateConfig({ disableWebModeHistory: !enabled })}
        />
      </SettingSection>

      <DisclosureSection
        id="chatgpt-polling"
        title={t('Polling & Custom Endpoint')}
        summary={`${chatgptWebConversationPollIntervalValue}s / ${chatgptWebConversationPollTimeoutValue}s · ${
          hasCustomEndpoint ? t('Custom endpoint') : t('Official endpoint')
        }`}
        forceOpen={expandedSection === 'chatgpt-polling'}
        openNonce={openNonce}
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

        {!isPopupMode && (
          <>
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
          </>
        )}
      </DisclosureSection>
    </div>
  )
}

ChatgptWebSettingsSection.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  isPopupMode: PropTypes.bool,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
