import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import {
  SettingRow,
  SettingSection,
  ToggleRow,
  NumberRow,
  DisclosureSection,
  Divider,
} from './SettingComponents.jsx'
import { SelectField } from './SelectField.jsx'
import { ThemeSwitcher } from '../../components/ThemeSwitcher.jsx'
import { cn } from '../../utils/cn.mjs'
import { parseIntWithClamp } from '../../utils/index.mjs'
import {
  DEFAULT_ANSWER_SCROLL_MARGIN,
  DEFAULT_FLOATING_WINDOW_HEIGHT,
  DEFAULT_FLOATING_WINDOW_WIDTH,
  MAX_ANSWER_SCROLL_MARGIN,
  MAX_FLOATING_WINDOW_HEIGHT,
  MAX_FLOATING_WINDOW_WIDTH,
  MIN_ANSWER_SCROLL_MARGIN,
  MIN_FLOATING_WINDOW_HEIGHT,
  MIN_FLOATING_WINDOW_WIDTH,
} from '../../config/limits.mjs'

const CODE_THEME_OPTIONS = [
  { value: 'github-dark', label: 'GitHub Dark' },
  { value: 'github-light', label: 'GitHub Light' },
  { value: 'monokai', label: 'Monokai' },
  { value: 'dracula', label: 'Dracula' },
  { value: 'nord', label: 'Nord' },
]

const ACCENT_OPTIONS = [
  { value: 'blue', label: 'Blue', swatch: '#0071e3' },
  { value: 'teal', label: 'Teal', swatch: '#0d746e' },
  { value: 'purple', label: 'Purple', swatch: '#6e36c9' },
  { value: 'green', label: 'Green', swatch: '#18794e' },
  { value: 'orange', label: 'Orange', swatch: '#a84b00' },
  { value: 'rose', label: 'Rose', swatch: '#c62441' },
]

const ACCENT_STRENGTH_OPTIONS = [
  { value: 'soft', label: 'Soft' },
  { value: 'normal', label: 'Normal' },
  { value: 'vivid', label: 'Deep' },
]

function AccentPicker({ value, strength, onPick, onStrength, t }) {
  const strengthOptions = ACCENT_STRENGTH_OPTIONS.map((opt) => ({
    value: opt.value,
    label: t(opt.label),
  }))
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <div className="flex gap-1.5">
        {ACCENT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onPick(opt.value)}
            className={cn(
              'w-6 h-6 rounded-full transition-all',
              (value || 'blue') === opt.value
                ? 'ring-2 ring-offset-2 ring-offset-background ring-foreground/60'
                : 'ring-1 ring-transparent hover:ring-border',
            )}
            style={{ backgroundColor: opt.swatch }}
            title={t(opt.label)}
            aria-label={t(opt.label)}
            aria-pressed={(value || 'blue') === opt.value}
          />
        ))}
      </div>
      <SelectField
        value={strength || 'normal'}
        onChange={onStrength}
        options={strengthOptions}
        minWidth="120px"
      />
    </div>
  )
}

AccentPicker.propTypes = {
  value: PropTypes.string,
  strength: PropTypes.string,
  onPick: PropTypes.func.isRequired,
  onStrength: PropTypes.func.isRequired,
  t: PropTypes.func.isRequired,
}

/**
 * AppearanceTab - Focused single-screen Appearance & Interaction page:
 * Theme & Send shortcut + core window toggles upfront; Accent/Code theme details
 * and window dimensions/scroll tolerance cleanly tucked into collapsible drawers.
 */
