// Lightweight <all_urls> content-script shell.
//
// Stays free of Preact, Markdown/KaTeX/highlight, Readability, i18next locales,
// and site-adapter implementations so ordinary web pages pay minimal startup and
// memory cost. When a user selects text, triggers a menu/shortcut, clicks Rewrite
// draft, or opens an active supported site, this shell asks the background to
// inject shared.css + content-script.css + shared.js + content-script-ui.js once.

import Browser from 'webextension-polyfill'
import { BUILTIN_SITE_KEYS } from '../config/schema.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { captureContext, selectedInputText } from '../browser-assistant/input-context.mjs'
import { matchSiteName } from '../utils/match-site-name.mjs'
import { addManagedListener, installPageLifecycleTeardown } from './managed-listeners.mjs'

const DEFAULT_ACTIVE_SELECTION_TOOLS = Object.freeze([
  'translate',
  'translateToEn',
  'summary',
  'polish',
  'code',
  'ask',
])
export const ALL_BUILTIN_SELECTION_KEYS = Object.freeze([
  'explain',
  'translate',
  'translateToEn',
  'translateToZh',
  'translateBidi',
  'summary',
  'polish',
  'sentiment',
  'divide',
  'code',
  'ask',
])
export const SELECTION_TOOLBAR_PRESETS = Object.freeze([
  { id: 'preset.page-overview', scope: 'page' },
  { id: 'preset.link', scope: 'url' },
  { id: 'preset.annotations', scope: 'page' },
  { id: 'preset.rewrite', scope: 'input' },
])

const SHELL_CONFIG_DEFAULTS = Object.freeze({
  activeSelectionTools: DEFAULT_ACTIVE_SELECTION_TOOLS,
  customSelectionTools: [],
  browserAssistantEnabled: true,
  browserAssistantFunctions: [],
  browserFunctionOverrides: {},
  selectionToolsNextToInputBox: false,
  siteAdapters: BUILTIN_SITE_KEYS,
  activeSiteAdapters: BUILTIN_SITE_KEYS,
  siteRegex: '',
  useSiteRegexOnly: false,
})
const SHELL_CONFIG_KEYS = new Set(Object.keys(SHELL_CONFIG_DEFAULTS))

export function matchStaticSiteName(config, hostname) {
  return matchSiteName(config, hostname, BUILTIN_SITE_KEYS)
}

export function isStaticSiteActive(config, siteName) {
  if (!siteName) return false
  const known = Array.isArray(config?.siteAdapters) ? config.siteAdapters : []
  const active = Array.isArray(config?.activeSiteAdapters) ? config.activeSiteAdapters : []
  if (known.includes(siteName) && !active.includes(siteName)) return false
  return true
}

function includesSelectionToolbarEntry(entries) {
  return !Array.isArray(entries) || entries.includes('selection-toolbar')
}

export function isSelectionUiEnabled(config, { hasInput = false } = {}) {
  if (config?.browserAssistantEnabled !== false) return true
  const overrides =
    config?.browserFunctionOverrides && typeof config.browserFunctionOverrides === 'object'
      ? config.browserFunctionOverrides
      : {}
  for (const preset of SELECTION_TOOLBAR_PRESETS) {
    if (preset.scope === 'input' && !hasInput) continue
    const override = overrides[preset.id]
    if (override?.enabled === false) continue
    if (includesSelectionToolbarEntry(override?.entries)) return true
  }
  const activeBuiltins = Array.isArray(config?.activeSelectionTools)
    ? config.activeSelectionTools
    : DEFAULT_ACTIVE_SELECTION_TOOLS
  for (const key of ALL_BUILTIN_SELECTION_KEYS) {
    const override = overrides[`builtin.${key}`]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : activeBuiltins.includes(key)
    if (enabled && includesSelectionToolbarEntry(override?.entries)) return true
  }
  const legacyCustom = Array.isArray(config?.customSelectionTools)
    ? config.customSelectionTools
    : []
  for (let i = 0; i < legacyCustom.length; i++) {
    const item = legacyCustom[i]
    if (!item?.name) continue
    const override = overrides[`legacy.${i}`]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : item.active !== false
    if (enabled && includesSelectionToolbarEntry(override?.entries)) return true
  }
  const savedFunctions = Array.isArray(config?.browserAssistantFunctions)
    ? config.browserAssistantFunctions
    : []
  for (const item of savedFunctions) {
    if (!item?.id) continue
    if (item.scope === 'input' && !hasInput) continue
    const override = overrides[item.id]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : item.enabled !== false
    const entries = override?.entries || item.entries
    if (enabled && includesSelectionToolbarEntry(entries)) return true
  }
  return false
}

