import { GEMINI_WEB_MAX_TABS } from '../config/gemini-web.mjs'
import { createGeminiPageDriver } from '../services/clients/gemini-web/page-driver.mjs'
import { bindingSnapshotKey } from '../services/session-binding.mjs'
import { holdsOf, isGeminiPage, nativeError, notSent } from './gemini-web-journal.mjs'

export function createGeminiTabRuntime({
  browser,
  journal,
  now,
  delay,
  uuid,
  activeRuns,
  driver = null,
  hydrationTimeoutMs = 5000,
}) {
  const freshlyCreatedTabs = new Set()
  const pageDriver = driver || createGeminiPageDriver({ browser, now, delay })

  function shouldObserveAccountPause(action, result) {
    if (result?.accountBlocked !== true) return false
    if (
      (action === 'history.list' || action === 'history.read') &&
      (result.code === 'GEMINI_RATE_LIMITED' || result.status === 429)
    ) {
      return false
    }
    return true
  }

  async function invoke(entry, action, data = {}, _discover = false, options = {}) {
    void _discover
    const dispatch = async () => {
      const tab = await browser.tabs.get(entry.tabId)
      if (!isGeminiPage(tab?.url))
        throw new Error(
          'The dedicated Gemini tab was closed or navigated away. Inspect its existing result; it will not be sent again.',
        )
      // The submission gate ends right before issuing the send click so a stalled
      // document cannot block either of the remaining two writer slots.
      if (action === 'send') await journal.checkAccountPause()
      const observedPause = journal.getObservedAccountPause()
      if (action === 'send' && observedPause) throw new Error(observedPause.message)
      return {
        pending: pageDriver.execute(entry, action, data),
      }
    }
    const dispatched =
      action === 'send' ? await journal.submissionAction(dispatch) : await dispatch()
    const result = await dispatched.pending
    if (!result || typeof result.ok !== 'boolean')
      throw Object.assign(new Error('The Gemini operation returned no verifiable result.'), {
        nonRetriable: true,
      })
    if (shouldObserveAccountPause(action, result) && options.deferAccountPause !== true)
      journal.setObservedAccountPause({ code: result.code, message: result.message, at: now() })
    if (
      (result.nativeId != null &&
        (typeof result.nativeId !== 'string' || result.nativeId.length > 512)) ||
      (result.conversationId != null &&
        (typeof result.conversationId !== 'string' || result.conversationId.length > 512)) ||
      (result.answer != null &&
        (typeof result.answer !== 'string' || result.answer.length > 1000000)) ||
      ['serverTurnId', 'responseId'].some(
        (key) =>
          result[key] != null && (typeof result[key] !== 'string' || result[key].length > 512),
      ) ||
      (result.accepted === true && !result.nativeId) ||
      (result.accountBlocked !== undefined && typeof result.accountBlocked !== 'boolean') ||
      (result.answer && (!result.nativeId || result.accepted !== true)) ||
      (result.responseTimestamp != null &&
        (typeof result.responseTimestamp !== 'string' ||
          result.responseTimestamp.length > 30 ||
          !Number.isFinite(Date.parse(result.responseTimestamp)) ||
          new Date(result.responseTimestamp).toISOString() !== result.responseTimestamp)) ||
      (result.url != null && result.url !== '' && !isGeminiPage(result.url))
    )
      throw Object.assign(
        new Error('The Gemini result has an unsupported identity or output shape.'),
        { nonRetriable: true },
        result.accountBlocked === true ? { accountBlocked: true, code: result.code } : {},
      )
    return result
  }

  async function prune(state) {
    const retained = []
    for (const entry of state.tabs) {
      const tab = await browser.tabs.get(entry.tabId).catch(() => null)
      if (tab && isGeminiPage(tab.url)) retained.push(entry)
    }
    state.tabs = retained
  }

  const reservedWriter = (state, tabId) =>
    holdsOf(state).some((hold) => hold.tabId === tabId) ||
    [...activeRuns.values()].some((run) => run.tabId === tabId)

  async function closeVerifiedIdleTab(state, entry, { allowUndocumentedBlank = false } = {}) {
    if (reservedWriter(state, entry.tabId)) return false
    const blankUndocumented = allowUndocumentedBlank && !entry.completed && !entry.conversationId
    if (!entry.documentId && !blankUndocumented) return false
    const tab = await browser.tabs.get(entry.tabId).catch(() => null)
    if (!tab || tab.active || !isGeminiPage(tab.url)) return false
    const probe = { ...entry, documentId: undefined }
    const checked = await invoke(probe, 'inspect').catch(() => null)
    if (checked?.accountBlocked) throw nativeError(checked, true)
    if (
      !checked?.ok ||
      !checked.ready ||
      checked.busy ||
      checked.draft ||
      (entry.documentId && probe.documentId !== entry.documentId)
    )
      return false
    const unchanged = entry.completed
      ? Boolean(
          entry.conversationId &&
            entry.serverTurnId &&
            entry.responseId &&
            checked.conversationId === entry.conversationId &&
            (!checked.serverHead || checked.serverHead === entry.serverTurnId) &&
            (!checked.responseHead || checked.responseHead === entry.responseId) &&
            (!Number.isInteger(entry.turnCount) ||
              !Number.isInteger(checked.turnCount) ||
              checked.turnCount === entry.turnCount),
        )
      : !checked.conversationId && checked.turnCount === 0
    if (!unchanged) return false
    const current = await browser.tabs.get(entry.tabId).catch(() => null)
    if (!current || current.active || current.url !== tab.url) return false
    return browser.tabs.remove(entry.tabId).then(
      () => true,
      () => false,
    )
  }

  async function reclaimFinishedWriter(state) {
    const candidates = state.tabs
      .filter(
        (entry) =>
          entry.completed && entry.conversationId && entry.serverTurnId && entry.responseId,
      )
      .sort((left, right) => (left.completedAt || 0) - (right.completedAt || 0))
    for (const entry of candidates) {
      if (!(await closeVerifiedIdleTab(state, entry))) continue
      state.tabs = state.tabs.filter((item) => item.tabId !== entry.tabId)
      return
    }
    // Pass 2: backfill serverTurnId/responseId via read-only hNvQHb for hidden completed writers
    // where server persistence lagged slightly at turn completion.
    const unenriched = state.tabs
      .filter(
        (entry) =>
          entry.completed &&
          entry.conversationId &&
          (!entry.serverTurnId || !entry.responseId) &&
          !reservedWriter(state, entry.tabId),
      )
      .sort((left, right) => (left.completedAt || 0) - (right.completedAt || 0))
    for (const entry of unenriched) {
      const detail = await invoke(
        { ...entry, documentId: undefined },
        'history.read',
        { conversationId: entry.conversationId, limit: 1 },
        false,
        { deferAccountPause: true },
      ).catch(() => null)
      if (!detail?.ok || !detail.headCompleted || !detail.serverHead || !detail.responseId) continue
      entry.serverTurnId = detail.serverHead
      entry.responseId = detail.responseId
      if (!(await closeVerifiedIdleTab(state, entry))) continue
      state.tabs = state.tabs.filter((item) => item.tabId !== entry.tabId)
      return
    }
    // Pass 3: reclaim idle hidden zero-turn blank tabs left behind by earlier pre-send refusals.
    const blankCandidates = state.tabs.filter(
      (entry) => !entry.completed && !entry.conversationId && !reservedWriter(state, entry.tabId),
    )
    for (const entry of blankCandidates) {
      if (!(await closeVerifiedIdleTab(state, entry, { allowUndocumentedBlank: true }))) continue
      state.tabs = state.tabs.filter((item) => item.tabId !== entry.tabId)
      return
    }
  }

  async function ensureTab(state, session) {
    await prune(state)
    const binding = bindingSnapshotKey(session)
    if (session.geminiWebTabId) {
      const entry = state.tabs.find(
        (item) =>
          item.tabId === session.geminiWebTabId &&
          item.ownerId === session.geminiWebOwnerId &&
          item.binding === binding,
      )
      if (!entry && !session.conversationId)
        throw notSent(
          'The original Gemini tab is unavailable. Check the website and start a new extension conversation; history will not be replayed.',
        )
      if (entry) return entry
    }
    if (session.conversationId && !/^c_[a-zA-Z0-9_-]{8,100}$/.test(session.conversationId))
      throw notSent(
        'This Gemini conversation has no verified native identity. Open it from history before continuing.',
      )
    if (!session.conversationId) {
      for (const candidate of state.tabs) {
        if (candidate.binding === binding) continue
        if (reservedWriter(state, candidate.tabId)) continue
        const tab = await browser.tabs.get(candidate.tabId).catch(() => null)
        const blankUrl =
          tab?.url === `https://gemini.google.com/app#chatgptbox-gemini-${candidate.ownerId}` ||
          tab?.url === 'https://gemini.google.com/app' ||
          tab?.url === 'https://gemini.google.com/app/'
        if (!blankUrl) continue
        const probe = { ...candidate, documentId: undefined }
        const status = await invoke(probe, 'inspect').catch(() => null)
        if (status?.accountBlocked) throw nativeError(status, true)
        if (
          !status?.ok ||
          status.busy ||
          status.draft ||
          status.conversationId ||
          status.turnCount !== 0
        )
          continue
        candidate.binding = binding
        delete candidate.documentId
        session.geminiWebTabId = candidate.tabId
        session.geminiWebOwnerId = candidate.ownerId
        return candidate
      }
    }
    if (state.tabs.length >= GEMINI_WEB_MAX_TABS) await reclaimFinishedWriter(state)
    if (state.tabs.length >= GEMINI_WEB_MAX_TABS)
      throw notSent(
        `Close a finished ChatGPTBox Gemini tab before creating another (limit ${GEMINI_WEB_MAX_TABS}). Website history is retained.`,
      )
    const ownerId = uuid()
    const tab = await browser.tabs.create({
      url: `https://gemini.google.com/app${
        session.conversationId ? '/' + session.conversationId.slice(2) : ''
      }#chatgptbox-gemini-${ownerId}`,
      active: false,
    })
    if (!Number.isInteger(tab?.id)) throw notSent('A dedicated Gemini tab could not be created.')
    await browser.tabs.update?.(tab.id, { autoDiscardable: false }).catch?.(() => {})
    freshlyCreatedTabs.add(tab.id)
    const entry = {
      tabId: tab.id,
      ownerId,
      binding,
      accountSalt: state.accountSalt,
      accountFingerprint: state.accountFingerprint,
    }
    state.tabs.push(entry)
    session.geminiWebTabId = entry.tabId
    session.geminiWebOwnerId = entry.ownerId
    return entry
  }

  async function waitTabNavigation(
    tabId,
    {
      timeoutMs = 30000,
      errorMessage = 'Gemini did not finish loading. Check its dedicated tab before sending again.',
      cancelled = () => false,
    } = {},
  ) {
    const deadline = now() + timeoutMs
    for (;;) {
      if (cancelled()) return null
      const tab = await browser.tabs.get(tabId).catch(() => null)
      if (!tab) throw notSent(errorMessage)
      // Do not wait for tab.status === 'complete' (window.onload) once navigation
      // has reached gemini.google.com/app: a slow or blocked subresource can keep
      // window.onload pending for ~75s after the Gemini SPA DOM is interactive.
      if (tab.status === 'complete' || isGeminiPage(tab.url)) return tab
      if (now() >= deadline) throw notSent(errorMessage)
      await delay(250)
    }
  }

  async function brieflyWakeHiddenTab(tabId) {
    if (
      typeof browser.tabs?.get !== 'function' ||
      typeof browser.tabs?.update !== 'function' ||
      typeof browser.tabs?.query !== 'function'
    ) {
      return
    }
    const tab = await browser.tabs.get(tabId).catch(() => null)
    if (!tab || tab.active) return
    const activeTabs = await browser.tabs
      .query({ windowId: tab.windowId, active: true })
      .catch(() => [])
    const prevActiveId = activeTabs.find((item) => item && item.id !== tabId)?.id ?? null
    await browser.tabs.update(tabId, { active: true }).catch(() => {})
    try {
      await delay(450)
    } finally {
      if (Number.isInteger(prevActiveId)) {
        await browser.tabs.update(prevActiveId, { active: true }).catch(() => {})
      }
    }
  }

  async function invokeHydrated(entry, action, data = {}, cancelled = () => false, options = {}) {
    const isNewTab = freshlyCreatedTabs.delete(entry.tabId)
    const initialTab = isNewTab ? null : await browser.tabs.get(entry.tabId).catch(() => null)
    if (!isNewTab && initialTab?.status !== 'loading') {
      return invoke(entry, action, data, false, options)
    }
    const timeoutMs = options.timeoutMs ?? hydrationTimeoutMs
    const startedAt = now()
    const deadline = startedAt + timeoutMs
    const avoidDocumentId = options.avoidDocumentId || ''
    let wokeCount = 0
    const accountSettleMs = Math.min(4000, timeoutMs)
    const finalizeResult = (result) => {
      if (shouldObserveAccountPause(action, result) && options.deferAccountPause !== true) {
        journal.setObservedAccountPause({ code: result.code, message: result.message, at: now() })
      }
      return result
    }
    for (;;) {
      let result = null
      let caughtError = null
      try {
        const candidate = { ...entry }
        result = await invoke(candidate, action, data, false, {
          ...options,
          deferAccountPause: true,
        })
        const staleReloadDoc = Boolean(avoidDocumentId) && candidate.documentId === avoidDocumentId
        if (staleReloadDoc) {
          result = {
            ok: false,
            code: 'GEMINI_EDITOR_UNAVAILABLE',
            message: options.loadingTimeoutMessage || 'Gemini page is still reloading.',
            hydrating: true,
            dispatched: false,
          }
        } else {
          entry.documentId = candidate.documentId
        }
      } catch (error) {
        caughtError = error
      }
      const elapsed = now() - startedAt
      const canRetry = now() < deadline && !cancelled()
      if (caughtError) {
        if (caughtError.accountBlocked === true) {
          if (options.deferAccountPause !== true) {
            journal.setObservedAccountPause({
              code: caughtError.code,
              message: caughtError.message,
              at: now(),
            })
          }
          throw caughtError
        }
        if (caughtError.nonRetriable === true || cancelled()) throw caughtError
        const tab = await browser.tabs.get(entry.tabId).catch(() => null)
        if (!tab || tab.status !== 'loading') throw caughtError
        if (!canRetry) {
          throw notSent(
            options.loadingTimeoutMessage ||
              'Gemini did not finish loading. Check its dedicated tab before sending again.',
          )
        }
      } else {
        const retryableAccountMismatch =
          result.code === 'GEMINI_ACCOUNT_CHANGED' && elapsed < accountSettleMs
        if (cancelled()) {
          return result.hydrating === true || retryableAccountMismatch
            ? result
            : finalizeResult(result)
        }
        if ((result.hydrating !== true && !retryableAccountMismatch) || !canRetry) {
          return finalizeResult(result)
        }
      }
      if (wokeCount === 0 && timeoutMs >= 2000 && elapsed >= 2000) {
        wokeCount = 1
        await brieflyWakeHiddenTab(entry.tabId)
      } else if (wokeCount === 1 && timeoutMs >= 8000 && elapsed >= 8000) {
        wokeCount = 2
        await brieflyWakeHiddenTab(entry.tabId)
      } else {
        await delay(250)
      }
      if (cancelled()) {
        if (caughtError) throw caughtError
        return result
      }
    }
  }

  return {
    freshlyCreatedTabs,
    invoke,
    invokeHydrated,
    waitTabNavigation,
    prune,
    reservedWriter,
    closeVerifiedIdleTab,
    ensureTab,
  }
}
