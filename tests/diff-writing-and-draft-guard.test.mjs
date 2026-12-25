import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { computeSmartTextDiff } from '../src/browser-assistant/diff-view.mjs'
import { FUNCTION_PRESETS, prepareFunctionRun } from '../src/browser-assistant/functions.mjs'
import { captureInput } from '../src/browser-assistant/input-context.mjs'
import { applyInputReplacement } from '../src/browser-assistant/effects.mjs'
import {
  INPUT_DRAFTS_STORAGE_KEY,
  INPUT_DRAFT_TTL_MS,
  computeInputDraftKey,
  installInputDraftGuard,
  isEligibleDraftElement,
  pruneDraftStore,
} from '../src/content-script/input-draft-guard.mjs'
import { createInputDraftService } from '../src/background/input-draft-service.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

const baseConfig = {
  modelName: 'chatgptweb/auto',
  chatgptWebEnabled: true,
  chatgptWebEnabledModels: ['auto'],
  chatgptWebAccountModels: [],
}

describe('WP-5 word/CJK-char diff engine', () => {
  it('computes word-level diff for English rewrites', () => {
    const res = computeSmartTextDiff(
      'This implementation is very slow today.',
      'This implementation is remarkably fast today.',
    )
    expect(res.isBlankDraft).toBe(false)
    expect(res.stats.hasChanges).toBe(true)
    expect(res.parts.some((p) => p.removed && p.value.includes('slow'))).toBe(true)
    expect(res.parts.some((p) => p.added && p.value.includes('fast'))).toBe(true)
    expect(
      res.parts.some((p) => !p.added && !p.removed && p.value.includes('implementation')),
    ).toBe(true)
  })

  it('refines CJK edits at character granularity instead of deleting the whole sentence', () => {
    const res = computeSmartTextDiff(
      '请帮我把这段技术说明改写得更清楚。',
      '请帮我把这段产品说明改写得更清晰。',
    )
    expect(res.isBlankDraft).toBe(false)
    const unchanged = res.parts
      .filter((p) => !p.added && !p.removed)
      .map((p) => p.value)
      .join('')
    expect(unchanged).toContain('请帮我把这段')
    expect(unchanged).toContain('说明改写得更清')
    expect(res.parts.some((p) => p.removed && p.value === '技术')).toBe(true)
    expect(res.parts.some((p) => p.added && p.value === '产品')).toBe(true)
  })

  it('marks blank original text as a draft with only added text', () => {
    const res = computeSmartTextDiff('', 'Drafted reply body.')
    expect(res.isBlankDraft).toBe(true)
    expect(res.parts).toEqual([{ value: 'Drafted reply body.', added: true, removed: false }])
    expect(res.stats.removedChars).toBe(0)
    expect(res.stats.addedChars).toBe('Drafted reply body.'.length)
  })
})

