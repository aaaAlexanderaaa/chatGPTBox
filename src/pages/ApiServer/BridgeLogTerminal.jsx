import PropTypes from 'prop-types'
import { useEffect, useRef } from 'preact/hooks'
import { useTranslation } from 'react-i18next'

export function BridgeLogTerminal({ logs, onClear }) {
  const { t } = useTranslation()
  const logsEndRef = useRef(null)

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  return (
    <section className="api-server-logs">
      <h3>
        {t('Log')}
        {logs.length > 0 && (
          <button type="button" className="btn-clear-logs" onClick={onClear}>
            {t('Clear')}
          </button>
        )}
      </h3>
      <div className="log-container">
        {logs.length === 0 && <div className="log-empty">{t('No log entries yet.')}</div>}
        {logs.map((entry, i) => (
          <div key={i} className={`log-entry log-${entry.type}`}>
            <span className="log-time">{entry.time.split('T')[1].split('.')[0]}</span>
            <span className="log-msg">{entry.msg}</span>
          </div>
        ))}
        <div ref={logsEndRef} />
      </div>
    </section>
  )
}

BridgeLogTerminal.propTypes = {
  logs: PropTypes.arrayOf(
    PropTypes.shape({
      time: PropTypes.string.isRequired,
      msg: PropTypes.string.isRequired,
      type: PropTypes.string.isRequired,
    }),
  ).isRequired,
  onClear: PropTypes.func.isRequired,
}
