import { EngineError } from '../engines/contract.mjs'
import { isGeminiPage, nativeError, notSent } from './gemini-web-journal.mjs'

export function createGeminiHistoryReader({
  browser,
  journal,
  tabRuntime,
  enabled,
  now,
  uuid,
  activeRuns,
  flags,
}) {
  async function readImpl(action, query = {}) {
    await enabled()
    const state = await journal.stateAction((value) => value)
    if (!state.accountFingerprint)
      throw notSent('Check the Gemini account in Settings before reading history.')

    async function waitReadTabReady(tabId) {
      await tabRuntime.waitTabNavigation(tabId, {
        errorMessage: 'Gemini history page did not finish loading.',
      })
    }

    async function createReadTab() {
      const ownerId = uuid()
      const tab = await browser.tabs.create({
        url: `https://gemini.google.com/app#chatgptbox-gemini-read-${ownerId}`,
        active: false,
      })
      if (!Number.isInteger(tab?.id))
        throw notSent('A dedicated Gemini history tab could not be created.')
      await browser.tabs.update?.(tab.id, { autoDiscardable: false }).catch?.(() => {})
      tabRuntime.freshlyCreatedTabs.add(tab.id)
      const created = {
        tabId: tab.id,
        ownerId,
        binding: 'readonly-history',
        accountSalt: state.accountSalt,
        accountFingerprint: state.accountFingerprint,
      }
      await journal.mutate((value) => {
        value.readTab = created
      })
      await waitReadTabReady(tab.id)
      return created
    }

    async function reloadReadTabInPlace(tabEntry, previousDocumentId = '') {
      if (typeof browser.tabs?.reload !== 'function') return false
      const priorDocId = previousDocumentId || tabEntry.documentId || ''
      if (typeof browser.tabs?.onUpdated?.addListener === 'function') {
        const reloaded = await new Promise((resolve) => {
          let settled = false
          let timer = null
          const finish = (ok) => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            browser.tabs.onUpdated.removeListener(onUpdated)
            browser.tabs.onRemoved?.removeListener?.(onRemoved)
            resolve(ok)
          }
          const onUpdated = (updatedId, info) => {
            if (updatedId !== tabEntry.tabId) return
            if (info?.status === 'loading' || info?.status === 'complete') finish(true)
          }
          const onRemoved = (removedId) => {
            if (removedId !== tabEntry.tabId) return
            finish(false)
          }
          timer = setTimeout(() => finish(true), 3000)
          browser.tabs.onUpdated.addListener(onUpdated)
          browser.tabs.onRemoved?.addListener?.(onRemoved)
          Promise.resolve()
            .then(() => browser.tabs.reload(tabEntry.tabId))
            .catch(() => finish(false))
        })
        if (!reloaded) return false
      } else {
        try {
          await browser.tabs.reload(tabEntry.tabId)
        } catch {
          return false
        }
      }
      await waitReadTabReady(tabEntry.tabId)
      await browser.tabs.update?.(tabEntry.tabId, { autoDiscardable: false }).catch?.(() => {})
      tabRuntime.freshlyCreatedTabs.add(tabEntry.tabId)
      tabEntry.documentId = undefined
      tabEntry.previousDocumentId = priorDocId
      return true
    }

    let entry
    let reusedReadTab = false
    let priorReadDocumentId = ''
    // A bounded read tab never navigates or refreshes a writer's document.
    for (const candidate of [state.readTab].filter(Boolean)) {
      const tab = await browser.tabs.get(candidate.tabId).catch(() => null)
      if (tab && isGeminiPage(tab.url)) {
        priorReadDocumentId = candidate.documentId || ''
        entry = { ...candidate, documentId: undefined }
        reusedReadTab = true
        await browser.tabs.update?.(tab.id, { autoDiscardable: false }).catch?.(() => {})
        if (tab.discarded === true) {
          await reloadReadTabInPlace(entry, priorReadDocumentId)
          reusedReadTab = false
        }
        break
      }
    }
    if (!entry) entry = await createReadTab()
    let result = await tabRuntime.invokeHydrated(entry, action, query, () => false, {
      ...(reusedReadTab ? { deferAccountPause: true } : {}),
      ...(entry.previousDocumentId ? { avoidDocumentId: entry.previousDocumentId } : {}),
      loadingTimeoutMessage: 'Gemini history page did not finish loading.',
    })
    const shouldRefreshReadTab =
      reusedReadTab &&
      !result.ok &&
      (result.staleSessionCandidate === true ||
        result.code === 'GEMINI_SIGN_IN_REQUIRED' ||
        result.code === 'GEMINI_PAGE_REQUIRED')
    if (shouldRefreshReadTab && (await reloadReadTabInPlace(entry, priorReadDocumentId))) {
      result = await tabRuntime.invokeHydrated(entry, action, query, () => false, {
        ...(entry.previousDocumentId ? { avoidDocumentId: entry.previousDocumentId } : {}),
        loadingTimeoutMessage: 'Gemini history page did not finish loading.',
      })
    }
    const isRateLimited = result.code === 'GEMINI_RATE_LIMITED' || result.status === 429
    if (result.accountBlocked && !isRateLimited) await journal.pauseAccount(nativeError(result))
    if (!result.ok) {
      const engineCode =
        result.code === 'GEMINI_HISTORY_INVALID'
          ? 'INVALID_REQUEST'
          : /UNSUPPORTED/.test(result.code || '')
          ? 'OPERATION_NOT_IMPLEMENTED'
          : 'ENGINE_NOT_READY'
      const status = isRateLimited
        ? 429
        : Number.isInteger(result.status) && result.status > 0
        ? result.status
        : undefined
      const nativeCode = isRateLimited
        ? 'GEMINI_RATE_LIMITED'
        : typeof result.code === 'string' && result.code
        ? result.code
        : null
      const accountBlocked = !isRateLimited && result.accountBlocked === true
      const details = {
        ...(status !== undefined ? { status } : {}),
        ...(nativeCode ? { nativeCode } : {}),
        accountBlocked,
      }
      const error = new EngineError(engineCode, result.message, details)
      error.nativeCode = nativeCode
      error.accountBlocked = accountBlocked
      error.details = details
      throw error
    }
    await journal.mutate((value) => {
      if (value.readTab?.ownerId === entry.ownerId && value.readTab.tabId === entry.tabId)
        value.readTab.documentId = entry.documentId
    })
    const { accountFingerprint: _privateAccount, ok: _ok, ...data } = result
    void _privateAccount
    void _ok
    return {
      ...data,
      source: 'native-history',
      checkedAt: now(),
      completeness: data.nextCursor ? 'partial' : 'complete',
    }
  }

  async function exclusiveRead(action) {
    if (flags.maintenance || flags.reading)
      throw new EngineError(
        'ENGINE_BUSY',
        'Wait for the active Gemini history or settings check before another read.',
      )
    flags.reading = true
    try {
      return await action()
    } finally {
      flags.reading = false
    }
  }

  async function listConversations(query = {}) {
    return exclusiveRead(async () => {
      if (query.conversationId)
        return readImpl('history.list', { conversationId: query.conversationId, limit: 1 })
      let cursor = { pinned: true, token: '' }
      if (query.cursor) {
        if (typeof query.cursor !== 'string' || query.cursor.length > 20000)
          throw notSent('Invalid Gemini history cursor.')
        try {
          cursor = JSON.parse(query.cursor)
        } catch {
          throw notSent('Invalid Gemini history cursor.')
        }
        if (typeof cursor.pinned !== 'boolean' || typeof cursor.token !== 'string')
          throw notSent('Invalid Gemini history cursor.')
      }
      let page = await readImpl('history.list', {
        pinned: cursor.pinned,
        cursor: cursor.token,
        limit: query.limit,
      })
      if (cursor.pinned && !page.items.length && !page.nextCursor) {
        cursor = { pinned: false, token: '' }
        page = await readImpl('history.list', { pinned: false, limit: query.limit })
      }
      const nextCursor = page.nextCursor
        ? JSON.stringify({ pinned: cursor.pinned, token: page.nextCursor })
        : cursor.pinned
        ? JSON.stringify({ pinned: false, token: '' })
        : null
      return { ...page, nextCursor, completeness: nextCursor ? 'partial' : 'complete', total: null }
    })
  }

  const readConversation = (query = {}) =>
    exclusiveRead(() =>
      readImpl('history.read', {
        ...query,
        ...(query?.verifyHeadOnPaginated === false ? { verifyHeadOnPaginated: false } : {}),
      }),
    )

  async function recover(reference, context = {}) {
    return exclusiveRead(async () => {
      const ids = reference.session || reference
      const produced = ids.geminiWebOutputIdentity
      if (activeRuns.has(ids.geminiWebRequestId)) return { outcome: 'unknown' }
      if (
        !produced?.requestId ||
        produced.requestId !== ids.geminiWebRequestId ||
        produced.conversationId !== ids.conversationId ||
        !produced.serverTurnId ||
        produced.serverTurnId !== ids.geminiWebServerTurnId ||
        produced.responseId !== (ids.geminiWebResponseId || null) ||
        (context.runId && produced.runId !== context.runId)
      )
        return { outcome: 'unknown' }
      let cursor, message
      for (let page = 0; page < 12; page++) {
        const detail = await readImpl('history.read', {
          conversationId: ids.conversationId,
          limit: 100,
          cursor,
        })
        message = detail.messages.find(
          (item) =>
            item.role === 'assistant' &&
            item.nativeTurnId === ids.geminiWebServerTurnId &&
            (!ids.geminiWebResponseId || item.nativeResponseId === ids.geminiWebResponseId),
        )
        if (message || !detail.nextCursor) break
        cursor = detail.nextCursor
      }
      if (!message?.completed || !message.content) return { outcome: 'unknown' }
      await journal.mutate((state) => {
        const hold = state.holds[ids.geminiWebRequestId]
        if (
          hold &&
          hold.serverTurnId === ids.geminiWebServerTurnId &&
          (!hold.runId || hold.runId === produced.runId) &&
          (!hold.conversationId || hold.conversationId === produced.conversationId) &&
          (!hold.ownerId || hold.ownerId === ids.geminiWebOwnerId) &&
          (!hold.documentId || hold.documentId === ids.geminiWebDocumentId) &&
          (!hold.responseId || hold.responseId === message.nativeResponseId)
        ) {
          delete state.holds[ids.geminiWebRequestId]
          const entry = state.tabs.find(
            (item) =>
              item.tabId === ids.geminiWebTabId &&
              item.ownerId === ids.geminiWebOwnerId &&
              item.documentId === ids.geminiWebDocumentId,
          )
          if (entry && !tabRuntime.reservedWriter(state, entry.tabId))
            Object.assign(entry, {
              completed: true,
              conversationId: produced.conversationId,
              serverTurnId: produced.serverTurnId,
              responseId: produced.responseId,
              completedAt: now(),
            })
        }
      })
      return {
        outcome: 'completed',
        finalOutput: {
          version: 1,
          format: 'markdown',
          content: message.content,
          metadata: {
            evidence: 'exact-native-history-turn',
            conversationId: ids.conversationId,
            serverTurnId: ids.geminiWebServerTurnId,
            responseId: produced.responseId,
            responseTimestamp: message.responseTimestamp || null,
            messageId: produced.runId,
          },
        },
      }
    })
  }

  return {
    listConversations,
    readConversation,
    recover,
  }
}
