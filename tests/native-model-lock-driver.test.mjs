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
      <nav>
        <button type="button">New chat</button>
      </nav>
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

  it('fails closed without navigating to ?model= when target model is absent from the native menu', async () => {
    const blankFixture = createChatgptFixture({
      initialModel: 'ChatGPT 6.2',
      includeTargetModel: false,
      draftText: '',
    })
    cleanups.push(() => blankFixture.dom.window.close())

    const c1 = installNativeModelLock({
      doc: blankFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
      },
    })
    cleanups.push(() => c1.dispose())

    await vi.waitFor(() => {
      expect(blankFixture.getState().modelMenuOpens).toBeGreaterThanOrEqual(1)
    })
    expect(blankFixture.doc.location.href).toBe('https://chatgpt.com/')
    expect(
      blankFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
    ).not.toBe('locked')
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

function createUnified2026Fixture({
  url = 'https://chatgpt.com/',
  initialFamily = 'Latest',
  initialStop = 1,
  withPointerDots = false,
  sameModelSnapBack = false,
  staleTriggerAttrWhileOpen = false,
  permanentSnapBack = false,
} = {}) {
  const familySpecs = {
    Latest: {
      prefix: '',
      stops: [
        { label: 'Instant', effort: 'none' },
        { label: 'Medium', effort: 'medium' },
        { label: 'High', effort: 'high' },
        { label: 'Extra High', effort: 'max' },
        { label: 'Pro', effort: 'medium', headerLabel: '6Pro' },
      ],
    },
    'GPT-6.2': {
      prefix: '6.2',
      stops: [
        { label: 'Instant', effort: 'none' },
        { label: 'Medium', effort: 'medium' },
        { label: 'High', effort: 'high' },
        { label: 'Extra High', effort: 'max' },
      ],
    },
    'GPT-6': {
      prefix: '6',
      stops: [
        { label: 'Instant', effort: 'none' },
        { label: 'Medium', effort: 'medium' },
        { label: 'High', effort: 'high' },
        { label: 'Extra High', effort: 'max' },
        { label: 'Pro', effort: 'medium', headerLabel: '6Pro' },
      ],
    },
    'GPT-5.6': {
      prefix: '5.6',
      subtitle: 'Leaving on December 23',
      stops: [
        { label: 'Instant', effort: 'none' },
        { label: 'Medium', effort: 'medium' },
        { label: 'High', effort: 'high' },
        { label: 'Extra High', effort: 'max' },
        { label: 'Pro', effort: 'medium', headerLabel: '5.6Pro' },
      ],
    },
  }

  const dom = new JSDOM(
    `<!doctype html><html><body>
      <div role="menu" id="--native-popover-empty-decoy"></div>
      <div popover="auto" id="closed-sidebar-popover">
        <div role="menu" id="--native-popover-sidebar-decoy">
          <div role="menuitem">Organize sidebar</div>
          <div role="menuitemradio">By project</div>
          <div role="menuitemradio">In one list</div>
        </div>
      </div>
      <nav>
        <button type="button">New chat</button>
      </nav>
      <main>
        <form>
          <div data-composer-body>
            <div data-composer-input>
              <div class="ProseMirror" data-composer-markdown role="textbox" aria-multiline="true" contenteditable="true"></div>
            </div>
          </div>
          <div class="composer-footer">
            <button type="button" id="unified-trigger" aria-label="Select ChatGPT model"
              aria-haspopup="menu" aria-expanded="false" data-state="closed"
              data-composer-navigation-target="reasoning" data-selected-reasoning-effort="medium">
              <span>Medium</span>
            </button>
          </div>
        </form>
      </main>
    </body></html>`,
    { url, pretendToBeVisual: true },
  )

  const doc = dom.window.document
  const trigger = doc.getElementById('unified-trigger')
  let family = initialFamily
  let stopIndex = initialStop
  let committedStopIndex = initialStop
  let menuOpenedAtStop = initialStop
  let menuEl = null
  let view = 'simple'
  let menuOpens = 0
  let advancedOpens = 0

  const currentSpec = () => familySpecs[family]
  const currentStop = () => currentSpec().stops[Math.min(stopIndex, currentSpec().stops.length - 1)]

  const syncTrigger = () => {
    const spec = currentSpec()
    const stop = currentStop()
    if (!menuEl || !staleTriggerAttrWhileOpen) {
      trigger.setAttribute('data-selected-reasoning-effort', stop.effort)
    }
    if (menuEl) {
      trigger.textContent = 'Thinking effort'
    } else {
      trigger.textContent = spec.prefix ? `${spec.prefix} ${stop.label}` : stop.label
    }
  }

  const renderMenu = () => {
    if (!menuEl) return
    const spec = currentSpec()
    const stop = currentStop()
    const total = spec.stops.length
    const headerLabel =
      stop.headerLabel || (spec.prefix ? `${spec.prefix}${stop.label}` : stop.label)
    menuEl.innerHTML = ''
    const group = doc.createElement('div')
    group.setAttribute('role', 'group')
    group.setAttribute('data-model-picker-view', view)

    const simplePane = doc.createElement('div')
    simplePane.setAttribute('aria-hidden', String(view !== 'simple'))
    const toggle = doc.createElement('div')
    toggle.setAttribute('role', 'menuitem')
    toggle.setAttribute('aria-label', 'Select model')
    toggle.setAttribute('data-model-picker-view-toggle', 'true')
    toggle.textContent = headerLabel
    toggle.addEventListener('click', () => {
      view = 'advanced'
      advancedOpens += 1
      renderMenu()
    })

    const status = doc.createElement('span')
    status.setAttribute('role', 'status')
    status.textContent = `${stop.label}, ${stopIndex + 1} of ${total}.`

    const sliderRow = doc.createElement('div')
    sliderRow.setAttribute('role', 'menuitem')
    sliderRow.setAttribute('aria-label', 'Power')
    sliderRow.setAttribute('data-reasoning-slider', 'true')
    sliderRow.setAttribute('tabindex', '-1')
    sliderRow.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' && stopIndex < total - 1) {
        stopIndex += 1
        // Mirror ChatGPT's 2026 `aF` row handler: commits when dispatched directly on sliderRow
        // (`event.target === event.currentTarget`), while inner `[role="slider"]` stays deferred.
        if (event.target === sliderRow) committedStopIndex = stopIndex
        syncTrigger()
        renderMenu()
      } else if (event.key === 'ArrowLeft' && stopIndex > 0) {
        stopIndex -= 1
        if (event.target === sliderRow) committedStopIndex = stopIndex
        syncTrigger()
        renderMenu()
      } else if (event.key === 'Enter') {
        closeMenu()
      }
    })

    const sliderWrap = doc.createElement('div')
    sliderWrap.setAttribute('data-model-picker-power-slider', '')
    const track = doc.createElement('span')
    const slider = doc.createElement('span')
    slider.setAttribute('role', 'slider')
    slider.setAttribute('aria-valuemin', '0')
    slider.setAttribute('aria-valuemax', String(total - 1))
    slider.setAttribute('aria-valuenow', String(stopIndex))
    track.append(slider)
    if (withPointerDots) {
      if (typeof dom.window.PointerEvent !== 'function') {
        dom.window.PointerEvent = class PointerEvent extends dom.window.MouseEvent {
          constructor(type, props = {}) {
            super(type, props)
            this.pointerType = props.pointerType || 'mouse'
            this.isPrimary = Boolean(props.isPrimary)
          }
        }
      }
      for (let i = 0; i < total; i += 1) {
        const dot = doc.createElement('span')
        dot.setAttribute('data-selected', String(i === stopIndex))
        const left = 100 + i * 40
        dot.getBoundingClientRect = () => ({
          left,
          top: 200,
          width: 12,
          height: 12,
          right: left + 12,
          bottom: 212,
          x: left,
          y: 200,
        })
        track.append(dot)
      }
      track.addEventListener('pointerdown', (event) => {
        // Simulate real Chromium behavior where synthetic PointerEvents lack pointer capture:
        // pointerdown previews stopIndex, but without capture it does NOT update committedStopIndex.
        const idx = Math.round((event.clientX - 106) / 40)
        if (idx >= 0 && idx < total) {
          stopIndex = idx
          syncTrigger()
          renderMenu()
        }
      })
      slider.addEventListener('keydown', (event) => {
        // Mirror real deferred-preview short-circuit when keys hit inner `[role="slider"]` instead of `sliderRow`:
        // it previews stopIndex but does not update committedStopIndex.
        if (event.key === 'ArrowRight' && stopIndex < total - 1) {
          event.preventDefault()
          stopIndex += 1
          syncTrigger()
          renderMenu()
        } else if (event.key === 'ArrowLeft' && stopIndex > 0) {
          event.preventDefault()
          stopIndex -= 1
          syncTrigger()
          renderMenu()
        }
      })
    }
    sliderWrap.append(track)
    sliderRow.append(sliderWrap)
    simplePane.append(toggle, status, sliderRow)

    const listPane = doc.createElement('div')
    listPane.setAttribute('aria-hidden', String(view !== 'advanced'))
    const list = doc.createElement('div')
    list.setAttribute('data-model-picker-list', 'true')
    for (const [name, entry] of Object.entries(familySpecs)) {
      const item = doc.createElement('div')
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('aria-checked', String(name === family))
      const row = doc.createElement('div')
      row.setAttribute('data-menu-row-content', 'true')
      const span = doc.createElement('span')
      span.className = 'truncate'
      span.textContent = name
      row.append(span)
      if (entry.subtitle) {
        const sub = doc.createElement('span')
        sub.textContent = entry.subtitle
        row.append(sub)
      }
      item.append(row)
      item.addEventListener('click', () => {
        family = name
        stopIndex = Math.min(stopIndex, familySpecs[family].stops.length - 1)
        committedStopIndex = stopIndex
        view = 'simple'
        syncTrigger()
        renderMenu()
      })
      list.append(item)
    }
    listPane.append(list)
    group.append(simplePane, listPane)
    menuEl.append(group)
  }

  const closeMenu = ({ cancel = false } = {}) => {
    if (!menuEl) return
    // Mirror ChatGPT's 2026 `aF`: Escape cancels (`onCancelPower` -> initial stop), while
    // `Enter` closes via `onSelectComplete` keeping `committedStopIndex`.
    // When `sameModelSnapBack` is enabled, mirror ChatGPT's real deferred-commit bug where
    // changing effort within the same thinking lane (stops 1..3 -> stops 1..3) snaps back
    // unless the user crossed the Instant lane boundary (stop 0).
    const isThinkingStop = (idx) => idx >= 1 && idx <= 3
    if (cancel || permanentSnapBack) {
      stopIndex = menuOpenedAtStop
      committedStopIndex = menuOpenedAtStop
    } else if (
      sameModelSnapBack &&
      isThinkingStop(menuOpenedAtStop) &&
      isThinkingStop(committedStopIndex)
    ) {
      stopIndex = menuOpenedAtStop
      committedStopIndex = menuOpenedAtStop
    } else {
      stopIndex = committedStopIndex
    }
    menuEl.remove()
    menuEl = null
    view = 'simple'
    trigger.setAttribute('aria-expanded', 'false')
    trigger.removeAttribute('aria-controls')
    syncTrigger()
  }

  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu({ cancel: true })
  })

  trigger.addEventListener('click', () => {
    if (menuEl) {
      closeMenu()
      return
    }
    menuOpens += 1
    menuOpenedAtStop = committedStopIndex
    view = 'simple'
    menuEl = doc.createElement('div')
    menuEl.id = 'unified-popover-menu'
    menuEl.setAttribute('role', 'menu')
    menuEl.setAttribute('data-radix-menu-content', '')
    menuEl.setAttribute('data-state', 'open')
    trigger.setAttribute('aria-expanded', 'true')
    trigger.setAttribute('aria-controls', menuEl.id)
    doc.body.append(menuEl)
    syncTrigger()
    renderMenu()
  })

  syncTrigger()
  return {
    dom,
    doc,
    trigger,
    getState: () => ({
      family,
      stopIndex,
      stopLabel: currentStop().label,
      effortAttr: currentStop().effort,
      triggerText: trigger.textContent,
      menuOpen: Boolean(menuEl),
      menuOpens,
      advancedOpens,
    }),
  }
}

