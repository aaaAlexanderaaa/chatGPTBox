// Lightweight <all_urls> content-script shell (< 80 KiB, zero Preact/Markdown/CSS).
//
// Renders the lightweight Selection Micro-Capsule and Global Command Bar input shell
// directly inside isolated Shadow DOM roots with zero heavy bundle injection.
// Heavy UI (shared.js + content-script-ui.js) is injected on demand via background
// EnsureContentUi only when the user actually executes an action, clicks a quick tool,
// or triggers a right-click function. Static search-engine sidebar injection is retired.
// Uses explicit Promise chains instead of async/await to avoid Babel regenerator bloat.

import Browser from 'webextension-polyfill'
import { normalizeDomainHost, normalizeDomainList } from '../config/domain-utils.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { captureContext, selectedInputText } from '../browser-assistant/input-context.mjs'
import {
  ALL_BUILTIN_SELECTION_KEYS,
  DEFAULT_ACTIVE_SELECTION_TOOLS,
  SELECTION_TOOLBAR_PRESETS,
  inferPhysicalContext,
  listLightweightFunctions,
} from '../browser-assistant/preset-metadata.mjs'
import { addManagedListener, installPageLifecycleTeardown } from './managed-listeners.mjs'
import { isSiteMuted, resolveEffectiveTheme } from './shadow-host.mjs'
import { mountCommandBarShell, mountSelectionMicroCapsule } from './shell-overlays.mjs'
import { installInputDraftGuard } from './input-draft-guard.mjs'

export { ALL_BUILTIN_SELECTION_KEYS, SELECTION_TOOLBAR_PRESETS }

const SHELL_CONFIG_DEFAULTS = Object.freeze({
  activeSelectionTools: DEFAULT_ACTIVE_SELECTION_TOOLS,
  customSelectionTools: [],
  browserAssistantEnabled: true,
  browserAssistantFunctions: [],
  browserFunctionOverrides: {},
  browserFunctionOrder: [],
  selectionTriggerMode: 'minimal',
  inputDraftGuardEnabled: false,
  redactionEnabledSites: [],
  mutedSites: [],
  sitePreferences: {},
  functionUsageByDomain: {},
  themeMode: 'auto',
  preferredLanguage: '',
  userLanguage: '',
})
const SHELL_CONFIG_KEYS = new Set(Object.keys(SHELL_CONFIG_DEFAULTS))

function includesSelectionToolbarEntry(entries) {
  return !Array.isArray(entries) || entries.includes('selection-toolbar')
}

export function isSelectionUiEnabled(config, opts) {
  const hasInput = Boolean(opts && opts.hasInput)
  const hostname = (opts && opts.hostname) || ''
  if (config && config.selectionTriggerMode === 'off') return false
  if (hostname && isSiteMuted(config, hostname)) return false
  if (!config || config.browserAssistantEnabled !== false) return true
  const overrides =
    config.browserFunctionOverrides && typeof config.browserFunctionOverrides === 'object'
      ? config.browserFunctionOverrides
      : {}
  for (let i = 0; i < SELECTION_TOOLBAR_PRESETS.length; i++) {
    const preset = SELECTION_TOOLBAR_PRESETS[i]
    if (preset.scope === 'input' && !hasInput) continue
    const override = overrides[preset.id]
    if (override && override.enabled === false) continue
    if (includesSelectionToolbarEntry(override && override.entries)) return true
  }
  const activeBuiltins = Array.isArray(config.activeSelectionTools)
    ? config.activeSelectionTools
    : DEFAULT_ACTIVE_SELECTION_TOOLS
  for (let i = 0; i < ALL_BUILTIN_SELECTION_KEYS.length; i++) {
    const key = ALL_BUILTIN_SELECTION_KEYS[i]
    const override = overrides[`builtin.${key}`]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : activeBuiltins.includes(key)
    if (enabled && includesSelectionToolbarEntry(override && override.entries)) return true
  }
  const legacyCustom = Array.isArray(config.customSelectionTools) ? config.customSelectionTools : []
  for (let i = 0; i < legacyCustom.length; i++) {
    const item = legacyCustom[i]
    if (!item || !item.name) continue
    const override = overrides[`legacy.${i}`]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : item.active !== false
    if (enabled && includesSelectionToolbarEntry(override && override.entries)) return true
  }
  const savedFunctions = Array.isArray(config.browserAssistantFunctions)
    ? config.browserAssistantFunctions
    : []
  for (let i = 0; i < savedFunctions.length; i++) {
    const item = savedFunctions[i]
    if (!item || !item.id) continue
    if (item.scope === 'input' && !hasInput) continue
    const override = overrides[item.id]
    const enabled =
      override && 'enabled' in override ? override.enabled !== false : item.enabled !== false
    const entries = (override && override.entries) || item.entries
    if (enabled && includesSelectionToolbarEntry(entries)) return true
  }
  return false
}

