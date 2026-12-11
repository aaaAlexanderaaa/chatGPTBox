import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Keyboard } from 'lucide-react'
import { SettingRow, SettingSection, ToggleRow, Divider } from './SettingComponents.jsx'
import { SelectField } from './SelectField.jsx'
import { applyPreferredLanguage, buildLanguageOptions } from './preferred-language.mjs'
import { config as menuConfig } from '../../content-script/menu-tools/index.mjs'
import { TriggerMode } from '../../config/constants.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import Browser from 'webextension-polyfill'

/**
 * GeneralTab - Core invocation basics (trigger mode, language, toolbar click action,
 * right-click menu) plus live keyboard shortcut overview with direct browser shortcut link.
 */
export function GeneralTab({ config, updateConfig }) {
  const { t, i18n } = useTranslation()
  const [commands, setCommands] = useState([])
  const [shortcutNotice, setShortcutNotice] = useState('')

  const languageOptions = useMemo(() => buildLanguageOptions(t), [t])

  const isChromium = useMemo(() => {
    try {
      return Browser.runtime.getManifest().manifest_version === 3
    } catch {
      return true
    }
  }, [])

  const clickActionOptions = useMemo(
    () => [
      { value: 'popup', label: t('Open Popup (Assistant Hub & Quick Chat)') },
      ...(isChromium ? [{ value: 'sidepanel', label: t('Open Side Panel directly') }] : []),
      ...Object.entries(menuConfig).map(([value, v]) => ({ value, label: t(v.label) })),
    ],
    [t, isChromium],
  )

  const selectionTriggerOptions = useMemo(
    () => [
      { value: 'minimal', label: t('Compact capsule (2-3 actions, recommended)') },
      { value: 'modifier', label: t('Hold Alt / Cmd / Ctrl while selecting') },
      { value: 'off', label: t('Off (use Popup, Right-click, or Command Bar)') },
    ],
    [t],
  )

  useEffect(() => {
    let active = true
    if (typeof Browser.commands?.getAll !== 'function') return
    void Browser.commands
      .getAll()
      .then((list) => {
        if (!active || !Array.isArray(list)) return
        setCommands(list.filter((cmd) => cmd.name && !cmd.name.startsWith('_execute')))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const openBrowserShortcuts = async () => {
    setShortcutNotice('')
    if (!isChromium) {
      setShortcutNotice(
        t('Open about:addons → Extensions → Manage Extension Shortcuts in Firefox to customize.'),
      )
      return
    }
    try {
      await Browser.tabs.create({ url: 'chrome://extensions/shortcuts' })
    } catch {
      setShortcutNotice(
        t('Open chrome://extensions/shortcuts in your browser address bar to customize.'),
      )
    }
  }

  const handlePreferredLanguageChange = (preferredLanguageKey) =>
    applyPreferredLanguage(preferredLanguageKey, { config, updateConfig, i18n })

  return (
    <div className="space-y-5">
      <div className="settings-card space-y-4">
        <SettingSection
          title={t('Basics')}
          description={t('How you reach the assistant and how it answers')}
        >
          <SettingRow label={t('Trigger Mode')} hint={t('When to show AI response')}>
            <SelectField
              value={config.triggerMode}
              onChange={(value) => updateConfig({ triggerMode: value })}
              options={Object.entries(TriggerMode).map(([value, desc]) => ({
                value,
                label: t(desc),
              }))}
            />
          </SettingRow>

          <SettingRow label={t('Preferred Language')} hint={t('Used for prompts and UI')}>
            <SelectField
              value={config.preferredLanguage || 'auto'}
              onChange={handlePreferredLanguageChange}
              options={languageOptions}
              minWidth="220px"
            />
          </SettingRow>

          <SettingRow label={t('When Icon Clicked')} hint={t('Default toolbar action')}>
            <SelectField
              value={config.clickIconAction || 'popup'}
              onChange={(value) => updateConfig({ clickIconAction: value })}
              options={clickActionOptions}
              minWidth="220px"
            />
          </SettingRow>

          <SettingRow
            label={t('Text Selection Trigger')}
            hint={t('How selection actions appear on webpages')}
          >
            <SelectField
              value={config.selectionTriggerMode || 'minimal'}
              onChange={(value) => updateConfig({ selectionTriggerMode: value })}
              options={selectionTriggerOptions}
              minWidth="220px"
            />
          </SettingRow>

          <ToggleRow
            label={t('Protect unsent long drafts')}
            hint={t('Back up long webpage inputs locally in extension storage (opt-in, 7-day expiry, excludes passwords & protected AI sites)')}
            checked={config.inputDraftGuardEnabled === true}
            onChange={(value) => updateConfig({ inputDraftGuardEnabled: value })}
          />
        </SettingSection>

        <Divider />

        <SettingSection title={t('Context Menu')}>
          <ToggleRow
            label={t('Hide context menu of this extension')}
            hint={t('Removes the ChatGPTBox entries from the browser right-click menu')}
            checked={config.hideContextMenu === true}
            onChange={async (value) => {
              await updateConfig({ hideContextMenu: value })
              Browser.runtime.sendMessage({ type: RuntimeMessage.RefreshMenu }).catch(() => {})
            }}
          />
        </SettingSection>
      </div>

      <div className="settings-card space-y-3" id="keyboard-shortcuts">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider inline-flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5" />
              {t('Keyboard Shortcuts')}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t('Global commands registered by ChatGPTBox. Managed by your browser.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void openBrowserShortcuts()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-border bg-card hover:bg-secondary text-foreground transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {t('Customize in Browser')}
          </button>
        </div>

        {shortcutNotice && (
          <p role="status" className="text-xs text-muted-foreground">
            {shortcutNotice}
          </p>
        )}

        <div className="rounded-xl border border-border divide-y divide-border/70 bg-secondary/30">
          {commands.length === 0 ? (
            <div className="px-3.5 py-2.5 text-xs text-muted-foreground">
              {t('Open your browser extension shortcuts page to view or assign keys.')}
            </div>
          ) : (
            commands.map((cmd) => (
              <div
                key={cmd.name}
                className="flex items-center justify-between gap-3 px-3.5 py-2 text-sm"
              >
                <span className="text-foreground">
                  {t(cmd.description || menuConfig[cmd.name]?.label || cmd.name)}
                </span>
                {cmd.shortcut ? (
                  <kbd className="px-2 py-0.5 text-xs font-mono rounded-md bg-card border border-border text-foreground">
                    {cmd.shortcut}
                  </kbd>
                ) : (
                  <span className="text-xs text-muted-foreground">{t('Not set')}</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

GeneralTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
