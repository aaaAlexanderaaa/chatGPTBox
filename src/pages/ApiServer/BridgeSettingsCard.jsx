import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'

export function BridgeSettingsCard({
  status,
  requestCount,
  enabled,
  port,
  portInput,
  bridgeToken,
  bridgeTokenInput,
  apiToken,
  apiTokenInput,
  onToggleEnabled,
  onPortInputChange,
  onSavePort,
  onConnect,
  onDisconnect,
  onBridgeTokenInputChange,
  onSaveBridgeToken,
  onApiTokenInputChange,
  onSaveApiToken,
}) {
  const { t } = useTranslation()

  const statusClass =
    status === 'connected'
      ? 'status-dot--connected'
      : status === 'connecting'
      ? 'status-dot--connecting'
      : status === 'disabled'
      ? 'status-dot--disabled'
      : 'status-dot--error'

  return (
    <section className="api-server-status">
      <div className="status-row">
        <span className={`status-dot ${statusClass}`} />
        <span className="status-text">
          {t(`bridgeStatus.${status}`, { defaultValue: status })}
        </span>
        <span className="request-count">
          {t('{{count}} requests served', { count: requestCount })}
        </span>
      </div>

      <div className="control-row">
        <label className="toggle-label">
          <input type="checkbox" checked={!!enabled} onChange={onToggleEnabled} />
          <span>{t('Enable API Server Bridge')}</span>
        </label>
      </div>

      <div className="url-row">
        <label className="port-label" htmlFor="api-bridge-port">
          {t('Port')}:
        </label>
        <input
          id="api-bridge-port"
          type="text"
          value={portInput}
          onChange={(e) => onPortInputChange(e.target.value)}
          placeholder="18080"
          disabled={status === 'connected'}
          className="port-input"
        />
        {status !== 'connected' && portInput !== String(port) && (
          <button type="button" onClick={onSavePort} className="btn-save">
            {t('Save')}
          </button>
        )}
        {enabled && status === 'connected' ? (
          <button type="button" onClick={onDisconnect} className="btn-disconnect">
            {t('Disconnect')}
          </button>
        ) : enabled && status !== 'disabled' ? (
          <button type="button" onClick={onConnect} className="btn-connect">
            {t('Connect')}
          </button>
        ) : null}
      </div>

      <div className="url-row">
        <label className="port-label" htmlFor="api-bridge-token">
          {t('Bridge Token')}:
        </label>
        <input
          id="api-bridge-token"
          type="password"
          value={bridgeTokenInput}
          onChange={(e) => onBridgeTokenInputChange(e.target.value)}
          placeholder={t('Printed by npm run api-server')}
          className="token-input"
          autoComplete="off"
        />
        {bridgeTokenInput.trim() !== bridgeToken && (
          <button type="button" onClick={onSaveBridgeToken} className="btn-save">
            {t('Save')}
          </button>
        )}
      </div>

      <div className="url-row">
        <label className="port-label" htmlFor="api-bearer-token">
          {t('API Bearer Token')}:
        </label>
        <input
          id="api-bearer-token"
          type="password"
          value={apiTokenInput}
          onChange={(e) => onApiTokenInputChange(e.target.value)}
          placeholder="~/.chatgptbox/gateway-api-token"
          className="token-input"
          autoComplete="off"
        />
        {apiTokenInput.trim() !== apiToken && (
          <button type="button" onClick={onSaveApiToken} className="btn-save">
            {t('Save')}
          </button>
        )}
      </div>
    </section>
  )
}

BridgeSettingsCard.propTypes = {
  status: PropTypes.string.isRequired,
  requestCount: PropTypes.number.isRequired,
  enabled: PropTypes.bool,
  port: PropTypes.number.isRequired,
  portInput: PropTypes.string.isRequired,
  bridgeToken: PropTypes.string.isRequired,
  bridgeTokenInput: PropTypes.string.isRequired,
  apiToken: PropTypes.string.isRequired,
  apiTokenInput: PropTypes.string.isRequired,
  onToggleEnabled: PropTypes.func.isRequired,
  onPortInputChange: PropTypes.func.isRequired,
  onSavePort: PropTypes.func.isRequired,
  onConnect: PropTypes.func.isRequired,
  onDisconnect: PropTypes.func.isRequired,
  onBridgeTokenInputChange: PropTypes.func.isRequired,
  onSaveBridgeToken: PropTypes.func.isRequired,
  onApiTokenInputChange: PropTypes.func.isRequired,
  onSaveApiToken: PropTypes.func.isRequired,
}