describe('native ChatGPT 2026 unified composer picker driver', () => {
  it('locks Latest Medium to GPT-6 Thinking Extra High (stop 3, never Pro stop 4) in one menu pass', async () => {
    const fixture = createUnified2026Fixture({ initialFamily: 'Latest', initialStop: 1 })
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
      const s = fixture.getState()
      expect(s.family).toBe('GPT-6')
      expect(s.stopIndex).toBe(3)
      expect(s.stopLabel).toBe('Extra High')
      expect(s.effortAttr).toBe('max')
      expect(s.menuOpen).toBe(false)
      expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
        'locked',
      )
    })

    expect(fixture.getState().menuOpens).toBe(1)
  })

  it('adjusts only the Power slider when GPT-6 is already selected at Medium', async () => {
    const fixture = createUnified2026Fixture({ initialFamily: 'GPT-6', initialStop: 1 })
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
      const s = fixture.getState()
      expect(s.family).toBe('GPT-6')
      expect(s.stopIndex).toBe(3)
      expect(s.stopLabel).toBe('Extra High')
      expect(s.menuOpen).toBe(false)
      expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
        'locked',
      )
    })

    expect(fixture.getState().advancedOpens).toBe(0)
  })

  it('supports GPT-6 Instant (stop 0), GPT-6 Pro (stop 4), and GPT-6.2 High, and fails closed on missing Light stop', async () => {
    const instantFixture = createUnified2026Fixture({ initialFamily: 'Latest', initialStop: 1 })
    cleanups.push(() => instantFixture.dom.window.close())
    const cInstant = installNativeModelLock({
      doc: instantFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-instant',
      },
    })
    cleanups.push(() => cInstant.dispose())
    await vi.waitFor(() => {
      expect(instantFixture.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 0,
        stopLabel: 'Instant',
      })
      expect(
        instantFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })

    const proFixture = createUnified2026Fixture({ initialFamily: 'Latest', initialStop: 1 })
    cleanups.push(() => proFixture.dom.window.close())
    const cPro = installNativeModelLock({
      doc: proFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-pro',
      },
    })
    cleanups.push(() => cPro.dispose())
    await vi.waitFor(() => {
      expect(proFixture.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 4,
        stopLabel: 'Pro',
      })
      expect(
        proFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })

    // Requesting unavailable `min` (Light) on GPT-6.2 must not silently accept Instant or Medium.
    const missingEffortFixture = createUnified2026Fixture({
      initialFamily: 'GPT-6.2',
      initialStop: 1,
    })
    cleanups.push(() => missingEffortFixture.dom.window.close())
    const cMissing = installNativeModelLock({
      doc: missingEffortFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-2-thinking',
        chatgptNativeModelLockEffort: 'min',
      },
    })
    cleanups.push(() => cMissing.dispose())
    await vi.waitFor(() => {
      const s = missingEffortFixture.getState()
      expect(s.menuOpens).toBeGreaterThanOrEqual(1)
      expect(s.menuOpen).toBe(false)
      expect(s.stopIndex).toBe(1)
    })
    expect(
      missingEffortFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
    ).not.toBe('locked')
  })

  it('pauses on trusted user click of unified picker and re-locks on Re-lock', async () => {
    const fixture = createUnified2026Fixture({ initialFamily: 'GPT-6', initialStop: 3 })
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

    await vi.waitFor(() => {
      expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
        'locked',
      )
    })

    for (const [, handler] of bindings.mock.calls.filter(([t]) => t === 'pointerdown')) {
      handler({ isTrusted: true, target: fixture.trigger })
    }
    const pill = fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]')
    const relock = fixture.doc.querySelector('[data-chatgptbox-model-lock-relock]')
    expect(pill.dataset.status).toBe('manual-override')
    expect(relock.hidden).toBe(false)

    relock.click()
    await vi.waitFor(() => {
      expect(pill.dataset.status).toBe('locked')
      expect(relock.hidden).toBe(true)
    })

    // Clicking ChatGPT 2026's sidebar `<button>New chat</button>` resets manual override and re-locks.
    for (const [, handler] of bindings.mock.calls.filter(([t]) => t === 'pointerdown')) {
      handler({ isTrusted: true, target: fixture.trigger })
    }
    expect(pill.dataset.status).toBe('manual-override')

    const newChatBtn = fixture.doc.querySelector('nav button')
    for (const [, handler] of bindings.mock.calls.filter(([t]) => t === 'click')) {
      handler({ isTrusted: true, target: newChatBtn })
    }
    await vi.waitFor(() => {
      expect(pill.dataset.status).toBe('locked')
      expect(relock.hidden).toBe(true)
    })
  })

  it('commits via sliderRow Arrow keys + Enter even when synthetic PointerEvents and inner slider preview cannot commit', async () => {
    const fixture = createUnified2026Fixture({
      initialFamily: 'Latest',
      initialStop: 1,
      withPointerDots: true,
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
      expect(fixture.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        menuOpen: false,
      })
      expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
        'locked',
      )
    })
  })

  it('detours cleanly through Instant (stop 0) when ChatGPT snaps back same-model thinking effort changes', async () => {
    const fixture = createUnified2026Fixture({
      initialFamily: 'GPT-6',
      initialStop: 1,
      sameModelSnapBack: true,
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
      expect(fixture.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        menuOpen: false,
      })
      expect(fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status).toBe(
        'locked',
      )
    })
  })

  it('uses live open-menu status over stale trigger attribute during slider preview (never overshoots to Pro)', async () => {
    const fromMedium = createUnified2026Fixture({
      initialFamily: 'GPT-6',
      initialStop: 1,
      staleTriggerAttrWhileOpen: true,
    })
    cleanups.push(() => fromMedium.dom.window.close())

    const c1 = installNativeModelLock({
      doc: fromMedium.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => c1.dispose())

    await vi.waitFor(() => {
      expect(fromMedium.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        effortAttr: 'max',
        menuOpen: false,
      })
      expect(
        fromMedium.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })

    // Also verify starting from Instant (`data-selected-reasoning-effort="none"`) when attribute stays stale while open.
    const fromInstant = createUnified2026Fixture({
      initialFamily: 'GPT-6',
      initialStop: 0,
      staleTriggerAttrWhileOpen: true,
    })
    cleanups.push(() => fromInstant.dom.window.close())

    const c2 = installNativeModelLock({
      doc: fromInstant.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => c2.dispose())

    await vi.waitFor(() => {
      expect(fromInstant.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        effortAttr: 'max',
        menuOpen: false,
      })
      expect(
        fromInstant.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })
  })

  it('fails closed instead of reporting locked when ChatGPT permanently snaps back effort changes', async () => {
    const fixture = createUnified2026Fixture({
      initialFamily: 'GPT-6',
      initialStop: 1,
      permanentSnapBack: true,
    })
    cleanups.push(() => fixture.dom.window.close())

    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    await vi.waitFor(() => {
      expect(fixture.getState().menuOpens).toBeGreaterThanOrEqual(1)
      expect(fixture.getState().menuOpen).toBe(false)
    })
    expect(fixture.getState().stopIndex).toBe(1)
    expect(
      fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
    ).not.toBe('locked')
  })

  it('preserves existing thinking effort when custom effort is Model default, while moving Instant into Thinking', async () => {
    const keepExtraHigh = createUnified2026Fixture({
      initialFamily: 'Latest',
      initialStop: 3,
    })
    cleanups.push(() => keepExtraHigh.dom.window.close())
    const cKeep = installNativeModelLock({
      doc: keepExtraHigh.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: '',
      },
    })
    cleanups.push(() => cKeep.dispose())

    await vi.waitFor(() => {
      expect(keepExtraHigh.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        menuOpen: false,
      })
      expect(
        keepExtraHigh.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })

    const fromInstant = createUnified2026Fixture({
      initialFamily: 'Latest',
      initialStop: 0,
    })
    cleanups.push(() => fromInstant.dom.window.close())
    const cFromInstant = installNativeModelLock({
      doc: fromInstant.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: '',
      },
    })
    cleanups.push(() => cFromInstant.dispose())

    await vi.waitFor(() => {
      expect(fromInstant.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 1,
        stopLabel: 'Medium',
        menuOpen: false,
      })
      expect(
        fromInstant.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })
  })

  it('immediately yields to trusted user click even while an apply cycle is still in flight', async () => {
    const fixture = createUnified2026Fixture({ initialFamily: 'Latest', initialStop: 1 })
    cleanups.push(() => fixture.dom.window.close())

    const bindings = vi.spyOn(fixture.doc, 'addEventListener')
    const controller = installNativeModelLock({
      doc: fixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => controller.dispose())

    // Fire a trusted user pointerdown immediately while evaluateAndApply is running asynchronously.
    for (const [, handler] of bindings.mock.calls.filter(([t]) => t === 'pointerdown')) {
      handler({ isTrusted: true, target: fixture.trigger })
    }

    const pill = fixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]')
    expect(pill.dataset.status).toBe('manual-override')

    await new Promise((r) => setTimeout(r, 120))
    expect(pill.dataset.status).toBe('manual-override')
  })

  it('locks merged Dec 2026 Chat+Work picker to GPT-6.3 Astra Light, distinguishes Extra High vs Max, and handles Older models', async () => {
    const createMergedPickerFixture = ({ initialFamily = 'Default', initialStop = 0 } = {}) => {
      const specs = {
        Default: {
          prefix: '',
          stops: [
            { label: 'Instant', effort: 'none', prefix: '6.2 Sol' },
            { label: 'Medium', effort: 'medium', prefix: '6.2 Sol' },
            { label: 'High', effort: 'high', prefix: '6.2 Sol' },
            { label: 'Light', effort: 'low', prefix: '6.3 Astra' },
            { label: 'Medium', effort: 'medium', prefix: '6.3 Astra' },
          ],
        },
        'GPT-6.3 Astra': {
          prefix: '6.3 Astra',
          defaultStop: 4, // Starts at Max (5 of 5) when chosen from list, matching live Brave behavior.
          stops: [
            { label: 'Light', effort: 'low' },
            { label: 'Medium', effort: 'medium' },
            { label: 'High', effort: 'high' },
            { label: 'Extra High', effort: 'xhigh' },
            { label: 'Max', effort: 'max' },
          ],
        },
        'GPT-6.2 Sol': {
          prefix: '6.2 Sol',
          stops: [
            { label: 'Instant', effort: 'none' },
            { label: 'Medium', effort: 'medium' },
            { label: 'High', effort: 'high' },
          ],
        },
      }
      const olderSpecs = {
        'GPT-6': {
          prefix: '6',
          defaultStop: 1,
          stops: [
            { label: 'Instant', effort: 'none' },
            { label: 'Medium', effort: 'medium' },
            { label: 'High', effort: 'high' },
            { label: 'Extra High', effort: 'max' },
          ],
        },
      }
      const allSpecs = { ...specs, ...olderSpecs }

      const dom = new JSDOM(
        `<!doctype html><html><body>
          <main><form>
            <div data-composer-body><div data-composer-input>
              <div class="ProseMirror" data-composer-markdown role="textbox" aria-multiline="true" contenteditable="true"></div>
            </div></div>
            <div class="composer-footer">
              <button type="button" id="merged-trigger" aria-label="Select ChatGPT model"
                aria-haspopup="menu" aria-expanded="false" data-state="closed"
                data-composer-navigation-target="reasoning" data-selected-reasoning-effort="none">
              </button>
            </div>
          </form></main>
        </body></html>`,
        { url: 'https://chatgpt.com/', pretendToBeVisual: true },
      )
      const doc = dom.window.document
      const trigger = doc.getElementById('merged-trigger')
      let family = initialFamily
      let stopIndex = initialStop
      let committedStopIndex = initialStop
      let menuEl = null
      let view = 'simple'
      let showingOlder = false
      let menuOpens = 0

      const curSpec = () => allSpecs[family]
      const curStop = () => curSpec().stops[Math.min(stopIndex, curSpec().stops.length - 1)]

      const setSegmentedChildren = (el, prefix, label) => {
        el.replaceChildren()
        if (prefix) {
          const s1 = doc.createElement('span')
          s1.textContent = prefix
          el.append(s1)
        }
        const s2 = doc.createElement('span')
        s2.textContent = label
        el.append(s2)
      }

      const syncTrigger = () => {
        const stop = curStop()
        trigger.setAttribute('data-selected-reasoning-effort', stop.effort)
        if (menuEl) {
          setSegmentedChildren(trigger, '', 'Select effort')
        } else {
          setSegmentedChildren(trigger, stop.prefix || curSpec().prefix, stop.label)
        }
      }

      const closeMenu = () => {
        if (!menuEl) return
        stopIndex = committedStopIndex
        menuEl.remove()
        menuEl = null
        view = 'simple'
        showingOlder = false
        trigger.setAttribute('aria-expanded', 'false')
        trigger.removeAttribute('aria-controls')
        syncTrigger()
      }

      const renderMenu = () => {
        if (!menuEl) return
        const spec = curSpec()
        const stop = curStop()
        const total = spec.stops.length
        menuEl.innerHTML = ''
        const group = doc.createElement('div')
        group.setAttribute('role', 'group')
        group.setAttribute('data-model-picker-view', view)

        const simplePane = doc.createElement('div')
        simplePane.setAttribute('aria-hidden', String(view !== 'simple'))
        const toggle = doc.createElement('div')
        toggle.setAttribute('role', 'menuitem')
        toggle.setAttribute('aria-label', 'Select model')
        toggle.setAttribute('data-model-picker-view-toggle', 'true')
        setSegmentedChildren(toggle, stop.prefix || spec.prefix, stop.label)
        toggle.addEventListener('click', () => {
          view = 'advanced'
          showingOlder = false
          renderMenu()
        })

        const status = doc.createElement('span')
        status.setAttribute('role', 'status')
        status.textContent = `${stop.label}, ${stopIndex + 1} of ${total}.`

        const sliderRow = doc.createElement('div')
        sliderRow.setAttribute('role', 'menuitem')
        sliderRow.setAttribute('aria-label', 'Power')
        sliderRow.setAttribute('data-reasoning-slider', 'true')
        sliderRow.setAttribute('tabindex', '-1')
        sliderRow.addEventListener('keydown', (event) => {
          if (event.key === 'ArrowRight' && stopIndex < total - 1) {
            stopIndex += 1
            committedStopIndex = stopIndex
            syncTrigger()
            renderMenu()
          } else if (event.key === 'ArrowLeft' && stopIndex > 0) {
            stopIndex -= 1
            committedStopIndex = stopIndex
            syncTrigger()
            renderMenu()
          } else if (event.key === 'Enter') {
            closeMenu()
          }
        })
        const sliderWrap = doc.createElement('div')
        sliderWrap.setAttribute('data-model-picker-power-slider', '')
        const slider = doc.createElement('span')
        slider.setAttribute('role', 'slider')
        slider.setAttribute('aria-valuemin', '0')
        slider.setAttribute('aria-valuemax', String(total - 1))
        slider.setAttribute('aria-valuenow', String(stopIndex))
        sliderWrap.append(slider)
        sliderRow.append(sliderWrap)
        simplePane.append(toggle, status, sliderRow)

        const listPane = doc.createElement('div')
        listPane.setAttribute('aria-hidden', String(view !== 'advanced'))
        const list = doc.createElement('div')
        list.setAttribute('data-model-picker-list', 'true')
        const entries = showingOlder ? Object.keys(olderSpecs) : Object.keys(specs)
        for (const name of entries) {
          const item = doc.createElement('div')
          item.setAttribute('role', 'menuitemradio')
          item.setAttribute('aria-checked', String(name === family))
          const row = doc.createElement('div')
          row.setAttribute('data-menu-row-content', 'true')
          const span = doc.createElement('span')
          span.className = 'truncate'
          span.textContent = name
          row.append(span)
          item.append(row)
          item.addEventListener('click', () => {
            family = name
            const targetSpec = allSpecs[name]
            stopIndex =
              typeof targetSpec.defaultStop === 'number'
                ? targetSpec.defaultStop
                : Math.min(stopIndex, targetSpec.stops.length - 1)
            committedStopIndex = stopIndex
            view = 'simple'
            showingOlder = false
            syncTrigger()
            renderMenu()
          })
          list.append(item)
        }
        if (!showingOlder) {
          const olderItem = doc.createElement('div')
          olderItem.setAttribute('role', 'menuitem')
          olderItem.setAttribute('aria-haspopup', 'menu')
          olderItem.textContent = 'Older models'
          olderItem.addEventListener('click', () => {
            showingOlder = true
            renderMenu()
          })
          list.append(olderItem)
        }
        listPane.append(list)
        group.append(simplePane, listPane)
        menuEl.append(group)
      }

      trigger.addEventListener('click', () => {
        if (menuEl) {
          closeMenu()
          return
        }
        menuOpens += 1
        view = 'simple'
        menuEl = doc.createElement('div')
        menuEl.id = 'merged-popover-menu'
        menuEl.setAttribute('role', 'menu')
        menuEl.setAttribute('data-radix-menu-content', '')
        menuEl.setAttribute('data-state', 'open')
        trigger.setAttribute('aria-expanded', 'true')
        trigger.setAttribute('aria-controls', menuEl.id)
        doc.body.append(menuEl)
        syncTrigger()
        renderMenu()
      })

      syncTrigger()
      return {
        dom,
        doc,
        getState: () => ({
          family,
          stopIndex,
          stopLabel: curStop().label,
          menuOpen: Boolean(menuEl),
          menuOpens,
        }),
      }
    }

    // 1. Lock from Default Instant to GPT-6.3 Astra Light (steps down from Astra's default Max stop 4 -> Light stop 0).
    const astraFixture = createMergedPickerFixture({ initialFamily: 'Default', initialStop: 0 })
    cleanups.push(() => astraFixture.dom.window.close())
    const cAstra = installNativeModelLock({
      doc: astraFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6.3-astra-wm',
        chatgptNativeModelLockEffort: 'min',
      },
    })
    cleanups.push(() => cAstra.dispose())
    await vi.waitFor(() => {
      expect(astraFixture.getState()).toMatchObject({
        family: 'GPT-6.3 Astra',
        stopIndex: 0,
        stopLabel: 'Light',
        menuOpen: false,
      })
      expect(
        astraFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })
    const opensAfterLock = astraFixture.getState().menuOpens
    astraFixture.doc.body.append(astraFixture.doc.createElement('div'))
    await new Promise((r) => setTimeout(r, 80))
    expect(astraFixture.getState().menuOpens).toBe(opensAfterLock)

    // 2. Step on 5-stop GPT-6.3 Astra from Max (4) down to Extra High (3, xhigh !== max).
    const xhighFixture = createMergedPickerFixture({
      initialFamily: 'GPT-6.3 Astra',
      initialStop: 4,
    })
    cleanups.push(() => xhighFixture.dom.window.close())
    const cXhigh = installNativeModelLock({
      doc: xhighFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6.3-astra-wm',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => cXhigh.dispose())
    await vi.waitFor(() => {
      expect(xhighFixture.getState()).toMatchObject({
        family: 'GPT-6.3 Astra',
        stopIndex: 3,
        stopLabel: 'Extra High',
        menuOpen: false,
      })
      expect(
        xhighFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })

    // 3. Lock GPT-6 Thinking Extra High when GPT-6 lives under Older models.
    const olderFixture = createMergedPickerFixture({ initialFamily: 'Default', initialStop: 0 })
    cleanups.push(() => olderFixture.dom.window.close())
    const cOlder = installNativeModelLock({
      doc: olderFixture.doc,
      config: {
        chatgptNativeModelLockEnabled: true,
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: 'gpt-6-thinking',
        chatgptNativeModelLockEffort: 'xhigh',
      },
    })
    cleanups.push(() => cOlder.dispose())
    await vi.waitFor(() => {
      expect(olderFixture.getState()).toMatchObject({
        family: 'GPT-6',
        stopIndex: 3,
        stopLabel: 'Extra High',
        menuOpen: false,
      })
      expect(
        olderFixture.doc.querySelector('[data-chatgptbox-model-lock-trigger]').dataset.status,
      ).toBe('locked')
    })
  })
})
