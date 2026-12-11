import { Lightbulb, Search, XCircle } from 'lucide-react'
import { useState, useEffect, useCallback } from 'react'
import PropTypes from 'prop-types'
import ConversationCard from '../ConversationCard'
import { getPossibleElementByQuerySelector, endsWithQuestionMark } from '../../utils'
import { useTranslation } from 'react-i18next'
import { useConfig } from '../../hooks/use-config.mjs'
import { useWindowTheme } from '../../hooks/use-window-theme.mjs'
import { applyChatGptBoxAppearance } from '../../utils/appearance.mjs'

function DecisionCard(props) {
  const { t } = useTranslation()
  const [triggered, setTriggered] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [render, setRender] = useState(false)
  const windowTheme = useWindowTheme()
  const config = useConfig(() => {
    setRender(true)
  })
  const resolvedTheme = config.themeMode === 'auto' ? windowTheme : config.themeMode

  useEffect(() => {
    if (!props.container) return
    const target =
      props.container.shadowRoot?.querySelector('[data-chatgptbox-shadow-mount]') ||
      props.container
    applyChatGptBoxAppearance(target, config, resolvedTheme)
  }, [
    resolvedTheme,
    config.accentColorLight,
    config.accentStrengthLight,
    config.accentColorDark,
    config.accentStrengthDark,
    config.codeThemeLight,
    config.codeThemeDark,
  ])

  const question = props.question
  const questionText = question ? question.trim() : ''
  const isAutoTriggered =
    config.triggerMode === 'always' ||
    (config.triggerMode === 'questionMark' && endsWithQuestionMark(questionText))

  const dismissCard = useCallback((e) => {
    if (e) e.stopPropagation()
    setDismissed(true)
  }, [])

  const closeChat = useCallback(() => {
    if (isAutoTriggered) {
      setDismissed(true)
    } else {
      setTriggered(false)
    }
  }, [isAutoTriggered])

  const updatePosition = () => {
    if (!render) return

    const container = props.container
    const siteConfig = props.siteConfig
    container.classList.remove('chatgptbox-sidebar-free')

    if (config.appendQuery) {
      const appendContainer = getPossibleElementByQuerySelector([config.appendQuery])
      if (appendContainer) {
        appendContainer.appendChild(container)
        return
      }
    }

    if (config.prependQuery) {
      const prependContainer = getPossibleElementByQuerySelector([config.prependQuery])
      if (prependContainer) {
        prependContainer.prepend(container)
        return
      }
    }

    if (!siteConfig) return

    if (config.insertAtTop) {
      const resultsContainerQuery = getPossibleElementByQuerySelector(
        siteConfig.resultsContainerQuery,
      )
      if (resultsContainerQuery) resultsContainerQuery.prepend(container)
    } else {
      const sidebarContainer = getPossibleElementByQuerySelector(siteConfig.sidebarContainerQuery)
      if (sidebarContainer) {
        sidebarContainer.prepend(container)
      } else {
        const appendContainer = getPossibleElementByQuerySelector(siteConfig.appendContainerQuery)
        if (appendContainer) {
          container.classList.add('chatgptbox-sidebar-free')
          appendContainer.appendChild(container)
        } else {
          const resultsContainerQuery = getPossibleElementByQuerySelector(
            siteConfig.resultsContainerQuery,
          )
          if (resultsContainerQuery) resultsContainerQuery.prepend(container)
        }
      }
    }
  }

  useEffect(() => updatePosition(), [config])

  if (!render || dismissed) return null

  return (
    <div data-theme={resolvedTheme}>
      {(() => {
        if (question)
          switch (config.triggerMode) {
            case 'always':
              return (
                <ConversationCard
                  session={props.session}
                  question={question}
                  closeable={true}
                  onClose={closeChat}
                  beforeSend={props.beforeSend}
                  topBanner={props.topBanner}
                />
              )
            case 'manually':
              if (triggered) {
                return (
                  <ConversationCard
                    session={props.session}
                    question={question}
                    closeable={true}
                    onClose={closeChat}
                    beforeSend={props.beforeSend}
                    topBanner={props.topBanner}
                  />
                )
              }
              return (
                <div className="gpt-inner manual-btn">
                  <button
                    type="button"
                    className="icon-and-text"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'inherit',
                      cursor: 'pointer',
                      font: 'inherit',
                      paddingRight: '36px',
                      width: '100%',
                    }}
                    onClick={() => setTriggered(true)}
                  >
                    <Search size={16} /> {t('Ask ChatGPT')}
                  </button>
                  <button
                    type="button"
                    className="gpt-dismiss"
                    aria-label={t('Dismiss')}
                    title={t('Dismiss')}
                    onClick={dismissCard}
                  >
                    <XCircle size={16} />
                  </button>
                </div>
              )
            case 'questionMark':
              if (endsWithQuestionMark(questionText)) {
                return (
                  <ConversationCard
                    session={props.session}
                    question={question}
                    closeable={true}
                    onClose={closeChat}
                    beforeSend={props.beforeSend}
                    topBanner={props.topBanner}
                  />
                )
              }
              if (triggered) {
                return (
                  <ConversationCard
                    session={props.session}
                    question={question}
                    closeable={true}
                    onClose={closeChat}
                    beforeSend={props.beforeSend}
                    topBanner={props.topBanner}
                  />
                )
              }
              return (
                <div className="gpt-inner manual-btn">
                  <button
                    type="button"
                    className="icon-and-text"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'inherit',
                      cursor: 'pointer',
                      font: 'inherit',
                      paddingRight: '36px',
                      width: '100%',
                    }}
                    onClick={() => setTriggered(true)}
                  >
                    <Search size={16} /> {t('Ask ChatGPT')}
                  </button>
                  <button
                    type="button"
                    className="gpt-dismiss"
                    aria-label={t('Dismiss')}
                    title={t('Dismiss')}
                    onClick={dismissCard}
                  >
                    <XCircle size={16} />
                  </button>
                </div>
              )
          }
        else
          return (
            <p className="gpt-inner">
              <span className="icon-and-text">
                <Lightbulb size={16} /> {t('No Input Found')}
              </span>
            </p>
          )
      })()}
    </div>
  )
}

DecisionCard.propTypes = {
  session: PropTypes.object.isRequired,
  question: PropTypes.string.isRequired,
  siteConfig: PropTypes.object.isRequired,
  container: PropTypes.object.isRequired,
  beforeSend: PropTypes.func,
  topBanner: PropTypes.node,
}

export default DecisionCard
