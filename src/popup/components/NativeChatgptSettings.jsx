import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { SettingSection, ToggleRow } from './SettingComponents.jsx'
import { NativePasteRules } from './NativePasteRules.jsx'
import { NativeModelLockSettings } from './NativeModelLockSettings.jsx'

export function NativeChatgptSettings({
  config,
  updateConfig,
  configReadState = 'ready',
  showPasteRules = true,
  onOpenPrivacy,
}) {
  const { t } = useTranslation()
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const chromium = Browser.runtime.getManifest().manifest_version === 3
  if (configReadState !== 'ready')
    return (
      <SettingSection title={t('ChatGPT website enhancements')}>
        <p
          role={configReadState === 'error' ? 'alert' : 'status'}
          className="text-sm text-foreground"
        >
          {t(
            configReadState === 'error'
              ? 'Saved website settings could not be read. Reload settings before changing ChatGPT enhancements.'
              : 'Loading saved website settings…',
          )}
        </p>
        {configReadState === 'error' && (
          <button
            type="button"
            onClick={() => location.reload()}
            className="px-3 py-2 text-sm border border-border rounded-lg text-foreground"
          >
            {t('Reload settings')}
          </button>
        )}
      </SettingSection>
    )
  return (
    <SettingSection
      title={t('ChatGPT website enhancements')}
      description={t('Works on chatgpt.com independently of the ChatGPT Web engine and gateway.')}
    >
      <ToggleRow
        label={t('Rewrite draft')}
        hint={t(
          'Show a draft-rewrite entry beside the native ChatGPT input. Uses your existing Functions and chosen engine.',
        )}
        checked={config.chatgptNativeRewriteEnabled === true}
        onChange={(enabled) => updateConfig({ chatgptNativeRewriteEnabled: enabled })}
      />
      {showPasteRules ? (
        <>
          {chromium && (
            <ToggleRow
              label={t('Local paste check')}
              hint={t(
                'Checks normal text paste in the main ChatGPT editor. Matches require confirmation in an extension window.',
              )}
              checked={config.chatgptNativePasteEnabled === true}
              onChange={async (enabled) => {
                if (saving) return
                setSaving(true)
                setNotice('')
                try {
                  await Browser.runtime.sendMessage({
                    type: RuntimeMessage.SetNativePasteEnabled,
                    data: { enabled },
                  })
                  setNotice('Reload ChatGPT to apply local paste checking.')
                } catch {
                  setNotice(
                    'Local paste checking is unconfirmed. Do not rely on it; reload the extension and try again.',
                  )
                } finally {
                  setSaving(false)
                }
              }}
            />
          )}
          {typeof config.chatgptNativePasteActivationError === 'string' &&
            config.chatgptNativePasteActivationError && (
              <p role="alert" className="text-xs text-muted-foreground">
                {t(config.chatgptNativePasteActivationError)}
              </p>
            )}
          {chromium && (
            <p className="text-xs text-muted-foreground">
              {t(
                'Desktop Chromium only. Reload ChatGPT after toggling or updating. Checks intercepted paste events using the built-in and custom rules below; websites with clipboard-read permission can still read the clipboard separately.',
              )}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs text-muted-foreground">
              {t(notice)}
            </p>
          )}
          {chromium && (
            <NativePasteRules value={config.chatgptNativePasteTerms} onSave={updateConfig} />
          )}
          <NativeModelLockSettings config={config} updateConfig={updateConfig} />
        </>
      ) : (
        <>
          <NativeModelLockSettings config={config} updateConfig={updateConfig} />
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t('Local paste redaction')}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {config.chatgptNativePasteEnabled ? t('On') : t('Off')}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('Manage built-in detectors, glossary mappings, YAML rules, and the live sandbox.')}
                </p>
              </div>
            </div>
            {onOpenPrivacy && (
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline shrink-0"
              >
                <span>{t('Privacy & Redaction')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </>
      )}
    </SettingSection>
  )
}
NativeChatgptSettings.propTypes = {
  configReadState: PropTypes.oneOf(['loading', 'ready', 'error']),
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  showPasteRules: PropTypes.bool,
  onOpenPrivacy: PropTypes.func,
}
