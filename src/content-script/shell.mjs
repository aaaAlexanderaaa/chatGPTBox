// Lightweight <all_urls> content-script shell (< 80 KB, zero Preact/Markdown/CSS).
//
// Renders the lightweight Selection Micro-Capsule and Global Command Bar input shell
// directly inside isolated Shadow DOM roots with zero heavy bundle injection.
// Heavy UI (shared.js + content-script-ui.js) is injected on demand via background
// EnsureContentUi only when the user actually executes an action, clicks a quick tool,
// triggers a right-click function, or visits an enabled static site adapter.

import Browser from 'webextension-polyfill'
import { BUILTIN_SITE_KEYS } from '../config/builtin-site-keys.mjs'
import { normalizeDomainHost, normalizeDomainList } from '../config/domain-utils.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { captureContext, selectedInputText } from '../browser-assistant/input-context.mjs'
import { matchSiteName } from '../utils/match-site-name.mjs'
import { addManagedListener, installPageLifecycleTeardown } from './managed-listeners.mjs'
import { isSiteMuted, resolveEffectiveTheme } from './shadow-host.mjs'
import { mountCommandBarShell, mountSelectionMicroCapsule } from './shell-overlays.mjs'
import { installInputDraftGuard } from './input-draft-guard.mjs'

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
  selectionTriggerMode: 'minimal',
  inputDraftGuardEnabled: false,
  redactionEnabledSites: [],
  mutedSites: [],
  sitePreferences: {},
  functionUsageByDomain: {},
  themeMode: 'auto',
  preferredLanguage: '',
  userLanguage: '',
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

