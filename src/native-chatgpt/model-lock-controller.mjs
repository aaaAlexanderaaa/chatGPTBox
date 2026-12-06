// Runtime controller for locking ChatGPT's default model and thinking effort on new chats.
import { isNativeChatgptPage, nativeChatgptEditor } from './editor.mjs'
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

export function installNativeModelLock({
  doc = document,
  config = {},
  t = (s) => s,
  onUpdateConfig,
  onOpenSettings,
}) {
  if (!isNativeChatgptPage(doc)) {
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
  let sessionId = 0
  let lastHref = doc.location.href
  let manualOverrideSession = -1
  let attemptsForSession = 0
  let confirmedEffortForSession = null
  let retryTimer = null
  let rafScheduled = null

  let state = {
    status: 'disabled',
    isNewChat: isNewChatgptChatUrl(doc.location.href),
    observedModel: '',
    observedEffort: null,
    observedEffortLabel: '',
    message: '',
  }

  const emitUi = () => {
    if (stopped) return
    dock.syncAnchor(nativeChatgptEditor(doc))
    ui.update({ config: currentConfig, state, translator: currentT })
  }

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      win.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const resetForNewChatSession = () => {
    sessionId += 1
    manualOverrideSession = -1
    attemptsForSession = 0
    confirmedEffortForSession = null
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
      return
    }
    const resolved = resolveEffectiveModelLock(currentConfig)
    const href = doc.location.href
    const isNewChat = isNewChatgptChatUrl(href)
    const isExistingChat = isExistingChatgptConversationUrl(href)
    const editor = nativeChatgptEditor(doc)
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
      emitUi()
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
      emitUi()
      return
    }

    if (isExistingChat || !isNewChat || observed.hasTurns) {
      clearRetryTimer()
      state = { ...state, status: 'idle-existing', isNewChat: false, message: '' }
      emitUi()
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
      emitUi()
      return
    }

    if (composing || (observed.hasOpenNativeMenu && !force)) {
      emitUi()
      return
    }

    if (!observed.modelTrigger && !observed.effortTrigger && !force) {
      state = {
        ...state,
        status: 'checking',
        message: 'Waiting for ChatGPT model selector…',
      }
      emitUi()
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
      emitUi()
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
      emitUi()
      return
    }

    running = true
    attemptsForSession += 1
    state = { ...state, status: 'applying', message: '' }
    emitUi()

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

      const finalObserved = observePageModelState(doc, nativeChatgptEditor(doc))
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
      emitUi()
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
        rerunRequested = false
        scheduleRefresh()
      }
    }
  }

  const checkUrlTransition = () => {
    const href = doc.location.href
    if (href === lastHref) return false
    const wasNew = isNewChatgptChatUrl(lastHref)
    const isNowNew = isNewChatgptChatUrl(href)
    lastHref = href
    if (isNowNew && !wasNew) {
      resetForNewChatSession()
    } else if (!isNowNew) {
      clearRetryTimer()
    }
    return true
  }

  const scheduleRefresh = () => {
    if (stopped || rafScheduled !== null) return
    rafScheduled = win.requestAnimationFrame(() => {
      rafScheduled = null
      if (stopped) return
      checkUrlTransition()
      void evaluateAndApply({ force: false })
    })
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
      if (!stopped) scheduleRefresh()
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
      clearRetryTimer()
      state = { ...state, status: 'manual-override', message: '' }
      emitUi()
    }
  }

  const onComposition = (event) => {
    composing = event.type === 'compositionstart'
    if (!composing) scheduleRefresh()
  }

  const onPopState = () => {
    checkUrlTransition()
    scheduleRefresh()
  }

  const observer = new win.MutationObserver((records) => {
    if (stopped) return
    const relevant = records.some(
      (record) =>
        !dock.root.contains(record.target) &&
        !record.target?.closest?.('[data-chatgptbox-model-lock-popover]'),
    )
    if (relevant) scheduleRefresh()
  })

  if (doc.documentElement) {
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'aria-label',
        'aria-expanded',
        'data-testid',
        'data-selected-reasoning-effort',
        'disabled',
        'hidden',
      ],
    })
  }

  doc.addEventListener('pointerdown', onPointerDown, true)
  doc.addEventListener('click', onClick, true)
  doc.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('compositionstart', onComposition, true)
  doc.addEventListener('compositionend', onComposition, true)
  win.addEventListener('popstate', onPopState)

  emitUi()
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
    dispose() {
      if (stopped) return
      stopped = true
      clearRetryTimer()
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
      win.removeEventListener('popstate', onPopState)
      ui.dispose()
    },
  }
}
