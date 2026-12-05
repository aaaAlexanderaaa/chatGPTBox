import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { normalizeNativeModelLockSlug } from '../../config/native-chatgpt.mjs'
import {
  formatThinkingEffortLabel,
  listSelectableChatgptModels,
  resolveEffectiveModelLock,
} from '../../native-chatgpt/model-lock-policy.mjs'
import { SettingRow, ToggleRow } from './SettingComponents.jsx'

const SELECT_CLASS =
  'w-60 max-w-full h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground'

const CUSTOM_OPTION = '__custom__'

export function NativeModelLockSettings({ config, updateConfig }) {
  const { t } = useTranslation()
  const resolved = resolveEffectiveModelLock(config)
  const models = listSelectableChatgptModels(config)
  const [customInputOpen, setCustomInputOpen] = useState(false)
  const [customDraft, setCustomDraft] = useState(resolved.modelSlug)
  const [slugError, setSlugError] = useState('')

  const saveCustomSlug = () => {
    const normalized = normalizeNativeModelLockSlug(customDraft)
    if (!normalized) {
      setSlugError(t('Enter a valid ChatGPT model slug (letters, numbers, ".", "-", "_", ":").'))
      return
    }
    setSlugError('')
    setCustomInputOpen(false)
    void updateConfig({
      chatgptNativeModelLockSource: 'custom',
      chatgptNativeModelLockSlug: normalized,
    })
  }

  return (
    <div className="pt-3 border-t border-border space-y-3" data-native-model-lock-settings>
      <ToggleRow
        label={t('Lock default model on chatgpt.com')}
        hint={t(
          'Automatically select your target model and thinking effort on new chats, with an inline lock control on chatgpt.com. Existing conversations stay untouched.',
        )}
        checked={resolved.enabled}
        onChange={(enabled) => updateConfig({ chatgptNativeModelLockEnabled: enabled })}
      />

      {resolved.enabled && (
        <div className="space-y-3 pl-3 border-l-2 border-border">
          <SettingRow
            label={t('Locked target source')}
            hint={t('Follow your ChatGPTBox default or pick a separate model for chatgpt.com.')}
            htmlFor="native-model-lock-source"
          >
            <select
              id="native-model-lock-source"
              value={resolved.source}
              onChange={(event) => {
                const nextSource = event.target.value === 'custom' ? 'custom' : 'follow'
                setCustomInputOpen(false)
                setSlugError('')
                if (nextSource === 'custom') {
                  void updateConfig({
                    chatgptNativeModelLockSource: 'custom',
                    chatgptNativeModelLockSlug: resolved.modelSlug,
                    chatgptNativeModelLockEffort: resolved.configuredEffort || '',
                  })
                } else {
                  void updateConfig({ chatgptNativeModelLockSource: 'follow' })
                }
              }}
              className={SELECT_CLASS}
            >
              <option value="follow">{t('Follow ChatGPTBox default')}</option>
              <option value="custom">{t('Custom for chatgpt.com')}</option>
            </select>
          </SettingRow>

          {resolved.source === 'follow' ? (
            <p className="text-xs text-muted-foreground" data-native-model-lock-summary>
              {resolved.effortClamped
                ? t(
                    'Uses your ChatGPTBox default ({{model}} · {{effort}}, applied as {{wire}} on Chat).',
                    {
                      model: resolved.modelSlug,
                      effort: resolved.configuredEffort,
                      wire: resolved.effectiveEffort,
                    },
                  )
                : t('Uses your ChatGPTBox default ({{model}}).', {
                    model: resolved.effectiveEffort
                      ? `${resolved.modelSlug} · ${resolved.effectiveEffort}`
                      : resolved.modelSlug,
                  })}
            </p>
          ) : (
            <>
              <SettingRow
                label={t('Locked model')}
                hint={t('Applies to new chats on chatgpt.com.')}
                htmlFor="native-model-lock-model"
              >
                <select
                  id="native-model-lock-model"
                  value={customInputOpen ? CUSTOM_OPTION : resolved.modelSlug}
                  onChange={(event) => {
                    const value = event.target.value
                    if (value === CUSTOM_OPTION) {
                      setCustomDraft(resolved.modelSlug)
                      setSlugError('')
                      setCustomInputOpen(true)
                      return
                    }
                    setCustomInputOpen(false)
                    setSlugError('')
                    void updateConfig({
                      chatgptNativeModelLockSource: 'custom',
                      chatgptNativeModelLockSlug: value,
                    })
                  }}
                  className={SELECT_CLASS}
                >
                  {models.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.label} ({item.slug})
                    </option>
                  ))}
                  <option value={CUSTOM_OPTION}>{t('Other model slug…')}</option>
                </select>
              </SettingRow>

              {customInputOpen && (
                <SettingRow label={t('Model slug')} htmlFor="native-model-lock-custom-slug">
                  <div className="flex items-center gap-2">
                    <input
                      id="native-model-lock-custom-slug"
                      type="text"
                      value={customDraft}
                      placeholder="gpt-6-thinking"
                      onInput={(event) => setCustomDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          saveCustomSlug()
                        }
                      }}
                      className="w-44 h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-foreground font-mono"
                    />
                    <button
                      type="button"
                      onClick={saveCustomSlug}
                      className="h-9 px-3 text-xs font-medium rounded-lg border border-border hover:bg-secondary text-foreground"
                    >
                      {t('Save')}
                    </button>
                  </div>
                </SettingRow>
              )}
              {slugError && (
                <p role="alert" className="text-xs text-destructive">
                  {slugError}
                </p>
              )}

              <SettingRow
                label={t('Thinking effort')}
                hint={
                  resolved.supportsThinkingEffort
                    ? resolved.effortClamped
                      ? t('Chat thinking models apply xhigh as max (Extra High).')
                      : t('Selected in the composer thinking effort control on new chats.')
                    : t('This model does not use a thinking effort selector.')
                }
                htmlFor="native-model-lock-effort"
              >
                <select
                  id="native-model-lock-effort"
                  disabled={!resolved.supportsThinkingEffort}
                  value={resolved.supportsThinkingEffort ? resolved.configuredEffort || '' : ''}
                  onChange={(event) =>
                    void updateConfig({
                      chatgptNativeModelLockSource: 'custom',
                      chatgptNativeModelLockEffort: event.target.value,
                    })
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">{formatThinkingEffortLabel('', t)}</option>
                  {resolved.supportsThinkingEffort &&
                    ['min', 'standard', 'extended', 'xhigh', 'max'].map((effort) => (
                      <option key={effort} value={effort}>
                        {formatThinkingEffortLabel(effort, t)}
                      </option>
                    ))}
                </select>
              </SettingRow>
            </>
          )}

          <p className="text-xs text-muted-foreground">
            {t(
              'Uses ChatGPT’s own model selector and URL parameter without altering page network requests. Manual switches in a draft are respected until the next new chat.',
            )}
          </p>
        </div>
      )}
    </div>
  )
}

NativeModelLockSettings.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
