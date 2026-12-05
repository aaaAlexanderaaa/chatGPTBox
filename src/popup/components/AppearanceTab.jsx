import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import { SettingRow, SettingSection, Divider } from './SettingComponents.jsx'
import { SelectField } from './SelectField.jsx'
import { ThemeSwitcher } from '../../components/ThemeSwitcher.jsx'
import { cn } from '../../utils/cn.mjs'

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
 * AppearanceTab - everything about how the product looks: theme mode,
 * accent color per theme, and code highlighting themes.
 */
export function AppearanceTab({ config, updateConfig }) {
  const { t } = useTranslation()
  const codeThemeOptions = CODE_THEME_OPTIONS.map((opt) => ({
    value: opt.value,
    label: t(opt.label),
  }))

  return (
    <div className="space-y-4">
      <SettingSection title={t('Theme')} description={t('Appearance mode')}>
        <SettingRow label={t('Theme')} hint={t('Follow the system or lock a theme')}>
          <ThemeSwitcher
            value={config.themeMode}
            onChange={(value) => updateConfig({ themeMode: value })}
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('Accent')}
        description={t('Bubble / highlight color, picked per theme')}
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
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('Code Theme')}
        description={t('Syntax highlighting for code blocks')}
      >
        <SettingRow label={t('Code Theme (Light)')} hint={t('Used in light theme')}>
          <SelectField
            value={config.codeThemeLight || 'github-light'}
            onChange={(value) => updateConfig({ codeThemeLight: value })}
            options={codeThemeOptions}
            minWidth="220px"
          />
        </SettingRow>

        <SettingRow label={t('Code Theme (Dark)')} hint={t('Used in dark theme')}>
          <SelectField
            value={config.codeThemeDark || 'github-dark'}
            onChange={(value) => updateConfig({ codeThemeDark: value })}
            options={codeThemeOptions}
            minWidth="220px"
          />
        </SettingRow>
      </SettingSection>
    </div>
  )
}

AppearanceTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