export function AppearanceTab({ config, updateConfig, expandedSection = '', openNonce = 0 }) {
  const { t } = useTranslation()
  const codeThemeOptions = CODE_THEME_OPTIONS.map((opt) => ({
    value: opt.value,
    label: t(opt.label),
  }))

  const floatingWidth = parseIntWithClamp(
    config.floatingWindowWidth,
    DEFAULT_FLOATING_WINDOW_WIDTH,
    MIN_FLOATING_WINDOW_WIDTH,
    MAX_FLOATING_WINDOW_WIDTH,
  )
  const floatingHeight = parseIntWithClamp(
    config.floatingWindowHeight,
    DEFAULT_FLOATING_WINDOW_HEIGHT,
    MIN_FLOATING_WINDOW_HEIGHT,
    MAX_FLOATING_WINDOW_HEIGHT,
  )
  const scrollMargin = parseIntWithClamp(
    config.answerScrollMargin,
    DEFAULT_ANSWER_SCROLL_MARGIN,
    MIN_ANSWER_SCROLL_MARGIN,
    MAX_ANSWER_SCROLL_MARGIN,
  )

  const accentSummary = `${t(
    ACCENT_OPTIONS.find((o) => o.value === (config.accentColorLight || 'blue'))?.label || 'Blue',
  )} / ${t(
    CODE_THEME_OPTIONS.find((o) => o.value === (config.codeThemeLight || 'github-light'))?.label ||
      'GitHub Light',
  )}`

  const windowDetailSummary = `${floatingWidth}×${floatingHeight}px · ${t('Scroll margin')} ${scrollMargin}px`

  return (
    <div className="space-y-4">
      <div className="settings-card space-y-4">
        <SettingSection title={t('Theme & Input')}>
          <SettingRow label={t('Theme')} hint={t('Follow the system or lock a theme')}>
            <ThemeSwitcher
              value={config.themeMode}
              onChange={(value) => updateConfig({ themeMode: value })}
            />
          </SettingRow>

          <SettingRow
            label={t('Send message shortcut')}
            hint={t('Key combination used to submit chat inputs')}
          >
            <SelectField
              value={config.sendMessageShortcut || 'enter'}
              onChange={(value) => updateConfig({ sendMessageShortcut: value })}
              options={[
                { value: 'enter', label: t('Enter to send (Shift+Enter for newline)') },
                { value: 'mod+enter', label: t('Cmd/Ctrl+Enter to send (Enter for newline)') },
              ]}
              minWidth="260px"
            />
          </SettingRow>
        </SettingSection>

        <Divider />

        <SettingSection
          title={t('Windows & Interaction')}
          description={t('How chat windows open and behave while you browse')}
        >
          <ToggleRow
            label={t('Always display floating window, disable sidebar for all site adapters')}
            checked={config.alwaysFloatingSidebar === true}
            onChange={(value) => updateConfig({ alwaysFloatingSidebar: value })}
          />
          <ToggleRow
            label={t('Always pin floating window')}
            checked={config.alwaysPinWindow === true}
            onChange={(value) => updateConfig({ alwaysPinWindow: value })}
          />
          <ToggleRow
            label={t('Lock scrollbar while answering')}
            checked={config.lockWhenAnswer !== false}
            onChange={(value) => updateConfig({ lockWhenAnswer: value })}
          />
          <ToggleRow
            label={t('Focus input after answer')}
            checked={config.focusAfterAnswer !== false}
            onChange={(value) => updateConfig({ focusAfterAnswer: value })}
          />
          <ToggleRow
            label={t('Allow ESC to close windows')}
            checked={config.allowEscToCloseAll === true}
            onChange={(value) => updateConfig({ allowEscToCloseAll: value })}
          />
          <ToggleRow
            label={t('Selection tools next to input box')}
            checked={config.selectionToolsNextToInputBox === true}
            onChange={(value) => updateConfig({ selectionToolsNextToInputBox: value })}
          />
        </SettingSection>
      </div>

      <DisclosureSection
        id="accent-code-theme"
        title={t('Accent Color & Code Highlighting')}
        summary={accentSummary}
        forceOpen={expandedSection === 'accent-code-theme'}
        openNonce={openNonce}
      >
        <SettingRow label={t('Accent (Light)')} hint={t('Used in light theme')}>
          <AccentPicker
            value={config.accentColorLight}
            strength={config.accentStrengthLight}
            onPick={(value) => updateConfig({ accentColorLight: value })}
            onStrength={(value) => updateConfig({ accentStrengthLight: value })}
            t={t}
          />
        </SettingRow>
        <SettingRow label={t('Accent (Dark)')} hint={t('Used in dark theme')}>
          <AccentPicker
            value={config.accentColorDark}
            strength={config.accentStrengthDark}
            onPick={(value) => updateConfig({ accentColorDark: value })}
            onStrength={(value) => updateConfig({ accentStrengthDark: value })}
            t={t}
          />
        </SettingRow>
        <Divider className="my-2" />
        <SettingRow label={t('Code Theme (Light)')} hint={t('Syntax highlighting in light theme')}>
          <SelectField
            value={config.codeThemeLight || 'github-light'}
            onChange={(value) => updateConfig({ codeThemeLight: value })}
            options={codeThemeOptions}
            minWidth="220px"
          />
        </SettingRow>
        <SettingRow label={t('Code Theme (Dark)')} hint={t('Syntax highlighting in dark theme')}>
          <SelectField
            value={config.codeThemeDark || 'github-dark'}
            onChange={(value) => updateConfig({ codeThemeDark: value })}
            options={codeThemeOptions}
            minWidth="220px"
          />
        </SettingRow>
      </DisclosureSection>

      <DisclosureSection
        id="window-layout-advanced"
        title={t('Window Dimensions & Search Placement')}
        summary={windowDetailSummary}
        forceOpen={expandedSection === 'window-layout-advanced'}
        openNonce={openNonce}
      >
        <ToggleRow
          label={t('Insert ChatGPT at the top of search results')}
          checked={config.insertAtTop === true}
          onChange={(value) => updateConfig({ insertAtTop: value })}
        />
        <ToggleRow
          label={t('Always Create New Conversation Window')}
          checked={config.alwaysCreateNewConversationWindow === true}
          onChange={(value) => updateConfig({ alwaysCreateNewConversationWindow: value })}
        />
        <NumberRow
          label={t('Floating window width (px)')}
          hint={t('Default width for floating chat cards (320–1200)')}
          value={floatingWidth}
          min={MIN_FLOATING_WINDOW_WIDTH}
          max={MAX_FLOATING_WINDOW_WIDTH}
          step={10}
          onChange={(raw) =>
            updateConfig({
              floatingWindowWidth: parseIntWithClamp(
                raw,
                floatingWidth,
                MIN_FLOATING_WINDOW_WIDTH,
                MAX_FLOATING_WINDOW_WIDTH,
              ),
            })
          }
        />
        <NumberRow
          label={t('Floating window height (px)')}
          hint={t('Default height for floating chat cards (360–1100)')}
          value={floatingHeight}
          min={MIN_FLOATING_WINDOW_HEIGHT}
          max={MAX_FLOATING_WINDOW_HEIGHT}
          step={10}
          onChange={(raw) =>
            updateConfig({
              floatingWindowHeight: parseIntWithClamp(
                raw,
                floatingHeight,
                MIN_FLOATING_WINDOW_HEIGHT,
                MAX_FLOATING_WINDOW_HEIGHT,
              ),
            })
          }
        />
        <NumberRow
          label={t('Auto-scroll lock threshold (px)')}
          hint={t('Distance from bottom where streaming output keeps following')}
          value={scrollMargin}
          min={MIN_ANSWER_SCROLL_MARGIN}
          max={MAX_ANSWER_SCROLL_MARGIN}
          step={20}
          onChange={(raw) =>
            updateConfig({
              answerScrollMargin: parseIntWithClamp(
                raw,
                scrollMargin,
                MIN_ANSWER_SCROLL_MARGIN,
                MAX_ANSWER_SCROLL_MARGIN,
              ),
            })
          }
        />
      </DisclosureSection>
    </div>
  )
}

AppearanceTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
