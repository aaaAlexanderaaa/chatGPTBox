import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import {
  computeViewportSafePosition,
  createShadowOverlay,
  findActiveModalDialog,
  isImeComposing,
  isSiteMuted,
} from '../src/content-script/shadow-host.mjs'
import {
  mountCommandBarShell,
  mountSelectionMicroCapsule,
  pickMicroCapsuleActions,
} from '../src/content-script/shell-overlays.mjs'
import { installContentScriptShell } from '../src/content-script/shell.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()()
  vi.restoreAllMocks()
})

describe('WP-2 Shadow DOM host, positioning, mute, and keyboard/IME fence', () => {
  it('flips viewport-safe position below when anchor is near top edge and clamps inside viewport', () => {
    const win = { innerWidth: 800, innerHeight: 600 }
    const nearTop = computeViewportSafePosition(
      { left: 10, right: 60, top: 8, bottom: 26, width: 50, height: 18 },
      { width: 220, height: 38 },
      win,
      { preferAbove: true, gap: 8, margin: 12 },
    )
    expect(nearTop.placement).toBe('below')
    expect(nearTop.left).toBeGreaterThanOrEqual(12)
    expect(nearTop.top).toBeGreaterThanOrEqual(34)

    const mid = computeViewportSafePosition(
      { left: 350, right: 450, top: 300, bottom: 320, width: 100, height: 20 },
      { width: 200, height: 36 },
      win,
    )
    expect(mid.placement).toBe('above')
    expect(mid.top).toBeLessThan(300)
  })

  it('detects muted sites and filters micro-capsule actions by context type', () => {
    expect(isSiteMuted({ mutedSites: ['figma.com'] }, 'www.figma.com')).toBe(false)
    expect(isSiteMuted({ mutedSites: ['figma.com'] }, 'figma.com')).toBe(true)
    expect(
      isSiteMuted({ sitePreferences: { 'docs.google.com': { muted: true } } }, 'docs.google.com'),
    ).toBe(true)

    expect(pickMicroCapsuleActions({ hasInput: true, lang: 'zh' }).map((a) => a.id)).toEqual([
      'preset.rewrite',
      '__ask__',
    ])
    expect(
      pickMicroCapsuleActions({ selection: 'const x = (a) => { return a + 1; }', lang: 'zh' }).map(
        (a) => a.id,
      ),
    ).toEqual(['builtin.code', 'builtin.translate', '__ask__'])
  })

  it('blocks keydown/keyup/keypress from bubbling to host hotkeys and ignores IME composing Enter/Esc', () => {
    const dom = new JSDOM('<html><body><button id="orig">Origin</button></body></html>', {
      url: 'https://youtube.com/watch?v=123',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    const hostKeySpy = vi.fn()
    dom.window.document.addEventListener('keydown', hostKeySpy)
    dom.window.document.addEventListener('keyup', hostKeySpy)

    const onSubmit = vi.fn()
    const onClose = vi.fn()
    const bar = mountCommandBarShell({
      doc: dom.window.document,
      win: dom.window,
      context: { selection: 'hello', url: 'https://youtube.com/watch?v=123' },
      functions: [{ id: 'builtin.explain', name: '解释选文', scope: 'selection', output: 'chat' }],
      onSubmit,
      onClose,
    })
    cleanups.push(() => bar.destroy({ restoreFocus: false }))

    const textarea = bar.shadow.querySelector('textarea')
    textarea.value = 'test query'

    // Typing ' ' or '/' must NOT bubble to YouTube host document listener.
    textarea.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    textarea.dispatchEvent(new dom.window.KeyboardEvent('keyup', { key: ' ', bubbles: true }))
    expect(hostKeySpy).not.toHaveBeenCalled()

    // Composing Enter & Escape must be ignored.
    const composingEnter = new dom.window.KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      isComposing: true,
    })
    expect(isImeComposing(composingEnter)).toBe(true)
    textarea.dispatchEvent(composingEnter)
    expect(onSubmit).not.toHaveBeenCalled()

    const composingEsc = new dom.window.KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      isComposing: true,
    })
    textarea.dispatchEvent(composingEsc)
    expect(onClose).not.toHaveBeenCalled()

    // Real Enter submits cleanly.
    textarea.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0].query).toBe('test query')
  })

  it('mounts micro-capsule inside open Shadow DOM and wires mute + action callbacks', () => {
    const dom = new JSDOM('<html><body><p>text</p></body></html>', {
      url: 'https://example.com',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    const onAction = vi.fn()
    const onMuteSite = vi.fn()
    const capsule = mountSelectionMicroCapsule({
      doc: dom.window.document,
      win: dom.window,
      selection: 'Ordinary paragraph text',
      onAction,
      onMuteSite,
    })
    cleanups.push(() => capsule.destroy())

    expect(capsule.host.shadowRoot).toBeTruthy()
    const explainBtn = capsule.shadow.querySelector('[data-action-id="builtin.explain"]')
    expect(explainBtn).toBeTruthy()
    explainBtn.click()
    expect(onAction).toHaveBeenCalledWith('builtin.explain')
  })

  it('preserves Tab/Shift+Tab focus navigation in Command Bar and uses Alt+S for scope cycling', () => {
    const dom = new JSDOM('<html><body><p>text</p></body></html>', {
      url: 'https://example.com',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())

    const bar = mountCommandBarShell({
      doc: dom.window.document,
      win: dom.window,
      context: { selection: 'highlighted snippet', url: 'https://example.com' },
      lang: 'en',
      functions: [],
    })
    cleanups.push(() => bar.destroy({ restoreFocus: false }))

    const scopeBtn = bar.shadow.querySelector('.cb-chip.is-active')
    const textarea = bar.shadow.querySelector('textarea')
    expect(scopeBtn.textContent).toContain('Selection')

    const tabEvt = new dom.window.KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    textarea.dispatchEvent(tabEvt)
    expect(tabEvt.defaultPrevented).toBe(false)
    expect(scopeBtn.textContent).toContain('Selection')

    const shiftTabEvt = new dom.window.KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    textarea.dispatchEvent(shiftTabEvt)
    expect(shiftTabEvt.defaultPrevented).toBe(false)
    expect(scopeBtn.textContent).toContain('Selection')

    const altSEvt = new dom.window.KeyboardEvent('keydown', {
      key: 's',
      code: 'KeyS',
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    textarea.dispatchEvent(altSEvt)
    expect(altSEvt.defaultPrevented).toBe(true)
    expect(scopeBtn.textContent).toContain('Page text')
  })

  it('preserves live page selection when Command Bar is opened via shortcut or popup without selectionText', async () => {
    const dom = new JSDOM('<html><body><p id="p">Important highlighted passage</p></body></html>', {
      url: 'https://example.com/article',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())
    const { document: doc, window: win } = dom.window

    const range = doc.createRange()
    range.selectNodeContents(doc.getElementById('p'))
    win.getSelection().removeAllRanges()
    win.getSelection().addRange(range)

    let messageListener = null
    const mockBrowser = {
      storage: {
        local: { get: vi.fn(async (d) => ({ ...d })) },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: {
        onMessage: {
          addListener: vi.fn((fn) => {
            messageListener = fn
          }),
          removeListener: vi.fn(),
        },
        sendMessage: vi.fn(async () => ({})),
      },
    }
    const shell = installContentScriptShell({ doc, win, browser: mockBrowser, hostGlobal: {} })
    cleanups.push(() => shell.dispose())

    // Simulate Alt+K shortcut (passes selectionText: '')
    await messageListener({
      type: RuntimeMessage.CreateChat,
      data: { itemId: 'openCommandBar', selectionText: '' },
    })
    const host1 = doc.querySelector('[data-chatgptbox-command-bar]')
    expect(host1.shadowRoot.querySelector('.cb-chip.is-active').textContent).toMatch(
      /Selection|选文/,
    )

    // Simulate Popup button (omits selectionText)
    await messageListener({
      type: RuntimeMessage.CreateChat,
      data: { itemId: 'openCommandBar' },
    })
    const host2 = doc.querySelector('[data-chatgptbox-command-bar]')
    expect(host2.shadowRoot.querySelector('.cb-chip.is-active').textContent).toMatch(
      /Selection|选文/,
    )
  })

  it('mounts inside active modal <dialog open> and promotes via popover="manual" + showPopover() when supported', () => {
    const dom = new JSDOM('<html><body><dialog id="m" open><p>Modal</p></dialog></body></html>', {
      url: 'https://example.com',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())
    const doc = dom.window.document
    const dialog = doc.getElementById('m')
    expect(findActiveModalDialog(doc)).toBe(dialog)

    const showSpy = vi.fn()
    const hideSpy = vi.fn()
    dom.window.HTMLElement.prototype.showPopover = showSpy
    dom.window.HTMLElement.prototype.hidePopover = hideSpy

    const overlay = createShadowOverlay({ doc, theme: 'auto', zIndex: 2147483645 })
    cleanups.push(() => overlay.destroy())

    expect(overlay.host.parentElement).toBe(dialog)
    expect(overlay.topLayer).toBe(true)
    expect(overlay.host.getAttribute('popover')).toBe('manual')
    expect(showSpy).toHaveBeenCalledTimes(1)
    expect(overlay.host.style.margin).toBe('0px')
    expect(overlay.host.style.background).toBe('transparent')

    overlay.destroy()
    expect(hideSpy).toHaveBeenCalledTimes(1)
    expect(overlay.host.isConnected).toBe(false)
  })

  it('falls back cleanly to high z-index and strips popover attribute when showPopover() throws', () => {
    const dom = new JSDOM('<html><body><p>Plain page</p></body></html>', {
      url: 'https://example.com',
      pretendToBeVisual: true,
    })
    cleanups.push(() => dom.window.close())
    const doc = dom.window.document

    dom.window.HTMLElement.prototype.showPopover = vi.fn(() => {
      throw new Error('InvalidStateError')
    })

    const overlay = createShadowOverlay({ doc, theme: 'light', zIndex: 2147483644 })
    cleanups.push(() => overlay.destroy())

    expect(overlay.host.parentElement).toBe(doc.body)
    expect(overlay.topLayer).toBe(false)
    expect(overlay.host.hasAttribute('popover')).toBe(false)
    expect(overlay.host.style.zIndex).toBe('2147483644')
  })
})
