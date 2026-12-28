// Public DOM/ARIA + same-origin batchexecute driver for Gemini Web:
// - Drives Gemini through public DOM/ARIA controls in the pinned MAIN document
//   (zero Closure symbols, zero chrome.debugger attachment).
// - Avoiding chrome.debugger prevents Google BotGuard/WAA from degrading Gemini Web
//   responses into canned "language model" refusals or mid-stream aborts.
// - Enriches completed DOM turns with authoritative server turn/response IDs and
//   raw Markdown via same-origin batchexecute (hNvQHb), and reads history via MaZiqc / hNvQHb.
import {
  normalizeGeminiAccountModels,
  normalizeGeminiThinkingEffort,
  resolveGeminiWebTarget,
} from '../../../config/gemini-web.mjs'
import {
  clearGeminiRestoredDraftDom,
  extractGeminiDomResponse,
  inspectGeminiPageDom,
  locateGeminiComposerDom,
  queryGeminiModeMenuDom,
  restoreGeminiSavedDraftDom,
  runGeminiSameOriginBatchexecute,
} from './dom-driver.mjs'
import {
  buildBatchexecuteListPayload,
  buildBatchexecuteReadPayload,
  parseBatchexecuteResponse,
  parseHistoryListPayload,
  parseHistoryReadPayload,
} from './wire-parser.mjs'

const DOM_STABLE_MS = 2500
const HISTORY_ENRICH_RETRY_MS = 800
const EMPTY_START_GRACE_MS = 60000
const EMPTY_FINISH_GRACE_MS = 45000
const WAKE_PULSE_MAX_MS = 4500
const WAKE_PULSE_MIN_MS = 800

function normalizedText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function modelMatchesPatterns(label, patterns) {
  const lower = normalizedText(label).toLowerCase()
  if (!lower || !Array.isArray(patterns) || !patterns.length) return false
  return patterns.some((pattern) => lower.includes(String(pattern).toLowerCase()))
}

function thinkingOptionMatches(option, effort) {
  const shortText = normalizedText(option?.shortLabel || '')
  const fullText = normalizedText(option?.label || '')
  if (effort === 'high') {
    return /^(?:High|Max|高)$/i.test(shortText) || /\b(?:High|Max)\b|高|超级详尽/i.test(fullText)
  }
  if (effort === 'medium') {
    return (
      /^(?:Medium|Moderate|中)$/i.test(shortText) ||
      /\b(?:Medium|Moderate)\b|中|深度适中/i.test(fullText)
    )
  }
  if (effort === 'low') {
    return /^(?:Low|Fast|低)$/i.test(shortText) || /\b(?:Low|Fast)\b|低|快速/i.test(fullText)
  }
  return false
}

