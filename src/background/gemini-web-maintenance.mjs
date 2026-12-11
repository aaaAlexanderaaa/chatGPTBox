import { holdsOf, isGeminiPage, nativeError } from './gemini-web-journal.mjs'

export function createGeminiMaintenance({
  browser,
  journal,
  tabRuntime,
  setConfig,
  enabled,
  now,
  uuid,
  activeRuns,
  flags,
}) {
  async function inspectImpl({ rebind = false, probeModels = true, allowTextDraft = true } = {}) {
    await enabled()
    let state = await journal.stateAction((value) => value)
    const tabs = await browser.tabs.query({ url: 'https://gemini.google.com/app*' })
    const tab =
      tabs.find((item) => item.active && isGeminiPage(item.url)) ||
      tabs.find((item) => isGeminiPage(item.url))
    if (!tab) {
      await setConfig({ geminiWebReady: false })
      return {
        ok: false,
        ready: false,
        hold: holdsOf(state).length > 0,
        message: 'Open Gemini in this browser and sign in first.',
      }
    }
    if (!state.accountSalt) {
      state = await journal.mutate((value) => {
        value.accountSalt ||= uuid()
        return value
      })
    }
    const owned = [...state.tabs, ...(state.readTab ? [state.readTab] : [])].find(
      (item) => item.tabId === tab.id,
    )
    const result = await tabRuntime.invoke(
      {
        ...owned,
        tabId: tab.id,
        documentId: undefined,
        accountSalt: state.accountSalt,
        accountFingerprint: rebind ? '' : state.accountFingerprint,
      },
      'inspect',
      { probeModels },
    )
    if (result.accountBlocked) await journal.pauseAccount(nativeError(result))
    const textDraftOnly =
      result.ok &&
      result.busy !== true &&
      result.draft === true &&
      result.hasAttachmentChip !== true &&
      typeof result.editorText === 'string' &&
      result.editorText.length > 0
    const pageReady = result.ok && (result.ready === true || (allowTextDraft && textDraftOnly))
    let accountChanged = false
    if (result.ok && pageReady && (rebind || !state.accountFingerprint)) {
      if (!/^[a-f0-9]{64}$/.test(result.accountFingerprint || ''))
        throw new Error('The Gemini account check returned no verifiable identity.')
      accountChanged = Boolean(
        rebind &&
          state.accountFingerprint &&
          state.accountFingerprint !== result.accountFingerprint,
      )
      if (accountChanged) {
        for (const entry of [...state.tabs, ...(state.readTab ? [state.readTab] : [])]) {
          if (entry.tabId !== tab.id)
            await tabRuntime.closeVerifiedIdleTab(state, entry).catch(() => false)
        }
      }
      await journal.mutate((value) => {
        if (accountChanged) {
          value.tabs = []
          value.holds = {}
          delete value.readTab
        }
        if (rebind) value.accountPause = null
        value.accountFingerprint = result.accountFingerprint
      })
      if (rebind) journal.setObservedAccountPause(null)
    }
    const latest = await journal.stateAction((value) => value)
    const effectiveReady =
      result.ok && pageReady === true && !latest.accountPause && !journal.getObservedAccountPause()
    const configPatch = { geminiWebReady: effectiveReady }
    if (effectiveReady && Array.isArray(result.availableModels) && result.availableModels.length) {
      configPatch.geminiWebAccountModels = result.availableModels
    }
    await setConfig(configPatch)
    const { accountFingerprint: _privateIdentity, ...publicResult } = result
    void _privateIdentity
    return {
      ...publicResult,
      nativeReady: result.ok && pageReady === true,
      ready: effectiveReady,
      hold: holdsOf(latest).length > 0,
      ...(rebind ? { accountChanged } : {}),
    }
  }

  async function inspect() {
    if (flags.maintenance || flags.reading || activeRuns.size)
      return {
        ok: false,
        ready: false,
        active: true,
        message: 'Wait for the active Gemini operation before checking the account.',
      }
    flags.maintenance = true
    try {
      return await inspectImpl()
    } finally {
      flags.maintenance = false
    }
  }

  async function rebindAccount() {
    if (flags.maintenance || flags.reading || activeRuns.size)
      throw new Error('Wait for active Gemini operations to finish before rebinding the account.')
    flags.maintenance = true
    try {
      const checked = await inspectImpl({ rebind: true })
      if (!checked.ok) return checked
      return {
        ...checked,
        rebound: checked.ready === true,
        message: checked.ready
          ? 'Gemini is now bound to the current Google account.'
          : checked.message || 'Check the Gemini tab before sending.',
      }
    } finally {
      flags.maintenance = false
    }
  }

  async function closeIdleTabs() {
    if (flags.maintenance || flags.reading)
      throw new Error('Wait for the active Gemini check to finish before closing idle tabs.')
    flags.maintenance = true
    try {
      let closedCount = 0
      await journal.mutate(async (state) => {
        const kept = []
        for (const entry of state.tabs) {
          if (await tabRuntime.closeVerifiedIdleTab(state, entry)) closedCount += 1
          else kept.push(entry)
        }
        state.tabs = kept
        if (state.readTab && (await tabRuntime.closeVerifiedIdleTab(state, state.readTab))) {
          delete state.readTab
          closedCount += 1
        }
      })
      return {
        ok: true,
        closedCount,
        message:
          closedCount > 0
            ? `Closed ${closedCount} idle Gemini tab(s).`
            : 'No idle Gemini tabs to close.',
      }
    } catch (error) {
      await journal.pauseAccount(error)
      throw error
    } finally {
      flags.maintenance = false
    }
  }

  async function open() {
    await enabled()
    const state = await journal.stateAction((value) => value)
    const entry = holdsOf(state)[0] || state.tabs.at(-1)
    const tab = entry && (await browser.tabs.get(entry.tabId).catch(() => null))
    if (tab && isGeminiPage(tab.url)) {
      await browser.tabs.update(tab.id, { active: true })
      return { ok: true }
    }
    await browser.tabs.create({ url: 'https://gemini.google.com/app', active: true })
    return { ok: true }
  }

  async function review({ protectedRuns = [], requestId, runId, allowAccountUnpause = true } = {}) {
    if (flags.maintenance || flags.reading)
      throw new Error('Wait for the active Gemini check to finish before allowing new requests.')
    const singleTarget = !!(requestId || runId)
    if (
      (requestId && activeRuns.has(requestId)) ||
      (runId && [...activeRuns.values()].some((control) => control.runId === runId))
    )
      throw new Error('Wait for this active Gemini request to finish before releasing it.')
    const matchesTarget = (hold) =>
      !singleTarget ||
      (requestId && hold.requestId === requestId) ||
      (runId && hold.runId === runId)
    flags.maintenance = true
    try {
      const state = await journal.stateAction((value) => value)
      const observedPauseBeforeReview = journal.getObservedAccountPause()
      const idleHolds = holdsOf(state).filter(
        (hold) => !activeRuns.has(hold.requestId) && matchesTarget(hold),
      )
      let inspectedReady = false
      if (!activeRuns.size && !singleTarget && allowAccountUnpause !== false) {
        const checked = await inspectImpl({ probeModels: false, allowTextDraft: false })
        if (!checked.ok || !checked.nativeReady)
          throw new Error(
            checked.message ||
              'Check Gemini, its draft and active generation before allowing new requests.',
          )
        inspectedReady = true
      }
      const reviewed = []
      const targets = idleHolds.map((hold) => ({ hold, native: true }))
      for (const record of protectedRuns) {
        const session = record.nativeRef?.session || {}
        const targetRequestId = session.geminiWebRequestId || `unconfirmed:${record.runId}`
        if (activeRuns.has(targetRequestId)) continue
        if (singleTarget && record.runId !== runId && (!requestId || targetRequestId !== requestId))
          continue
        if (
          targets.some(
            ({ hold }) =>
              hold.runId === record.runId ||
              (session.geminiWebRequestId &&
                hold.requestId === session.geminiWebRequestId &&
                (!hold.ownerId || hold.ownerId === session.geminiWebOwnerId) &&
                (!hold.documentId || hold.documentId === session.geminiWebDocumentId)),
          )
        )
          continue
        targets.push({
          native: false,
          hold: {
            requestId: targetRequestId,
            runId: record.runId,
            tabId: session.geminiWebTabId,
            ownerId: session.geminiWebOwnerId,
            documentId: session.geminiWebDocumentId,
          },
        })
      }
      for (const { hold, native } of targets) {
        const tracked = state.tabs.find(
          (item) => item.tabId === hold.tabId && (!hold.ownerId || item.ownerId === hold.ownerId),
        )
        const entry = tracked && {
          ...tracked,
          ...(hold.documentId ? { documentId: hold.documentId } : {}),
        }
        const tab = entry && (await browser.tabs.get(entry.tabId).catch(() => null))
        let unverified = true
        if (tab && isGeminiPage(tab.url)) {
          let result
          try {
            result = await tabRuntime.invoke(entry, 'review')
          } catch {
            /* old document may have gone */
          }
          if (result?.ok) unverified = false
          else {
            if (result && !['GEMINI_DOCUMENT_CHANGED', 'GEMINI_TURN_CHANGED'].includes(result.code))
              throw nativeError(result)
            const current = await tabRuntime.invoke({ ...entry, documentId: undefined }, 'inspect')
            if (!current.ok || !current.ready) throw nativeError(current)
          }
        }
        reviewed.push({ hold, unverified, native })
      }
      let remainingHold = false
      let accountStillPaused = false
      await journal.submissionAction(async () => {
        await journal.mutate((value) => {
          if (
            inspectedReady &&
            (journal.getObservedAccountPause() !== observedPauseBeforeReview ||
              JSON.stringify(value.accountPause) !== JSON.stringify(state.accountPause))
          )
            throw new Error(
              'Gemini reported a new account pause during review. Check its website again.',
            )
          for (const { hold, unverified, native } of reviewed) {
            const current = value.holds[hold.requestId]
            if (native && (!current || JSON.stringify(current) !== JSON.stringify(hold)))
              throw new Error(
                'A Gemini protection changed during review. Check the original executions again.',
              )
            value.lastReviewed = {
              requestId: hold.requestId,
              at: now(),
              outcome: unverified ? 'unconfirmed-user-reviewed' : 'document-reviewed',
            }
            delete value.holds[hold.requestId]
          }
          for (const { hold } of reviewed) {
            const tabStillHeld = holdsOf(value).some((other) => other.tabId === hold.tabId)
            if (tabStillHeld) continue
            value.tabs = value.tabs.filter(
              (item) =>
                item.tabId !== hold.tabId || (hold.ownerId && item.ownerId !== hold.ownerId),
            )
          }
          value.lastReview = {
            at: now(),
            requests: reviewed.map(({ hold, unverified }) => ({
              requestId: hold.requestId,
              runId: hold.runId || null,
              outcome: unverified ? 'unconfirmed-user-reviewed' : 'document-reviewed',
            })),
          }
          if (inspectedReady) value.accountPause = null
          remainingHold = holdsOf(value).length > 0
          accountStillPaused = !!value.accountPause
        })
        if (inspectedReady) journal.setObservedAccountPause(null)
        accountStillPaused = accountStillPaused || !!journal.getObservedAccountPause()
      })
      if (inspectedReady) await setConfig({ geminiWebReady: !accountStillPaused })
      return { ok: true, ready: !accountStillPaused, hold: remainingHold }
    } catch (error) {
      await journal.pauseAccount(error)
      throw error
    } finally {
      flags.maintenance = false
    }
  }

  return {
    inspect,
    rebindAccount,
    closeIdleTabs,
    open,
    review,
  }
}
