import PropTypes from 'prop-types'
import { useMemo } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import {
  OUTBOUND_REDACTION_MODES,
  normalizeOutboundRedactionMode,
} from '../../../config/native-chatgpt.mjs'
import { buildEngineOptions } from '../../../config/engine-options.mjs'
import { isLocalEngineSelection } from '../../../services/outbound-redaction.mjs'
import { SettingRow } from '../../../popup/components/SettingComponents.jsx'

export function OutboundPolicyPanel({ config, updateConfig }) {
  const { t } = useTranslation()
  const outboundMode = normalizeOutboundRedactionMode(config.outboundRedactionMode)
  const localEngineOptions = useMemo(
    () =>
      buildEngineOptions(config, t).filter((opt) => isLocalEngineSelection(opt.value, config)),
    [config, t],
  )

  return (
    <>
      <SettingRow
        label={t('Outbound prompt redaction')}
        hint={t(
          'Check prompts sent via Command Bar, Inline Bubble, and Side Panel before cloud egress',
        )}
      >
        <select
          value={outboundMode}
          onChange={(e) => updateConfig({ outboundRedactionMode: e.currentTarget.value })}
          className="h-9 px-3 text-sm bg-input border border-border rounded-lg text-foreground"
        >
          {OUTBOUND_REDACTION_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(
                mode === 'off'
                  ? 'Off'
                  : mode === 'warn'
                  ? 'Warn & confirm before sending'
                  : mode === 'redact'
                  ? 'Auto-redact non-secrets, confirm secrets'
                  : 'Local Ollama only when sensitive',
              )}
            </option>
          ))}
        </select>
      </SettingRow>

      <SettingRow
        label={t('Local fallback model')}
        hint={t('Used when switching sensitive prompts to a local Ollama model')}
      >
        <select
          value={config.localFallbackEngine || ''}
          onChange={(e) => updateConfig({ localFallbackEngine: e.currentTarget.value })}
          className="h-9 px-3 text-sm bg-input border border-border rounded-lg text-foreground"
        >
          <option value="">{t('Auto-detect enabled Ollama model')}</option>
          {localEngineOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label || opt.value}
            </option>
          ))}
        </select>
      </SettingRow>
    </>
  )
}

OutboundPolicyPanel.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
