import Browser from 'webextension-polyfill'
import { getUserConfig, setUserConfig } from '../config/storage.mjs'
import {
  GEMINI_WEB_MAX_CONCURRENT,
  GEMINI_WEB_MODEL,
  GEMINI_WEB_TIMEOUT_MS,
  isGeminiWebModel,
  resolveGeminiWebTarget,
} from '../config/gemini-web.mjs'
import { pushRecord } from '../services/apis/shared.mjs'
import { bindingSnapshotKey } from '../services/session-binding.mjs'
import { normalizeExecutionSink } from '../engines/execution-sink.mjs'
import {
  GEMINI_WEB_RUNTIME_KEY,
  checkedEntry,
  createGeminiJournal,
  holdsOf,
  nativeError,
  notSent,
} from './gemini-web-journal.mjs'
import { createGeminiTabRuntime } from './gemini-web-tabs.mjs'
import { createGeminiHistoryReader } from './gemini-web-history.mjs'
import { createGeminiMaintenance } from './gemini-web-maintenance.mjs'

export { GEMINI_WEB_RUNTIME_KEY }

// The background is the only state writer. Short read/modify/write transactions
// serialize its journal; generation runs independently in pinned documents.
// No UI/content context writes the journal and no startup job resubmits it.
export function createGeminiWebService(deps = {}) {
  const browser = deps.browser || Browser
  const getConfig = deps.getConfig || getUserConfig
  const setConfig = deps.setConfig || setUserConfig
  const now = deps.now || Date.now
  const delay = deps.delay || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const uuid = deps.uuid || (() => crypto.randomUUID())

  const activeRuns = new Map()
  const flags = { maintenance: false, reading: false }

  const journal = createGeminiJournal({ browser, setConfig, now })
  const tabRuntime = createGeminiTabRuntime({
    browser,
    journal,
    now,
    delay,
    uuid,
    activeRuns,
    driver: deps.driver || null,
    hydrationTimeoutMs: deps.hydrationTimeoutMs ?? 30000,
  })

  async function enabled() {
    const config = await getConfig()
    if (config?.geminiWebEnabled !== true)
      throw notSent('Gemini Web is disabled. Enable it in Settings → Engines & API.')
    if (!browser.scripting?.executeScript)
      throw notSent('Gemini Web requires browser scripting support with MAIN document execution.')
    return config
  }

  const history = createGeminiHistoryReader({
    browser,
    journal,
    tabRuntime,
    enabled,
    now,
    uuid,
    activeRuns,
    flags,
  })

  const maintenance = createGeminiMaintenance({
    browser,
    journal,
    tabRuntime,
    setConfig,
    enabled,
    now,
    uuid,
    activeRuns,
    flags,
  })

  const post = (sink, packet) => {
    try {
      sink.emit(packet)
    } catch {
      /* disconnected observer */
    }
  }

  async function run({ session, channel, port }) {
    const sink = normalizeExecutionSink(channel || port)
    const requestId = uuid()
    const control = {
      requestId,
      runId: session.messageId || null,
      binding: bindingSnapshotKey(session),
      conversationId: session.conversationId || '',
      tabId: null,
    }
    let entry,
      journaled = false,
      nativeTouched = false,
      nativePrepared = false,
      invoked = false
    let stopped = false,
      disconnected = false,
      answer = '',
      accepted = false,
      terminalPosted = false
    const finish = (packet) => {
      if (terminalPosted) return
      terminalPosted = true
      post(sink, packet)
    }
    const cancelled = () => stopped || disconnected || sink.isCancelled()
    const unsubscribeCancel = sink.onCancel(() => {
      if (stopped || terminalPosted) return
      stopped = true
      // Finalize synchronously before the shared run guard's fallback Stop ack.
      finish({
        done: true,
        outcome: 'stopped',
        answer: `${
          answer ? answer + '\n\n' : ''
        }Stopped waiting. Gemini may still be working; check its tab before allowing another request.`,
        session,
      })
    })
    const unsubscribeDisconnect = sink.onDisconnect(() => {
      disconnected = true
    })
    try {
      const config = await enabled()
      if (
        !isGeminiWebModel(session.modelName) ||
        session.isRetry ||
        session.chatgptWebImagePointers?.length ||
        session.images?.length
      )
        throw notSent(
          'Gemini Web supports text chat. Regeneration and attachments are not supported.',
        )
      if (
        typeof session.question !== 'string' ||
        !session.question.trim() ||
        session.question.length > 50000
      )
        throw notSent('Gemini Web accepts a nonempty text prompt of at most 50,000 characters.')
      if (cancelled()) return
      entry = await journal.mutate(async (state) => {
        if (flags.maintenance)
          throw notSent('Wait for the Gemini settings check before starting new work.')
        const observedPause = journal.getObservedAccountPause()
        if (state.accountPause || observedPause)
          throw notSent((observedPause || state.accountPause).message)
        const protectedRuns = holdsOf(state).filter((hold) => !activeRuns.has(hold.requestId))
        if (activeRuns.size + protectedRuns.length >= GEMINI_WEB_MAX_CONCURRENT)
          throw notSent(
            `All ${GEMINI_WEB_MAX_CONCURRENT} Gemini slots have active or unresolved requests. No request was queued.`,
          )
        const conflicts = [...activeRuns.values(), ...holdsOf(state)]
        if (
          conflicts.some(
            (other) =>
              other.binding === control.binding ||
              (control.conversationId && other.conversationId === control.conversationId) ||
              (session.geminiWebTabId && other.tabId === session.geminiWebTabId) ||
              (control.conversationId && !other.conversationId && state.holds[other.requestId]),
          )
        )
          throw notSent(
            'This Gemini conversation has an active or unresolved request. Inspect that execution before appending.',
          )
        if (!state.accountSalt || !/^[a-f0-9]{64}$/.test(state.accountFingerprint || ''))
          throw notSent(
            'Check the Gemini page in Settings → Engines → Gemini Web first. This binds the selected account without exporting its identity.',
          )
        activeRuns.set(requestId, control)
        const allocated = await tabRuntime.ensureTab(state, session)
        control.tabId = allocated.tabId
        return allocated
      })
      await tabRuntime.waitTabNavigation(entry.tabId, {
        errorMessage:
          'Gemini did not finish loading. Check its dedicated tab before sending again.',
        cancelled,
      })
      post(sink, { session }) // binding only: not provider acceptance
      if (cancelled()) return
      const target = resolveGeminiWebTarget(
        session.modelName,
        session.geminiWebThinkingEffortOverride,
        config?.geminiWebThinkingLevel,
      )
      const selectionRequirement = {
        modelId: target.modelId,
        ...(target.thinkingEffort ? { thinkingEffort: target.thinkingEffort } : {}),
        ...(target.explicitThinking ? { requireThinking: target.thinkingEffort } : {}),
      }
      const continuation = {
        conversationId: session.conversationId || '',
        lastNativeId: session.geminiWebLastNativeId || '',
        lastServerTurnId: session.geminiWebServerTurnId || '',
        lastResponseId: session.geminiWebResponseId || '',
        ...selectionRequirement,
      }
      const currentDocument = { ...entry, documentId: undefined }
      const inspected = await tabRuntime.invokeHydrated(
        currentDocument,
        'inspect',
        {
          requireModePicker: Boolean(target.explicitModel || target.thinkingEffort),
          expectConversationId: session.conversationId || '',
        },
        cancelled,
        {
          loadingTimeoutMessage:
            'Gemini did not finish loading. Check its dedicated tab before sending again.',
        },
      )
      if (!inspected.ok) throw nativeError(inspected, true)
      const documentChanged = entry.documentId !== currentDocument.documentId
      if (
        session.conversationId &&
        (inspected.conversationId !== session.conversationId ||
          (session.geminiWebServerTurnId &&
            inspected.serverHead &&
            inspected.serverHead !== session.geminiWebServerTurnId) ||
          (!session.geminiWebServerTurnId &&
            session.geminiWebLastNativeId &&
            inspected.clientHead &&
            inspected.clientHead !== session.geminiWebLastNativeId))
      )
        throw notSent(
          'The native Gemini conversation head changed. Read its current history before continuing.',
        )
      // Gemini's router can strip the creation fragment on bootstrap or when
      // assigning a canonical conversation URL. `entry` is already verified to
      // come from `state.tabs` (extension-created writer); pass `ownedByExtension`
      // alongside the pinned documentId, account, conversation, and idle checks.
      continuation.verifiedReopen = !!(session.conversationId && session.geminiWebServerTurnId)
      continuation.ownedByExtension = true
      const needsConfigure =
        documentChanged ||
        target.explicitModel ||
        (target.thinkingEffort && inspected.thinking !== target.thinkingEffort)
      if (needsConfigure) {
        if (documentChanged) {
          entry.documentId = currentDocument.documentId
          entry.writerEpoch = (entry.writerEpoch || 0) + 1
          await journal.persistEntry(entry)
        }
        if (cancelled()) return
        nativeTouched = true
        const configured = await tabRuntime.invoke(entry, 'configure', continuation)
        if (!configured.ok) throw nativeError(configured, true)
        if (cancelled()) return
      }
      const connected = await tabRuntime.invoke(entry, 'connect', continuation)
      if (!connected.ok) throw nativeError(connected, true)
      session.geminiWebDocumentId = entry.documentId
      await journal.persistEntry(entry)
      if (cancelled()) return
      await enabled()
      session.geminiWebRequestId = requestId
      // The previous server head is a continuation input, never this run's
      // recovery evidence. Only a newly observed response can create that proof.
      delete session.geminiWebOutputIdentity
      delete session.geminiWebResponseTimestamp
      await journal.mutate((state) => {
        const observedPause = journal.getObservedAccountPause()
        if (state.accountPause || observedPause)
          throw notSent((observedPause || state.accountPause).message)
        checkedEntry(state, entry)
        state.holds[requestId] = {
          requestId,
          runId: control.runId,
          binding: control.binding,
          conversationId: control.conversationId,
          tabId: entry.tabId,
          documentId: entry.documentId,
          ownerId: entry.ownerId,
          writerEpoch: entry.writerEpoch || 0,
          phase: 'possibly-sent',
          at: now(),
        }
      }) // acknowledged BEFORE native draft/submission
      journaled = true
      if (cancelled()) return
      nativePrepared = true
      const prepared = await tabRuntime.invoke(entry, 'prepare', {
        requestId,
        question: session.question,
        conversationId: session.conversationId || '',
        lastNativeId: session.geminiWebLastNativeId || '',
        lastServerTurnId: session.geminiWebServerTurnId || '',
        lastResponseId: session.geminiWebResponseId || '',
        ...selectionRequirement,
      })
      if (!prepared.ok) {
        if (prepared.dispatched === false) {
          await journal.clearHold(entry, requestId)
          journaled = false
        }
        throw nativeError(prepared)
      }
      await delay(100) // allow the native control to render; no network polling
      if (cancelled()) return
      await enabled()
      if (cancelled()) return
      await journal.checkAccountPause()
      if (cancelled()) return
      invoked = true // keep the submission hold if executeScript fails mid-call
      let result = await tabRuntime.invoke(entry, 'send', { requestId })
      const deadline = now() + (deps.timeoutMs ?? GEMINI_WEB_TIMEOUT_MS)
      while (!cancelled()) {
        if (!result.ok) {
          if (result.dispatched === false) {
            await journal.clearHold(entry, requestId)
            journaled = false
          }
          throw nativeError(result)
        }
        if (result.nativeId) {
          session.geminiWebLastNativeId = result.nativeId
          if (
            control.nativeId !== result.nativeId ||
            (result.conversationId && control.conversationId !== result.conversationId)
          ) {
            await journal.updateHold(entry, requestId, (_state, hold) => {
              hold.nativeId = result.nativeId
              if (result.conversationId) hold.conversationId = result.conversationId
            })
            control.nativeId = result.nativeId
          }
          if (result.conversationId) control.conversationId = result.conversationId
        }
        if (result.serverTurnId && result.accepted && result.nativeId) {
          if (result.serverTurnId === continuation.lastServerTurnId)
            throw new Error('Gemini did not establish a new server turn for this request.')
          session.geminiWebServerTurnId = result.serverTurnId
          session.geminiWebResponseId = result.responseId || null
          session.geminiWebResponseTimestamp = result.responseTimestamp || null
          const outputIdentity = {
            requestId,
            runId: session.messageId || null,
            conversationId: result.conversationId || session.conversationId,
            serverTurnId: result.serverTurnId,
            responseId: result.responseId || null,
          }
          if (
            control.serverTurnId !== result.serverTurnId ||
            control.responseId !== (result.responseId || null)
          ) {
            await journal.updateHold(entry, requestId, (_state, hold) => {
              hold.serverTurnId = result.serverTurnId
              hold.responseId = result.responseId || null
              hold.outputIdentity = outputIdentity
            })
            control.serverTurnId = result.serverTurnId
            control.responseId = result.responseId || null
          }
          session.geminiWebOutputIdentity = outputIdentity
        }
        if (cancelled()) return
        if (result.conversationId) session.conversationId = result.conversationId
        if (result.url) session.geminiWebUrl = result.url
        if (result.accepted && result.nativeId && !accepted) {
          accepted = true
          post(sink, { accepted: true, started: true, session })
        }
        if (typeof result.answer === 'string' && result.answer && result.answer !== answer) {
          answer = result.answer
          post(sink, { answer, session, done: false })
        }
        if (result.completed === true && accepted && answer) {
          if (!Array.isArray(session.conversationRecords)) session.conversationRecords = []
          pushRecord(session, session.question, answer)
          // Publish the verified terminal result synchronously before async
          // journal cleanup. Stop wins until this point; after it, shared port
          // guards and this owner both suppress another terminal outcome.
          finish({ answer, finalContent: answer, outcome: 'completed', done: true, session })
          await journal.updateHold(entry, requestId, (state) => {
            const current = checkedEntry(state, entry)
            Object.assign(current, {
              completed: true,
              conversationId: session.conversationId || '',
              serverTurnId: session.geminiWebServerTurnId || null,
              responseId: session.geminiWebResponseId || null,
              ...(Number.isInteger(result.turnCount) ? { turnCount: result.turnCount } : {}),
              completedAt: now(),
            })
            delete state.holds[requestId]
          })
          journaled = false
          return
        }
        if (now() >= deadline)
          throw new Error(
            'Gemini did not reach a verified final response before the wait deadline. Inspect its existing turn; no second submission will be made.',
          )
        await delay(1000)
        if (!cancelled()) result = await tabRuntime.invoke(entry, 'observe', { requestId })
      }
    } catch (error) {
      try {
        await journal.pauseAccount(error)
      } catch {
        /* storage failure cannot release protection */
      }
      if (!cancelled())
        finish({
          error: error.message || 'Gemini Web could not complete the request.',
          ...(error.dispatched === false || (!journaled && !invoked) ? { dispatched: false } : {}),
          answer,
          session,
          done: true,
          outcome: invoked ? 'incomplete' : 'failed',
        })
    } finally {
      // Stop is explicit. A disconnected UI only detaches; it must not create
      // an unrelated abort write or release an uncertain submission record.
      const observedPause = journal.getObservedAccountPause()
      if (observedPause)
        await journal.pauseAccount({ ...observedPause, accountBlocked: true }).catch(() => {})
      if (stopped && invoked && entry && requestId)
        await tabRuntime.invoke(entry, 'stop', { requestId }).catch(() => {})
      if (entry && (nativePrepared || nativeTouched))
        await tabRuntime.invoke(entry, 'close', { requestId }).catch(() => {})
      unsubscribeCancel()
      unsubscribeDisconnect()
      activeRuns.delete(requestId)
    }
  }

  async function listModels() {
    const config = await getConfig()
    if (config.geminiWebEnabled !== true || config.geminiWebReady !== true) return []
    return Array.isArray(config.geminiWebAccountModels) && config.geminiWebAccountModels.length
      ? config.geminiWebAccountModels
      : [GEMINI_WEB_MODEL]
  }

  const reservations = () => journal.stateAction((state) => holdsOf(state))
  const hasActiveRuns = () => activeRuns.size > 0
  const isAccountPaused = () => Boolean(journal.getObservedAccountPause())

  return {
    run,
    inspect: maintenance.inspect,
    rebindAccount: maintenance.rebindAccount,
    closeIdleTabs: maintenance.closeIdleTabs,
    open: maintenance.open,
    review: maintenance.review,
    listModels,
    listConversations: history.listConversations,
    readConversation: history.readConversation,
    recover: history.recover,
    reservations,
    hasActiveRuns,
    isAccountPaused,
  }
}

export const geminiWebService = createGeminiWebService()
