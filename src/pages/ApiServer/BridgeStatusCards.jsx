import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'

export function BridgeStatusCards({ config, serverHealth, diag }) {
  const { t } = useTranslation()
  const exposure = config?.engineExposure || {}

  const engines = [
    {
      id: 'chatgptweb',
      label: 'ChatGPT Web',
      enabled: config?.chatgptWebEnabled !== false,
      exposed: exposure.chatgptweb?.externalEnabled === true,
      reachability: diag
        ? diag.chatgptTabOk || diag.canFetchChatgpt
          ? 'ready'
          : 'blocked'
        : null,
    },
    {
      id: 'geminiweb',
      label: 'Gemini Web',
      enabled: config?.geminiWebEnabled === true,
      exposed: exposure.geminiweb?.externalEnabled === true,
      reachability: null,
    },
  ]

  return (
    <>
      {serverHealth && (
        <section className="api-server-health">
          <h3>{t('Server Health')}</h3>
          <div className="health-grid">
            <div className="health-item">
              <span className="health-label">{t('Status')}</span>
              <span className={`health-value health-${serverHealth.status}`}>
                {serverHealth.status}
              </span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Uptime')}</span>
              <span className="health-value">{serverHealth.server?.uptime}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Bridge')}</span>
              <span className="health-value">{serverHealth.bridge?.type || 'none'}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Total Requests')}</span>
              <span className="health-value">{serverHealth.stats?.total_requests}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Errors')}</span>
              <span
                className={`health-value ${
                  serverHealth.stats?.total_errors > 0 ? 'health-degraded' : ''
                }`}
              >
                {serverHealth.stats?.total_errors}
              </span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Pending')}</span>
              <span className="health-value">{serverHealth.stats?.pending_requests}</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Timeout')}</span>
              <span className="health-value">{serverHealth.timeouts?.request_seconds}s</span>
            </div>
            <div className="health-item">
              <span className="health-label">{t('Thinking Timeout')}</span>
              <span className="health-value">
                {serverHealth.timeouts?.thinking_request_seconds}s
              </span>
            </div>
          </div>
        </section>
      )}

      <section className="api-server-engines" aria-label={t('External Engine Access')}>
        <h3>{t('External Engine Access')}</h3>
        <div className="engine-status-grid">
          {engines.map((engine) => {
            const stateTone = !engine.enabled
              ? 'muted'
              : engine.reachability === 'blocked'
              ? 'warn'
              : engine.exposed
              ? 'ok'
              : 'muted'
            const stateLabel = !engine.enabled
              ? t('Engine off')
              : engine.exposed
              ? engine.reachability === 'blocked'
                ? t('Exposed · Sign in required')
                : t('Exposed to local API/MCP')
              : t('Local UI only')
            return (
              <div key={engine.id} className="engine-status-card">
                <div className="engine-status-head">
                  <span className="engine-status-name">{engine.label}</span>
                  <span className={`engine-status-badge engine-status-badge--${stateTone}`}>
                    {stateLabel}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {diag && !diag.chatgptTabOk && !diag.canFetchChatgpt && (
        <section className="api-server-warn">
          <strong>{t('ChatGPT Web models will not work yet.')}</strong>
          <p>
            {t(
              'This browser is blocking direct requests to chatgpt.com from the extension. Open chatgpt.com in a tab in this browser and sign in so requests can route through a background proxy tab.',
            )}{' '}
            <a href="https://chatgpt.com" target="_blank" rel="noreferrer">
              chatgpt.com
            </a>
          </p>
        </section>
      )}
    </>
  )
}

BridgeStatusCards.propTypes = {
  config: PropTypes.object,
  serverHealth: PropTypes.object,
  diag: PropTypes.object,
}
