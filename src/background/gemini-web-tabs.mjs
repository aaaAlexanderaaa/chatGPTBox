import { GEMINI_WEB_MAX_TABS } from '../config/gemini-web.mjs'
import { GEMINI_NATIVE_CONTRACTS } from '../services/clients/gemini-web/native-profiles.mjs'
import { runGeminiNativeOperation } from '../services/clients/gemini-web/native-runtime.mjs'
import { inspectGeminiPublicCompilation } from '../services/clients/gemini-web/runtime-inspection.mjs'
import { bindingSnapshotKey } from '../services/session-binding.mjs'
import { holdsOf, isGeminiPage, nativeError, notSent } from './gemini-web-journal.mjs'

export function createGeminiTabRuntime({
  browser,
  journal,
  now,
  delay,
  uuid,
  resolveAutomatic,
  activeRuns,
  hydrationTimeoutMs = 5000,
}) {
  // Volatile and document-scoped: restarting never grants a replay or persists
  // an automatically learned website version as a new trusted reference.
  const automaticContracts = new Map()
  const freshlyCreatedTabs = new Set()

  async function invoke(entry, action, data = {}, discover = true, options = {}) {
    let automatic
    const dispatch = async () => {
      const tab = await browser.tabs.get(entry.tabId)
      if (!isGeminiPage(tab?.url))
        throw new Error(
          'The dedicated Gemini tab was closed or navigated away. Inspect its existing result; it will not be sent again.',
        )
      const target = entry.documentId
        ? { tabId: entry.tabId, documentIds: [entry.documentId] }
        : { tabId: entry.tabId, frameIds: [0] }
      automatic = automaticContracts.get(entry.documentId)
      // The gate ends at the browser's dispatch boundary, not at its eventual
      // reply. A stalled document must not block either remaining writer.
      if (action === 'send') await journal.checkAccountPause()
      const observedPause = journal.getObservedAccountPause()
      if (action === 'send' && observedPause) throw new Error(observedPause.message)
      return {
        pending: browser.scripting.executeScript({
          target,
          world: 'MAIN',
          func: runGeminiNativeOperation,
          args: [
            {
              action,
              ownerId: entry.ownerId,
              contracts: automatic
                ? [...GEMINI_NATIVE_CONTRACTS, automatic]
                : GEMINI_NATIVE_CONTRACTS,
              accountSalt: entry.accountSalt,
              expectedAccountFingerprint: entry.accountFingerprint,
              ...data,
            },
          ],
        }),
      }
    }
    const dispatched = action === 'send' ? await journal.submissionAction(dispatch) : await dispatch()
    const results = await dispatched.pending
    if (
      !Array.isArray(results) ||
      results.length !== 1 ||
      results[0].frameId !== 0 ||
      typeof results[0].documentId !== 'string' ||
      !results[0].documentId
    )
      throw new Error(
        'Gemini document identity could not be verified. No automatic retry will be made.',
      )
    if (entry.documentId && results[0].documentId !== entry.documentId)
      throw new Error('The Gemini document changed. No automatic retry will be made.')
    entry.documentId = results[0].documentId
    const result = results[0].result
    if (!result || typeof result.ok !== 'boolean')
      throw new Error('The Gemini native operation returned no verifiable result.')
    if (
      result.accountBlocked === true &&
      !(options.deferHydratingPause === true && result.hydrating === true)
    )
      journal.setObservedAccountPause({ code: result.code, message: result.message, at: now() })
    if (result.discoveryNeeded === true && !automatic && automaticContracts.has(entry.documentId))
      return invoke(entry, action, data, false, options)
    if (
      result.ok === false &&
      result.code === 'GEMINI_RUNTIME_UNSUPPORTED' &&
      result.discoveryNeeded === true &&
      result.dispatched === false &&
      discover &&
      !automatic &&
      ['inspect', 'configure', 'connect', 'review', 'history.list', 'history.read'].includes(action)
    ) {
      const inspection = await browser.scripting.executeScript({
        target: { tabId: entry.tabId, documentIds: [entry.documentId] },
        world: 'MAIN',
        func: inspectGeminiPublicCompilation,
        args: [{ action: 'inspect-public-compilation' }],
      })
      if (
        !Array.isArray(inspection) ||
        inspection.length !== 1 ||
        inspection[0].frameId !== 0 ||
        inspection[0].documentId !== entry.documentId
      )
        return result
      const inspected = inspection[0].result
      const contract = await resolveAutomatic(inspected)
      if (!contract)
        return {
          ...result,
          message:
            'The Gemini compilation could not be confirmed automatically. Update the adapter before sending.',
          ...(inspected?.ok === true
            ? { detectedVersion: inspected.version, publicCoreUrls: inspected.sourceUrls }
            : {}),
        }
      if (automaticContracts.size >= 8)
        automaticContracts.delete(automaticContracts.keys().next().value)
      automaticContracts.set(entry.documentId, contract)
      // The refused preflight performed no native operation. Re-enter once
      // with the proven mapping, in the same exact document, retaining every
      // original account/model/instance/fingerprint and submission guard.
      return invoke(entry, action, data, false, options)
    }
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
      (result.url != null && !isGeminiPage(result.url))
    )
      throw Object.assign(
        new Error('The Gemini native result has an unsupported identity or output shape.'),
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

  async function closeVerifiedIdleTab(state, entry) {
    if (reservedWriter(state, entry.tabId) || !entry.documentId) return false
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
      probe.documentId !== entry.documentId
    )
      return false
    const unchanged = entry.completed
      ? entry.conversationId &&
        entry.serverTurnId &&
        entry.responseId &&
        checked.conversationId === entry.conversationId &&
        checked.serverHead === entry.serverTurnId &&
        checked.responseHead === entry.responseId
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
      .sort((left, right) => left.completedAt - right.completedAt)
    for (const entry of candidates) {
      // Only a hidden, unchanged, verified completed writer is retired. The
      // conversation remains in native history; future append revalidates it.
      if (!(await closeVerifiedIdleTab(state, entry))) continue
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
      // An explicit new request may reuse an owned, still-empty native document.
      // This never navigates a writer or replays an old prompt. A fresh account,
      // draft, activity and zero-turn check is required before changing its local
      // binding; configure/connect/prepare still verify it again before Send.
      for (const candidate of state.tabs) {
        if (candidate.binding === binding) continue
        if (reservedWriter(state, candidate.tabId)) continue
        const tab = await browser.tabs.get(candidate.tabId).catch(() => null)
        if (tab?.url !== `https://gemini.google.com/app#chatgptbox-gemini-${candidate.ownerId}`)
          continue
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
        // Re-run native configuration and advance the writer generation even
        // when the blank document itself did not change.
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

  async function invokeHydrated(entry, action, data = {}, cancelled = () => false) {
    const isNewTab = freshlyCreatedTabs.delete(entry.tabId)
    if (!isNewTab) return invoke(entry, action, data)
    const deadline = now() + hydrationTimeoutMs
    for (;;) {
      const canRetry = now() < deadline && !cancelled()
      const result = await invoke(entry, action, data, true, { deferHydratingPause: canRetry })
      if (result.hydrating !== true || !canRetry) return result
      await delay(250)
      if (cancelled()) return result
    }
  }

  return {
    freshlyCreatedTabs,
    invoke,
    invokeHydrated,
    prune,
    reservedWriter,
    closeVerifiedIdleTab,
    ensureTab,
  }
}
