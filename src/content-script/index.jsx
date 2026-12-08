// On-demand heavy page UI bundle (loaded via EnsureContentUi alongside shared.js,
// shared.css, and content-script.css). Owns Preact rendering for FloatingToolbar,
// DecisionCard, BrowserAssistant, WebJumpBackNotification, and site adapters.

import './styles-new.css'
import { unmountComponentAtNode } from 'react-dom'
import { render } from 'preact'
import DecisionCard from '../components/DecisionCard'
import { config as siteConfig } from './site-adapters'
import { config as menuConfig } from './menu-tools'
import { getPreferredLanguageKey, getUserConfig } from '../config/storage.mjs'
import {
  createElementAtPosition,
  endsWithQuestionMark,
  getPossibleElementByQuerySelector,
  matchSiteName,
  resolveEngineForSite,
} from '../utils'
import { cropText } from '../utils/crop-text.mjs'
import FloatingToolbar from '../components/FloatingToolbar'
import { getPreferredLanguage } from '../config/language.mjs'
import '../_locales/i18n-react'
import { changeLanguage } from 'i18next'
import { initSession } from '../services/init-session.mjs'
import WebJumpBackNotification from '../components/WebJumpBackNotification'
import { captureContext } from '../browser-assistant/input-context.mjs'
import { openBrowserAssistant } from '../browser-assistant/launch.jsx'
import { getSelectionString } from '../config/engine-selection.mjs'
import { findFunction } from '../browser-assistant/catalog.mjs'
import { installPageLifecycleTeardown } from './managed-listeners.mjs'

/**
 * The engine selection for conversations born on this page: the site's
 * explicit override (D-14: per-site engine is a site rule) or the global
 * default. Same shape initSession consumes.
 */
function engineForCurrentPage(userConfig) {
  const siteName = matchSiteName(userConfig, location.hostname, Object.keys(siteConfig))
  return resolveEngineForSite(userConfig, siteName)
}

/**
 * @param {string} siteName
 * @param {SiteConfig} targetSiteConfig
 */
async function mountComponent(siteName, targetSiteConfig) {
  if (siteName === 'github' && location.href.includes('/wiki')) {
    return
  }

  const userConfig = await getUserConfig()

  if (!userConfig.alwaysFloatingSidebar) {
    const retry = 10
    const oldUrl = location.href
    for (let i = 1; i <= retry; i++) {
      if (location.href !== oldUrl) {
        console.log(`SiteAdapters Retry ${i}/${retry}: stop`)
        return
      }
      const e =
        (targetSiteConfig &&
          (getPossibleElementByQuerySelector(targetSiteConfig.sidebarContainerQuery) ||
            getPossibleElementByQuerySelector(targetSiteConfig.appendContainerQuery) ||
            getPossibleElementByQuerySelector(targetSiteConfig.resultsContainerQuery))) ||
        getPossibleElementByQuerySelector([userConfig.prependQuery]) ||
        getPossibleElementByQuerySelector([userConfig.appendQuery])
      if (e) {
        console.log(`SiteAdapters Retry ${i}/${retry}: found`)
        console.log(e)
        break
      } else {
        console.log(`SiteAdapters Retry ${i}/${retry}: not found`)
        if (i === retry) return
        else await new Promise((r) => setTimeout(r, 500))
      }
    }
  }
  document.querySelectorAll('.chatgptbox-container,#chatgptbox-container').forEach((e) => {
    if (e.closest('[data-chatgptbox-assistant]')) return
    unmountComponentAtNode(e)
    e.remove()
  })

  let question
  if (userConfig.inputQuery) question = await getInput([userConfig.inputQuery])
  if (!question && targetSiteConfig) question = await getInput(targetSiteConfig.inputQuery)

  document.querySelectorAll('.chatgptbox-container,#chatgptbox-container').forEach((e) => {
    if (e.closest('[data-chatgptbox-assistant]')) return
    unmountComponentAtNode(e)
    e.remove()
  })

  if (userConfig.alwaysFloatingSidebar && question) {
    const position = {
      x: window.innerWidth - 300 - Math.floor((20 / 100) * window.innerWidth),
      y: window.innerHeight / 2 - 200,
    }
    const toolbarContainer = createElementAtPosition(position.x, position.y)
    toolbarContainer.className = 'chatgptbox-toolbar-container-not-queryable'

    let triggered = false
    if (userConfig.triggerMode === 'always') triggered = true
    else if (userConfig.triggerMode === 'questionMark' && endsWithQuestionMark(question.trim()))
      triggered = true

    render(
      <FloatingToolbar
        session={initSession({
          ...engineForCurrentPage(userConfig),
          extraCustomModelName: userConfig.customModelName,
        })}
        selection=""
        container={toolbarContainer}
        triggered={triggered}
        closeable={true}
        prompt={question}
      />,
      toolbarContainer,
    )
    return
  }

  const container = document.createElement('div')
  container.id = 'chatgptbox-container'
  if (siteName === 'google' || siteName === 'kagi') {
    container.style.width = '350px'
  }
  render(
    <DecisionCard
      session={initSession({
        ...resolveEngineForSite(userConfig, siteName),
        extraCustomModelName: userConfig.customModelName,
      })}
      question={question}
      siteConfig={targetSiteConfig}
      container={container}
    />,
    container,
  )
}