function failResult(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

export function createGeminiPageDriver({ browser, now = Date.now, delay }) {
  // Per-tab runtime state keyed by tabId for active/connected writer sessions.
  const tabSessions = new Map()

  async function execInTab(entry, func, args = [], { pinDocument = true } = {}) {
    const target =
      pinDocument && entry.documentId
        ? { tabId: entry.tabId, documentIds: [entry.documentId] }
        : { tabId: entry.tabId, frameIds: [0] }
    const results = await browser.scripting.executeScript({
      target,
      world: 'MAIN',
      func,
      args,
    })
    if (
      !Array.isArray(results) ||
      results.length !== 1 ||
      results[0].frameId !== 0 ||
      typeof results[0].documentId !== 'string' ||
      !results[0].documentId
    ) {
      throw new Error(
        'Gemini document identity could not be verified. No automatic retry will be made.',
      )
    }
    if (pinDocument && entry.documentId && results[0].documentId !== entry.documentId) {
      throw new Error('The Gemini document changed. No automatic retry will be made.')
    }
    entry.documentId = results[0].documentId
    return results[0].result
  }

  async function closeModeMenu(entry) {
    await execInTab(entry, queryGeminiModeMenuDom, [{ action: 'close' }]).catch(() => {})
    await delay(150)
  }

  async function isTabActive(tabId) {
    if (typeof browser.tabs?.get !== 'function') return false
    const tab = await browser.tabs.get(tabId).catch(() => null)
    return tab?.active === true
  }

  // Gemini Web restores unsent text drafts across newly opened /app tabs.
  // On a hidden, extension-owned tab with text-only draft content (never an
  // active foreground tab, unowned tab, busy tab, or attachment), snapshot the
  // page's localStorage draft state inside MAIN, clear the editor, verify it is
  // empty, and restore any proven user draft key after our turn is accepted or
  // aborted pre-send.
  async function clearRestoredDraftIfAllowed(entry, dom, { ownedDocument }) {
    if (!dom?.draft) return { ok: true, dom }
    if (!ownedDocument) {
      return failResult(
        'GEMINI_OWNED_TAB_REQUIRED',
        'Use a fresh extension-owned Gemini tab without a draft or active turn.',
        { dispatched: false },
      )
    }
    if (dom.busy) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini is currently generating a response on this tab. Wait for it to finish before continuing.',
        { dispatched: false },
      )
    }
    if (dom.hasAttachmentChip === true) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini has an unsent attachment in its input box. Clear or send it on gemini.google.com before continuing.',
        { dispatched: false },
      )
    }
    if (await isTabActive(entry.tabId)) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini has unsent draft text in this active tab. Clear or send it on gemini.google.com before continuing.',
        { dispatched: false },
      )
    }
    const cleared = await execInTab(entry, clearGeminiRestoredDraftDom, [{}])
    if (!cleared?.ok) {
      return failResult(
        cleared?.code || 'GEMINI_PAGE_BUSY',
        cleared?.hasAttachmentChip
          ? 'Gemini has an unsent attachment in its input box. Clear or send it on gemini.google.com before continuing.'
          : 'Gemini has unsent draft text in its input box (Gemini restores unsent drafts across new tabs). Clear or send it on gemini.google.com before continuing.',
        { dispatched: false },
      )
    }
    await delay(150)
    const rechecked = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!rechecked?.ok) return rechecked
    if (rechecked.busy) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini is currently generating a response on this tab. Wait for it to finish before continuing.',
        { dispatched: false },
      )
    }
    if (rechecked.draft) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini kept unsent draft text in its input box even after clearing. Clear or send it on gemini.google.com before continuing.',
        { dispatched: false },
      )
    }
    return { ok: true, dom: rechecked }
  }

  // Chromium/Brave suspends requestAnimationFrame and defers Gemini WebChannel/WAA
  // startup on newly created tabs that have never been painted. Briefly activating the
  // tab inside its window (without raising OS window focus) flushes the request and
  // immediately restores the user's previously active tab.
  async function withBriefTabWake(entry, task, fallbackMs = 500) {
    if (
      typeof browser.tabs?.get !== 'function' ||
      typeof browser.tabs?.update !== 'function' ||
      typeof browser.tabs?.query !== 'function'
    ) {
      return typeof task === 'function' ? task() : null
    }
    const tab = await browser.tabs.get(entry.tabId).catch(() => null)
    if (!tab || tab.active) {
      return typeof task === 'function' ? task() : null
    }
    const activeTabs = await browser.tabs
      .query({ windowId: tab.windowId, active: true })
      .catch(() => [])
    const prevActiveId = activeTabs.find((item) => item && item.id !== entry.tabId)?.id ?? null
    await browser.tabs.update(entry.tabId, { active: true }).catch(() => {})
    try {
      if (typeof task === 'function') return await task()
      await delay(fallbackMs)
      return null
    } finally {
      if (Number.isInteger(prevActiveId)) {
        await browser.tabs.update(prevActiveId, { active: true }).catch(() => {})
      }
    }
  }

  async function waitForModeMenu(entry, predicate, maxMs = 800, stepMs = 150) {
    const deadline = now() + maxMs
    let latest = await execInTab(entry, queryGeminiModeMenuDom, [])
    while (!predicate(latest) && now() < deadline) {
      await delay(stepMs)
      latest = await execInTab(entry, queryGeminiModeMenuDom, [])
    }
    return latest
  }

  async function openModeMenuWithWake(entry) {
    const state = await execInTab(entry, queryGeminiModeMenuDom, [])
    if (!state?.ok || state.menuOpen || !state.button) return state
    await execInTab(entry, queryGeminiModeMenuDom, [{ action: 'open' }])
    const opened = await waitForModeMenu(entry, (item) => Boolean(item?.ok && item.menuOpen), 600)
    if (opened?.ok && opened.menuOpen) return opened
    return withBriefTabWake(entry, async () => {
      // Allow pending Chromium/Angular frames from the initial click to paint
      // after waking the tab so a second click cannot toggle the menu closed.
      const afterWake = await waitForModeMenu(
        entry,
        (item) => Boolean(item?.ok && item.menuOpen),
        350,
        100,
      )
      if (afterWake?.ok && afterWake.menuOpen) return afterWake
      if (!afterWake?.ok || !afterWake.button) return afterWake
      if (!afterWake.button.expanded) {
        await execInTab(entry, queryGeminiModeMenuDom, [{ action: 'open' }])
      }
      return waitForModeMenu(entry, (item) => Boolean(item?.ok && item.menuOpen), 800)
    })
  }

  async function openThinkingSubmenuWithWake(entry, trigger) {
    if (!trigger?.expanded) {
      await execInTab(entry, queryGeminiModeMenuDom, [{ action: 'openThinking' }])
    }
    const subMenu = await waitForModeMenu(
      entry,
      (item) => Boolean(item?.ok && (item.thinkingOptions || []).length > 0),
      600,
    )
    if ((subMenu?.thinkingOptions || []).length > 0) return subMenu
    return withBriefTabWake(entry, async () => {
      const afterWake = await waitForModeMenu(
        entry,
        (item) => Boolean(item?.ok && (item.thinkingOptions || []).length > 0),
        350,
        100,
      )
      if ((afterWake?.thinkingOptions || []).length > 0) return afterWake
      if (!afterWake?.ok || !afterWake.thinkingTrigger || afterWake.thinkingTrigger.disabled) {
        return afterWake
      }
      if (!afterWake.thinkingTrigger.expanded) {
        await execInTab(entry, queryGeminiModeMenuDom, [{ action: 'openThinking' }])
      }
      return waitForModeMenu(
        entry,
        (item) => Boolean(item?.ok && (item.thinkingOptions || []).length > 0),
        800,
      )
    })
  }

  async function probeAvailableModels(entry) {
    try {
      const opened = await openModeMenuWithWake(entry)
      if (!opened?.ok || !opened.button || !opened.menuOpen) {
        return { availableModels: [], thinking: '' }
      }
      const labels = (opened?.models || [])
        .filter((item) => !item.disabled && !item.locked)
        .map((item) => item.label)
      const selectedModel = (opened?.models || []).find((item) => item.checked)?.label || ''
      let thinking = ''
      if (opened?.thinkingTrigger && !opened.thinkingTrigger.disabled) {
        const sub = await openThinkingSubmenuWithWake(entry, opened.thinkingTrigger)
        const checkedOpt = (sub?.thinkingOptions || []).find((opt) => opt.checked)
        if (checkedOpt) {
          if (thinkingOptionMatches(checkedOpt, 'high')) thinking = 'high'
          else if (thinkingOptionMatches(checkedOpt, 'medium')) thinking = 'medium'
          else if (thinkingOptionMatches(checkedOpt, 'low')) thinking = 'low'
        }
      }
      await closeModeMenu(entry)
      return {
        availableModels: normalizeGeminiAccountModels(labels),
        rawModelLabels: labels,
        selectedModel,
        thinking,
      }
    } catch {
      return { availableModels: [], thinking: '' }
    }
  }

  async function inspect(entry, data = {}) {
    const dom = await execInTab(
      entry,
      inspectGeminiPageDom,
      [
        {
          accountSalt: entry.accountSalt,
          expectedAccountFingerprint: entry.accountFingerprint,
          requireBoundAccount: data.requireBoundAccount === true,
          requireModePicker: data.requireModePicker === true,
          expectConversationId: data.expectConversationId || '',
        },
      ],
      { pinDocument: Boolean(entry.documentId) },
    )
    if (!dom?.ok)
      return dom || failResult('GEMINI_NATIVE_OPERATION_FAILED', 'No inspection result.')
    let extra = {}
    if (data.probeModels === true && !dom.busy) {
      const probed = await probeAvailableModels(entry)
      extra = {
        ...(probed.availableModels?.length ? { availableModels: probed.availableModels } : {}),
        ...(probed.rawModelLabels?.length ? { rawModelLabels: probed.rawModelLabels } : {}),
        ...(probed.selectedModel && !dom.model ? { model: probed.selectedModel } : {}),
        ...(probed.thinking && !dom.thinking ? { thinking: probed.thinking } : {}),
      }
    }
    return {
      ...dom,
      ...extra,
      transportMode: 'dom-batchexecute',
    }
  }

  async function configure(entry, data = {}) {
    let dom = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!dom?.ok) return dom
    const existingSession = tabSessions.get(entry.tabId)
    const ownedDocument =
      data.ownedByExtension === true ||
      dom.hash === `#chatgptbox-gemini-${entry.ownerId}` ||
      existingSession?.ownerId === entry.ownerId ||
      (data.verifiedReopen === true &&
        typeof data.conversationId === 'string' &&
        data.conversationId.startsWith('c_') &&
        dom.conversationId === data.conversationId)
    if (dom.busy) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini is currently generating a response on this tab. Wait for it to finish before continuing.',
        { dispatched: false },
      )
    }
    if (!ownedDocument || (!data.conversationId && dom.turnCount > 0)) {
      return failResult(
        'GEMINI_OWNED_TAB_REQUIRED',
        'Only an idle, extension-owned Gemini tab can apply its model and thinking settings.',
        { dispatched: false },
      )
    }
    if (dom.draft) {
      const cleared = await clearRestoredDraftIfAllowed(entry, dom, { ownedDocument })
      if (!cleared.ok) return cleared
      dom = cleared.dom
    }

    const target = resolveGeminiWebTarget(data.modelId || '', data.thinkingEffort || '')
    const wantModel = target.explicitModel ? target.matchPatterns : []
    const wantThinking = normalizeGeminiThinkingEffort(
      data.requireThinking || target.thinkingEffort || '',
    )
    const requireThinking = Boolean(data.requireThinking || target.explicitThinking)

    const modeAlreadyMatches = !wantModel.length || modelMatchesPatterns(dom.model, wantModel)
    const thinkingAlreadyMatches = !wantThinking || dom.thinking === wantThinking
    if (modeAlreadyMatches && thinkingAlreadyMatches) {
      return { ok: true, model: dom.model, thinking: dom.thinking }
    }

    const failConfigure = async (code, message, extra = {}) => {
      await closeModeMenu(entry)
      return failResult(code, message, extra)
    }

    const initialMenu = await execInTab(entry, queryGeminiModeMenuDom, [])
    if (!initialMenu?.ok || !initialMenu.button) {
      return failConfigure(
        'GEMINI_MODEL_MISMATCH',
        'Gemini model picker could not be located on the page.',
        { dispatched: false },
      )
    }

    let menu = await openModeMenuWithWake(entry)
    if (!menu?.ok || !menu.menuOpen) {
      return failConfigure(
        'GEMINI_MODEL_MISMATCH',
        'Gemini model menu did not open. Check the Gemini tab.',
        { dispatched: false },
      )
    }

    if (wantModel.length) {
      const candidate = (menu.models || []).find((item) =>
        modelMatchesPatterns(item.label, wantModel),
      )
      if (!candidate || candidate.disabled || candidate.locked) {
        const available = (menu.models || [])
          .filter((item) => !item.disabled && !item.locked)
          .map((item) => item.label)
        return failConfigure(
          'GEMINI_MODEL_MISMATCH',
          `Model "${target.modelLabel || target.modelId}" is not available on this Gemini account${
            available.length ? ` (available: ${available.join(', ')})` : ''
          }.`,
          { dispatched: false, availableModels: normalizeGeminiAccountModels(available) },
        )
      }
      if (!candidate.checked) {
        await execInTab(entry, queryGeminiModeMenuDom, [
          { action: 'selectModel', matchPatterns: wantModel },
        ])
        await delay(450)
        const postPick = await execInTab(entry, queryGeminiModeMenuDom, [])
        if (postPick?.upsellDialog) {
          return failConfigure(
            'GEMINI_MODEL_MISMATCH',
            `Model "${
              target.modelLabel || target.modelId
            }" requires a higher Gemini subscription tier on this account.`,
            { dispatched: false },
          )
        }
      }
    }

    let appliedThinking = ''
    if (wantThinking) {
      menu = await openModeMenuWithWake(entry)
      const trigger = menu?.thinkingTrigger
      if (!trigger || trigger.disabled) {
        await closeModeMenu(entry)
        if (requireThinking) {
          return failResult(
            'GEMINI_MODEL_MISMATCH',
            'Gemini did not expose a thinking level menu for the selected model.',
            { dispatched: false },
          )
        }
        return { ok: true, model: menu?.button?.label || dom.model, thinking: '' }
      }
      const subMenu = await openThinkingSubmenuWithWake(entry, trigger)
      const opt = (subMenu?.thinkingOptions || []).find((item) =>
        thinkingOptionMatches(item, wantThinking),
      )
      if (!opt || opt.disabled) {
        await closeModeMenu(entry)
        if (requireThinking) {
          return failResult(
            'GEMINI_MODEL_MISMATCH',
            `Gemini did not make thinking level "${wantThinking}" available.`,
            { dispatched: false },
          )
        }
        return { ok: true, model: subMenu?.button?.label || dom.model, thinking: '' }
      }
      if (!opt.checked) {
        await execInTab(entry, queryGeminiModeMenuDom, [
          { action: 'selectThinking', effort: wantThinking },
        ])
        await delay(350)
      }
      appliedThinking = wantThinking
    }

    await closeModeMenu(entry)
    const verified = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!verified?.ok) return verified
    if (wantModel.length && verified.model && !modelMatchesPatterns(verified.model, wantModel)) {
      return failResult(
        'GEMINI_MODEL_MISMATCH',
        `Gemini remained on "${verified.model}" instead of "${
          target.modelLabel || target.modelId
        }".`,
        { dispatched: false },
      )
    }
    return {
      ok: true,
      model: verified.model || target.modelLabel,
      thinking: verified.thinking || appliedThinking,
    }
  }

  async function connect(entry, data = {}) {
    let dom = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!dom?.ok) return dom
    const existing = tabSessions.get(entry.tabId)
    if (existing) {
      if (existing.ownerId !== entry.ownerId || existing.documentId !== entry.documentId) {
        return failResult(
          'GEMINI_DOCUMENT_CHANGED',
          'The Gemini document or its owner changed. Inspect the website before starting new work.',
          { dispatched: false },
        )
      }
      return { ok: true }
    }
    const ownedDocument =
      data.ownedByExtension === true ||
      dom.hash === `#chatgptbox-gemini-${entry.ownerId}` ||
      (data.verifiedReopen === true &&
        typeof data.conversationId === 'string' &&
        data.conversationId.startsWith('c_') &&
        dom.conversationId === data.conversationId)
    if (dom.busy) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini is currently generating a response on this tab. Wait for it to finish before continuing.',
        { dispatched: false },
      )
    }
    if (
      !ownedDocument ||
      (data.conversationId ? dom.conversationId !== data.conversationId : dom.turnCount > 0)
    ) {
      return failResult(
        'GEMINI_OWNED_TAB_REQUIRED',
        'Use a fresh extension-owned Gemini tab without a draft or active turn.',
        { dispatched: false },
      )
    }
    if (dom.draft) {
      const cleared = await clearRestoredDraftIfAllowed(entry, dom, { ownedDocument })
      if (!cleared.ok) return cleared
      dom = cleared.dom
    }
    tabSessions.set(entry.tabId, {
      ownerId: entry.ownerId,
      documentId: entry.documentId,
      accountFingerprint: dom.accountFingerprint,
      turn: null,
    })
    return { ok: true }
  }

  async function prepare(entry, data = {}) {
    const session = tabSessions.get(entry.tabId)
    if (!session || session.ownerId !== entry.ownerId || session.documentId !== entry.documentId) {
      return failResult(
        'GEMINI_DOCUMENT_CHANGED',
        'The original Gemini document is unavailable. Start a new extension conversation after checking the website.',
        { dispatched: false },
      )
    }
    let dom = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!dom?.ok) return dom
    if (session.turn || dom.busy) {
      return failResult(
        'GEMINI_PAGE_BUSY',
        'Gemini has an active operation or a draft. Check its tab; nothing will be overwritten.',
        { dispatched: false },
      )
    }
    if (dom.draft) {
      const cleared = await clearRestoredDraftIfAllowed(entry, dom, { ownedDocument: true })
      if (!cleared.ok) return cleared
      dom = cleared.dom
    }
    const question = data.question
    if (typeof question !== 'string' || !question.trim() || question.length > 50000) {
      return failResult(
        'GEMINI_INPUT_UNSUPPORTED',
        'Gemini Web accepts a nonempty text prompt of at most 50,000 characters.',
        { dispatched: false },
      )
    }
    if (data.conversationId ? dom.conversationId !== data.conversationId : dom.turnCount > 0) {
      return failResult(
        'GEMINI_CONVERSATION_CHANGED',
        'The Gemini conversation changed. Start a new extension conversation instead of replaying history.',
        { dispatched: false },
      )
    }

    let composerBefore = await execInTab(entry, locateGeminiComposerDom, [{ focusEditor: true }])
    if (!composerBefore?.ok || !composerBefore.editorPoint) {
      return failResult(
        'GEMINI_EDITOR_UNAVAILABLE',
        composerBefore?.message || 'Gemini editor is unavailable.',
        { dispatched: false },
      )
    }
    if (composerBefore.editorText) {
      const cleared = await clearRestoredDraftIfAllowed(
        entry,
        { ...dom, draft: true, editorText: composerBefore.editorText },
        { ownedDocument: true },
      )
      if (!cleared.ok) return cleared
      composerBefore = await execInTab(entry, locateGeminiComposerDom, [{ focusEditor: true }])
      if (!composerBefore?.ok || !composerBefore.editorPoint) {
        return failResult(
          'GEMINI_EDITOR_UNAVAILABLE',
          composerBefore?.message || 'Gemini editor is unavailable.',
          { dispatched: false },
        )
      }
      if (composerBefore.editorText) {
        return failResult(
          'GEMINI_PAGE_BUSY',
          'Gemini already has draft text in the editor. Check its tab.',
          { dispatched: false },
        )
      }
    }

    await execInTab(entry, locateGeminiComposerDom, [{ focusEditor: true, insertText: question }])
    await delay(150)

    const composerAfter = await execInTab(entry, locateGeminiComposerDom, [
      { trackDraftText: question },
    ])
    if (
      composerAfter?.stopButton ||
      (composerAfter?.userQueryCount || 0) > (composerBefore.userQueryCount || 0)
    ) {
      session.turn = {
        requestId: data.requestId,
        question,
        invoked: false,
        externalSubmission: true,
      }
      return failResult(
        'GEMINI_PREPARATION_CHANGED',
        'Gemini submitted another request during preparation. Inspect its tab; no duplicate send will occur.',
      )
    }
    if (
      !composerAfter?.ok ||
      normalizedText(composerAfter.editorText) !== normalizedText(question)
    ) {
      return failResult(
        'GEMINI_PREPARATION_CHANGED',
        'Gemini editor did not register the prompt text. Check its tab.',
        { dispatched: false },
      )
    }

    session.turn = {
      requestId: data.requestId,
      question,
      invoked: false,
      invokedAt: null,
      stopInvoked: false,
      externalSubmission: false,
      nativeId: `dom-${data.requestId}`,
      accepted: false,
      sawGenerating: false,
      expectedConversationId: data.conversationId || '',
      expectedServerHead: data.lastServerTurnId || '',
      expectedResponseId: data.lastResponseId || '',
      baselineUserQueries: composerBefore.userQueryCount || 0,
      baselineModelResponses: composerBefore.modelResponseCount || 0,
      domLastAnswer: '',
      domStableSince: null,
      emptyDoneSince: null,
    }
    return { ok: true }
  }

  async function enrichFromHistory(entry, conversationId, expectedServerHead, allowRetry = true) {
    if (!conversationId) return null
    const readOnce = async () => {
      const verified = await readHistoryPage(entry, conversationId, 1, null).catch(() => null)
      const head = verified?.ok ? verified.parsed : null
      if (head?.headCompleted && head.serverHead && head.serverHead !== expectedServerHead) {
        const latestAssistant = [...(head.messages || [])]
          .reverse()
          .find((item) => item.role === 'assistant' && item.nativeTurnId === head.serverHead)
        return {
          serverTurnId: head.serverHead,
          responseId: head.responseId || null,
          answer: latestAssistant?.content || '',
          responseTimestamp: latestAssistant?.responseTimestamp || null,
        }
      }
      return null
    }
    const first = await readOnce()
    if (first || !allowRetry) return first
    await delay(HISTORY_ENRICH_RETRY_MS)
    return readOnce()
  }

  async function buildObservationSnapshot(entry, session, turn) {
    const dom = await execInTab(entry, extractGeminiDomResponse, [
      { afterResponseCount: turn.baselineModelResponses },
    ]).catch(() => null)

    const conversationId = dom?.conversationId || turn.expectedConversationId || ''
    const pageGenerating = dom ? dom.generating === true : false
    const domAnswer = dom?.answer || ''

    if (pageGenerating) {
      turn.sawGenerating = true
    }
    const hasDomActivity = Boolean(
      pageGenerating ||
        (dom && dom.userQueryCount > turn.baselineUserQueries) ||
        (dom && dom.modelResponseCount > turn.baselineModelResponses),
    )
    if (hasDomActivity) {
      turn.accepted = true
    }

    if (dom?.challengeVisible && !pageGenerating && !domAnswer) {
      return {
        ok: false,
        code: 'GEMINI_CHECK_REQUIRED',
        message:
          'Gemini requires attention on its website. No confirmation or challenge is handled automatically.',
        accountBlocked: true,
        nativeId: turn.nativeId,
        accepted: turn.accepted,
        conversationId,
        url: dom?.url || '',
        completed: false,
        answer: '',
      }
    }
    if (dom?.errorNotice && !pageGenerating && !domAnswer) {
      const rateLimited = /limit|quota|too many|429|上限|配额|频繁/i.test(dom.errorNotice)
      return {
        ok: false,
        code: rateLimited ? 'GEMINI_RATE_LIMITED' : 'GEMINI_TURN_FAILED',
        message: `Gemini reported an error on the page: ${dom.errorNotice}`,
        ...(rateLimited ? { accountBlocked: true } : {}),
        nativeId: turn.nativeId,
        accepted: turn.accepted,
        conversationId,
        url: dom?.url || '',
        completed: false,
        answer: '',
      }
    }

    // Complete once the page finishes generating and DOM answer text remains stable.
    let completed = false
    let evidence = null
    if (
      !pageGenerating &&
      dom &&
      dom.modelResponseCount > turn.baselineModelResponses &&
      domAnswer
    ) {
      turn.emptyDoneSince = null
      if (domAnswer !== turn.domLastAnswer || !turn.domStableSince) {
        turn.domLastAnswer = domAnswer
        turn.domStableSince = now()
      } else if (now() - turn.domStableSince >= DOM_STABLE_MS) {
        completed = true
        evidence = 'dom-stable'
      }
    } else {
      turn.domLastAnswer = ''
      turn.domStableSince = null
    }

    let finalServerTurnId = null
    let finalResponseId = null
    let finalResponseTimestamp = null
    let finalAnswer = domAnswer

    if (completed && conversationId) {
      const enriched = await enrichFromHistory(entry, conversationId, turn.expectedServerHead, true)
      if (enriched) {
        finalServerTurnId = enriched.serverTurnId
        finalResponseId = enriched.responseId
        turn.nativeId = finalServerTurnId
        if (enriched.answer) finalAnswer = enriched.answer
        if (enriched.responseTimestamp) finalResponseTimestamp = enriched.responseTimestamp
        evidence = 'dom+history-verified'
      }
    }

    // Guard against silent mid-stream aborts where generation stops with no rendered answer.
    if (
      !completed &&
      turn.invoked &&
      !pageGenerating &&
      !domAnswer &&
      (turn.sawGenerating || (turn.invokedAt && now() - turn.invokedAt >= EMPTY_START_GRACE_MS))
    ) {
      turn.emptyDoneSince ??= now()
      if (now() - turn.emptyDoneSince >= EMPTY_FINISH_GRACE_MS) {
        const recovered = await enrichFromHistory(
          entry,
          conversationId,
          turn.expectedServerHead,
          false,
        )
        if (recovered?.answer) {
          turn.accepted = true
          turn.nativeId = recovered.serverTurnId
          return {
            ok: true,
            nativeId: turn.nativeId,
            serverTurnId: recovered.serverTurnId,
            responseId: recovered.responseId,
            responseTimestamp: recovered.responseTimestamp,
            modelLabel: null,
            evidence: 'history-verified',
            accepted: true,
            conversationId,
            url:
              dom?.url ||
              (conversationId ? `https://gemini.google.com/app/${conversationId.slice(2)}` : ''),
            completed: true,
            answer: recovered.answer,
            ...(Number.isInteger(dom?.modelResponseCount)
              ? { turnCount: dom.modelResponseCount }
              : {}),
          }
        }
        return {
          ok: false,
          code: 'GEMINI_RESULT_UNCONFIRMED',
          message:
            'Gemini ended this request without an attributable response. Inspect its existing conversation; this request will not be submitted again.',
          nativeId: turn.nativeId,
          serverTurnId: null,
          responseId: null,
          accepted: turn.accepted,
          conversationId,
          url: dom?.url || '',
          completed: false,
          answer: '',
        }
      }
    } else if (pageGenerating || domAnswer) {
      turn.emptyDoneSince = null
    }

    return {
      ok: true,
      nativeId: turn.nativeId,
      serverTurnId: finalServerTurnId,
      responseId: finalResponseId,
      responseTimestamp: finalResponseTimestamp,
      modelLabel: null,
      evidence,
      accepted: turn.accepted,
      conversationId,
      url:
        dom?.url ||
        (conversationId ? `https://gemini.google.com/app/${conversationId.slice(2)}` : ''),
      completed,
      answer: finalAnswer,
      ...(Number.isInteger(dom?.modelResponseCount) ? { turnCount: dom.modelResponseCount } : {}),
    }
  }

  async function send(entry, data = {}) {
    const session = tabSessions.get(entry.tabId)
    const turn = session?.turn
    if (!session || session.ownerId !== entry.ownerId || session.documentId !== entry.documentId) {
      return failResult(
        'GEMINI_DOCUMENT_CHANGED',
        'The original Gemini document is unavailable. Inspect its tab.',
        { dispatched: false },
      )
    }
    if (!turn || turn.requestId !== data.requestId) {
      return failResult(
        'GEMINI_TURN_CHANGED',
        'The Gemini request identity changed. Inspect the website before starting another.',
        { dispatched: false },
      )
    }
    if (turn.invoked) {
      return failResult(
        'GEMINI_ALREADY_INVOKED',
        'This Gemini request was already invoked. It will not be sent again.',
      )
    }
    if (turn.externalSubmission) {
      return failResult(
        'GEMINI_PREPARATION_CHANGED',
        'Gemini submitted another request during preparation. Inspect its tab.',
      )
    }

    const composer = await execInTab(entry, locateGeminiComposerDom, [])
    if (
      !composer?.ok ||
      composer.stopButton ||
      (composer.userQueryCount || 0) > turn.baselineUserQueries ||
      !composer.sendButton ||
      composer.sendButton.disabled ||
      normalizedText(composer.editorText) !== normalizedText(turn.question) ||
      (turn.expectedConversationId && composer.conversationId !== turn.expectedConversationId)
    ) {
      return failResult(
        'GEMINI_PREPARATION_CHANGED',
        'The Gemini draft or send button changed before submission. Inspect its tab.',
        { dispatched: false },
      )
    }

    // Strict at-most-once boundary: mark invoked right before the single native click.
    turn.invoked = true
    turn.invokedAt = now()
    await execInTab(entry, locateGeminiComposerDom, [{ clickSend: true }])
    await delay(300)
    let snap = await buildObservationSnapshot(entry, session, turn)
    // If a hidden background tab has not yet flushed the request (no conversationId yet
    // or generation has not ticked), briefly wake it so Chromium runs rAF/WAA and flushes
    // Gemini's outbound request, then immediately restore the user's active tab.
    if (snap?.ok && !snap.completed && (!snap.conversationId || !turn.sawGenerating)) {
      await withBriefTabWake(entry, async () => {
        const startedAt = now()
        const deadline = startedAt + WAKE_PULSE_MAX_MS
        while (now() < deadline) {
          await delay(300)
          snap = await buildObservationSnapshot(entry, session, turn)
          const elapsed = now() - startedAt
          if (!snap?.ok || snap.completed) break
          if (snap.conversationId && elapsed >= WAKE_PULSE_MIN_MS) break
          if (turn.sawGenerating && turn.expectedConversationId && elapsed >= WAKE_PULSE_MIN_MS) {
            break
          }
        }
      })
    }
    if (snap?.ok && (snap.accepted || snap.conversationId)) {
      await execInTab(entry, restoreGeminiSavedDraftDom, [{}]).catch(() => {})
    }
    return snap
  }

  async function observe(entry, data = {}) {
    const session = tabSessions.get(entry.tabId)
    const turn = session?.turn
    if (!session || !turn || turn.requestId !== data.requestId) {
      return failResult(
        'GEMINI_TURN_CHANGED',
        'The Gemini request identity changed. Inspect the website before starting another.',
      )
    }
    return buildObservationSnapshot(entry, session, turn)
  }

  async function stop(entry, data = {}) {
    const session = tabSessions.get(entry.tabId)
    const turn = session?.turn
    if (!session || !turn || turn.requestId !== data.requestId) {
      return failResult('GEMINI_TURN_CHANGED', 'The Gemini request identity changed.')
    }
    if (!turn.stopInvoked && turn.invoked) {
      const clicked = await execInTab(entry, locateGeminiComposerDom, [{ clickStop: true }]).catch(
        () => null,
      )
      if (clicked?.stopClicked) {
        turn.stopInvoked = true
      }
    }
    return { ok: true, stopAttempted: turn.stopInvoked === true }
  }

  async function review(entry) {
    const dom = await execInTab(entry, inspectGeminiPageDom, [
      {
        accountSalt: entry.accountSalt,
        expectedAccountFingerprint: entry.accountFingerprint,
        requireBoundAccount: true,
      },
    ])
    if (!dom?.ok) return dom
    if (dom.busy || dom.draft) {
      return failResult(
        'GEMINI_CHECK_REQUIRED',
        'Finish or cancel the current Gemini turn and review its draft before allowing new requests.',
      )
    }
    const session = tabSessions.get(entry.tabId)
    if (session) session.turn = null
    return { ok: true }
  }

  async function close(entry, data = {}) {
    const session = tabSessions.get(entry.tabId)
    let pendingTurn = null
    if (session && (!data.requestId || session.turn?.requestId === data.requestId)) {
      pendingTurn = session.turn
      session.turn = null
    }
    if (entry?.documentId) {
      const clearMatchingEditorText =
        pendingTurn && !pendingTurn.invoked && !pendingTurn.externalSubmission
          ? pendingTurn.question
          : ''
      await execInTab(entry, restoreGeminiSavedDraftDom, [
        clearMatchingEditorText ? { clearMatchingEditorText } : {},
      ]).catch(() => {})
    }
    return { ok: true }
  }

  async function historyList(entry, data = {}) {
    if (data.conversationId && !/^c_[a-zA-Z0-9_-]{8,100}$/.test(data.conversationId)) {
      return failResult('GEMINI_HISTORY_INVALID', 'Invalid native Gemini conversation identity.', {
        dispatched: false,
      })
    }
    if (data.cursor && (typeof data.cursor !== 'string' || data.cursor.length > 8000)) {
      return failResult('GEMINI_HISTORY_INVALID', 'Invalid Gemini history cursor.', {
        dispatched: false,
      })
    }
    const payload = buildBatchexecuteListPayload({
      limit: data.limit,
      cursor: data.cursor || null,
      pinned: data.pinned === true,
      conversationId: data.conversationId || '',
    })
    const res = await execInTab(
      entry,
      runGeminiSameOriginBatchexecute,
      [
        {
          rpcId: 'MaZiqc',
          payloadJson: JSON.stringify(payload),
          accountSalt: entry.accountSalt,
          expectedAccountFingerprint: entry.accountFingerprint,
        },
      ],
      { pinDocument: false },
    )
    if (!res?.ok) return res
    const envelopes = parseBatchexecuteResponse(res.raw, 'MaZiqc')
    const errEnv = envelopes.find((item) => item.error)
    if (errEnv) {
      const extra =
        errEnv.error.code === 'GEMINI_RATE_LIMITED'
          ? { ...errEnv.error, status: errEnv.error.status || 429, accountBlocked: false }
          : errEnv.error
      return failResult(errEnv.error.code, errEnv.error.message, extra)
    }
    const first = envelopes.find((item) => item.payload)
    if (!first) {
      return failResult('GEMINI_HISTORY_UNAVAILABLE', 'Gemini history list returned no data.', {
        dispatched: false,
      })
    }
    const parsed = parseHistoryListPayload(first.payload)
    if (data.conversationId && parsed.items.some((item) => item.id !== data.conversationId)) {
      return failResult('GEMINI_HISTORY_UNAVAILABLE', 'Gemini returned another conversation.', {
        dispatched: false,
      })
    }
    return {
      ok: true,
      items: parsed.items,
      nextCursor: parsed.nextCursor,
      accountFingerprint: res.accountFingerprint,
    }
  }

  async function readHistoryPage(entry, conversationId, limit, cursor) {
    const payload = buildBatchexecuteReadPayload({ conversationId, limit, cursor })
    const res = await execInTab(
      entry,
      runGeminiSameOriginBatchexecute,
      [
        {
          rpcId: 'hNvQHb',
          payloadJson: JSON.stringify(payload),
          accountSalt: entry.accountSalt,
          expectedAccountFingerprint: entry.accountFingerprint,
        },
      ],
      { pinDocument: false },
    )
    if (!res?.ok) return res
    const envelopes = parseBatchexecuteResponse(res.raw, 'hNvQHb')
    const errEnv = envelopes.find((item) => item.error)
    if (errEnv) {
      const extra =
        errEnv.error.code === 'GEMINI_RATE_LIMITED'
          ? { ...errEnv.error, status: errEnv.error.status || 429, accountBlocked: false }
          : errEnv.error
      return failResult(errEnv.error.code, errEnv.error.message, extra)
    }
    const first = envelopes.find((item) => item.payload)
    if (!first) {
      return failResult('GEMINI_HISTORY_UNAVAILABLE', 'Gemini history read returned no data.', {
        dispatched: false,
      })
    }
    return {
      ok: true,
      parsed: parseHistoryReadPayload(first.payload, conversationId),
      accountFingerprint: res.accountFingerprint,
    }
  }

  async function historyRead(entry, data = {}) {
    const conversationId = data.conversationId
    if (typeof conversationId !== 'string' || !/^c_[a-zA-Z0-9_-]{8,100}$/.test(conversationId)) {
      return failResult('GEMINI_HISTORY_INVALID', 'Invalid native Gemini conversation identity.', {
        dispatched: false,
      })
    }
    if (data.cursor && (typeof data.cursor !== 'string' || data.cursor.length > 8000)) {
      return failResult('GEMINI_HISTORY_INVALID', 'Invalid Gemini history cursor.', {
        dispatched: false,
      })
    }

    const pageRes = await readHistoryPage(entry, conversationId, data.limit, data.cursor || null)
    if (!pageRes?.ok) return pageRes
    let head = pageRes.parsed
    if (data.cursor && data.verifyHeadOnPaginated !== false) {
      const latestRes = await readHistoryPage(entry, conversationId, 1, null)
      if (!latestRes?.ok) return latestRes
      head = latestRes.parsed
    }
    return {
      ok: true,
      conversationId,
      messages: pageRes.parsed.messages,
      serverHead: head.serverHead,
      responseId: head.responseId,
      headCompleted: head.headCompleted,
      nextCursor: pageRes.parsed.nextCursor,
      accountFingerprint: pageRes.accountFingerprint,
    }
  }

  async function execute(entry, action, data = {}) {
    switch (action) {
      case 'inspect':
        return inspect(entry, data)
      case 'configure':
        return configure(entry, data)
      case 'connect':
        return connect(entry, data)
      case 'prepare':
        return prepare(entry, data)
      case 'send':
        return send(entry, data)
      case 'observe':
        return observe(entry, data)
      case 'stop':
        return stop(entry, data)
      case 'review':
        return review(entry)
      case 'close':
        return close(entry, data)
      case 'history.list':
        return historyList(entry, data)
      case 'history.read':
        return historyRead(entry, data)
      default:
        return failResult('GEMINI_ACTION_UNSUPPORTED', `Unsupported Gemini action: ${action}`, {
          dispatched: false,
        })
    }
  }

  return {
    execute,
  }
}
