import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { X } from 'lucide-react'
import { useTheme } from '../../hooks/use-theme.mjs'
import { getUserConfig } from '../../config/storage.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'

const WebJumpBackNotification = (props) => {
  const { t } = useTranslation()
  const [theme] = useTheme()
  const [visible, setVisible] = useState(true)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    const mount = props.container?.shadowRoot?.querySelector('[data-chatgptbox-shadow-mount]')
    if (mount) mount.dataset.theme = theme
    if (props.container) props.container.dataset.theme = theme
  }, [theme, props.container])

  useEffect(() => {
    if (!visible || paused) return undefined
    const timer = setTimeout(() => {
      setVisible(false)
      props.container?.remove?.()
    }, 7000)
    return () => clearTimeout(timer)
  }, [visible, paused, props.container])

  if (!visible) return null

  const buttonStyle = {
    padding: '4px 10px',
    border: '1px solid var(--border, #d7e0ea)',
    borderRadius: '999px',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    color: 'var(--foreground, #1c2024)',
    backgroundColor: 'var(--secondary, #f6f8fb)',
    fontSize: '12px',
    fontWeight: 500,
    lineHeight: 1.3,
  }

  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{
        position: 'fixed',
        top: '16px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 2147483647,
        width: 'min(440px, calc(100vw - 24px))',
        padding: '12px 14px',
        borderRadius: '14px',
        border: '1px solid var(--border, #d7e0ea)',
        background: 'var(--card, #ffffff)',
        color: 'var(--foreground, #1c2024)',
        boxShadow: 'var(--shadow-xl, 0 18px 42px rgba(15, 23, 42, 0.16))',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '12px',
        justifyContent: 'space-between',
        fontSize: '13px',
        lineHeight: 1.45,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        {props.chatgptMode
          ? t('Please keep this tab open. You can now use the web mode of ChatGPTBox')
          : t('You have successfully logged in for ChatGPTBox and can now return')}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
        {props.chatgptMode && (
          <button
            type="button"
            style={buttonStyle}
            onClick={() => {
              void Browser.runtime.sendMessage({
                type: RuntimeMessage.PinTab,
                data: { saveAsChatgptConfig: true },
              })
            }}
          >
            {t('Pin Tab')}
          </button>
        )}
        <button
          type="button"
          style={{
            ...buttonStyle,
            backgroundColor: 'var(--primary, #0071e3)',
            borderColor: 'var(--primary, #0071e3)',
            color: 'var(--primary-foreground, #ffffff)',
          }}
          onClick={async () => {
            void Browser.runtime.sendMessage({
              type: RuntimeMessage.ActivateUrl,
              data: { tabId: (await getUserConfig()).notificationJumpBackTabId },
            })
          }}
        >
          {t('Go Back')}
        </button>
        <button
          type="button"
          aria-label={t('Close')}
          title={t('Close')}
          onClick={() => {
            setVisible(false)
            props.container?.remove?.()
          }}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--muted-foreground, #5b6470)',
            cursor: 'pointer',
            padding: '4px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}

WebJumpBackNotification.propTypes = {
  container: PropTypes.object.isRequired,
  chatgptMode: PropTypes.bool,
}

export default WebJumpBackNotification
