import PropTypes from 'prop-types'
import { useMemo } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Sun, Moon, Monitor } from 'lucide-react'
import { applyPreferredLanguage } from './preferred-language.mjs'
import { buildEngineOptions } from '../../config/engine-options.mjs'
import { getSelectionString } from '../../config/engine-selection.mjs'
import { preferredLanguageKey } from '../../config/language-preference.mjs'
import { formatCompactEngineLabel } from '../health-lights.mjs'
import { cn } from '../../utils/cn.mjs'

function CompactPillGroup({ options, value, onChange, ariaLabel }) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-muted/80 border border-border/70"
    >
      {options.map((opt) => {
        const Icon = opt.icon
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors whitespace-nowrap',
              active
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="w-3 h-3 shrink-0" />}
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

CompactPillGroup.propTypes = {
  options: PropTypes.arrayOf(
    PropTypes.shape({
      value: PropTypes.string.isRequired,
      label: PropTypes.string.isRequired,
      icon: PropTypes.elementType,
    }),
  ).isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  ariaLabel: PropTypes.string,
}

/**
 * QuickSettingsTab - Compact 1-screen quick controls for Surface 3 (Popup Hub):
 * Theme (Light / Dark / Auto), Language (EN / 简体 / 繁體),
 * Selection trigger (Minimal / Modifier / Off), and Fast/Deep track selectors.
 */
export function QuickSettingsTab({ config, updateConfig }) {
  const { t, i18n } = useTranslation()

  const engineOptions = useMemo(() => buildEngineOptions(config, t), [config, t])
  const defaultSelection = getSelectionString(config)
  const defaultShort = formatCompactEngineLabel(defaultSelection) || t('Default')

  const activeLang = preferredLanguageKey(config || {})

  const themeOptions = useMemo(
    () => [
      { value: 'light', label: t('Light'), icon: Sun },
      { value: 'dark', label: t('Dark'), icon: Moon },
      { value: 'auto', label: t('Auto'), icon: Monitor },
    ],
    [t],
  )

  const langOptions = useMemo(
    () => [
      { value: 'en', label: 'EN' },
      { value: 'zh', label: '简体' },
      { value: 'zhHant', label: '繁體' },
    ],
    [],
  )

  const triggerOptions = useMemo(
    () => [
      { value: 'minimal', label: t('Minimal') },
      { value: 'modifier', label: t('Modifier') },
      { value: 'off', label: t('Off') },
    ],
    [t],
  )

  const trackSelectOptions = (selectedValue) => {
    const base = [
      {
        value: '',
        label: `${t('Default')} (${defaultShort})`,
      },
      ...engineOptions.map((opt) => ({
        value: opt.value,
        label: opt.label || opt.value,
      })),
    ]
    if (selectedValue && !base.some((o) => o.value === selectedValue)) {
      base.push({ value: selectedValue, label: selectedValue })
    }
    return base
  }

  const fastOptions = useMemo(
    () => trackSelectOptions(config?.fastEngineSelection || ''),
    [engineOptions, config?.fastEngineSelection, defaultShort, t],
  )
  const deepOptions = useMemo(
    () => trackSelectOptions(config?.deepEngineSelection || ''),
    [engineOptions, config?.deepEngineSelection, defaultShort, t],
  )

  return (
    <div
      className="rounded-xl border border-border bg-card p-3 space-y-2.5"
      role="region"
      aria-label={t('Quick controls')}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{t('Theme')}</span>
        <CompactPillGroup
          ariaLabel={t('Theme')}
          options={themeOptions}
          value={config?.themeMode || 'auto'}
          onChange={(value) => updateConfig({ themeMode: value })}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{t('Language')}</span>
        <CompactPillGroup
          ariaLabel={t('Language')}
          options={langOptions}
          value={activeLang}
          onChange={(key) => void applyPreferredLanguage(key, { config, updateConfig, i18n })}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{t('Selection trigger')}</span>
        <CompactPillGroup
          ariaLabel={t('Selection trigger')}
          options={triggerOptions}
          value={config?.selectionTriggerMode || 'minimal'}
          onChange={(value) => updateConfig({ selectionTriggerMode: value })}
        />
      </div>

      <div className="pt-2 border-t border-border/60 grid grid-cols-2 gap-2">
        <label className="space-y-1 min-w-0">
          <span className="block text-[11px] font-medium text-muted-foreground">
            {t('Fast track')}
          </span>
          <select
            aria-label={t('Fast track')}
            value={config?.fastEngineSelection || ''}
            onChange={(e) => updateConfig({ fastEngineSelection: e.currentTarget.value })}
            className="w-full h-7 px-2 text-xs rounded-lg border border-border bg-input text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary truncate"
          >
            {fastOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 min-w-0">
          <span className="block text-[11px] font-medium text-muted-foreground">
            {t('Deep track')}
          </span>
          <select
            aria-label={t('Deep track')}
            value={config?.deepEngineSelection || ''}
            onChange={(e) => updateConfig({ deepEngineSelection: e.currentTarget.value })}
            className="w-full h-7 px-2 text-xs rounded-lg border border-border bg-input text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary truncate"
          >
            {deepOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  )
}

QuickSettingsTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  openFullSettings: PropTypes.func,
}
