import PropTypes from 'prop-types'
import { useMemo } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import {
  Cpu,
  Globe,
  Wrench,
  SlidersHorizontal,
  ShieldCheck,
  ChevronRight,
} from 'lucide-react'
import { SettingRow, SettingSection, Divider } from './SettingComponents.jsx'
import { SelectField } from './SelectField.jsx'
import { SearchableSelect } from './SearchableSelect.jsx'
import { ThemeSwitcher } from '../../components/ThemeSwitcher.jsx'
import { applyPreferredLanguage, buildLanguageOptions } from './preferred-language.mjs'
import { buildEngineOptions, patchEngineSelection } from '../../config/engine-options.mjs'
import { getSelectionString } from '../../config/engine-selection.mjs'
import { TriggerMode } from '../../config/constants.mjs'

/**
 * QuickSettingsTab - the popup's settings view. Only the controls people
 * reach for daily (engine, theme, trigger, language), plus a map of the
 * feature domains that deep-link into the full settings center. The popup
 * stays lean; depth lives in options.html.
 */
export function QuickSettingsTab({ config, updateConfig, openFullSettings }) {
  const { t, i18n } = useTranslation()

  const engineOptions = useMemo(() => buildEngineOptions(config, t), [config, t])
  const languageOptions = useMemo(() => buildLanguageOptions(t), [t])

  const selectedModelName = getSelectionString(config)

  const handleModelChange = (modelName) => {
    updateConfig(patchEngineSelection(modelName))
  }

  const sections = [
    {
      id: 'general',
      icon: SlidersHorizontal,
      label: t('General & Appearance'),
      hint: t('Trigger, language, theme, windows'),
    },
    {
      id: 'engines',
      icon: Cpu,
      label: t('Engines & Models'),
      hint: t('Providers, keys, web engines'),
    },
    {
      id: 'functions',
      icon: Wrench,
      label: t('Functions'),
      hint: t('Manage functions and entries'),
    },
    {
      id: 'sites',
      icon: Globe,
      label: t('Sites & Integrations'),
      hint: t('Adapters, extractors, ChatGPT site'),
    },
    {
      id: 'advanced',
      icon: ShieldCheck,
      label: t('Privacy, Bridge & Data'),
      hint: t('API bridge, privacy, backup, reset'),
    },
  ]

  return (
    <div className="space-y-4">
      <SettingSection title={t('Engine')}>
        <SettingRow label={t('Default engine')} hint={t('Select provider / model')}>
          <SearchableSelect
            value={selectedModelName}
            onChange={handleModelChange}
            options={engineOptions}
            placeholder={t('Select…')}
            searchPlaceholder={t('Search…')}
            minWidth="220px"
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection title={t('Preferences')}>
        <SettingRow label={t('Theme')} hint={t('Appearance mode')}>
          <ThemeSwitcher
            value={config.themeMode}
            onChange={(value) => updateConfig({ themeMode: value })}
            showLabels={false}
            size="sm"
          />
        </SettingRow>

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
            onChange={(key) => applyPreferredLanguage(key, { config, updateConfig, i18n })}
            options={languageOptions}
            minWidth="200px"
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection title={t('All Settings')}>
        <div className="rounded-xl border border-border bg-card/60 divide-y divide-border/60 overflow-hidden">
          {sections.map((section) => {
            const Icon = section.icon
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => openFullSettings?.(section.id)}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60 transition-colors"
              >
                <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-foreground">{section.label}</span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {section.hint}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </button>
            )
          })}
        </div>
      </SettingSection>
    </div>
  )
}

QuickSettingsTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  openFullSettings: PropTypes.func,
}
