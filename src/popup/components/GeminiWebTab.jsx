import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { GEMINI_WEB_SELECTION } from '../../config/gemini-web.mjs'
import { SettingSection } from './SettingComponents.jsx'

export function GeminiWebTab({ config, updateConfig }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState(null)
  const [pending, setPending] = useState(false)
  const [copiedDiagnostic, setCopiedDiagnostic] = useState('')
  const copyDiagnostic = async (kind, text) => {
    try {
      await navigator.clipboard?.writeText(text)
      setCopiedDiagnostic(kind)
    } catch {
      setCopiedDiagnostic('')
    }
  }
  const action = async (type) => {
    setPending(true)
    setCopiedDiagnostic('')
    try {
      const result = await Browser.runtime.sendMessage({ type })
      setStatus(result || { ok: false, message: t('Gemini could not be checked.') })
    } catch (error) {
      setStatus({ ok: false, message: error.message })
    } finally {
      setPending(false)
    }
  }
  const buttonClass =
    'text-xs px-3 py-2 rounded-lg border border-border hover:bg-secondary disabled:opacity-50'
  return (
    <div className="space-y-4">
      <SettingSection
        title={t('Account and model')}
        description={t('Uses your signed-in Gemini website and follows the active model on the page.')}
      >
        <p className="text-sm">
          {status?.model
            ? `${status.model}${status.thinking ? ` · ${status.thinking}` : ''}`
            : t('Follows active Gemini page selection')}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('Open Gemini in this browser, choose your model, and click Check Gemini page.')}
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
          {config.geminiWebReady === true && (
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
            {status.detectedVersion && !status.ready && (
              <p className="break-all text-muted-foreground">
                {t('Website build')}: <code>{status.detectedVersion}</code>
              </p>
            )}
            {Array.isArray(status.publicCoreUrls) &&
              status.publicCoreUrls.length > 0 &&
              !status.ready && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() =>
                      copyDiagnostic('urls', JSON.stringify(status.publicCoreUrls, null, 2))
                    }
                  >
                    {copiedDiagnostic === 'urls' ? t('Copied') : t('Copy public bundle URLs')}
                  </button>
                  {status.publicCoreUrls.length === 2 && (
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() =>
                        copyDiagnostic(
                          'cmd',
                          `npm run gemini:adapt -- ${status.publicCoreUrls
                            .map((url) => JSON.stringify(url))
                            .join(' ')} --write`,
                        )
                      }
                    >
                      {copiedDiagnostic === 'cmd' ? t('Copied') : t('Copy adapt command')}
                    </button>
                  )}
                </div>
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
      <SettingSection title={t('Interrupted requests & tabs')}>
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
      </SettingSection>
      <p className="text-xs text-muted-foreground">
        {t(
          'Text chat only. Conversations can continue after refresh or reopening when history matches. Regeneration and attachments are unavailable.',
        )}
      </p>
    </div>
  )
}

GeminiWebTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