export function isSelectionUiEnabled(config, { hasInput = false, hostname = '' } = {}) {
  if (config?.selectionTriggerMode === 'off') return false
  if (hostname && isSiteMuted(config, hostname)) return false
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

function buildLightweightFunctionList(config, hostname, lang) {
  const zh = typeof lang === 'string' && lang.toLowerCase().startsWith('zh')
  const presets = [
    { id: 'preset.page-overview', name: zh ? '网页速览' : 'Page overview', scope: 'page', output: 'chat' },
    { id: 'preset.annotations', name: zh ? '导读与原文标注' : 'Read and annotate', scope: 'page', output: 'annotations' },
    { id: 'preset.rewrite', name: zh ? '改写输入' : 'Rewrite input', scope: 'input', output: 'replacement' },
    { id: 'builtin.explain', name: zh ? '解释选文' : 'Explain selection', scope: 'selection', output: 'chat' },
    { id: 'builtin.translate', name: zh ? '翻译' : 'Translate', scope: 'selection', output: 'chat' },
    { id: 'builtin.summary', name: zh ? '总结' : 'Summary', scope: 'selection', output: 'chat' },
    { id: 'builtin.code', name: zh ? '解释代码' : 'Explain code', scope: 'selection', output: 'chat' },
    { id: 'preset.link', name: zh ? '链接速览' : 'Link overview', scope: 'url', output: 'chat' },
  ]
  const custom = (Array.isArray(config?.browserAssistantFunctions) ? config.browserAssistantFunctions : [])
    .filter((item) => item?.id && item?.name && item.enabled !== false)
    .map((item) => ({
      id: item.id,
      name: item.name,
      prompt: item.prompt || '',
      scope: item.scope || 'selection',
      output: item.output || 'chat',
      selectionOrPage: item.selectionOrPage === true,
    }))
  const combined = [...custom, ...presets]
  const usage = config?.functionUsageByDomain
  const host = normalizeDomainHost(hostname)
  const domainBucket = host && usage?.[host] ? usage[host] : null
  const globalBucket = usage?.__global || null
  if (!domainBucket && !globalBucket) return combined
  return combined
    .map((item, idx) => ({
      item,
      idx,
      ds: Number(domainBucket?.[item.id]) || 0,
      gs: Number(globalBucket?.[item.id]) || 0,
    }))
    .sort((a, b) => b.ds - a.ds || b.gs - a.gs || a.idx - b.idx)
    .map(({ item }) => item)
}

function getSelectionAnchorRect(win, e) {
  try {
    const sel = win.getSelection?.()
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const rect = sel.getRangeAt(0).getBoundingClientRect?.()
      if (rect && (rect.width > 0 || rect.height > 0)) return rect
    }
  } catch {
    // ignore
  }
  const cx = typeof e?.clientX === 'number' ? e.clientX : (win.innerWidth || 1000) / 2
  const cy = typeof e?.clientY === 'number' ? e.clientY : (win.innerHeight || 700) / 2
  return { left: cx, right: cx, top: cy, bottom: cy, width: 0, height: 0 }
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
  let activeCapsule = null
  let activeCommandBar = null
  const removeListeners = []

  const addListener = (target, event, handler, options) => {
    const remove = addManagedListener(target, event, handler, options)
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
    if (shellConfigEpoch === startEpoch) return result
    if (attempt < 2) return readShellConfig(attempt + 1)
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
      inflightUiLoad = null
      throw error
    }
  }

  const resolveLang = (config) =>
    config?.preferredLanguage ||
    config?.userLanguage ||
    win.navigator?.language ||
    'zh'

  const muteCurrentSite = async () => {
    const host = normalizeDomainHost(win.location.hostname)
    if (!host) return
    const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
    const nextMuted = normalizeDomainList([...(config.mutedSites || []), host])
    await browser.storage.local.set({ mutedSites: nextMuted })
    invalidateShellConfig()
  }

  const openCommandBar = async ({ context = null, initialQuery = '' } = {}) => {
    closeCapsule()
    closeCommandBar()
    const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
    const resolvedContext = context || captureContext({ target: doc.activeElement, doc })
    const lang = resolveLang(config)
    const theme = resolveEffectiveTheme(config, doc)
    const functions = buildLightweightFunctionList(config, win.location.hostname, lang)

    activeCommandBar = mountCommandBarShell({
      doc,
      win,
      context: resolvedContext,
      theme,
      lang,
      functions,
      initialQuery,
      defaultTrack: resolvedContext.selection || resolvedContext.input ? 'fast' : 'deep',
      onClose: () => {
        activeCommandBar = null
      },
      onSubmit: async (submission) => {
        activeCommandBar = null
        try {
          const ui = await ensureContentUi()
          if (typeof ui.runCommandBarSubmission === 'function') {
            await ui.runCommandBarSubmission({ ...submission, context: resolvedContext })
          } else {
            await ui.handleCreateChat(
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
            )
          }
        } catch (error) {
          console.debug('ChatGPTBox command bar dispatch failed:', error?.message || error)
        }
      },
      onPickElement: async () => {
        activeCommandBar = null
        try {
          const ui = await ensureContentUi()
          await ui.startElementPicker?.()
        } catch (error) {
          console.debug('ChatGPTBox element picker failed:', error?.message || error)
        }
      },
      onCaptureRegion: async () => {
        activeCommandBar = null
        try {
          const ui = await ensureContentUi()
          await ui.startRegionCapture?.()
        } catch (error) {
          console.debug('ChatGPTBox region capture failed:', error?.message || error)
        }
      },
      onOpenSidePanel: () => {
        activeCommandBar = null
        void browser.runtime
          .sendMessage({ type: RuntimeMessage.OpenSidePanel, data: {} })
          .catch(() => {})
      },
    })
  }

  const isInsideOwnUi = (target) => {
    if (!target) return false
    if (activeCapsule?.containsTarget(target)) return true
    if (activeCommandBar?.containsTarget(target)) return true
    if (target.closest?.('[data-chatgptbox-assistant], [data-chatgptbox-shadow-host]')) return true
    const ui = hostGlobal.__chatgptboxContentUi
    return Boolean(ui?.containsTarget?.(target))
  }

  const showSelectionUi = async ({ e, selection, context }) => {
    const seq = selectionSeq
    const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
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
      !(e?.altKey || e?.metaKey || e?.ctrlKey)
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
      onAction: async (functionId) => {
        activeCapsule = null
        try {
          const ui = await ensureContentUi()
          if (typeof ui.runQuickSelectionAction === 'function') {
            await ui.runQuickSelectionAction({ functionId, selection, context, anchorRect })
          } else {
            await ui.handleCreateChat(
              { itemId: `function:${functionId}`, selectionText: selection },
              { assistantContext: context },
            )
          }
        } catch (error) {
          console.debug('ChatGPTBox quick selection action failed:', error?.message || error)
        }
      },
    })
  }

  // Selection micro-capsule (desktop pointer) — ZERO heavy bundle load!
  addListener(doc, 'mouseup', (e) => {
    if (isInsideOwnUi(e.target)) return
    const currentSelection = win.getSelection?.()
    const selectionElement =
      currentSelection?.rangeCount > 0 && currentSelection.getRangeAt(0).endContainer.parentElement
    if (selectionElement && isInsideOwnUi(selectionElement)) return

    const seq = ++selectionSeq
    closeCapsule()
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
      await showSelectionUi({ e, selection, context })
    })
  })

  addListener(
    doc,
    'mousedown',
    (e) => {
      if (isInsideOwnUi(e.target)) return
      selectionSeq += 1
      closeCapsule()
      const ui = hostGlobal.__chatgptboxContentUi
      if (!ui) return
      ui.handlePointerDownOutside(e.target)
    },
    true,
  )

  addListener(doc, 'keydown', (e) => {
    if (activeCapsule && !isInsideOwnUi(e.target)) {
      if (e.key === 'Escape') {
        selectionSeq += 1
        closeCapsule()
      }
    }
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

  // Touch selection support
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
      closeCapsule()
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
        await showSelectionUi({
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
    if (message?.type === RuntimeMessage.CloseChats) {
      closeCapsule()
      closeCommandBar()
      hostGlobal.__chatgptboxContentUi?.closeAllOverlays?.()
      return undefined
    }
    if (message?.type === RuntimeMessage.ExtractTabContext) {
      return (async () => {
        const ui = await ensureContentUi()
        return ui.extractCurrentPageContext(message.data || {})
      })()
    }
    if (message?.type === RuntimeMessage.TriggerElementPicker) {
      closeCapsule()
      closeCommandBar()
      return (async () => {
        const ui = await ensureContentUi()
        void ui.startElementPicker?.()
        return { ok: true }
      })()
    }
    if (message?.type === RuntimeMessage.TriggerRegionCapture) {
      closeCapsule()
      closeCommandBar()
      return (async () => {
        const ui = await ensureContentUi()
        void ui.startRegionCapture?.()
        return { ok: true }
      })()
    }
    if (message?.type === RuntimeMessage.CreateChat) {
      const itemId = message.data?.itemId || ''
      if (itemId === 'openCommandBar') {
        assistantContext = null
        const explicitSelection =
          typeof message.data?.selectionText === 'string' && message.data.selectionText.length > 0
            ? message.data.selectionText
            : undefined
        return openCommandBar({
          context: captureContext({
            target: doc.activeElement,
            selection: explicitSelection,
            doc,
          }),
          initialQuery: message.data?.initialQuery || '',
        })
      }
      const capturedContext = assistantContext
      assistantContext = null
      return (async () => {
        const ui = await ensureContentUi()
        await ui.handleCreateChat(message.data, { menuX, menuY, assistantContext: capturedContext })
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

  // Static site adapter check: loads heavy UI only on matched, enabled, non-muted sites.
  const prepareStaticSite = async () => {
    const config = await readShellConfig().catch(() => SHELL_CONFIG_DEFAULTS)
    if (isSiteMuted(config, win.location.hostname)) return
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
