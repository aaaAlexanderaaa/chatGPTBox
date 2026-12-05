import './styles-new.css'
import '../native-chatgpt/native-dock.css'
import { unmountComponentAtNode } from 'react-dom'
import { render } from 'preact'
import DecisionCard from '../components/DecisionCard'
import { config as siteConfig } from './site-adapters'
import { config as menuConfig } from './menu-tools'
import { getPreferredLanguageKey, getUserConfig, setUserConfig } from '../config/storage.mjs'
import {
  createElementAtPosition,
  endsWithQuestionMark,
  getClientPosition,
  getPossibleElementByQuerySelector,
  getExtractedContentWithMetadata,
  matchSiteName,
  resolveEngineForSite,
} from '../utils'
import { cropText } from '../utils/crop-text.mjs'
import FloatingToolbar from '../components/FloatingToolbar'
import Browser from 'webextension-polyfill'
import { getPreferredLanguage } from '../config/language.mjs'
import '../_locales/i18n-react'
import { changeLanguage } from 'i18next'
import { initSession } from '../services/init-session.mjs'
import { addManagedListener, installPageLifecycleTeardown } from './managed-listeners.mjs'
import WebJumpBackNotification from '../components/WebJumpBackNotification'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { captureContext, selectedInputText } from '../browser-assistant/context.mjs'
import { openBrowserAssistant } from '../browser-assistant/launch.jsx'
import { getSelectionString } from '../config/engine-selection.mjs'
import { findFunction } from '../browser-assistant/catalog.mjs'
import { installNativeDraftLifecycle } from '../native-chatgpt/draft-lifecycle.mjs'
import { installNativeModelLockLifecycle } from '../native-chatgpt/model-lock-lifecycle.mjs'
import { isNativeChatgptPage } from '../native-chatgpt/editor.mjs'
import i18n from 'i18next'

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
 * @param {SiteConfig} siteConfig
 */