export function installContentScriptShell({
  doc = document,
  win = window,
  browser = Browser,
  hostGlobal = globalThis,
} = {}) {
  let cachedShellConfig = null
  let inflightShellConfig = null
  let shellConfigEpoch = 0
  let inflightUiLoad = null
  let selectionSeq = 0
  let disposed = false
  const removeListeners = []

  const addListener = (target, event, handler, options) => {
    const remove = addManagedListener(target, event, handler, options)
    removeListeners.push(remove)
    return remove
  }

  const invalidateShellConfig = () => {
    shellConfigEpoch += 1
    cachedShellConfig = null
    inflightShellConfig = null
  }

  const storageChanged = browser.storage?.onChanged || browser.storage?.local?.onChanged
  const onStorageChanged = (changes, area) => {
    if (area && area !== 'local') return
    if (!changes || Object.keys(changes).some((key) => SHELL_CONFIG_KEYS.has(key))) {
      invalidateShellConfig()
    }
  }
  storageChanged?.addListener?.(onStorageChanged)

  const readShellConfig = async (attempt = 0) => {
    if (cachedShellConfig) return cachedShellConfig
    if (inflightShellConfig) {
      const startEpoch = shellConfigEpoch
      const result = await inflightShellConfig
      if (shellConfigEpoch !== startEpoch && attempt < 2) {
        return readShellConfig(attempt + 1)
      }
      return result
    }
    const startEpoch = shellConfigEpoch
    const pending = browser.storage.local
      .get(SHELL_CONFIG_DEFAULTS)
      .then((raw) => {
        const merged = { ...SHELL_CONFIG_DEFAULTS, ...(raw || {}) }
        if (shellConfigEpoch === startEpoch) {
          cachedShellConfig = merged
        }
        return merged
      })
      .finally(() => {
        if (inflightShellConfig === pending) {
          inflightShellConfig = null
        }
      })
    inflightShellConfig = pending
    const result = await pending
    if (shellConfigEpoch !== startEpoch && attempt < 2) {
      return readShellConfig(attempt + 1)
    }
    return result
  }

  const ensureContentUi = async () => {
    if (hostGlobal.__chatgptboxContentUi) return hostGlobal.__chatgptboxContentUi
    if (inflightUiLoad) return inflightUiLoad
    inflightUiLoad = (async () => {
      await browser.runtime.sendMessage({
        type: RuntimeMessage.EnsureContentUi,
        data: {},
      })
      const ui = hostGlobal.__chatgptboxContentUi
      if (!ui) {
        throw new Error('Content UI bundle did not initialize')
      }
      return ui
    })()
    try {
      return await inflightUiLoad
    } catch (error) {
      // Allow explicit manual retry after transient injection errors.
      inflightUiLoad = null
      throw error
    }
  }

  const computeSelectionPosition = (e, selectionElement, config) => {
    if (!config.selectionToolsNextToInputBox) {
      return { x: e.pageX + 20, y: e.pageY + 20 }
    }
    const inputElement =
      e.target?.closest?.('input, textarea') ||
      selectionElement?.querySelector?.('input, textarea')
    if (inputElement) {
      const rect = inputElement.getBoundingClientRect()
      return {
        x: rect.left + win.scrollX + inputElement.offsetWidth + 50,
        y: e.pageY + 30,
      }
    }
    return { x: e.pageX + 20, y: e.pageY + 20 }
  }

  const isInsideOwnUi = (target) => {
    if (!target) return false
    if (target.closest?.('[data-chatgptbox-assistant]')) return true
    const ui = hostGlobal.__chatgptboxContentUi
    return Boolean(ui?.containsTarget?.(target))
  }

  // Selection toolbar (desktop pointer)
  addListener(doc, 'mouseup', (e) => {
    if (isInsideOwnUi(e.target)) return
    const currentSelection = win.getSelection?.()
    const selectionElement =
      currentSelection?.rangeCount > 0 && currentSelection.getRangeAt(0).endContainer.parentElement
    if (selectionElement && isInsideOwnUi(selectionElement)) return

    const seq = ++selectionSeq
    hostGlobal.__chatgptboxContentUi?.deleteToolbar?.()
    win.setTimeout(async () => {
      if (disposed || seq !== selectionSeq) return
      const selection =
        selectedInputText(e.target) ||
        win
          .getSelection?.()
          ?.toString()
          ?.trim()
          ?.replace(/^-+|-+$/g, '')
      if (!selection) return
      const context = captureContext({ target: e.target, selection, doc })
      const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
      if (disposed || seq !== selectionSeq) return
      if (!isSelectionUiEnabled(config, { hasInput: Boolean(context.input) })) return
      const position = computeSelectionPosition(e, selectionElement, config)
      try {
        const ui = await ensureContentUi()
        if (disposed || seq !== selectionSeq) return
        await ui.openSelectionToolbar({ position, selection, context })
      } catch (error) {
        console.debug('ChatGPTBox failed to load selection UI:', error?.message || error)
      }
    })
  })

  addListener(
    doc,
    'mousedown',
    (e) => {
      if (isInsideOwnUi(e.target)) return
      selectionSeq += 1
      const ui = hostGlobal.__chatgptboxContentUi
      if (!ui) return
      ui.handlePointerDownOutside(e.target)
    },
    true,
  )

  addListener(doc, 'keydown', (e) => {
    const ui = hostGlobal.__chatgptboxContentUi
    if (!ui?.hasToolbar?.()) return
    if (
      !ui.containsTarget(e.target) &&
      (e.target.nodeName === 'INPUT' || e.target.nodeName === 'TEXTAREA')
    ) {
      win.setTimeout(() => {
        if (!win.getSelection?.()?.toString()?.trim()) {
          selectionSeq += 1
          ui.deleteToolbar()
        }
      })
    }
  })

  // Touch selection toolbar (registered only on touch-capable devices)
  const hasTouch = 'ontouchstart' in win || (win.navigator?.maxTouchPoints || 0) > 0
  if (hasTouch) {
    addListener(doc, 'touchend', (e) => {
      if (isInsideOwnUi(e.target)) return
      const currentSelection = win.getSelection?.()
      const selectionElement =
        currentSelection?.rangeCount > 0 &&
        currentSelection.getRangeAt(0).endContainer.parentElement
      if (selectionElement && isInsideOwnUi(selectionElement)) return

      const seq = ++selectionSeq
      hostGlobal.__chatgptboxContentUi?.deleteToolbar?.()
      win.setTimeout(async () => {
        if (disposed || seq !== selectionSeq) return
        const selection =
          selectedInputText(e.target) ||
          win
            .getSelection?.()
            ?.toString()
            ?.trim()
            ?.replace(/^-+|-+$/g, '')
        if (!selection) return
        const touch = e.changedTouches?.[0]
        if (!touch) return
        const context = captureContext({ target: e.target, selection, doc })
        const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
        if (disposed || seq !== selectionSeq) return
        if (!isSelectionUiEnabled(config, { hasInput: Boolean(context.input) })) return
        try {
          const ui = await ensureContentUi()
          if (disposed || seq !== selectionSeq) return
          await ui.openSelectionToolbar({
            position: { x: touch.pageX + 20, y: touch.pageY + 20 },
            selection,
            context,
          })
        } catch (error) {
          console.debug('ChatGPTBox failed to load touch selection UI:', error?.message || error)
        }
      })
    })

    addListener(
      doc,
      'touchstart',
      (e) => {
        if (isInsideOwnUi(e.target)) return
        selectionSeq += 1
        const ui = hostGlobal.__chatgptboxContentUi
        if (!ui) return
        ui.handlePointerDownOutside(e.target)
      },
      true,
    )
  }

  // Right-click menu & keyboard shortcuts
  let menuX = 0
  let menuY = 0
  let assistantContext = null
  addListener(doc, 'contextmenu', (e) => {
    menuX = e.clientX
    menuY = e.clientY
    assistantContext = captureContext({ target: e.target, doc })
  })

  const onRuntimeMessage = (message) => {
    if (message?.type === RuntimeMessage.ChangeLang) {
      hostGlobal.__chatgptboxContentUi?.changeLanguage?.(message.data?.lang)
      return undefined
    }
    if (message?.type === RuntimeMessage.CreateChat) {
      return (async () => {
        const ui = await ensureContentUi()
        await ui.handleCreateChat(message.data, { menuX, menuY, assistantContext })
      })()
    }
    return undefined
  }
  browser.runtime.onMessage.addListener(onRuntimeMessage)

  // Native ChatGPT Rewrite Draft bridge (called by native-chatgpt-ui.js)
  const openNativeRewriteBridge = async (context, userConfig) => {
    const ui = await ensureContentUi()
    return ui.openNativeRewrite(context, userConfig)
  }
  hostGlobal.__chatgptboxOpenNativeRewrite = openNativeRewriteBridge

  // Static site adapter check: loads heavy UI only on matched, enabled sites.
  const prepareStaticSite = async () => {
    const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
    const siteName = matchStaticSiteName(config, win.location.hostname)
    if (!siteName || !isStaticSiteActive(config, siteName)) return
    const ui = await ensureContentUi()
    await ui.mountStaticSite(siteName)
  }

  // Jump-back notification check
  const prepareJumpBack = async () => {
    if (
      win.location.hostname === 'chatgpt.com' &&
      doc.querySelector('button[data-testid=login-button]')
    ) {
      console.log('chatgpt not logged in')
      return
    }
    let hasNotification = false
    try {
      hasNotification = new URL(win.location.href).searchParams.has('chatgptbox_notification')
    } catch {
      return
    }
    if (!hasNotification) return
    const ui = await ensureContentUi()
    await ui.mountJumpBackNotification()
  }

  void prepareStaticSite().catch((error) =>
    console.debug('ChatGPTBox static site boot skipped:', error?.message || error),
  )
  void prepareJumpBack().catch((error) =>
    console.debug('ChatGPTBox jump-back boot skipped:', error?.message || error),
  )

  return {
    ensureContentUi,
    dispose() {
      if (disposed) return
      disposed = true
      selectionSeq += 1
      for (const remove of removeListeners) remove()
      removeListeners.length = 0
      storageChanged?.removeListener?.(onStorageChanged)
      browser.runtime.onMessage.removeListener(onRuntimeMessage)
      if (hostGlobal.__chatgptboxOpenNativeRewrite === openNativeRewriteBridge) {
        delete hostGlobal.__chatgptboxOpenNativeRewrite
      }
    },
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (!window.__chatgptbox_cs_loaded) {
    window.__chatgptbox_cs_loaded = true
    installPageLifecycleTeardown()
    installContentScriptShell()
  }
}