/**
 * @param {string[]|function} inputQuery
 * @returns {Promise<string>}
 */
async function getInput(inputQuery) {
  let input
  if (typeof inputQuery === 'function') {
    input = await inputQuery()
    const replyPromptBelow = `Reply in ${await getPreferredLanguage()}. Regardless of the language of content I provide below. !!This is very important!!`
    const replyPromptAbove = `Reply in ${await getPreferredLanguage()}. Regardless of the language of content I provide above. !!This is very important!!`
    if (input) return `${replyPromptBelow}\n\n` + input + `\n\n${replyPromptAbove}`
    return input
  }
  const searchInput = getPossibleElementByQuerySelector(inputQuery)
  if (searchInput) {
    if (searchInput.value) input = searchInput.value
    else if (searchInput.textContent) input = searchInput.textContent
    if (input)
      return (
        `Reply in ${await getPreferredLanguage()}.\nThe following is a search input in a search engine, ` +
        `giving useful content or solutions and as much information as you can related to it, ` +
        `use markdown syntax to make your answer more readable, such as code blocks, bold, list:\n` +
        input
      )
  }
}

let toolbarContainer
let toolbarOpenSeq = 0
const unmountAndRemoveToolbar = (container) => {
  if (!container) return
  try {
    // Preact cleanup (effects, event listeners, ports, etc.)
    render(null, container)
  } catch {
    // ignore
  }
  container.remove()
}
const deleteToolbar = () => {
  toolbarOpenSeq += 1
  if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container') {
    unmountAndRemoveToolbar(toolbarContainer)
    toolbarContainer = undefined
  }
}

const renderSelectionTools = (container, selection, context, userConfig) => {
  container.className = 'chatgptbox-toolbar-container'
  render(
    <FloatingToolbar
      session={initSession({
        ...engineForCurrentPage(userConfig),
        extraCustomModelName: userConfig.customModelName,
      })}
      selection={selection}
      container={container}
      dockable={true}
      closeable={true}
      functionContext={context}
      showFunctionPicker={userConfig.browserAssistantEnabled !== false}
      onOpenAssistant={(functionId) => {
        deleteToolbar()
        if (container.isConnected) unmountAndRemoveToolbar(container)
        openBrowserAssistant({
          context: context || captureContext({ selection }),
          config: userConfig,
          functionId,
          autoRun: !!functionId,
          siteEngine: getSelectionString(engineForCurrentPage(userConfig)),
        })
      }}
    />,
    container,
  )
}

