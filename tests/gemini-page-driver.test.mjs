/* eslint-env node */
import { describe, expect, it } from 'vitest'
import {
  GEMINI_WEB_AUTO_MODEL,
  GEMINI_WEB_CARBON_MODEL,
  GEMINI_WEB_HYDROGEN_MODEL,
  GEMINI_WEB_MODEL,
  normalizeGeminiAccountModels,
  resolveGeminiWebTarget,
} from '../src/config/gemini-web.mjs'
import { createGeminiPageDriver } from '../src/services/clients/gemini-web/page-driver.mjs'
import {
  extractGeminiDomResponse,
  inspectGeminiPageDom,
  locateGeminiComposerDom,
  queryGeminiModeMenuDom,
  runGeminiSameOriginBatchexecute,
} from '../src/services/clients/gemini-web/dom-driver.mjs'

function wrapChunked(values) {
  return (
    ")]}'\n\n" +
    values
      .map((val) => {
        const str = JSON.stringify(val)
        return `${str.length}\n${str}\n`
      })
      .join('')
  )
}

function makeHarness(pageOverrides = {}) {
  let clock = 1000
  const state = {
    model: '4 Neon',
    thinking: 'high',
    menuOpen: false,
    thinkingExpanded: false,
    editorText: '',
    busy: false,
    draft: false,
    challengeVisible: false,
    errorNotice: '',
    conversationId: '',
    hash: '#chatgptbox-gemini-owner-1',
    url: 'https://gemini.google.com/app#chatgptbox-gemini-owner-1',
    userQueryCount: 0,
    modelResponseCount: 0,
    domAnswer: '',
    availableModels: [
      { label: 'Auto Adapts to your needs', point: { x: 100, y: 100 }, disabled: false },
      { label: 'Everyday help 4 Hydrogen', point: { x: 100, y: 140 }, disabled: false },
      { label: 'Deeper analysis 4 Neon', point: { x: 100, y: 180 }, disabled: false },
      { label: 'Code & complex work 4 Carbon', point: { x: 100, y: 220 }, disabled: false },
    ],
    thinkingOptions: [
      { shortLabel: 'Low', label: 'Low Fast', point: { x: 260, y: 100 }, disabled: false },
      {
        shortLabel: 'Medium',
        label: 'Medium Balanced',
        point: { x: 260, y: 140 },
        disabled: false,
      },
      { shortLabel: 'High', label: 'High Deep', point: { x: 260, y: 180 }, disabled: false },
    ],
    upsellDialog: '',
    batchexecuteHandler: null,
    active: false,
    prevActiveTabId: 99,
    tabUpdates: [],
    onTabWake: null,
    onInsertText: null,
    onSendClick: null,
    onStopClick: null,
    ...pageOverrides,
  }

  const delay = async (ms) => {
    clock += ms
  }

  const browser = {
    tabs: {
      async get(tabId) {
        return {
          id: tabId,
          windowId: 1,
          active: state.active,
          url: state.url,
          status: 'complete',
        }
      },
      async query() {
        return state.prevActiveTabId
          ? [{ id: state.prevActiveTabId, windowId: 1, active: !state.active }]
          : []
      },
      async update(tabId, patch) {
        state.tabUpdates.push({ tabId, patch })
        if (tabId === 7 && patch.active === true) {
          state.active = true
          state.onTabWake?.()
        } else if (tabId === state.prevActiveTabId && patch.active === true) {
          state.active = false
        }
        return { id: tabId, ...patch }
      },
    },
    scripting: {
      async executeScript({ func, args = [] }) {
        let result
        if (func === inspectGeminiPageDom) {
          result = {
            ok: true,
            ready: !state.busy && !state.draft,
            model: state.model,
            thinking: state.thinking,
            busy: state.busy,
            draft: state.draft,
            editorText: state.editorText,
            turnCount: Math.max(state.userQueryCount, state.modelResponseCount),
            userQueryCount: state.userQueryCount,
            modelResponseCount: state.modelResponseCount,
            conversationId: state.conversationId,
            url: state.url.split('#')[0],
            hash: state.hash,
            accountFingerprint: 'a'.repeat(64),
          }
        } else if (func === queryGeminiModeMenuDom) {
          const opts = args[0] || {}
          let clicked = false
          if (opts.action === 'open' && !state.menuOpen) {
            state.menuOpen = true
            clicked = true
          } else if (opts.action === 'close') {
            state.menuOpen = false
            state.thinkingExpanded = false
            clicked = true
          } else if (opts.action === 'selectModel' && Array.isArray(opts.matchPatterns)) {
            const match = state.availableModels.find(
              (m) =>
                !m.disabled &&
                !m.locked &&
                opts.matchPatterns.some((p) => m.label.toLowerCase().includes(p.toLowerCase())),
            )
            if (match) {
              if (match.triggersUpsell) {
                state.upsellDialog = 'Upgrade to Google AI Ultra'
              } else {
                state.model = match.label.replace(/^.*\b(Auto|4 \w+).*$/i, '$1')
              }
              state.menuOpen = false
              state.thinkingExpanded = false
              clicked = true
            }
          } else if (opts.action === 'openThinking' && state.menuOpen && !state.thinkingExpanded) {
            state.thinkingExpanded = true
            clicked = true
          } else if (opts.action === 'selectThinking' && state.thinkingExpanded && opts.effort) {
            const match = state.thinkingOptions.find(
              (opt) =>
                !opt.disabled && opt.shortLabel.toLowerCase() === String(opts.effort).toLowerCase(),
            )
            if (match) {
              state.thinking = opts.effort
              state.menuOpen = false
              state.thinkingExpanded = false
              clicked = true
            }
          }
          result = {
            ok: true,
            clicked,
            button: {
              label: state.model,
              expanded: state.menuOpen,
              controlsId: 'mode-menu',
              point: { x: 500, y: 600 },
            },
            menuOpen: state.menuOpen,
            upsellDialog: state.upsellDialog,
            models: state.menuOpen
              ? state.availableModels.map((m) => ({
                  ...m,
                  checked: m.label.toLowerCase().includes(state.model.toLowerCase()),
                  locked: Boolean(m.locked),
                }))
              : [],
            thinkingTrigger:
              state.menuOpen && state.thinkingOptions.length
                ? {
                    label: 'Thinking level',
                    expanded: state.thinkingExpanded,
                    controlsId: 'thinking-menu',
                    disabled: false,
                    point: { x: 100, y: 270 },
                  }
                : null,
            thinkingOptions: state.thinkingExpanded
              ? state.thinkingOptions.map((o) => ({
                  ...o,
                  checked: o.shortLabel.toLowerCase() === state.thinking,
                }))
              : [],
          }
        } else if (func === locateGeminiComposerDom) {
          const opts = args[0] || {}
          if (typeof opts.insertText === 'string' && opts.insertText) {
            state.editorText = opts.insertText
            state.draft = true
            state.onInsertText?.(opts.insertText)
          }
          let sendClicked = false
          if (opts.clickSend === true && !state.busy && state.editorText) {
            sendClicked = true
            state.onSendClick?.()
          }
          let stopClicked = false
          if (opts.clickStop === true && state.busy) {
            stopClicked = true
            state.onStopClick?.()
          }
          result = {
            ok: true,
            sendClicked,
            stopClicked,
            editorPoint: { x: 300, y: 650 },
            editorText: state.editorText,
            sendButton: state.busy
              ? null
              : {
                  disabled: !state.editorText,
                  label: 'Send message',
                  point: { x: 700, y: 650 },
                },
            stopButton: state.busy ? { label: 'Stop response', point: { x: 700, y: 650 } } : null,
            userQueryCount: state.userQueryCount,
            modelResponseCount: state.modelResponseCount,
            conversationId: state.conversationId,
            url: state.url.split('#')[0],
          }
        } else if (func === extractGeminiDomResponse) {
          result = {
            ok: true,
            generating: state.busy,
            challengeVisible: state.challengeVisible,
            errorNotice: state.errorNotice,
            userQueryCount: state.userQueryCount,
            modelResponseCount: state.modelResponseCount,
            conversationId: state.conversationId,
            url: state.url.split('#')[0],
            answer: state.domAnswer,
          }
        } else if (func === runGeminiSameOriginBatchexecute) {
          if (state.batchexecuteHandler) {
            result = await state.batchexecuteHandler(args[0])
          } else {
            result = { ok: false, code: 'GEMINI_HISTORY_UNAVAILABLE', message: 'No handler' }
          }
        } else {
          result = { ok: false }
        }
        return [{ frameId: 0, documentId: 'doc-1', result }]
      },
    },
  }

  const driver = createGeminiPageDriver({ browser, now: () => clock, delay })
  const entry = {
    tabId: 7,
    ownerId: 'owner-1',
    accountSalt: 'salt',
    accountFingerprint: 'a'.repeat(64),
  }

  return {
    state,
    driver,
    entry,
    advanceClock(ms) {
      clock += ms
    },
  }
}