describe('WP-5 site-wide blank-input drafting and overwrite guard', () => {
  it('allows drafting into an empty focused input and safely inserts + undoes', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head><title>Issue #42</title></head><body><textarea id="reply"></textarea></body></html>`,
      { url: 'https://github.com/org/repo/issues/42' },
    )
    const { document: doc, window: win } = dom.window
    if (typeof win.InputEvent !== 'function') {
      win.InputEvent = win.Event
    }
    const textarea = doc.getElementById('reply')
    const input = captureInput(textarea, doc)
    expect(input).not.toBeNull()
    expect(input.text).toBe('')

    const rewritePreset = FUNCTION_PRESETS.find((p) => p.id === 'preset.rewrite')
    const run = prepareFunctionRun({
      fn: { ...rewritePreset, prompt: 'Draft a polite status update explaining the fix.' },
      context: { url: doc.location.href, title: doc.title, document: doc, input },
      config: baseConfig,
      language: 'English',
    })
    expect(run.material).toBe('')
    expect(run.prompt).toContain('empty input field')

    const undo = applyInputReplacement(input, 'Thanks for reporting — the fix is now merged.')
    expect(textarea.value).toBe('Thanks for reporting — the fix is now merged.')

    undo()
    expect(textarea.value).toBe('')
  })

  it('blocks insertion if the user typed into the empty box while waiting', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><textarea id="box"></textarea></body></html>`,
      {
        url: 'https://mail.example.com/compose',
      },
    )
    const { document: doc, window: win } = dom.window
    if (typeof win.InputEvent !== 'function') {
      win.InputEvent = win.Event
    }
    const textarea = doc.getElementById('box')
    const input = captureInput(textarea, doc)
    textarea.value = 'User started typing manually'
    expect(() => applyInputReplacement(input, 'AI draft')).toThrow(/input changed/i)
  })
})

describe('WP-5 input draft loss protection', () => {
  it('excludes password, search, payment, and extension-owned inputs', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <input id="pw" type="password" />
      <input id="q" type="search" />
      <input id="cc" type="text" autocomplete="cc-number" />
      <input id="otp" name="otp_code" type="text" />
      <div data-chatgptbox-shadow-host><textarea id="own"></textarea></div>
      <textarea id="comment"></textarea>
    </body></html>`)
    const doc = dom.window.document
    expect(isEligibleDraftElement(doc.getElementById('pw'))).toBe(false)
    expect(isEligibleDraftElement(doc.getElementById('q'))).toBe(false)
    expect(isEligibleDraftElement(doc.getElementById('cc'))).toBe(false)
    expect(isEligibleDraftElement(doc.getElementById('otp'))).toBe(false)
    expect(isEligibleDraftElement(doc.getElementById('own'))).toBe(false)
    expect(isEligibleDraftElement(doc.getElementById('comment'))).toBe(true)
  })

  it('prunes drafts older than 7 days and enforces 30-entry cap', () => {
    const now = 1_700_000_000_000
    const raw = {
      expired: { text: 'a'.repeat(40), updatedAt: now - INPUT_DRAFT_TTL_MS - 1000 },
      tooShort: { text: 'short', updatedAt: now },
    }
    for (let i = 0; i < 35; i++) {
      raw[`k-${i}`] = { text: 'b'.repeat(40), updatedAt: now - i * 1000 }
    }
    const pruned = pruneDraftStore(raw, now)
    expect(pruned.expired).toBeUndefined()
    expect(pruned.tooShort).toBeUndefined()
    expect(Object.keys(pruned)).toHaveLength(30)
    expect(pruned['k-0']).toBeDefined()
    expect(pruned['k-34']).toBeUndefined()
  })

  it('saves long drafts to extension storage and restores them on focusing an empty matching input', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><textarea id="post-body"></textarea></body></html>`,
      { url: 'https://forum.example.com/new-topic' },
    )
    const { document: doc, window: win } = dom.window
    const mem = {}
    const mockBrowser = {
      storage: {
        local: {
          get: vi.fn(async (defaults) => ({ ...defaults, ...mem })),
          set: vi.fn(async (patch) => {
            Object.assign(mem, patch)
          }),
        },
      },
    }

    const guard = installInputDraftGuard({
      doc,
      win,
      browser: mockBrowser,
      readConfig: async () => ({ inputDraftGuardEnabled: true, mutedSites: [] }),
      debounceMs: 10,
    })

    const textarea = doc.getElementById('post-body')
    const longDraft =
      '这是一段超过三十个字符的长草稿，用来验证刷新页面后的草稿自动恢复功能是否可靠。'
    textarea.value = longDraft
    await guard.saveDraftFor(textarea)

    const key = computeInputDraftKey(textarea, win.location.href)
    expect(mem[INPUT_DRAFTS_STORAGE_KEY]?.[key]?.text).toBe(longDraft)

    // Simulate reload: textarea is empty again and user focuses it
    textarea.value = ''
    textarea.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 20))

    const host = doc.querySelector('[data-chatgptbox-draft-pill]')
    expect(host).not.toBeNull()
    const restoreBtn = host.shadowRoot.querySelector('.cb-draft-btn.is-primary')
    expect(restoreBtn).not.toBeNull()
    restoreBtn.click()
    expect(textarea.value).toBe(longDraft)
    expect(doc.querySelector('[data-chatgptbox-draft-pill]')).toBeNull()

    guard.dispose()
  })

  it('serializes concurrent draft saves from two tabs through the background draft service without losing either draft', async () => {
    const sharedMem = {}
    const delayedStorage = {
      get: vi.fn(async (defaults) => {
        await new Promise((r) => setTimeout(r, 15))
        return { ...defaults, ...structuredClone(sharedMem) }
      }),
      set: vi.fn(async (patch) => {
        await new Promise((r) => setTimeout(r, 15))
        Object.assign(sharedMem, structuredClone(patch))
      }),
    }
    const bgService = createInputDraftService({ storage: delayedStorage })
    const makeTabBrowser = () => ({
      storage: { local: delayedStorage },
      runtime: {
        sendMessage: vi.fn(async (msg) => {
          if (msg.type === RuntimeMessage.InputDraftSave) return bgService.saveDraft(msg.data)
          if (msg.type === RuntimeMessage.InputDraftClear) return bgService.clearDraft(msg.data)
          return { ok: false }
        }),
      },
    })

    const domA = new JSDOM(`<html><body><textarea id="a"></textarea></body></html>`, {
      url: 'https://site-a.example/form',
    })
    const domB = new JSDOM(`<html><body><textarea id="b"></textarea></body></html>`, {
      url: 'https://site-b.example/form',
    })
    const guardA = installInputDraftGuard({
      doc: domA.window.document,
      win: domA.window,
      browser: makeTabBrowser(),
      readConfig: async () => ({ inputDraftGuardEnabled: true, mutedSites: [] }),
    })
    const guardB = installInputDraftGuard({
      doc: domB.window.document,
      win: domB.window,
      browser: makeTabBrowser(),
      readConfig: async () => ({ inputDraftGuardEnabled: true, mutedSites: [] }),
    })

    const taA = domA.window.document.getElementById('a')
    const taB = domB.window.document.getElementById('b')
    taA.value = 'Draft from tab A with plenty of characters to exceed minimum length.'
    taB.value = 'Draft from tab B with plenty of characters to exceed minimum length.'

    await Promise.all([guardA.saveDraftFor(taA), guardB.saveDraftFor(taB)])

    const keyA = computeInputDraftKey(taA, domA.window.location.href)
    const keyB = computeInputDraftKey(taB, domB.window.location.href)
    expect(sharedMem[INPUT_DRAFTS_STORAGE_KEY]?.[keyA]?.text).toBe(taA.value)
    expect(sharedMem[INPUT_DRAFTS_STORAGE_KEY]?.[keyB]?.text).toBe(taB.value)

    guardA.dispose()
    guardB.dispose()
    domA.window.close()
    domB.window.close()
  })

  it('attaches zero capture-phase listeners when default-off and toggles dynamically on storage changes', async () => {
    const dom = new JSDOM(`<!doctype html><html><body><textarea id="note"></textarea></body></html>`, {
      url: 'https://notes.example.com/edit',
    })
    const { document: doc, window: win } = dom.window
    const docAddSpy = vi.spyOn(doc, 'addEventListener')
    const docRemoveSpy = vi.spyOn(doc, 'removeEventListener')
    const winAddSpy = vi.spyOn(win, 'addEventListener')
    const winRemoveSpy = vi.spyOn(win, 'removeEventListener')

    let enabled = false
    const storageListeners = new Set()
    const mockBrowser = {
      storage: {
        local: {
          get: vi.fn(async (defaults) => ({ ...defaults })),
          set: vi.fn(async () => {}),
        },
        onChanged: {
          addListener: vi.fn((fn) => storageListeners.add(fn)),
          removeListener: vi.fn((fn) => storageListeners.delete(fn)),
        },
      },
    }

    const guard = installInputDraftGuard({
      doc,
      win,
      browser: mockBrowser,
      readConfig: async () => ({ inputDraftGuardEnabled: enabled, mutedSites: [] }),
    })
    await guard.ready

    expect(guard.isAttached()).toBe(false)
    expect(docAddSpy).not.toHaveBeenCalled()
    expect(winAddSpy).not.toHaveBeenCalled()

    // Opt in -> attaches all 7 capture-phase listeners
    enabled = true
    for (const fn of storageListeners) {
      fn({ inputDraftGuardEnabled: { oldValue: false, newValue: true } }, 'local')
    }
    await vi.waitFor(() => expect(guard.isAttached()).toBe(true))
    expect(docAddSpy).toHaveBeenCalledTimes(6)
    expect(winAddSpy).toHaveBeenCalledTimes(1)

    // Disable -> detaches all 7 capture-phase listeners
    enabled = false
    for (const fn of storageListeners) {
      fn({ inputDraftGuardEnabled: { oldValue: true, newValue: false } }, 'local')
    }
    await vi.waitFor(() => expect(guard.isAttached()).toBe(false))
    expect(docRemoveSpy).toHaveBeenCalledTimes(6)
    expect(winRemoveSpy).toHaveBeenCalledTimes(1)

    guard.dispose()
    expect(storageListeners.size).toBe(0)
    dom.window.close()
  })

  it('produces valid file:// draft keys instead of "null/..." for local file pages', () => {
    const dom = new JSDOM(`<!doctype html><html><body><textarea id="draft"></textarea></body></html>`, {
      url: 'file:///tmp/notes/report.html',
    })
    const ta = dom.window.document.getElementById('draft')
    const key = computeInputDraftKey(ta, 'file:///tmp/notes/report.html?edit=1#sec')
    expect(key).toBe('file:///tmp/notes/report.html::textarea::draft')
    dom.window.close()
  })
})
