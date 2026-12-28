import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  GEMINI_WEB_MODEL_CATALOG,
  GEMINI_WEB_SELECTION,
  normalizeGeminiAccountModels,
  normalizeGeminiThinkingEffort,
} from '../../config/gemini-web.mjs'
import { DisclosureSection, Divider, SettingRow, SettingSection } from './SettingComponents.jsx'

function labelForGeminiModel(modelId) {
  const entry = GEMINI_WEB_MODEL_CATALOG.find((item) => item.id === modelId)
  return entry ? `${entry.label} (${modelId})` : modelId
}

export function GeminiWebTab({
  config,
  updateConfig,
  onOpenData,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState(null)
  const [pending, setPending] = useState(false)
  const action = async (type) => {
    setPending(true)
    try {
      const result = await Browser.runtime.sendMessage({ type })
      setStatus(result || { ok: false, message: t('Gemini could not be checked.') })
    } catch (error) {
      setStatus({ ok: false, message: error.message })
    } finally {
      setPending(false)
    }
  }
  const availableModels = normalizeGeminiAccountModels(
    status?.availableModels?.length ? status.availableModels : config.geminiWebAccountModels || [],
  )
  const thinkingLevel = normalizeGeminiThinkingEffort(config.geminiWebThinkingLevel)
  const buttonClass =
    'text-xs px-3 py-2 rounded-lg border border-border hover:bg-secondary disabled:opacity-50'
  return (
    <div className="space-y-4">
      <SettingSection
        title={t('Account and models')}
        description={t(
          'Uses your signed-in Gemini website directly via public page controls and native conversation history.',
        )}
      >
        <p className="text-sm">
          {status?.model
            ? `${status.model}${status.thinking ? ` · ${status.thinking}` : ''}`
            : t('Check the Gemini page to detect your account models')}
        </p>
        {availableModels.length > 0 && (
          <div className="text-xs text-muted-foreground space-y-1">
            <p>{t('Detected models')}:</p>
            <div className="flex flex-wrap gap-1.5">
              {availableModels.map((modelId) => {
                const selection = `geminiweb/${modelId}`
                const isDefault = config.modelName === selection
                return (
                  <button
                    key={modelId}
                    type="button"
                    className={`text-xs px-2.5 py-1 rounded-md border ${
                      isDefault
                        ? 'border-primary bg-secondary font-medium'
                        : 'border-border hover:bg-secondary'
                    }`}
                    disabled={pending || config.geminiWebReady !== true}
                    onClick={() => updateConfig({ modelName: selection, apiMode: null })}
                  >
                    {labelForGeminiModel(modelId)}
                    {isDefault ? ` · ${t('Default')}` : ''}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {t('Open Gemini in this browser, sign in, and click Check Gemini page.')}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => action(RuntimeMessage.GeminiWebOpen)}
          >
            {t('Open Gemini')}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => action(RuntimeMessage.GeminiWebInspect)}
          >
            {t('Check Gemini page')}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => action(RuntimeMessage.GeminiWebRebindAccount)}
          >
            {t('Rebind current account')}
          </button>
          {config.geminiWebReady === true && availableModels.length === 0 && (
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => updateConfig({ modelName: GEMINI_WEB_SELECTION, apiMode: null })}
            >
              {t('Use as default engine')}
            </button>
          )}
        </div>
        {status && (
          <div role="status" className="text-xs space-y-1">
            <p>
              {status.message ||
                (status.ready
                  ? t('Gemini is ready.')
                  : t('Gemini is open. Sign in and check the page again.'))}
            </p>
            {status.model && !status.ready && (
              <p>
                {t('Current model')}: {status.model}
              </p>
            )}
            {status.hold && (
              <p>
                {t(
                  'A Gemini request remains unconfirmed. It keeps its own slot; other conversations can use free slots.',
                )}
              </p>
            )}
          </div>
        )}
      </SettingSection>

      <Divider />

      <SettingSection title={t('Thinking level')}>
        <SettingRow
          label={t('Default thinking level')}
          hint={t(
            'Applied to Gemini models that support thinking depth (models like Auto ignore this).',
          )}
        >
          <select
            aria-label={t('Default thinking level')}
            value={thinkingLevel}
            onChange={(e) => updateConfig({ geminiWebThinkingLevel: e.currentTarget.value })}
            className="h-9 w-full sm:w-48 max-w-full px-3 text-sm bg-input border border-border rounded-lg text-foreground"
          >
            <option value="">{t('Model default')}</option>
            <option value="low">{t('Low')}</option>
            <option value="medium">{t('Medium')}</option>
            <option value="high">{t('High')}</option>
          </select>
        </SettingRow>
      </SettingSection>

      <DisclosureSection
        id="gemini-maintenance"
        title={t('Interrupted requests & tabs')}
        summary={t('Up to 3 concurrent slots')}
        forceOpen={Boolean(status?.hold) || expandedSection === 'gemini-maintenance'}
        openNonce={openNonce}
      >
        <p className="text-xs text-muted-foreground">
          {t(
            'Up to three independent Gemini requests can run at once. Allowing new requests clears stale holds without resending old prompts.',
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => action(RuntimeMessage.GeminiWebReview)}
          >
            {t('Allow new requests')}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => action(RuntimeMessage.GeminiWebCloseIdleTabs)}
          >
            {t('Close idle Gemini tabs')}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'Text chat only. Conversations continue when history matches; regeneration and attachments are unavailable.',
          )}
        </p>
      </DisclosureSection>

      {onOpenData && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/35 px-3.5 py-2.5 text-xs">
          <span className="text-muted-foreground">
            {t(
              'History sync, local history backups, and export for Gemini Web live in Data, History & Diagnostics.',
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

GeminiWebTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onOpenData: PropTypes.func,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