describe('Gemini Web config helpers', () => {
  it('resolves Auto, Hydrogen, Neon, and Carbon model targets accurately', () => {
    expect(resolveGeminiWebTarget(GEMINI_WEB_AUTO_MODEL)).toMatchObject({
      modelId: 'gemini-auto',
      explicitModel: true,
      thinkingEffort: '',
      explicitThinking: false,
    })
    expect(resolveGeminiWebTarget(GEMINI_WEB_HYDROGEN_MODEL)).toMatchObject({
      modelId: 'gemini-4-hydrogen',
      explicitModel: true,
      thinkingEffort: '',
    })
    expect(resolveGeminiWebTarget(GEMINI_WEB_MODEL)).toMatchObject({
      modelId: 'gemini-4-neon-high',
      explicitModel: true,
      thinkingEffort: 'high',
      explicitThinking: false,
    })
    expect(resolveGeminiWebTarget('gemini-4-neon', 'medium')).toMatchObject({
      modelId: 'gemini-4-neon-high',
      thinkingEffort: 'medium',
      explicitThinking: true,
    })
    expect(resolveGeminiWebTarget(GEMINI_WEB_CARBON_MODEL)).toMatchObject({
      modelId: 'gemini-4-carbon-high',
      explicitModel: true,
      thinkingEffort: 'high',
    })
    // Configured default applies to canonical catalog IDs like gemini-4-neon-high
    expect(resolveGeminiWebTarget(`geminiweb/${GEMINI_WEB_MODEL}`, '', 'low')).toMatchObject({
      modelId: 'gemini-4-neon-high',
      thinkingEffort: 'low',
    })
    // Explicit alias suffix still overrides configured default
    expect(resolveGeminiWebTarget('geminiweb/gemini-4-neon-medium', '', 'low')).toMatchObject({
      modelId: 'gemini-4-neon-high',
      thinkingEffort: 'medium',
    })
    // Auto ignores configured default thinking level
    expect(resolveGeminiWebTarget(`geminiweb/${GEMINI_WEB_AUTO_MODEL}`, '', 'low')).toMatchObject({
      modelId: 'gemini-auto',
      thinkingEffort: '',
    })
  })

  it('normalizes detected account model labels without inventing unavailable tiers', () => {
    expect(
      normalizeGeminiAccountModels([
        'Auto Adapts to your needs',
        'Everyday help 4 Hydrogen',
        'Deeper analysis 4 Neon',
      ]),
    ).toEqual(['gemini-auto', 'gemini-4-hydrogen', 'gemini-4-neon-high'])
  })
})