async function mountComponent(siteName, siteConfig) {
  if (siteName === 'github' && location.href.includes('/wiki')) {
    return
  }

  const userConfig = await getUserConfig()

  if (!userConfig.alwaysFloatingSidebar) {
    const retry = 10
    let oldUrl = location.href
    for (let i = 1; i <= retry; i++) {
      if (location.href !== oldUrl) {
        console.log(`SiteAdapters Retry ${i}/${retry}: stop`)
        return
      }
      const e =
        (siteConfig &&
          (getPossibleElementByQuerySelector(siteConfig.sidebarContainerQuery) ||
            getPossibleElementByQuerySelector(siteConfig.appendContainerQuery) ||
            getPossibleElementByQuerySelector(siteConfig.resultsContainerQuery))) ||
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
  if (!question && siteConfig) question = await getInput(siteConfig.inputQuery)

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
      siteConfig={siteConfig}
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
  if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container') {
    unmountAndRemoveToolbar(toolbarContainer)
    toolbarContainer = undefined
  }
}

const createSelectionTools = async (toolbarContainer, selection, context) => {
  toolbarContainer.className = 'chatgptbox-toolbar-container'
  const userConfig = await getUserConfig()
  render(
    <FloatingToolbar
      session={initSession({
        ...engineForCurrentPage(userConfig),
        extraCustomModelName: userConfig.customModelName,
      })}
      selection={selection}
      container={toolbarContainer}
      dockable={true}
      closeable={true}
      functionContext={context}
      showFunctionPicker={userConfig.browserAssistantEnabled !== false}
      onOpenAssistant={(functionId) => {
        unmountAndRemoveToolbar(toolbarContainer)
        openBrowserAssistant({
          context: context || captureContext({ selection }),
          config: userConfig,
          functionId,
          autoRun: !!functionId,
          siteEngine: getSelectionString(engineForCurrentPage(userConfig)),
        })
      }}
    />,
    toolbarContainer,
  )
}

async function prepareForSelectionTools() {
  addManagedListener(document, 'mouseup', (e) => {
    if (e.target?.closest?.('[data-chatgptbox-assistant]')) return
    if (toolbarContainer && toolbarContainer.contains(e.target)) return
    const selectionElement =
      window.getSelection()?.rangeCount > 0 &&
      window.getSelection()?.getRangeAt(0).endContainer.parentElement
    if (toolbarContainer && selectionElement && toolbarContainer.contains(selectionElement)) return

    deleteToolbar()
    setTimeout(async () => {
      const selection =
        selectedInputText(e.target) ||
        window
          .getSelection()
          ?.toString()
          ?.trim()
          ?.replace(/^-+|-+$/g, '')
      if (selection) {
        const context = captureContext({ target: e.target, selection })
        let position

        const config = await getUserConfig()
        if (!config.selectionToolsNextToInputBox) position = { x: e.pageX + 20, y: e.pageY + 20 }
        else {
          const inputElement =
            e.target?.closest?.('input, textarea') ||
            selectionElement?.querySelector?.('input, textarea')
          if (inputElement) {
            position = getClientPosition(inputElement)
            position = {
              x: position.x + window.scrollX + inputElement.offsetWidth + 50,
              y: e.pageY + 30,
            }
          } else {
            position = { x: e.pageX + 20, y: e.pageY + 20 }
          }
        }
        toolbarContainer = createElementAtPosition(position.x, position.y)
        await createSelectionTools(toolbarContainer, selection, context)
      }
    })
  })
  addManagedListener(
    document,
    'mousedown',
    (e) => {
      if (toolbarContainer && toolbarContainer.contains(e.target)) return

      document
        .querySelectorAll('.chatgptbox-toolbar-container')
        .forEach((container) => unmountAndRemoveToolbar(container))
      if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container')
        toolbarContainer = undefined
    },
    true,
  )
  addManagedListener(document, 'keydown', (e) => {
    if (
      toolbarContainer &&
      !toolbarContainer.contains(e.target) &&
      (e.target.nodeName === 'INPUT' || e.target.nodeName === 'TEXTAREA')
    ) {
      setTimeout(() => {
        if (!window.getSelection()?.toString()?.trim()) deleteToolbar()
      })
    }
  })
}

async function prepareForSelectionToolsTouch() {
  addManagedListener(document, 'touchend', (e) => {
    if (e.target?.closest?.('[data-chatgptbox-assistant]')) return
    if (toolbarContainer && toolbarContainer.contains(e.target)) return
    if (
      toolbarContainer &&
      window.getSelection()?.rangeCount > 0 &&
      toolbarContainer.contains(window.getSelection()?.getRangeAt(0).endContainer.parentElement)
    )
      return

    deleteToolbar()
    setTimeout(() => {
      const selection =
        selectedInputText(e.target) ||
        window
          .getSelection()
          ?.toString()
          ?.trim()
          ?.replace(/^-+|-+$/g, '')
      if (selection) {
        toolbarContainer = createElementAtPosition(
          e.changedTouches[0].pageX + 20,
          e.changedTouches[0].pageY + 20,
        )
        createSelectionTools(
          toolbarContainer,
          selection,
          captureContext({ target: e.target, selection }),
        )
      }
    })
  })
  addManagedListener(
    document,
    'touchstart',
    (e) => {
      if (toolbarContainer && toolbarContainer.contains(e.target)) return

      document
        .querySelectorAll('.chatgptbox-toolbar-container')
        .forEach((container) => unmountAndRemoveToolbar(container))
      if (toolbarContainer && toolbarContainer.className === 'chatgptbox-toolbar-container')
        toolbarContainer = undefined
    },
    true,
  )
}

let menuX, menuY

async function prepareForRightClickMenu() {
  let assistantContext
  addManagedListener(document, 'contextmenu', (e) => {
    menuX = e.clientX
    menuY = e.clientY
    assistantContext = captureContext({ target: e.target })
  })

  Browser.runtime.onMessage.addListener((message) => {
    if (message.type !== RuntimeMessage.CreateChat) return undefined

    return (async () => {
      const data = message.data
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
    })()
  })
}

async function prepareForStaticCard() {
  const userConfig = await getUserConfig()
  let siteName = null

  if (userConfig.useSiteRegexOnly) {
    try {
      const matches = location.hostname.match(userConfig.siteRegex)
      if (matches) siteName = matches[0]
    } catch {
      // Invalid user regex syntax, skip
    }
  } else {
    // Test user regex first (if provided)
    if (userConfig.siteRegex) {
      try {
        const userMatches = location.hostname.match(userConfig.siteRegex)
        if (userMatches) siteName = userMatches[0]
      } catch {
        // Invalid user regex syntax, continue with built-in
      }
    }
    // Then test built-in site keys with proper word boundaries
    if (!siteName) {
      const siteKeys = Object.keys(siteConfig).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      const builtInRegex = new RegExp(`(?:^|\\.)(${siteKeys.join('|')})(?:\\.|$)`)
      const builtInMatches = location.hostname.match(builtInRegex)
      if (builtInMatches) siteName = builtInMatches[1]
    }
  }

  if (siteName) {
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

    if (initSuccess) mountComponent(siteName, siteConfig[siteName])
  }
}

async function prepareForJumpBackNotification() {
  if (
    location.hostname === 'chatgpt.com' &&
    document.querySelector('button[data-testid=login-button]')
  ) {
    console.log('chatgpt not logged in')
    return
  }

  const url = new URL(window.location.href)
  if (url.searchParams.has('chatgptbox_notification')) {
    const div = document.createElement('div')
    document.body.append(div)
    render(
      <WebJumpBackNotification container={div} chatgptMode={location.hostname === 'chatgpt.com'} />,
      div,
    )
  }
}

async function run() {
  if (window.__chatgptbox_cs_loaded) return
  window.__chatgptbox_cs_loaded = true
  installPageLifecycleTeardown()

  await changeLanguage(await getPreferredLanguageKey())
  if (isNativeChatgptPage(document)) {
    const nativeT = i18n.t.bind(i18n)
    installNativeDraftLifecycle({
      doc: document,
      browser: Browser,
      getConfig: getUserConfig,
      t: nativeT,
      onRewrite: (context, config) =>
        openBrowserAssistant({
          context,
          config,
          functionId: 'preset.rewrite',
          autoRun: false,
          siteEngine: getSelectionString(engineForCurrentPage(config)),
        }),
    })
    installNativeModelLockLifecycle({
      doc: document,
      browser: Browser,
      getConfig: getUserConfig,
      setConfig: setUserConfig,
      t: nativeT,
      onOpenSettings: () =>
        Browser.runtime
          .sendMessage({
            type: RuntimeMessage.OpenUrl,
            data: { url: Browser.runtime.getURL('options.html?tab=sites') },
          })
          .catch(() => {}),
    })
  }
  Browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === RuntimeMessage.ChangeLang) {
      const data = message.data
      changeLanguage(data.lang)
    } else if (message.type === RuntimeMessage.GetExtractedContent) {
      try {
        const customExtractors = message.data?.customExtractors || []
        const result = getExtractedContentWithMetadata(customExtractors)
        sendResponse(result)
      } catch (e) {
        console.error('Content extraction error:', e)
        sendResponse({ error: e.message || 'Extraction failed' })
      }
      return true
    }
  })

  prepareForSelectionTools()
  prepareForSelectionToolsTouch()
  prepareForStaticCard()
  prepareForRightClickMenu()
  prepareForJumpBackNotification()
}

run()
