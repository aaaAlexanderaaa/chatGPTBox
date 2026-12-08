// Runtime controller for locking ChatGPT's default model and thinking effort on new chats.
import {
  isMutationOnlyOwnExtensionNodes,
  isNativeChatgptHostPage,
  isNativeChatgptPage,
  listenNativeChatgptRouteChanges,
  nativeChatgptEditor,
} from './editor.mjs'
import { getOrCreateNativeEnhancementDock } from './enhancement-dock.mjs'
import {
  isExistingChatgptConversationUrl,
  isNewChatgptChatUrl,
  matchesEffort,
  matchesModelLabel,
  resolveEffectiveModelLock,
} from './model-lock-policy.mjs'
import { createNativeModelLockUi } from './model-lock-ui.mjs'
import {
  hasExistingConversationTurns,
  isNewChatNavigationTrigger,
  isUserInteractingWithNativePicker,
  observePageModelState,
  selectNativeModel,
  selectNativeThinkingEffort,
} from './page-model-driver.mjs'

const RETRY_DELAYS_MS = [260, 650, 1200, 2000]
const MOUNT_RETRY_DELAYS_MS = [300, 800, 1800]
const SETTLED_MUTATION_DELAY_MS = 200

export function installNativeModelLock({
  doc = document,
  config = {},
  t = (s) => s,
  onUpdateConfig,
  onOpenSettings,
}) {
  if (!isNativeChatgptHostPage(doc)) {
    return {
      configure() {},
      applyNow: async () => {},
      isPopoverOpen: () => false,
      dispose() {},
    }
  }

  const win = doc.defaultView
  const dock = getOrCreateNativeEnhancementDock(doc)
  let currentConfig = config
  let currentT = t
  let stopped = false
  let composing = false
  let running = false
  let rerunRequested = false
  let rerunForce = false
  let sessionId = 0
  let lastHref = doc.location.href
  let lastEditor = null
  let manualOverrideSession = -1
  let attemptsForSession = 0
  let confirmedEffortForSession = null
  let retryTimer = null
  let settledTimer = null
  let mountRetryTimer = null
  let mountRetryCount = 0
  let rafScheduled = null

  let state = {
    status: 'disabled',
    isNewChat: isNewChatgptChatUrl(doc.location.href),
    observedModel: '',
    observedEffort: null,
    observedEffortLabel: '',
    message: '',
  }

  const emitUi = (editorArg = undefined) => {
    if (stopped) return
    dock.syncAnchor(editorArg)
    ui.update({ config: currentConfig, state, translator: currentT })
  }

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      win.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const clearSettledTimer = () => {
    if (settledTimer !== null) {
      win.clearTimeout(settledTimer)
      settledTimer = null
    }
  }

  const clearMountRetryTimer = () => {
    if (mountRetryTimer !== null) {
      win.clearTimeout(mountRetryTimer)
      mountRetryTimer = null
    }
  }

  const scheduleMountRetry = () => {
    if (stopped || mountRetryTimer !== null) return
    const delay = MOUNT_RETRY_DELAYS_MS[mountRetryCount]
    if (typeof delay !== 'number') return
    mountRetryCount += 1
    mountRetryTimer = win.setTimeout(() => {
      mountRetryTimer = null
      if (!stopped) scheduleRefresh({ immediate: true })
    }, delay)
  }

  const resetForNewChatSession = () => {
    sessionId += 1
    manualOverrideSession = -1
    attemptsForSession = 0
    confirmedEffortForSession = null
    rerunForce = false
    pendingScheduledForce = false
    clearRetryTimer()
  }

  const scheduleRetry = (activeSession) => {
    if (stopped || activeSession !== sessionId) return
    const delay = RETRY_DELAYS_MS[attemptsForSession - 1]
    if (typeof delay !== 'number') return
    clearRetryTimer()
    retryTimer = win.setTimeout(() => {
      retryTimer = null
      if (!stopped && activeSession === sessionId) {
        void evaluateAndApply({ force: false })
      }
    }, delay)
  }

  const evaluateAndApply = async ({ force = false } = {}) => {
    if (stopped) return
    if (running) {
      rerunRequested = true
      if (force) rerunForce = true
      return
    }
    const resolved = resolveEffectiveModelLock(currentConfig)
    const href = doc.location.href
    const supportedRoute = isNativeChatgptPage(doc)
    if (!supportedRoute) {
      clearRetryTimer()
      clearMountRetryTimer()
      mountRetryCount = 0
      lastEditor = null
      ui.closePopover()
      state = { ...state, status: 'idle-existing', isNewChat: false, message: '' }
      emitUi(null)
      return
    }
    const isNewChat = isNewChatgptChatUrl(href)
    const isExistingChat = isExistingChatgptConversationUrl(href)
    const editor = nativeChatgptEditor(doc)
    lastEditor = editor
    if (editor) {
      clearMountRetryTimer()
      mountRetryCount = 0
    } else {
      scheduleMountRetry()
    }
    const observed = observePageModelState(doc, editor)

    state = {
      ...state,
      isNewChat: isNewChat && !observed.hasTurns,
      observedModel: observed.modelLabel,
      observedEffort: observed.observedEffort,
      observedEffortLabel: observed.effortLabel,
    }

    if (!resolved.enabled) {
      clearRetryTimer()
      state = { ...state, status: 'disabled', message: '' }
      emitUi(editor)
      return
    }

    if (observed.loggedOut) {
      clearRetryTimer()
      state = {
        ...state,
        status: 'idle-existing',
        isNewChat: false,
        message: 'Sign in on chatgpt.com to apply model lock.',
      }
      emitUi(editor)
      return
    }

    if (isExistingChat || !isNewChat || observed.hasTurns) {
      clearRetryTimer()
      state = { ...state, status: 'idle-existing', isNewChat: false, message: '' }
      emitUi(editor)
      return
    }

    if (force) {
      manualOverrideSession = -1
      attemptsForSession = 0
      confirmedEffortForSession = null
      clearRetryTimer()
    }

    if (manualOverrideSession === sessionId) {
      state = { ...state, status: 'manual-override', message: '' }
      emitUi(editor)
      return
    }

    if (composing || (observed.hasOpenNativeMenu && !force)) {
      emitUi(editor)
      return
    }

    if (!observed.modelTrigger && !observed.effortTrigger && !force) {
      state = {
        ...state,
        status: 'checking',
        message: 'Waiting for ChatGPT model selector…',
      }
      emitUi(editor)
      return
    }

    const activeSession = sessionId
    const modelMatch = matchesModelLabel(observed.modelLabel, resolved.modelSlug)
    const effortConfirmedPreviously =
      confirmedEffortForSession &&
      confirmedEffortForSession.sessionId === activeSession &&
      confirmedEffortForSession.modelSlug === resolved.modelSlug &&
      confirmedEffortForSession.effort === resolved.effectiveEffort
    const effortAlreadyMatched =
      !resolved.supportsThinkingEffort ||
      !resolved.effectiveEffort ||
      (!observed.effortAmbiguous &&
        matchesEffort(observed.observedEffort, resolved.effectiveEffort, resolved.modelSlug)) ||
      (effortConfirmedPreviously && (observed.effortAmbiguous || observed.observedEffort == null))

    if (modelMatch === 'exact' && effortAlreadyMatched) {
      clearRetryTimer()
      state = { ...state, status: 'locked', message: '' }
      emitUi(editor)
      return
    }

    if (attemptsForSession >= RETRY_DELAYS_MS.length && !force) {
      state = {
        ...state,
        status: 'unavailable',
        message:
          modelMatch !== 'exact'
            ? 'Locked model was not found in the ChatGPT model menu.'
            : 'Locked thinking effort could not be confirmed on this page.',
      }
      emitUi(editor)
      return
    }

    running = true
    attemptsForSession += 1
    state = { ...state, status: 'applying', message: '' }
    emitUi(editor)

    try {
      let modelConfirmed = modelMatch === 'exact'
      let effortConfirmed = !resolved.supportsThinkingEffort || !resolved.effectiveEffort
      let effortAttempted = false
      let failureMessage = ''

      if (!modelConfirmed) {
        const modelResult = await selectNativeModel(doc, resolved.modelSlug, null, {
          editor,
          targetEffort: resolved.supportsThinkingEffort ? resolved.effectiveEffort : null,
        })
        if (stopped || activeSession !== sessionId || manualOverrideSession === activeSession)
          return
        if (modelResult.ok) {
          modelConfirmed = true
          if (modelResult.effortApplied) {
            effortConfirmed = true
            effortAttempted = true
            if (resolved.supportsThinkingEffort && resolved.effectiveEffort) {
              confirmedEffortForSession = {
                sessionId: activeSession,
                modelSlug: resolved.modelSlug,
                effort: resolved.effectiveEffort,
              }
            }
          }
        } else if (
          modelResult.reason === 'effort_not_in_menu' ||
          modelResult.reason === 'effort_not_confirmed' ||
          modelResult.reason === 'effort_menu_did_not_open'
        ) {
          modelConfirmed = Boolean(modelResult.modelSelected)
          effortAttempted = Boolean(modelResult.effortAttempted)
          failureMessage =
            modelResult.reason === 'effort_not_confirmed'
              ? 'Locked thinking effort could not be confirmed on this page.'
              : 'Could not select the locked thinking effort.'
        } else if (modelResult.reason === 'model_not_in_menu') {
          failureMessage = 'Locked model was not found in the ChatGPT model menu.'
        } else {
          failureMessage = 'Waiting for ChatGPT model selector…'
        }
      }

      if (stopped || activeSession !== sessionId || manualOverrideSession === activeSession) return

      if (modelConfirmed && !effortConfirmed && !effortAttempted) {
        const refreshed = observePageModelState(doc, nativeChatgptEditor(doc))
        const alreadyOk =
          !refreshed.effortAmbiguous &&
          matchesEffort(refreshed.observedEffort, resolved.effectiveEffort, resolved.modelSlug)
        if (alreadyOk) {
          effortConfirmed = true
        } else {
          const effortResult = await selectNativeThinkingEffort(
            doc,
            nativeChatgptEditor(doc),
            resolved.effectiveEffort,
            resolved.modelSlug,
          )
          if (stopped || activeSession !== sessionId || manualOverrideSession === activeSession)
            return
          if (effortResult.ok) {
            effortConfirmed = true
            confirmedEffortForSession = {
              sessionId: activeSession,
              modelSlug: resolved.modelSlug,
              effort: resolved.effectiveEffort,
            }
          } else {
            failureMessage =
              effortResult.reason === 'effort_picker_not_found'
                ? 'Thinking effort control was not found for this model.'
                : effortResult.reason === 'effort_not_confirmed'
                ? 'Locked thinking effort could not be confirmed on this page.'
                : 'Could not select the locked thinking effort.'
          }
        }
      }

      if (stopped || activeSession !== sessionId || manualOverrideSession === activeSession) return

      const finalEditor = nativeChatgptEditor(doc)
      lastEditor = finalEditor
      const finalObserved = observePageModelState(doc, finalEditor)
      const finalModelMatch = matchesModelLabel(finalObserved.modelLabel, resolved.modelSlug)
      const finalModelOk =
        finalModelMatch === 'exact' ||
        (modelConfirmed && (finalModelMatch === 'ambiguous' || !finalObserved.modelLabel))
      const finalEffortOk =
        !resolved.supportsThinkingEffort ||
        !resolved.effectiveEffort ||
        (effortConfirmed &&
          (finalObserved.observedEffort == null ||
            finalObserved.effortAmbiguous ||
            matchesEffort(
              finalObserved.observedEffort,
              resolved.effectiveEffort,
              resolved.modelSlug,
            )))

      state = {
        ...state,
        isNewChat: isNewChatgptChatUrl(doc.location.href) && !finalObserved.hasTurns,
        observedModel: finalObserved.modelLabel,
        observedEffort: finalObserved.observedEffort,
        observedEffortLabel: finalObserved.effortLabel,
      }

      if (finalModelOk && finalEffortOk) {
        clearRetryTimer()
        state = { ...state, status: 'locked', message: '' }
      } else if (attemptsForSession < RETRY_DELAYS_MS.length) {
        state = { ...state, status: 'checking', message: failureMessage }
        scheduleRetry(activeSession)
      } else {
        state = {
          ...state,
          status: 'unavailable',
          message:
            failureMessage ||
            'Could not confirm the locked model on this page. Try Retry or update the target.',
        }
      }
      emitUi(finalEditor)
    } catch {
      if (!stopped && activeSession === sessionId) {
        state = {
          ...state,
          status: 'unavailable',
          message:
            'Could not confirm the locked model on this page. Try Retry or update the target.',
        }
        emitUi()
      }
    } finally {
      running = false
      if (rerunRequested && !stopped) {
        const nextForce = rerunForce
        rerunRequested = false
        rerunForce = false
        scheduleRefresh({ immediate: true, force: nextForce })
      }
    }
  }

  const checkUrlTransition = () => {
    const href = doc.location.href
    if (href === lastHref) return false
    const prevHref = lastHref
    const wasNew = isNewChatgptChatUrl(prevHref)
    const isNowNew = isNewChatgptChatUrl(href)
    let prevPath = ''
    let nextPath = ''
    try {
      prevPath = new URL(prevHref).pathname.replace(/\/+$/, '') || '/'
      nextPath = new URL(href).pathname.replace(/\/+$/, '') || '/'
    } catch {
      prevPath = prevHref
      nextPath = href
    }
    lastHref = href
    clearSettledTimer()
    clearMountRetryTimer()
    mountRetryCount = 0
    if (isNowNew && (!wasNew || prevPath !== nextPath)) {
      resetForNewChatSession()
    } else if (!isNowNew) {
      sessionId += 1
      rerunForce = false
      pendingScheduledForce = false
      clearRetryTimer()
    }
    return true
  }

  let pendingScheduledForce = false

  const scheduleRefresh = ({ immediate = false, force = false } = {}) => {
    if (stopped) return
    if (force) pendingScheduledForce = true
    const waitingForMountRetry =
      !lastEditor?.isConnected &&
      (mountRetryTimer !== null || mountRetryCount >= MOUNT_RETRY_DELAYS_MS.length)
    const needsImmediate =
      immediate ||
      force ||
      doc.location.href !== lastHref ||
      (state.status === 'checking' && retryTimer === null) ||
      state.status === 'applying' ||
      (!waitingForMountRetry && (!lastEditor?.isConnected || !dock.root.isConnected))
    if (needsImmediate) {
      clearSettledTimer()
      if (rafScheduled !== null) return
      rafScheduled = win.requestAnimationFrame(() => {
        rafScheduled = null
        const runForce = pendingScheduledForce
        pendingScheduledForce = false
        if (stopped) return
        checkUrlTransition()
        void evaluateAndApply({ force: runForce })
      })
      return
    }
    if (rafScheduled !== null || settledTimer !== null) return
    settledTimer = win.setTimeout(() => {
      settledTimer = null
      const runForce = pendingScheduledForce
      pendingScheduledForce = false
      if (stopped) return
      checkUrlTransition()
      void evaluateAndApply({ force: runForce })
    }, SETTLED_MUTATION_DELAY_MS)
  }

  const ui = createNativeModelLockUi({
    doc,
    dock,
    t: currentT,
    onUpdateConfig,
    onApplyNow: (opts) => evaluateAndApply({ force: opts?.force !== false }),
    onOpenSettings,
  })

  const triggerNewChatReset = () => {
    resetForNewChatSession()
    win.setTimeout(() => {
      if (!stopped) scheduleRefresh({ immediate: true })
    }, 150)
  }

  const onPointerDown = (event) => {
    if (!event.isTrusted) return
    if (isNewChatNavigationTrigger(event.target)) {
      triggerNewChatReset()
      return
    }
    if (
      resolveEffectiveModelLock(currentConfig).enabled &&
      isNewChatgptChatUrl(doc.location.href) &&
      !hasExistingConversationTurns(doc) &&
      isUserInteractingWithNativePicker(event.target, doc, nativeChatgptEditor(doc))
    ) {
      manualOverrideSession = sessionId
      rerunRequested = false
      rerunForce = false
      pendingScheduledForce = false
      clearRetryTimer()
      state = { ...state, status: 'manual-override', message: '' }
      emitUi()
    }
  }

  const onClick = (event) => {
    if (!event.isTrusted) return
    if (isNewChatNavigationTrigger(event.target)) {
      triggerNewChatReset()
    }
  }

  const onKeyDown = (event) => {
    if (!event.isTrusted) return
    if (
      (event.key === 'Enter' || event.key === ' ') &&
      resolveEffectiveModelLock(currentConfig).enabled &&
      isNewChatgptChatUrl(doc.location.href) &&
      !hasExistingConversationTurns(doc) &&
      isUserInteractingWithNativePicker(event.target, doc, nativeChatgptEditor(doc))
    ) {
      manualOverrideSession = sessionId
      rerunRequested = false
      rerunForce = false
      pendingScheduledForce = false
      clearRetryTimer()
      state = { ...state, status: 'manual-override', message: '' }
      emitUi()
    }
  }

  const onComposition = (event) => {
    composing = event.type === 'compositionstart'
    if (!composing) scheduleRefresh()
  }

  const onRouteChange = () => {
    checkUrlTransition()
    scheduleRefresh({ immediate: true })
  }

  const observer = new win.MutationObserver((records) => {
    if (stopped) return
    if (isMutationOnlyOwnExtensionNodes(records) && !(lastEditor?.isConnected && !dock.root.isConnected))
      return
    if (!isNativeChatgptPage(doc) && doc.location.href === lastHref) return
    scheduleRefresh()
  })

  const observeDocument = () => {
    if (!doc.documentElement) return
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'aria-label',
        'aria-expanded',
        'aria-hidden',
        'data-testid',
        'data-selected-reasoning-effort',
        'disabled',
        'hidden',
        'inert',
      ],
    })
  }
  observeDocument()

  doc.addEventListener('pointerdown', onPointerDown, true)
  doc.addEventListener('click', onClick, true)
  doc.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('compositionstart', onComposition, true)
  doc.addEventListener('compositionend', onComposition, true)
  const stopRouteListener = listenNativeChatgptRouteChanges(win, onRouteChange)
  const onLoad = () => scheduleRefresh({ immediate: true })
  if (doc.readyState !== 'complete') win.addEventListener('load', onLoad, { once: true })

  const disposeController = () => {
    if (stopped) return
    stopped = true
    clearRetryTimer()
    clearSettledTimer()
    clearMountRetryTimer()
    if (rafScheduled !== null) {
      win.cancelAnimationFrame(rafScheduled)
      rafScheduled = null
    }
    observer.disconnect()
    doc.removeEventListener('pointerdown', onPointerDown, true)
    doc.removeEventListener('click', onClick, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    doc.removeEventListener('compositionstart', onComposition, true)
    doc.removeEventListener('compositionend', onComposition, true)
    stopRouteListener()
    win.removeEventListener('load', onLoad)
    win.removeEventListener('pagehide', onPageHide)
    win.removeEventListener('pageshow', onPageShow)
    ui.dispose()
  }

  const onPageHide = (event) => {
    if (!event?.persisted) {
      disposeController()
      return
    }
    clearRetryTimer()
    clearSettledTimer()
    clearMountRetryTimer()
    if (rafScheduled !== null) {
      win.cancelAnimationFrame(rafScheduled)
      rafScheduled = null
    }
    observer.disconnect()
  }

  const onPageShow = (event) => {
    if (stopped || !event?.persisted) return
    observeDocument()
    scheduleRefresh({ immediate: true })
  }

  win.addEventListener('pagehide', onPageHide)
  win.addEventListener('pageshow', onPageShow)

  void evaluateAndApply({ force: false })

  return {
    configure(nextConfig, nextT) {
      if (stopped) return
      const prev = resolveEffectiveModelLock(currentConfig)
      currentConfig = nextConfig
      if (nextT) currentT = nextT
      const next = resolveEffectiveModelLock(currentConfig)
      const targetChanged =
        prev.enabled !== next.enabled ||
        prev.modelSlug !== next.modelSlug ||
        prev.effectiveEffort !== next.effectiveEffort
      if (targetChanged) {
        manualOverrideSession = -1
        attemptsForSession = 0
        confirmedEffortForSession = null
        clearRetryTimer()
      }
      emitUi()
      void evaluateAndApply({ force: targetChanged && next.enabled })
    },
    applyNow: (opts) => evaluateAndApply({ force: opts?.force !== false }),
    isPopoverOpen: () => ui.isPopoverOpen(),
    dispose: disposeController,
  }
}
