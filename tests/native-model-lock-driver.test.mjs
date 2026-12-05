// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { installNativeModelLock } from '../src/native-chatgpt/model-lock-controller.mjs'

function createChatgptFixture({
  url = 'https://chatgpt.com/',
  initialModel = 'ChatGPT 6.2',
  initialEffort = 'Medium',
  includeLegacySubmenu = true,
  includeTargetModel = true,
  hasTurns = false,
  draftText = '',
  ambiguousEffortPill = false,
} = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <header>
        <a href="/" data-testid="create-new-chat-button">New chat</a>
        <button type="button" aria-haspopup="menu" aria-expanded="false"
          style="view-transition-name: var(--vt-thread-model-switcher)"
          aria-label="Model selector, current model is ${initialModel}">${initialModel}</button>
      </header>
      <main>
        ${
          hasTurns
            ? '<article data-testid="conversation-turn-1" data-message-author-role="user">Hi</article>'
            : ''
        }
        <form>
          <div data-composer-body>
            <div data-composer-input>
              <div class="ProseMirror" data-composer-markdown role="textbox" aria-multiline="true" contenteditable="true">${draftText}</div>
            </div>
          </div>
          <div class="composer-footer">
            <button type="button" class="__composer-pill" aria-haspopup="menu" aria-expanded="false">
              <span>${ambiguousEffortPill ? 'Thinking' : initialEffort}</span>
            </button>
          </div>
        </form>
      </main>
    </body></html>`,
    { url, pretendToBeVisual: true },
  )

  const doc = dom.window.document
  const modelTrigger = doc.querySelector('header button[aria-haspopup="menu"]')
  const effortTrigger = doc.querySelector('button.__composer-pill')

  let currentModel = initialModel
  let currentEffort = initialEffort
  let modelMenuOpens = 0
  let effortMenuOpens = 0
  let openMenu = null
  let openSubmenu = null

  const closeMenus = () => {
    openSubmenu?.remove()
    openSubmenu = null
    openMenu?.remove()
    openMenu = null
    modelTrigger.setAttribute('aria-expanded', 'false')
    effortTrigger.setAttribute('aria-expanded', 'false')
  }

  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenus()
  })

  modelTrigger.addEventListener('click', () => {
    if (openMenu && modelTrigger.getAttribute('aria-expanded') === 'true') {
      closeMenus()
      return
    }
    closeMenus()
    modelMenuOpens += 1
    modelTrigger.setAttribute('aria-expanded', 'true')
    const menu = doc.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('data-testid', 'model-switcher-dropdown')

    const item62 = doc.createElement('div')
    item62.setAttribute('role', 'menuitemradio')
    item62.setAttribute('data-testid', 'model-switcher-gpt-6-2')
    item62.setAttribute('aria-checked', String(currentModel === 'ChatGPT 6.2'))
    item62.textContent = 'GPT-6.2'
    item62.addEventListener('click', () => {
      currentModel = 'ChatGPT 6.2'
      modelTrigger.setAttribute('aria-label', `Model selector, current model is ${currentModel}`)
      modelTrigger.textContent = currentModel
      closeMenus()
    })
    menu.append(item62)

    const makeGpt6Item = () => {
      const item6 = doc.createElement('div')
      item6.setAttribute('role', 'menuitemradio')
      item6.setAttribute('data-testid', 'model-switcher-gpt-6-thinking')
      item6.setAttribute('aria-checked', String(currentModel === 'GPT-6 Thinking'))
      item6.textContent = 'GPT-6 Thinking'
      item6.addEventListener('click', () => {
        currentModel = 'GPT-6 Thinking'
        modelTrigger.setAttribute('aria-label', `Model selector, current model is ${currentModel}`)
        modelTrigger.textContent = currentModel
        closeMenus()
      })
      return item6
    }

    if (includeTargetModel && !includeLegacySubmenu) {
      menu.append(makeGpt6Item())
    } else if (includeLegacySubmenu) {
      const legacyTrigger = doc.createElement('div')
      legacyTrigger.setAttribute('role', 'menuitem')
      legacyTrigger.setAttribute('aria-haspopup', 'menu')
      legacyTrigger.textContent = 'Legacy models'
      legacyTrigger.addEventListener('click', () => {
        openSubmenu?.remove()
        const sub = doc.createElement('div')
        sub.setAttribute('role', 'menu')
        if (includeTargetModel) sub.append(makeGpt6Item())
        doc.body.append(sub)
        openSubmenu = sub
      })
      menu.append(legacyTrigger)
    }

    doc.body.append(menu)
    openMenu = menu
  })

  effortTrigger.addEventListener('click', () => {
    if (openMenu && effortTrigger.getAttribute('aria-expanded') === 'true') {
      closeMenus()
      return
    }
    closeMenus()
    effortMenuOpens += 1
    effortTrigger.setAttribute('aria-expanded', 'true')
    const menu = doc.createElement('div')
    menu.setAttribute('role', 'menu')
    const options = [
      { value: 'min', label: 'Light' },
      { value: 'standard', label: 'Medium' },
      { value: 'extended', label: 'Extended' },
      { value: 'max', label: 'Extra High' },
    ]
    for (const opt of options) {
      const item = doc.createElement('div')
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('data-value', opt.value)
      item.setAttribute('aria-checked', String(currentEffort === opt.label))
      item.textContent = opt.label
      item.addEventListener('click', () => {
        currentEffort = opt.label
        effortTrigger.querySelector('span').textContent = ambiguousEffortPill
          ? 'Thinking'
          : opt.label
        closeMenus()
      })
      menu.append(item)
    }
    doc.body.append(menu)
    openMenu = menu
  })

  return {
    dom,
    doc,
    modelTrigger,
    effortTrigger,
    getState: () => ({ currentModel, currentEffort, modelMenuOpens, effortMenuOpens }),
  }
}

const cleanups = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()()
})

describe('native ChatGPT model-lock driver & controller', () => {
  it('switches a new chat from ChatGPT 6.2 Medium to GPT-6 Thinking Extra High via legacy submenu', async () => {
    const fixture = createChatgptFixture({
      initialModel: 'ChatGPT 6.2',
      initialEffort: 'Medium',
      includeLegacySubmenu: true,
    })
    cleanups.push(() => fixture.dom.window.close())

    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'follow',
        modelName: 'chatgptweb/gpt-6-thinking',
        chatgptWebThinkingEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    await vi.waitFor(() => {
      expect(fixture.getState().currentModel).toBe('GPT-6 Thinking')
      expect(fixture.getState().currentEffort).toBe('Extra High')
      const pill = fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]')
      expect(pill).not.toBeNull()
      expect(pill.dataset.status).toBe('locked')
    })

    const pill = fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]')
    expect(pill.textContent).toContain('GPT-6 Thinking')
    expect(fixture.doc.querySelectorAll('[role="menu"]').length).toBe(0)
  })

  it('does not open menus when page already matches locked model and effort', async () => {
    const fixture = createChatgptFixture({
      initialModel: 'GPT-6 Thinking',
      initialEffort: 'Extra High',
    })
    cleanups.push(() => fixture.dom.window.close())

    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'follow',
        modelName: 'chatgptweb/gpt-6-thinking',
        chatgptWebThinkingEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    await new Promise((r) => setTimeout(r, 40))
    expect(fixture.getState().modelMenuOpens).toBe(0)
    expect(fixture.getState().effortMenuOpens).toBe(0)
    expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
      'locked',
    )
  })

  it('verifies ambiguous Thinking pill once and does not re-open menu on later DOM mutations', async () => {
    const fixture = createChatgptFixture({
      initialModel: 'GPT-6 Thinking',
      initialEffort: 'Medium',
      ambiguousEffortPill: true,
    })
    cleanups.push(() => fixture.dom.window.close())

    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'max',
      },
    })
    cleanups.push(() => controller.dispose())

    await vi.waitFor(() => {
      expect(fixture.getState().currentEffort).toBe('Extra High')
    })
    const opensAfterLock = fixture.getState().effortMenuOpens
    expect(opensAfterLock).toBe(1)

    // Trigger unrelated DOM mutations; controller must not reopen the effort dropdown.
    const noise = fixture.doc.createElement('div')
    fixture.doc.body.append(noise)
    await new Promise((r) => setTimeout(r, 80))
    expect(fixture.getState().effortMenuOpens).toBe(1)
  })

  it('never alters existing /c/ conversations or threads with turns', async () => {
    const fixture = createChatgptFixture({
      url: 'https://chatgpt.com/c/existing-thread-123',
      initialModel: 'ChatGPT 6.2',
      initialEffort: 'Medium',
      hasTurns: true,
    })
    cleanups.push(() => fixture.dom.window.close())

    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'follow',
        modelName: 'chatgptweb/gpt-6-thinking',
        chatgptWebThinkingEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    await new Promise((r) => setTimeout(r, 50))
    expect(fixture.getState().currentModel).toBe('ChatGPT 6.2')
    expect(fixture.getState().modelMenuOpens).toBe(0)
    expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
      'idle-existing',
    )
  })

  it('uses guarded 1-shot ?model= navigation when model is absent from menu on blank new chat, never when draft exists', async () => {
    const blankFixture = createChatgptFixture({
      initialModel: 'ChatGPT 6.2',
      includeTargetModel: false,
      draftText: '',
    })
    cleanups.push(() => blankFixture.dom.window.close())
    const navigateBlank = vi.fn()

    const c1 = installNativeModelLock({
      doc: blankFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
      },
      navigate: navigateBlank,
      now: () => 50000,
    })
    cleanups.push(() => c1.dispose())

    await vi.waitFor(() => {
      expect(navigateBlank).toHaveBeenCalledWith('https://chatgpt.com/?model=gpt-6-thinking')
    })

    // With an existing draft in the composer, must NEVER navigate away and lose user text.
    const draftFixture = createChatgptFixture({
      initialModel: 'ChatGPT 6.2',
      includeTargetModel: false,
      draftText: 'Do not lose my draft',
    })
    cleanups.push(() => draftFixture.dom.window.close())
    const navigateDraft = vi.fn()

    const c2 = installNativeModelLock({
      doc: draftFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
      },
      navigate: navigateDraft,
    })
    cleanups.push(() => c2.dispose())

    await new Promise((r) => setTimeout(r, 80))
    expect(navigateDraft).not.toHaveBeenCalled()
  })

  it('pauses on trusted manual picker interaction and allows 1-click re-lock', async () => {
    const fixture = createChatgptFixture({
      initialModel: 'GPT-6 Thinking',
      initialEffort: 'Extra High',
    })
    cleanups.push(() => fixture.dom.window.close())

    const bindings = vi.spyOn(fixture.doc, 'addEventListener')
    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'follow',
        modelName: 'chatgptweb/gpt-6-thinking',
        chatgptWebThinkingEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    await new Promise((r) => setTimeout(r, 30))
    const pointerCalls = bindings.mock.calls.filter(([type]) => type === 'pointerdown')
    expect(pointerCalls.length).toBeGreaterThan(0)

    // Simulate trusted user click on native model switcher.
    for (const [, handler] of pointerCalls) {
      handler({ isTrusted: true, target: fixture.modelTrigger })
    }
    const trigger = fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]')
    const relock = fixture.doc.querySelector('[data-chatgptbox-model-lock-relock]')
    expect(trigger.dataset.status).toBe('manual-override')
    expect(relock.hidden).toBe(false)

    // Clicking Re-lock restores locked state.
    relock.click()
    await vi.waitFor(() => {
      expect(trigger.dataset.status).toBe('locked')
      expect(relock.hidden).toBe(true)
    })
  })
})