function initContentUi() {
  if (globalThis.__chatgptboxContentUi) return globalThis.__chatgptboxContentUi
  installPageLifecycleTeardown()

  const i18nInit = getPreferredLanguageKey()
    .then((lang) => changeLanguage(lang))
    .catch(() => {})

  const api = {
    hasToolbar() {
      return Boolean(toolbarContainer)
    },
    containsTarget(target) {
      return Boolean(toolbarContainer && target && toolbarContainer.contains(target))
    },
    deleteToolbar,
    handlePointerDownOutside(target) {
      if (toolbarContainer && target && toolbarContainer.contains(target)) return
      toolbarOpenSeq += 1
      document
        .querySelectorAll('.chatgptbox-toolbar-container')
        .forEach((container) => unmountAndRemoveToolbar(container))
      if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container') {
        toolbarContainer = undefined
      }
    },
    async openSelectionToolbar({ position, selection, context }) {
      const seq = ++toolbarOpenSeq
      await i18nInit
      const userConfig = await getUserConfig()
      if (seq !== toolbarOpenSeq) return
      if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container') {
        unmountAndRemoveToolbar(toolbarContainer)
        toolbarContainer = undefined
      }
      toolbarContainer = createElementAtPosition(position.x, position.y)
      renderSelectionTools(toolbarContainer, selection, context, userConfig)
    },
    async handleCreateChat(data, { menuX = 0, menuY = 0, assistantContext = null } = {}) {
      await i18nInit
      let prompt = ''
      const userConfig = await getUserConfig()

      const context = assistantContext || captureContext({ selection: data.selectionText })
      const requestedId = data.itemId.startsWith('function:') ? data.itemId.slice(9) : data.itemId
      const fn = findFunction(userConfig, requestedId, context)
      if (data.itemId === 'browserAssistant' || fn) {
        if (data.itemId === 'browserAssistant' && userConfig.browserAssistantEnabled === false)
          return
        if (fn?.enabled === false) return
        openBrowserAssistant({
          context,
          config: userConfig,
          functionId: fn?.id,
          autoRun: !!fn,
          siteEngine: getSelectionString(engineForCurrentPage(userConfig)),
        })
        return
      }
      if (data.itemId in menuConfig) {
        const menuItem = menuConfig[data.itemId]
        if (!menuItem.genPrompt) return
        prompt = await menuItem.genPrompt()
        if (prompt) prompt = await cropText(`Reply in ${await getPreferredLanguage()}.\n` + prompt)
      } else return

      const position = data.useMenuPosition
        ? { x: menuX, y: menuY }
        : { x: window.innerWidth / 2 - 300, y: window.innerHeight / 2 - 200 }
      const container = createElementAtPosition(position.x, position.y)
      container.className = 'chatgptbox-toolbar-container-not-queryable'
      render(
        <FloatingToolbar
          session={initSession({
            ...engineForCurrentPage(userConfig),
            extraCustomModelName: userConfig.customModelName,
          })}
          selection={data.selectionText}
          container={container}
          triggered={true}
          closeable={true}
          prompt={prompt}
        />,
        container,
      )
    },
    async openNativeRewrite(context) {
      await i18nInit
      const userConfig = await getUserConfig()
      return openBrowserAssistant({
        context,
        config: userConfig,
        functionId: 'preset.rewrite',
        autoRun: false,
        siteEngine: getSelectionString(engineForCurrentPage(userConfig)),
      })
    },
    async mountStaticSite(siteName) {
      await i18nInit
      const userConfig = await getUserConfig()
      if (
        userConfig.siteAdapters.includes(siteName) &&
        !userConfig.activeSiteAdapters.includes(siteName)
      )
        return
      let initSuccess = true
      if (siteName in siteConfig) {
        const siteAction = siteConfig[siteName].action
        if (siteAction && siteAction.init) {
          initSuccess = await siteAction.init(location.hostname, userConfig, getInput, mountComponent)
        }
      }
      if (initSuccess) await mountComponent(siteName, siteConfig[siteName])
    },
    async mountJumpBackNotification() {
      await i18nInit
      if (
        location.hostname === 'chatgpt.com' &&
        document.querySelector('button[data-testid=login-button]')
      ) {
        console.log('chatgpt not logged in')
        return
      }
      const div = document.createElement('div')
      document.body.append(div)
      render(
        <WebJumpBackNotification
          container={div}
          chatgptMode={location.hostname === 'chatgpt.com'}
        />,
        div,
      )
    },
    changeLanguage(lang) {
      if (lang) void changeLanguage(lang)
    },
  }

  globalThis.__chatgptboxContentUi = api
  return api
}

initContentUi()
