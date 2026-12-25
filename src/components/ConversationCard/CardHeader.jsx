import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import FileSaver from 'file-saver'
import { render } from 'preact'
import { X, Pin, ExternalLink, PanelRight, Archive, ArrowDown, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { createElementAtPosition } from '../../utils'
import { attachContentShadowMount } from '../../content-script/shadow-mount.mjs'
import { resolveEffectiveTheme } from '../../content-script/shadow-host.mjs'
import FloatingToolbar from '../FloatingToolbar'
import DeleteButton from '../DeleteButton'
import {
  isUsingChatgptWebEngine,
  isUsingGeminiWebEngine,
} from '../../config/engine-selection.mjs'
import { geminiWebConversationUrl } from '../../config/gemini-web.mjs'
import { ModelPicker } from './ModelPicker.jsx'

const logo = Browser.runtime.getURL('logo.png')

let guardedFloatingToolbarComponent = null

// Registered by src/browser-assistant/outbound-guard.jsx (content-script-ui bundle)
// so CardHeader stays in shared.js without statically importing re2js.
export function registerGuardedFloatingToolbar(Component) {
  guardedFloatingToolbarComponent = typeof Component === 'function' ? Component : null
}

export function getRegisteredGuardedFloatingToolbar() {
  return guardedFloatingToolbarComponent
}

export function CardHeader({
  config,
  session,
  apiModes,
  isReady,
  readOnly,
  draggable,
  completeDraggable,
  closeable,
  dockable,
  notClampSize,
  pageMode,
  hasMessages,
  onClose,
  onDock,
  onSelectModel,
  onClearConversation,
  onStoreToPanel,
  onJumpToBottom,
  beforeSend,
}) {
  const { t } = useTranslation()

  return (
    <div
      className={draggable ? `gpt-header${completeDraggable ? ' draggable' : ''}` : 'gpt-header'}
      style="user-select:none;"
    >
      <span
        className="gpt-util-group"
        style={{
          padding: '0 0 0 4px',
          ...(notClampSize ? {} : { flexGrow: 1 }),
        }}
      >
        {closeable ? (
          <button
            type="button"
            className="gpt-util-icon"
            aria-label={t('Close the Window')}
            title={t('Close the Window')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        ) : dockable ? (
          <button
            type="button"
            className="gpt-util-icon"
            aria-label={t('Pin the Window')}
            title={t('Pin the Window')}
            onClick={onDock}
          >
            <Pin size={16} />
          </button>
        ) : (
          <img src={logo} style="user-select:none;width:20px;height:20px;" />
        )}
        <ModelPicker
          apiModes={apiModes}
          session={session}
          disabled={!isReady || readOnly}
          isReady={isReady}
          notClampSize={notClampSize}
          autoRegenAfterSwitchModel={config.autoRegenAfterSwitchModel}
          onSelectModel={onSelectModel}
        />
      </span>
      {draggable && !completeDraggable && (
        <div className="draggable" style={{ flexGrow: 2, cursor: 'move' }} />
      )}
      <span
        className="gpt-util-group"
        style={{
          padding: '0 4px 0 0',
          justifyContent: 'flex-end',
          flexGrow: draggable && !completeDraggable ? 0 : 1,
        }}
      >
        {!config.disableWebModeHistory &&
          session &&
          session.conversationId &&
          isUsingChatgptWebEngine(session) && (
            <a
              title={t('Continue on official website')}
              aria-label={t('Continue on official website')}
              href={'https://chatgpt.com/c/' + session.conversationId}
              target="_blank"
              rel="nofollow noopener noreferrer"
              className="gpt-util-icon"
              style="color: inherit;"
            >
              <ExternalLink size={16} />
            </a>
          )}
        {isUsingGeminiWebEngine(session) && session.geminiWebTabId && (
          <a
            title={t('Inspect the existing Gemini result on its website')}
            href={geminiWebConversationUrl(session)}
            target="_blank"
            rel="nofollow noopener noreferrer"
            className="gpt-util-icon"
            style="color: inherit;"
          >
            <ExternalLink size={16} />
          </a>
        )}
        {!pageMode && (
          <button
            type="button"
            className="gpt-util-icon"
            aria-label={t('Float the Window')}
            title={t('Float the Window')}
            onClick={() => {
              const position = { x: window.innerWidth / 2 - 300, y: window.innerHeight / 2 - 200 }
              const toolbarContainer = createElementAtPosition(position.x, position.y)
              toolbarContainer.className = 'chatgptbox-toolbar-container-not-queryable'
              const shadowMount = attachContentShadowMount(
                toolbarContainer,
                resolveEffectiveTheme(config, document),
              )
              const FloatToolbar = guardedFloatingToolbarComponent || FloatingToolbar
              const fallbackBeforeSend =
                !guardedFloatingToolbarComponent &&
                !beforeSend &&
                config?.outboundRedactionMode &&
                config.outboundRedactionMode !== 'off'
                  ? async () => ({
                      cancel: true,
                      reason: t('Outbound redaction blocked this message.'),
                    })
                  : beforeSend
              render(
                <FloatToolbar
                  session={session}
                  selection=""
                  container={toolbarContainer}
                  closeable={true}
                  triggered={true}
                  {...(!guardedFloatingToolbarComponent && fallbackBeforeSend
                    ? { beforeSend: fallbackBeforeSend }
                    : {})}
                />,
                shadowMount,
              )
            }}
          >
            <PanelRight size={16} />
          </button>
        )}
        <DeleteButton size={16} text={t('Clear Conversation')} onConfirm={onClearConversation} />
        {!pageMode && (
          <button
            type="button"
            aria-label={t('Store to Independent Conversation Page')}
            title={t('Store to Independent Conversation Page')}
            className="gpt-util-icon"
            onClick={onStoreToPanel}
          >
            <Archive size={16} />
          </button>
        )}
        {hasMessages && (
          <button
            type="button"
            aria-label={t('Jump to bottom')}
            title={t('Jump to bottom')}
            className="gpt-util-icon"
            onClick={onJumpToBottom}
          >
            <ArrowDown size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label={t('Save Conversation')}
          title={t('Save Conversation')}
          className="gpt-util-icon"
          onClick={() => {
            let output = ''
            session.conversationRecords.forEach((data) => {
              output += `${t('Question')}:\n\n${data.question}\n\n${t('Answer')}:\n\n${
                data.answer
              }\n\n<hr/>\n\n`
            })
            const blob = new Blob([output], { type: 'text/plain;charset=utf-8' })
            FileSaver.saveAs(blob, 'conversation.md')
          }}
        >
          <Download size={16} />
        </button>
      </span>
    </div>
  )
}

CardHeader.propTypes = {
  config: PropTypes.object.isRequired,
  session: PropTypes.object.isRequired,
  apiModes: PropTypes.array.isRequired,
  isReady: PropTypes.bool,
  readOnly: PropTypes.bool,
  draggable: PropTypes.bool,
  completeDraggable: PropTypes.bool,
  closeable: PropTypes.bool,
  dockable: PropTypes.bool,
  notClampSize: PropTypes.bool,
  pageMode: PropTypes.bool,
  hasMessages: PropTypes.bool,
  onClose: PropTypes.func,
  onDock: PropTypes.func,
  onSelectModel: PropTypes.func.isRequired,
  onClearConversation: PropTypes.func.isRequired,
  onStoreToPanel: PropTypes.func.isRequired,
  onJumpToBottom: PropTypes.func.isRequired,
  beforeSend: PropTypes.func,
}
