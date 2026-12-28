import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'

export const HISTORY_LIBRARY_OPTIONS_PATH =
  'options.html?tab=data&section=chatgpt-history-library#chatgpt-history-library'

export const GATEWAY_SETTINGS_OPTIONS_PATH = 'options.html?tab=gateway'

export function BridgeQuickLinksCard({ port }) {
  const { t } = useTranslation()
  const showPort = port !== 18080

  const openOptionsPath = (path) => {
    void Browser.tabs.create({
      url: Browser.runtime.getURL(path),
    })
  }

  return (
    <>
      <section className="api-server-links">
        <div className="api-server-links-header">
          <div>
            <h3>{t('Settings & History Library')}</h3>
            <p className="api-server-links-desc">
              {t(
                'Configure external engine access in Gateway Settings, or manage ChatGPT and Gemini history sync and backup in Settings → Data, History & Diagnostics.',
              )}
            </p>
          </div>
          <div className="api-server-links-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => openOptionsPath(GATEWAY_SETTINGS_OPTIONS_PATH)}
            >
              {t('Gateway Settings')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => openOptionsPath(HISTORY_LIBRARY_OPTIONS_PATH)}
            >
              {t('Open History Library')}
            </button>
          </div>
        </div>
      </section>

      <section className="api-server-usage">
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            {t('Usage & setup guide')}
          </summary>
          <ol style={{ marginTop: '10px' }}>
            <li>{t('Enable the API Server Bridge above or in Settings → Local API & MCP')}</li>
            <li>
              {t('Run in a terminal')}:{' '}
              <code>npm run api-server{showPort ? ` -- --port ${port}` : ''}</code>
            </li>
            <li>{t('Copy the bridge token it prints into the field above')}</li>
            <li>
              {t(
                'Copy the separate API token into the API token field for health and conversation requests',
              )}
            </li>
            <li>
              {t(
                'In Settings → Local API & MCP, allow external API access for the engines you need.',
              )}
            </li>
            <li>
              {t('Keep this page open to connect the API server to the enabled web engines.')}
            </li>
            <li>{t('Sign in to the website of each web engine you want to use.')}</li>
            <li>
              {t('Send requests to')} <code>http://127.0.0.1:{port}/v1/chat/completions</code>
            </li>
          </ol>
          <details>
            <summary>{t('Example curl command')}</summary>
            <pre>{`curl http://127.0.0.1:${port}/v1/chat/completions \\
  -H "Authorization: Bearer <API token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-6-thinking",
    "reasoning_effort": "xhigh",
    "messages": [{"role": "user", "content": "Hello!"}],
    "stream": false
  }'`}</pre>
          </details>
          <details>
            <summary>{t('Configuration')}</summary>
            <div className="config-help">
              <p>
                <strong>{t('Port')}:</strong>{' '}
                {t(
                  'Change the port above or in Settings → Local API & MCP, or start the server with',
                )}{' '}
                <code>--port &lt;number&gt;</code> /{' '}
                <code>CHATGPT_GATEWAY_PORT=&lt;number&gt;</code>.
              </p>
              <p>
                <strong>{t('Bridge Token')}:</strong> {t('Stored in')}{' '}
                <code>~/.chatgptbox/gateway-bridge-token</code>; {t('guards the bridge WebSocket.')}
              </p>
              <p>
                <strong>{t('API Bearer Token')}:</strong> {t('Stored in')}{' '}
                <code>~/.chatgptbox/gateway-api-token</code>;{' '}
                {t('sent by HTTP clients, MCP, and Drafts as')}{' '}
                <code>Authorization: Bearer &lt;API token&gt;</code>.
              </p>
              <p>
                <strong>{t('Status and health')}:</strong> {t('Visit')}{' '}
                <code>http://127.0.0.1:{port}/status</code> /{' '}
                <code>http://127.0.0.1:{port}/health</code>.
              </p>
            </div>
          </details>
        </details>
      </section>
    </>
  )
}

BridgeQuickLinksCard.propTypes = {
  port: PropTypes.number.isRequired,
}