describe('Gemini zero-CDP page driver', () => {
  it('inspects page readiness and probes available models via pure DOM menus', async () => {
    const h = makeHarness({ model: '4 Neon', thinking: 'medium' })
    const res = await h.driver.execute(h.entry, 'inspect', { probeModels: true })
    expect(res).toMatchObject({
      ok: true,
      ready: true,
      model: '4 Neon',
      thinking: 'medium',
      transportMode: 'dom-batchexecute',
      availableModels: [
        'gemini-auto',
        'gemini-4-hydrogen',
        'gemini-4-neon-high',
        'gemini-4-carbon-high',
      ],
    })
    expect(h.state.menuOpen).toBe(false)
  })

  it('switches model and thinking effort via pure DOM controls and rejects locked models', async () => {
    const h = makeHarness({
      model: '4 Hydrogen',
      thinking: 'low',
      availableModels: [
        { label: 'Auto Adapts to your needs', point: { x: 100, y: 100 }, disabled: false },
        { label: 'Everyday help 4 Hydrogen', point: { x: 100, y: 140 }, disabled: false },
        { label: 'Deeper analysis 4 Neon', point: { x: 100, y: 180 }, disabled: false },
        {
          label: 'Code & complex work 4 Carbon',
          point: { x: 100, y: 220 },
          disabled: false,
          locked: true,
        },
      ],
    })

    const switched = await h.driver.execute(h.entry, 'configure', {
      modelId: 'gemini-4-neon-high',
      thinkingEffort: 'high',
      requireThinking: 'high',
    })
    expect(switched).toMatchObject({ ok: true, model: '4 Neon', thinking: 'high' })
    expect(h.state.model).toBe('4 Neon')
    expect(h.state.thinking).toBe('high')
    expect(h.state.menuOpen).toBe(false)

    const locked = await h.driver.execute(h.entry, 'configure', {
      modelId: 'gemini-4-carbon-high',
      thinkingEffort: 'high',
    })
    expect(locked).toMatchObject({
      ok: false,
      code: 'GEMINI_MODEL_MISMATCH',
      dispatched: false,
    })
    expect(locked.message).toMatch(/not available on this Gemini account/i)
  })

  it('detects upsell dialog after clicking an upgrade-gated model', async () => {
    const h = makeHarness({
      model: '4 Neon',
      thinking: 'high',
      availableModels: [
        { label: 'Deeper analysis 4 Neon', point: { x: 100, y: 180 }, disabled: false },
        {
          label: 'Code & complex work 4 Carbon',
          point: { x: 100, y: 220 },
          disabled: false,
          triggersUpsell: true,
        },
      ],
    })
    const res = await h.driver.execute(h.entry, 'configure', {
      modelId: 'gemini-4-carbon-high',
    })
    expect(res).toMatchObject({ ok: false, code: 'GEMINI_MODEL_MISMATCH', dispatched: false })
    expect(res.message).toMatch(/higher Gemini subscription tier/i)
  })

  it('completes via DOM stability and enriches with authoritative hNvQHb Markdown and IDs', async () => {
    let hnvCalls = 0
    const h = makeHarness({
      onSendClick() {
        h.state.busy = true
        h.state.editorText = ''
        h.state.draft = false
        h.state.userQueryCount = 1
        h.state.conversationId = 'c_dom_99999999'
        h.state.url = 'https://gemini.google.com/app/dom_99999999'
      },
      batchexecuteHandler: async ({ rpcId }) => {
        if (rpcId !== 'hNvQHb') return { ok: false }
        hnvCalls += 1
        // Simulate server persistence catching up on the second attempt.
        if (hnvCalls === 1) {
          return {
            ok: true,
            raw: wrapChunked([[['wrb.fr', 'hNvQHb', JSON.stringify([[], null])]]]),
            accountFingerprint: 'a'.repeat(64),
          }
        }
        const turns = [
          [
            ['c_dom_99999999', 'r_server_turn_1'],
            null,
            [['Check AI communities']],
            [[['rc_server_resp_1', ['### Authoritative Server Markdown\n\n- Entry A\n- Entry B']]]],
            [1796549000, 0],
          ],
        ]
        return {
          ok: true,
          raw: wrapChunked([[['wrb.fr', 'hNvQHb', JSON.stringify([turns, null])]]]),
          accountFingerprint: 'a'.repeat(64),
        }
      },
    })

    await h.driver.execute(h.entry, 'connect', {})
    const prep = await h.driver.execute(h.entry, 'prepare', {
      requestId: 'r-dom',
      question: 'Check AI communities',
    })
    expect(prep).toEqual({ ok: true })

    const sent = await h.driver.execute(h.entry, 'send', { requestId: 'r-dom' })
    expect(sent.ok).toBe(true)
    expect(sent.accepted).toBe(true)
    expect(sent.completed).toBe(false)

    // Strict at-most-once guard: duplicate send is refused.
    const dup = await h.driver.execute(h.entry, 'send', { requestId: 'r-dom' })
    expect(dup).toMatchObject({ ok: false, code: 'GEMINI_ALREADY_INVOKED' })

    // While still generating with no rendered message-content, answer stays empty.
    h.state.modelResponseCount = 1
    h.state.domAnswer = ''
    const mid = await h.driver.execute(h.entry, 'observe', { requestId: 'r-dom' })
    expect(mid.completed).toBe(false)
    expect(mid.answer).toBe('')

    // Generation finishes and DOM renders Markdown; waits for 2.5s stability window.
    h.state.busy = false
    h.state.domAnswer = 'DOM rendered text'
    const obs1 = await h.driver.execute(h.entry, 'observe', { requestId: 'r-dom' })
    expect(obs1.completed).toBe(false)

    h.advanceClock(2600)
    const obs2 = await h.driver.execute(h.entry, 'observe', { requestId: 'r-dom' })
    expect(obs2).toMatchObject({
      ok: true,
      completed: true,
      evidence: 'dom+history-verified',
      conversationId: 'c_dom_99999999',
      serverTurnId: 'r_server_turn_1',
      responseId: 'rc_server_resp_1',
      answer: '### Authoritative Server Markdown\n\n- Entry A\n- Entry B',
    })
    expect(hnvCalls).toBe(2)
  })

  it('falls back cleanly to dom-stable when hNvQHb is unavailable without resending', async () => {
    const h = makeHarness({
      onSendClick() {
        h.state.busy = false
        h.state.editorText = ''
        h.state.draft = false
        h.state.userQueryCount = 1
        h.state.modelResponseCount = 1
        h.state.conversationId = 'c_dom_only_123'
        h.state.domAnswer = 'Clean DOM fallback answer'
      },
    })
    await h.driver.execute(h.entry, 'connect', {})
    await h.driver.execute(h.entry, 'prepare', { requestId: 'r-fb', question: 'Fallback test' })
    await h.driver.execute(h.entry, 'send', { requestId: 'r-fb' })
    h.advanceClock(2600)
    const obs = await h.driver.execute(h.entry, 'observe', { requestId: 'r-fb' })
    expect(obs).toMatchObject({
      ok: true,
      completed: true,
      evidence: 'dom-stable',
      answer: 'Clean DOM fallback answer',
    })
  })

  it('fails fast on visible rate-limit notices and silent empty-finish aborts', async () => {
    const hRate = makeHarness({
      onSendClick() {
        hRate.state.busy = false
        hRate.state.editorText = ''
        hRate.state.draft = false
        hRate.state.userQueryCount = 1
        hRate.state.errorNotice = 'You reached your usage limit. Try again later.'
      },
    })
    await hRate.driver.execute(hRate.entry, 'connect', {})
    await hRate.driver.execute(hRate.entry, 'prepare', {
      requestId: 'r-429',
      question: 'Quota test',
    })
    const sent429 = await hRate.driver.execute(hRate.entry, 'send', { requestId: 'r-429' })
    expect(sent429).toMatchObject({
      ok: false,
      code: 'GEMINI_RATE_LIMITED',
      accountBlocked: true,
    })

    const hAbort = makeHarness({
      onSendClick() {
        hAbort.state.busy = true
        hAbort.state.editorText = ''
        hAbort.state.draft = false
        hAbort.state.userQueryCount = 1
        hAbort.state.conversationId = 'c_abort_123456'
      },
    })
    await hAbort.driver.execute(hAbort.entry, 'connect', {})
    await hAbort.driver.execute(hAbort.entry, 'prepare', {
      requestId: 'r-abort',
      question: 'Abort test',
    })
    const sentAbort = await hAbort.driver.execute(hAbort.entry, 'send', { requestId: 'r-abort' })
    expect(sentAbort.ok).toBe(true)
    expect(sentAbort.accepted).toBe(true)

    // Generation stops with no rendered answer and nothing committed on server.
    hAbort.state.busy = false
    const obsEmpty1 = await hAbort.driver.execute(hAbort.entry, 'observe', { requestId: 'r-abort' })
    expect(obsEmpty1.ok).toBe(true)
    expect(obsEmpty1.completed).toBe(false)

    hAbort.advanceClock(45500)
    const obsEmpty2 = await hAbort.driver.execute(hAbort.entry, 'observe', { requestId: 'r-abort' })
    expect(obsEmpty2).toMatchObject({
      ok: false,
      code: 'GEMINI_RESULT_UNCONFIRMED',
      accepted: true,
      completed: false,
    })
  })

  it('briefly wakes a hidden background tab on send when Gemini has not flushed, then restores the previous active tab', async () => {
    const h = makeHarness({
      active: false,
      prevActiveTabId: 99,
      onSendClick() {
        h.state.editorText = ''
        h.state.draft = false
        h.state.userQueryCount = 1
      },
      onTabWake() {
        h.state.busy = true
        h.state.conversationId = 'c_woken_123456'
        h.state.url = 'https://gemini.google.com/app/woken_123456'
      },
    })
    await h.driver.execute(h.entry, 'connect', {})
    await h.driver.execute(h.entry, 'prepare', { requestId: 'r-wake', question: 'Wake hidden tab' })
    const sent = await h.driver.execute(h.entry, 'send', { requestId: 'r-wake' })
    expect(sent).toMatchObject({
      ok: true,
      accepted: true,
      conversationId: 'c_woken_123456',
      completed: false,
    })
    expect(h.state.tabUpdates).toEqual([
      { tabId: 7, patch: { active: true } },
      { tabId: 99, patch: { active: true } },
    ])
    expect(h.state.active).toBe(false)
  })

  it('blocks send when an unexpected external submission occurs during prepare', async () => {
    const h = makeHarness({
      onInsertText() {
        h.state.userQueryCount = 1
        h.state.busy = true
      },
    })
    await h.driver.execute(h.entry, 'connect', {})
    const prep = await h.driver.execute(h.entry, 'prepare', {
      requestId: 'r-ext',
      question: 'Should be blocked',
    })
    expect(prep).toMatchObject({ ok: false, code: 'GEMINI_PREPARATION_CHANGED' })
  })

  it('clicks stop button via DOM and reads history via same-origin batchexecute', async () => {
    let stopClicked = false
    const h = makeHarness({
      onSendClick() {
        h.state.busy = true
        h.state.editorText = ''
        h.state.draft = false
        h.state.userQueryCount = 1
      },
      onStopClick() {
        stopClicked = true
      },
      batchexecuteHandler: async ({ rpcId }) => {
        if (rpcId === 'MaZiqc') {
          const listPayload = [
            null,
            null,
            [['c_hist_11111111', 'Saved chat', 0, null, null, [1796500000, 0]]],
          ]
          return {
            ok: true,
            raw: wrapChunked([[['wrb.fr', 'MaZiqc', JSON.stringify(listPayload)]]]),
            accountFingerprint: 'a'.repeat(64),
          }
        }
        const turns = [
          [['c_hist_11111111', 'r_t1'], null, [['Hi']], [[['rc_r1', ['Hello from batchexecute']]]]],
        ]
        return {
          ok: true,
          raw: wrapChunked([[['wrb.fr', 'hNvQHb', JSON.stringify([turns, null])]]]),
          accountFingerprint: 'a'.repeat(64),
        }
      },
    })
    await h.driver.execute(h.entry, 'connect', {})
    await h.driver.execute(h.entry, 'prepare', { requestId: 'r-stop', question: 'Long task' })
    await h.driver.execute(h.entry, 'send', { requestId: 'r-stop' })
    const stopped = await h.driver.execute(h.entry, 'stop', { requestId: 'r-stop' })
    expect(stopped).toEqual({ ok: true, stopAttempted: true })
    expect(stopClicked).toBe(true)

    const listed = await h.driver.execute(h.entry, 'history.list', { limit: 10 })
    expect(listed.ok).toBe(true)
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0].id).toBe('c_hist_11111111')

    const detail = await h.driver.execute(h.entry, 'history.read', {
      conversationId: 'c_hist_11111111',
    })
    expect(detail).toMatchObject({
      ok: true,
      conversationId: 'c_hist_11111111',
      serverHead: 'r_t1',
      responseId: 'rc_r1',
      headCompleted: true,
    })
    expect(detail.messages[1].content).toBe('Hello from batchexecute')
  })

  it('reports an explicit draft error when Gemini restores unsent localStorage draft text on a new tab', async () => {
    const h = makeHarness({ draft: true, editorText: 'stale draft from earlier abort' })
    const conf = await h.driver.execute(h.entry, 'configure', {
      modelId: GEMINI_WEB_MODEL,
      thinkingEffort: 'high',
      ownedByExtension: true,
    })
    expect(conf).toMatchObject({
      ok: false,
      code: 'GEMINI_PAGE_BUSY',
      dispatched: false,
    })
    expect(conf.message).toMatch(/unsent draft text/i)
    const conn = await h.driver.execute(h.entry, 'connect', { ownedByExtension: true })
    expect(conn).toMatchObject({
      ok: false,
      code: 'GEMINI_PAGE_BUSY',
      dispatched: false,
    })
  })

  it('keeps all MAIN-world dom-driver functions self-contained for executeScript serialization', () => {
    const fns = [
      inspectGeminiPageDom,
      queryGeminiModeMenuDom,
      locateGeminiComposerDom,
      extractGeminiDomResponse,
      runGeminiSameOriginBatchexecute,
    ]
    for (const fn of fns) {
      const source = fn.toString()
      expect(source).not.toMatch(
        /_asyncToGenerator|regeneratorRuntime|_toConsumableArray|_slicedToArray|__webpack_require__/,
      )
      expect(() => new Function(`return (${source})`)).not.toThrow()
    }
  })
})