export function resolveShellLang(config, navigatorLanguage) {
  const pref =
    config && typeof config.preferredLanguage === 'string' && config.preferredLanguage !== 'auto'
      ? config.preferredLanguage
      : ''
  return pref || (config && config.userLanguage) || navigatorLanguage || 'en'
}

export function buildLightweightFunctionList(config, hostname, lang) {
  return listLightweightFunctions(config, {
    lang,
    entry: 'function-picker',
    hostname,
    normalizeHost: normalizeDomainHost,
  })
}

function getSelectionAnchorRect(win, e) {
  try {
    const sel = win.getSelection && win.getSelection()
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0)
      const rect = range.getBoundingClientRect && range.getBoundingClientRect()
      if (rect && (rect.width > 0 || rect.height > 0)) return rect
    }
  } catch {
    // ignore
  }
  const cx = e && typeof e.clientX === 'number' ? e.clientX : (win.innerWidth || 1000) / 2
  const cy = e && typeof e.clientY === 'number' ? e.clientY : (win.innerHeight || 700) / 2
  return { left: cx, right: cx, top: cy, bottom: cy, width: 0, height: 0 }
}

export function installContentScriptShell(options) {
  const opts = options || {}
  const doc = opts.doc || document
  const win = opts.win || window
  const browser = opts.browser || Browser
  const hostGlobal = opts.hostGlobal || globalThis

  let cachedShellConfig = null
  let inflightShellConfig = null
  let shellConfigEpoch = 0
  let inflightUiLoad = null
  let selectionSeq = 0
  let disposed = false
  let activeCapsule = null
  let activeCommandBar = null
  const removeListeners = []

  const addListener = (target, event, handler, listenerOpts) => {
    const remove = addManagedListener(target, event, handler, listenerOpts)
    removeListeners.push(remove)
    return remove
  }

  const closeCapsule = () => {
    if (activeCapsule) {
      activeCapsule.destroy({ restoreFocus: false })
      activeCapsule = null
    }
  }

  const closeCommandBar = () => {
    if (activeCommandBar) {
      activeCommandBar.destroy({ restoreFocus: false })
      activeCommandBar = null
    }
  }

  const invalidateShellConfig = () => {
    shellConfigEpoch += 1
    cachedShellConfig = null
    inflightShellConfig = null
  }

  const storageChanged =
    (browser.storage && browser.storage.onChanged) ||
    (browser.storage && browser.storage.local && browser.storage.local.onChanged)
  const onStorageChanged = (changes, area) => {
    if (area && area !== 'local') return
    if (!changes || Object.keys(changes).some((key) => SHELL_CONFIG_KEYS.has(key))) {
      invalidateShellConfig()
    }
  }
  if (storageChanged && storageChanged.addListener) {
    storageChanged.addListener(onStorageChanged)
  }

  const readShellConfig = (attempt) => {
    const tries = attempt || 0
    if (cachedShellConfig) return Promise.resolve(cachedShellConfig)
    if (inflightShellConfig) {
      const startEpoch = shellConfigEpoch
      return inflightShellConfig.then((result) =>
        shellConfigEpoch !== startEpoch && tries < 2 ? readShellConfig(tries + 1) : result,
      )
    }
    const startEpoch = shellConfigEpoch
    const pending = browser.storage.local
      .get(SHELL_CONFIG_DEFAULTS)
      .then((raw) => {
        const merged = Object.assign({}, SHELL_CONFIG_DEFAULTS, raw || {})
        if (shellConfigEpoch === startEpoch) cachedShellConfig = merged
        return merged
      })
      .finally(() => {
        if (inflightShellConfig === pending) inflightShellConfig = null
      })
    inflightShellConfig = pending
    return pending.then((result) =>
      shellConfigEpoch === startEpoch || tries >= 2 ? result : readShellConfig(tries + 1),
    )
  }

  const ensureContentUi = () => {
    if (hostGlobal.__chatgptboxContentUi) return Promise.resolve(hostGlobal.__chatgptboxContentUi)
    if (inflightUiLoad) return inflightUiLoad
    const pending = browser.runtime
      .sendMessage({ type: RuntimeMessage.EnsureContentUi, data: {} })
      .then(() => {
        const ui = hostGlobal.__chatgptboxContentUi
        if (!ui) throw new Error('Content UI bundle did not initialize')
        return ui
      })
      .catch((error) => {
        inflightUiLoad = null
        throw error
      })
    inflightUiLoad = pending
    return pending
  }

  const resolveLang = (config) =>
    resolveShellLang(config, win.navigator && win.navigator.language)

  const muteCurrentSite = () => {
    const host = normalizeDomainHost(win.location.hostname)
    if (!host) return Promise.resolve()
    return readShellConfig()
      .catch(() => SHELL_CONFIG_DEFAULTS)
      .then((config) => {
        const nextMuted = normalizeDomainList((config.mutedSites || []).concat([host]))
        return browser.storage.local.set({ mutedSites: nextMuted })
      })
      .then(() => invalidateShellConfig())
  }

  const openCommandBar = (barOpts) => {
    const cfgOpts = barOpts || {}
    closeCapsule()
    closeCommandBar()
    return readShellConfig()
      .catch(() => SHELL_CONFIG_DEFAULTS)
      .then((config) => {
        const resolvedContext =
          cfgOpts.context || captureContext({ target: doc.activeElement, doc })
        const lang = resolveLang(config)
        const theme = resolveEffectiveTheme(config, doc)
        const functions = buildLightweightFunctionList(config, win.location.hostname, lang)
        const inferred = inferPhysicalContext(resolvedContext)

        activeCommandBar = mountCommandBarShell({
          doc,
          win,
          context: resolvedContext,
          theme,
          lang,
          functions,
          initialQuery: cfgOpts.initialQuery || '',
          defaultTrack: inferred.track,
          onClose: () => {
            activeCommandBar = null
          },
          onSubmit: (submission) => {
            activeCommandBar = null
            return ensureContentUi()
              .then((ui) =>
                typeof ui.runCommandBarSubmission === 'function'
                  ? ui.runCommandBarSubmission(
                      Object.assign({}, submission, { context: resolvedContext }),
                    )
                  : ui.handleCreateChat(
                      {
                        itemId: submission.functionId
                          ? `function:${submission.functionId}`
                          : 'browserAssistant',
                        selectionText: resolvedContext.selection || '',
                        customQuery: submission.query || '',
                        scope: submission.scope,
                        output: submission.output,
                        intent: submission.intent,
                      },
                      { assistantContext: resolvedContext },
                    ),
              )
              .catch((error) => {
                console.debug('ChatGPTBox command bar dispatch failed:', error && error.message)
              })
          },
          onPickElement: () => {
            activeCommandBar = null
            return ensureContentUi()
              .then((ui) => ui.startElementPicker && ui.startElementPicker())
              .catch((error) => {
                console.debug('ChatGPTBox element picker failed:', error && error.message)
              })
          },
          onCaptureRegion: () => {
            activeCommandBar = null
            return ensureContentUi()
              .then((ui) => ui.startRegionCapture && ui.startRegionCapture())
              .catch((error) => {
                console.debug('ChatGPTBox region capture failed:', error && error.message)
              })
          },
          onOpenSidePanel: () => {
            activeCommandBar = null
            void browser.runtime
              .sendMessage({ type: RuntimeMessage.OpenSidePanel, data: {} })
              .catch(() => {})
          },
        })
      })
  }

  const isInsideOwnUi = (target) => {
    if (!target) return false
    if (activeCapsule && activeCapsule.containsTarget(target)) return true
    if (activeCommandBar && activeCommandBar.containsTarget(target)) return true
    if (target.closest && target.closest('[data-chatgptbox-assistant], [data-chatgptbox-shadow-host]'))
      return true
    const ui = hostGlobal.__chatgptboxContentUi
    return Boolean(ui && ui.containsTarget && ui.containsTarget(target))
  }

  const showSelectionUi = ({ e, selection, context }) => {
    const seq = selectionSeq
    return readShellConfig()
      .catch(() => SHELL_CONFIG_DEFAULTS)
      .then((config) => {
        if (disposed || seq !== selectionSeq) return
        if (
          !isSelectionUiEnabled(config, {
            hasInput: Boolean(context.input),
            hostname: win.location.hostname,
          })
        )
          return
        if (
          config.selectionTriggerMode === 'modifier' &&
          !(e && (e.altKey || e.metaKey || e.ctrlKey))
        ) {
          return
        }
        const anchorRect = getSelectionAnchorRect(win, e)
        const theme = resolveEffectiveTheme(config, doc)
        const lang = resolveLang(config)
        closeCapsule()
        activeCapsule = mountSelectionMicroCapsule({
          doc,
          win,
          selection,
          context,
          config,
          anchorRect,
          theme,
          lang,
          onClose: () => {
            activeCapsule = null
          },
          onMuteSite: () => {
            activeCapsule = null
            void muteCurrentSite().catch(() => {})
          },
          onAsk: () => {
            activeCapsule = null
            void openCommandBar({ context })
          },
          onAction: (functionId) => {
            activeCapsule = null
            return ensureContentUi()
              .then((ui) =>
                typeof ui.runQuickSelectionAction === 'function'
                  ? ui.runQuickSelectionAction({ functionId, selection, context, anchorRect })
                  : ui.handleCreateChat(
                      { itemId: `function:${functionId}`, selectionText: selection },
                      { assistantContext: context },
                    ),
              )
              .catch((error) => {
                console.debug('ChatGPTBox quick selection action failed:', error && error.message)
              })
          },
        })
      })
  }

  const readSelectionText = (target) => {
    const fromInput = selectedInputText(target)
    if (fromInput) return fromInput
    const sel = win.getSelection && win.getSelection()
    const raw = sel && sel.toString()
    return raw ? raw.trim().replace(/^-+|-+$/g, '') : ''
  }

  const isSelectionInOwnUi = () => {
    const sel = win.getSelection && win.getSelection()
    const el = sel && sel.rangeCount > 0 && sel.getRangeAt(0).endContainer.parentElement
    return Boolean(el && isInsideOwnUi(el))
  }

  // Selection micro-capsule (desktop pointer) — ZERO heavy bundle load!
  addListener(doc, 'mouseup', (e) => {
    if (isInsideOwnUi(e.target) || isSelectionInOwnUi()) return
    const seq = ++selectionSeq
    closeCapsule()
    win.setTimeout(() => {
      if (disposed || seq !== selectionSeq) return
      const selection = readSelectionText(e.target)
      if (!selection) return
      const context = captureContext({ target: e.target, selection, doc })
      void showSelectionUi({ e, selection, context })
    })
  })

  addListener(
    doc,
    'mousedown',
    (e) => {
      if (isInsideOwnUi(e.target)) return
      selectionSeq += 1
      closeCapsule()
    },
    true,
  )

  addListener(doc, 'keydown', (e) => {
    if (activeCapsule && !isInsideOwnUi(e.target) && e.key === 'Escape') {
      selectionSeq += 1
      closeCapsule()
    }
  })

  // Touch selection support
  const hasTouch = 'ontouchstart' in win || ((win.navigator && win.navigator.maxTouchPoints) || 0) > 0
  if (hasTouch) {
    addListener(doc, 'touchend', (e) => {
      if (isInsideOwnUi(e.target) || isSelectionInOwnUi()) return
      const seq = ++selectionSeq
      closeCapsule()
      win.setTimeout(() => {
        if (disposed || seq !== selectionSeq) return
        const selection = readSelectionText(e.target)
        const touch = e.changedTouches && e.changedTouches[0]
        if (!selection || !touch) return
        const context = captureContext({ target: e.target, selection, doc })
        void showSelectionUi({
          e: { clientX: touch.clientX, clientY: touch.clientY },
          selection,
          context,
        })
      })
    })

    addListener(
      doc,
      'touchstart',
      (e) => {
        if (isInsideOwnUi(e.target)) return
        selectionSeq += 1
        closeCapsule()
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
    if (!message) return undefined
    if (message.type === RuntimeMessage.ChangeLang) {
      const ui = hostGlobal.__chatgptboxContentUi
      if (ui && ui.changeLanguage) ui.changeLanguage(message.data && message.data.lang)
      return undefined
    }
    if (message.type === RuntimeMessage.CloseChats) {
      closeCapsule()
      closeCommandBar()
      const ui = hostGlobal.__chatgptboxContentUi
      if (ui && ui.closeAllOverlays) ui.closeAllOverlays()
      return undefined
    }
    if (message.type === RuntimeMessage.ExtractTabContext) {
      return ensureContentUi().then((ui) => ui.extractCurrentPageContext(message.data || {}))
    }
    if (message.type === RuntimeMessage.TriggerElementPicker) {
      closeCapsule()
      closeCommandBar()
      return ensureContentUi().then((ui) => {
        if (ui.startElementPicker) void ui.startElementPicker()
        return { ok: true }
      })
    }
    if (message.type === RuntimeMessage.TriggerRegionCapture) {
      closeCapsule()
      closeCommandBar()
      return ensureContentUi().then((ui) => {
        if (ui.startRegionCapture) void ui.startRegionCapture()
        return { ok: true }
      })
    }
    if (message.type === RuntimeMessage.CreateChat) {
      const itemId = (message.data && message.data.itemId) || ''
      if (itemId === 'openCommandBar') {
        assistantContext = null
        const rawSel = message.data && message.data.selectionText
        const explicitSelection = typeof rawSel === 'string' && rawSel.length > 0 ? rawSel : undefined
        return openCommandBar({
          context: captureContext({
            target: doc.activeElement,
            selection: explicitSelection,
            doc,
          }),
          initialQuery: (message.data && message.data.initialQuery) || '',
        })
      }
      const capturedContext = assistantContext
      assistantContext = null
      return ensureContentUi().then((ui) =>
        ui.handleCreateChat(message.data, { menuX, menuY, assistantContext: capturedContext }),
      )
    }
    return undefined
  }
  browser.runtime.onMessage.addListener(onRuntimeMessage)

  // Native ChatGPT Rewrite Draft bridge (called by native-chatgpt-ui.js)
  const openNativeRewriteBridge = (context, userConfig) =>
    ensureContentUi().then((ui) => ui.openNativeRewrite(context, userConfig))
  hostGlobal.__chatgptboxOpenNativeRewrite = openNativeRewriteBridge

  // Jump-back notification check
  const prepareJumpBack = () => {
    if (
      win.location.hostname === 'chatgpt.com' &&
      doc.querySelector('button[data-testid=login-button]')
    ) {
      return Promise.resolve()
    }
    let hasNotification = false
    try {
      hasNotification = new URL(win.location.href).searchParams.has('chatgptbox_notification')
    } catch {
      return Promise.resolve()
    }
    if (!hasNotification) return Promise.resolve()
    return ensureContentUi().then((ui) => ui.mountJumpBackNotification())
  }

  void prepareJumpBack().catch((error) =>
    console.debug('ChatGPTBox jump-back boot skipped:', error && error.message),
  )

  const draftGuard = installInputDraftGuard({
    doc,
    win,
    browser,
    readConfig: readShellConfig,
  })

  return {
    ensureContentUi,
    openCommandBar,
    dispose() {
      if (disposed) return
      disposed = true
      selectionSeq += 1
      closeCapsule()
      closeCommandBar()
      draftGuard.dispose()
      for (let i = 0; i < removeListeners.length; i++) removeListeners[i]()
      removeListeners.length = 0
      if (storageChanged && storageChanged.removeListener) {
        storageChanged.removeListener(onStorageChanged)
      }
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
