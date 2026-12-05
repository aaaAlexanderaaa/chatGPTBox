import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import { Download, Upload, RotateCcw, AlertTriangle, ExternalLink, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { SettingRow, SettingSection, ToggleRow, NumberRow, Divider } from './SettingComponents.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { parseIntWithClamp } from '../../utils/index.mjs'
import {
  DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
} from '../../config/limits.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'

/**
 * AdvancedTab - Privacy, Bridge & Data: local API Server Bridge, privacy links,
 * config backup/import, and inline reset confirmation.
 */
export function AdvancedTab({
  config,
  updateConfig,
  onExport,
  onImport,
  importError,
  onReset,
  onOpenSites,
}) {
  const { t } = useTranslation()
  const [confirmingReset, setConfirmingReset] = useState(false)

  const apiServerRequestTimeoutValue = parseIntWithClamp(
    config.apiServerRequestTimeoutSeconds,
    DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
    MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
    MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  )
  const apiServerThinkingTimeoutValue = parseIntWithClamp(
    config.apiServerThinkingTimeoutSeconds,
    DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
    MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
    MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  )

  return (
    <div className="space-y-5">
      <SettingSection
        id="api-server-bridge"
        title={t('API Server Bridge')}
        description={t('Local OpenAI-compatible endpoints for web engines')}
      >
        <ToggleRow
          label={t('Keep API Server chats in ChatGPT history')}
          hint={t(
            'ChatGPT-only. When enabled, bridge requests create visible chats in your ChatGPT history instead of privacy-cleaned temporary conversations',
          )}
          checked={config.apiServerKeepHistory === true}
          onChange={(value) => updateConfig({ apiServerKeepHistory: value })}
        />

        <NumberRow
          label={t('API request timeout (s)')}
          hint={t('How long the local API Server waits before failing non-thinking requests')}
          value={apiServerRequestTimeoutValue}
          min={MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS}
          max={MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS}
          step={15}
          onChange={(raw) =>
            updateConfig({
              apiServerRequestTimeoutSeconds: parseIntWithClamp(
                raw,
                apiServerRequestTimeoutValue,
                MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
                MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
              ),
            })
          }
          className="[&_input]:w-28"
        />

        <NumberRow
          label={t('Thinking request timeout (s)')}
          hint={t(
            'How long the local API Server waits before failing high-effort thinking requests',
          )}
          value={apiServerThinkingTimeoutValue}
          min={MIN_API_SERVER_THINKING_TIMEOUT_SECONDS}
          max={MAX_API_SERVER_THINKING_TIMEOUT_SECONDS}
          step={15}
          onChange={(raw) =>
            updateConfig({
              apiServerThinkingTimeoutSeconds: parseIntWithClamp(
                raw,
                apiServerThinkingTimeoutValue,
                MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
                MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
              ),
            })
          }
          className="[&_input]:w-28"
        />

        <SettingRow
          label={t('Open API Server Bridge')}
          hint={`${t('Current port')}: ${Number(config.apiServerPort) || 18080}`}
        >
          <Button
            variant="secondary"
            onClick={() => {
              Browser.runtime.sendMessage({ type: RuntimeMessage.OpenApiServer }).catch(() => {})
            }}
          >
            <ExternalLink className="w-4 h-4" />
            {t('Open')}
          </Button>
        </SettingRow>
      </SettingSection>

      {onOpenSites && (
        <>
          <Divider />
          <SettingSection
            title={t('Privacy')}
            description={t('Local-only clipboard redaction rules for chatgpt.com')}
          >
            <SettingRow
              label={t('Local paste check')}
              hint={
                config.chatgptNativePasteEnabled === true
                  ? t('Enabled on desktop Chromium chatgpt.com editors')
                  : t('Off by default; manage rules under Sites & Integrations')
              }
            >
              <Button variant="secondary" size="sm" onClick={onOpenSites}>
                <ShieldCheck className="w-3.5 h-3.5" />
                {t('Manage paste rules')}
              </Button>
            </SettingRow>
          </SettingSection>
        </>
      )}

      <Divider />

      <SettingSection title={t('Data')}>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={onExport} className="flex-1 min-w-[160px]">
            <Download className="w-4 h-4" />
            {t('Export Config')}
          </Button>
          <Button variant="secondary" onClick={onImport} className="flex-1 min-w-[160px]">
            <Upload className="w-4 h-4" />
            {t('Import Config')}
          </Button>
        </div>

        {importError ? (
          <p
            role="alert"
            className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2 mt-2"
          >
            {importError}
          </p>
        ) : null}

        {confirmingReset ? (
          <div
            role="alert"
            className="mt-3 rounded-xl border p-3.5 space-y-3"
            style={{
              background: 'var(--status-danger-bg)',
              borderColor: 'var(--status-danger-border)',
            }}
          >
            <p className="text-xs font-medium" style={{ color: 'var(--status-danger)' }}>
              {t('Are you sure you want to reset all settings?')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setConfirmingReset(false)
                  void onReset?.()
                }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('Confirm')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirmingReset(false)}>
                {t('Cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="destructive"
            onClick={() => setConfirmingReset(true)}
            className="w-full mt-3"
          >
            <RotateCcw className="w-4 h-4" />
            {t('Reset to Defaults')}
          </Button>
        )}
      </SettingSection>

      <div className="p-3 rounded-lg bg-secondary/70 border border-border">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
          <p className="text-xs text-muted-foreground">
            {t('Resetting restores all settings to their defaults. Local chat history is kept.')}
          </p>
        </div>
      </div>
    </div>
  )
}

AdvancedTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onExport: PropTypes.func,
  onImport: PropTypes.func,
  importError: PropTypes.string,
  onReset: PropTypes.func,
  onOpenSites: PropTypes.func,
}
