// @vitest-environment jsdom
/* eslint-env node */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { resources } from '../src/_locales/resources.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'
import {
  BUILTIN_PRESETS,
  BUILTIN_SELECTION_TOOLS,
  inferPhysicalContext,
  listLightweightFunctions,
  localizePresetName,
  resolvePresetLocale,
} from '../src/browser-assistant/preset-metadata.mjs'
import { listFunctions } from '../src/browser-assistant/catalog.mjs'
import { buildLightweightFunctionList } from '../src/content-script/shell.mjs'
import { mountCommandBarShell } from '../src/content-script/shell-overlays.mjs'
import { config as menuConfig } from '../src/content-script/menu-tools/index.mjs'
import { computePopupHealthLights } from '../src/popup/health-lights.mjs'
import { HealthLightsStrip } from '../src/popup/components/HealthLightsStrip.jsx'
import Popup from '../src/popup/PopupNew.jsx'
import { BrowserAssistant } from '../src/browser-assistant/Assistant.jsx'
import { captureContext, captureInput } from '../src/browser-assistant/context.mjs'

const repoRoot = process.cwd()
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

let root

beforeEach(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  }
})

afterEach(() => {
  act(() => render(null, root))
  for (const host of [...document.querySelectorAll('[data-chatgptbox-command-bar]')]) {
    host.remove()
  }
  vi.restoreAllMocks()
})

describe('L3 Three-Surface Convergence structural invariants', () => {
  it('retires FloatingToolbar, DecisionCard, site-adapters, ChatPanel, and verify-configs workflow', () => {
    expect(existsSync(path.join(repoRoot, 'src/components/FloatingToolbar'))).toBe(false)
    expect(existsSync(path.join(repoRoot, 'src/components/DecisionCard'))).toBe(false)
    expect(existsSync(path.join(repoRoot, 'src/content-script/site-adapters'))).toBe(false)
    expect(existsSync(path.join(repoRoot, 'src/popup/ChatPanel.jsx'))).toBe(false)
    expect(existsSync(path.join(repoRoot, '.github/workflows/verify-configs.yml'))).toBe(false)
  })

  it('keeps YouTube transcript and GitHub discussion extractors intact', () => {
    expect(existsSync(path.join(repoRoot, 'src/browser-assistant/youtube.mjs'))).toBe(true)
    expect(existsSync(path.join(repoRoot, 'src/browser-assistant/reading-roots.mjs'))).toBe(true)
    expect(existsSync(path.join(repoRoot, 'src/browser-assistant/markdown-extract.mjs'))).toBe(true)
  })

  it('retires openConversationPage and openConversationWindow in manifest.json and menu-tools', () => {
    const manifest = JSON.parse(readFileSync(path.join(repoRoot, 'src/manifest.json'), 'utf8'))
    expect(Object.keys(manifest.commands).sort()).toEqual([
      'closeAllChats',
      'openCommandBar',
      'openSidePanel',
      'summarizePage',
    ])
    expect(manifest.commands.openCommandBar.suggested_key.default).toBe('Alt+K')
    expect(manifest.commands.summarizePage.suggested_key.default).toBe('Alt+B')
    expect(manifest.commands.openSidePanel.suggested_key.default).toBe('Alt+Shift+S')
    expect(Object.keys(menuConfig).sort()).toEqual([
      'closeAllChats',
      'openCommandBar',
      'openSidePanel',
      'summarizePage',
    ])
  })
})

describe('Unified Preset Catalog (preset-metadata -> catalog & shell)', () => {
  it('provides en, zh-hans, and zh-hant labels for every built-in preset and selection tool', () => {
    expect(resolvePresetLocale('en-US')).toBe('en')
    expect(resolvePresetLocale('zh-CN')).toBe('zh-hans')
    expect(resolvePresetLocale('zh')).toBe('zh-hans')
    expect(resolvePresetLocale('zhHant')).toBe('zh-hant')
    expect(resolvePresetLocale('zh-TW')).toBe('zh-hant')

    for (const item of [...BUILTIN_PRESETS, ...BUILTIN_SELECTION_TOOLS]) {
      expect(localizePresetName(item, 'en')).toBeTruthy()
      expect(localizePresetName(item, 'zh-CN')).toBeTruthy()
      expect(localizePresetName(item, 'zh-TW')).toBeTruthy()
    }
    expect(localizePresetName(BUILTIN_PRESETS[0], 'zh-CN')).toBe('网页速览')
    expect(localizePresetName(BUILTIN_PRESETS[0], 'zh-TW')).toBe('網頁速覽')
  })

  it('keeps shell function list synchronized with catalog.mjs while honoring overrides, activeSelectionTools, and order', () => {
    const config = {
      activeSelectionTools: ['translate', 'code'],
      browserFunctionOverrides: {
        'preset.annotations': { enabled: false },
        'builtin.explain': { enabled: true },
        'builtin.code': { entries: ['context-menu'] }, // excluded from function-picker
      },
      browserFunctionOrder: ['builtin.explain', 'preset.page-overview'],
      browserAssistantFunctions: [
        {
          id: 'custom.tldr',
          name: 'Quick TLDR',
          prompt: 'TLDR',
          scope: 'page',
          output: 'chat',
          enabled: true,
        },
      ],
    }

    const catalogIds = listFunctions(config, { entry: 'function-picker' }).map((f) => f.id)
    const shellIds = buildLightweightFunctionList(config, 'example.com', 'zh-CN').map((f) => f.id)

    expect(shellIds).toEqual(catalogIds)
    expect(shellIds).not.toContain('preset.annotations')
    expect(shellIds).not.toContain('builtin.code')
    expect(shellIds[0]).toBe('builtin.explain')
    expect(shellIds[1]).toBe('preset.page-overview')
    expect(shellIds).toContain('builtin.translate')
    expect(shellIds).toContain('custom.tldr')
  })

  it('ranks domain-frequently-used functions higher in shell list without losing overrides', () => {
    const list = listLightweightFunctions(
      {
        activeSelectionTools: ['translate', 'summary'],
        functionUsageByDomain: {
          'github.com': { 'builtin.summary': 5 },
          __global: { 'builtin.translate': 2 },
        },
      },
      { lang: 'en', hostname: 'github.com', normalizeHost: (h) => h },
    )
    expect(list[0].id).toBe('builtin.summary')
    expect(list[1].id).toBe('builtin.translate')
  })
})

describe('Physical context inference (input / selection / page) & collapsed overrides', () => {
  it('infers input -> replacement/fast, selection -> chat/fast, page -> chat/deep', () => {
    expect(inferPhysicalContext({ input: { text: 'draft' }, selection: '' })).toEqual({
      scope: 'input',
      output: 'replacement',
      track: 'fast',
      defaultFunctionId: 'preset.rewrite',
    })
    expect(inferPhysicalContext({ input: null, selection: 'selected phrase' })).toEqual({
      scope: 'selection',
      output: 'chat',
      track: 'fast',
      defaultFunctionId: 'builtin.explain',
    })
    expect(inferPhysicalContext({ input: null, selection: '' })).toEqual({
      scope: 'page',
      output: 'chat',
      track: 'deep',
      defaultFunctionId: 'preset.page-overview',
    })
  })

  it('keeps Command Bar overrides collapsed by default and submits inferred scope/output/track', () => {
    const submissions = []
    const bar = mountCommandBarShell({
      doc: document,
      context: { input: { text: 'Draft note' }, selection: '', url: 'https://example.com' },
      lang: 'en',
      functions: [],
      onSubmit: (payload) => submissions.push(payload),
    })

    const overridesPanel = bar.shadow.querySelector('[data-cb-overrides-panel]')
    const toggleBtn = bar.shadow.querySelector('[data-cb-options-toggle]')
    expect(overridesPanel.hidden).toBe(true)
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    expect(toggleBtn.textContent).toContain('Rewrite')
    expect(toggleBtn.textContent).toContain('Fast')

    // Expanding on demand reveals scope/output/track overrides
    toggleBtn.click()
    expect(overridesPanel.hidden).toBe(false)
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

    const textarea = bar.shadow.querySelector('textarea')
    textarea.value = 'Make it punchier'
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(submissions).toEqual([
      {
        query: 'Make it punchier',
        functionId: '',
        scope: 'input',
        output: 'replacement',
        intent: 'fast',
      },
    ])

    // Page-only context defaults to scope: page, output: chat, intent: deep
    const pageSubmissions = []
    const pageBar = mountCommandBarShell({
      doc: document,
      context: { input: null, selection: '', url: 'https://example.com' },
      lang: 'en',
      functions: [],
      onSubmit: (payload) => pageSubmissions.push(payload),
    })
    expect(pageBar.shadow.querySelector('[data-cb-overrides-panel]').hidden).toBe(true)
    const pageTextarea = pageBar.shadow.querySelector('textarea')
    pageTextarea.value = 'Summarize this'
    pageTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(pageSubmissions[0]).toEqual({
      query: 'Summarize this',
      functionId: '',
      scope: 'page',
      output: 'chat',
      intent: 'deep',
    })
  })

  it('defaults BrowserAssistant to physical context and keeps override controls collapsed', async () => {
    const textareaEl = document.createElement('textarea')
    textareaEl.value = 'Rough email draft'
    document.body.append(textareaEl)
    const ctx = captureContext({ doc: document })
    ctx.input = captureInput(textareaEl, document)

    await act(async () => {
      render(
        <BrowserAssistant
          context={ctx}
          initialConfig={{
            modelName: 'chatgptweb/gpt-6-thinking',
            fastEngineSelection: 'openai/gpt-4o-mini',
            deepEngineSelection: 'chatgptweb/gpt-6-thinking',
            chatgptWebEnabled: true,
            chatgptWebEnabledModels: ['gpt-6-thinking'],
            l1Providers: [
              {
                id: 'openai',
                format: 'openai-compat',
                apiKey: 'sk-test',
                models: [{ id: 'gpt-4o-mini', enabled: true }],
              },
            ],
            activeSelectionTools: ['explain', 'translate'],
            browserAssistantFunctions: [],
            customSelectionTools: [],
          }}
          onClose={() => {}}
        />,
        root,
      )
    })
    await act(tick)

    // Override disclosure starts closed
    const settingsDisclosure = root.querySelector('details.box-assistant-settings')
    expect(settingsDisclosure).not.toBeNull()
    expect(settingsDisclosure.open).toBe(false)
    // Context line reflects inferred input -> replacement + Fast track engine
    const statusLine = root.querySelector('.box-assistant-context')?.textContent || ''
    expect(statusLine).toContain('Editable input')
    expect(statusLine).toContain('Rewrite preview')
    expect(statusLine).toContain('openai/gpt-4o-mini')
  })
})

describe('Surface 3 Popup Control & Ambient Health-Light Hub', () => {
  const baseConfig = {
    themeMode: 'light',
    preferredLanguage: 'en',
    selectionTriggerMode: 'minimal',
    modelName: 'chatgptweb/gpt-6-thinking',
    fastEngineSelection: 'openai/gpt-4o-mini',
    deepEngineSelection: 'chatgptweb/gpt-6-thinking',
    chatgptWebEnabled: true,
    chatgptWebEnabledModels: ['gpt-6-thinking'],
    geminiWebEnabled: false,
    apiServerEnabled: false,
    outboundRedactionMode: 'off',
    localFallbackEngine: '',
    mutedSites: [],
    redactionEnabledSites: [],
    chatgptNativePasteEnabled: false,
    l1Providers: [
      {
        id: 'openai',
        name: 'OpenAI',
        format: 'openai-compat',
        apiKey: 'sk-live-key',
        models: [{ id: 'gpt-4o-mini', enabled: true }],
      },
    ],
  }

  it('computes accurate Bridge, Engines, and Privacy health-light states', () => {
    // Healthy baseline (Bridge off, Engines healthy, Privacy off)
    const [b0, e0, p0] = computePopupHealthLights({ config: baseConfig })
    expect(b0).toMatchObject({ status: 'off', badge: 'Off', targetPage: 'gateway' })
    expect(e0).toMatchObject({ status: 'ok', badge: 'gpt-4o-mini / gpt-6-thinking' })
    expect(p0).toMatchObject({ status: 'off', badge: 'Off', targetPage: 'privacy' })

    // Bridge enabled + tab closed -> warn; tab open -> ok
    const [bClosed] = computePopupHealthLights({
      config: { ...baseConfig, apiServerEnabled: true },
      bridgeTabOpen: false,
    })
    expect(bClosed).toMatchObject({
      status: 'warn',
      badge: 'Bridge tab closed',
      action: 'open-bridge',
    })
    const [bOpen] = computePopupHealthLights({
      config: { ...baseConfig, apiServerEnabled: true },
      bridgeTabOpen: true,
    })
    expect(bOpen).toMatchObject({ status: 'ok', badge: 'Bridge open', action: 'open-bridge' })

    // Auth pause -> danger; missing L1 API key -> warn
    const [, ePaused] = computePopupHealthLights({
      config: { ...baseConfig, chatgptWebAccountPaused: true },
    })
    expect(ePaused).toMatchObject({ status: 'danger', targetPage: 'chatgptweb' })

    const [, eGemPaused] = computePopupHealthLights({
      config: { ...baseConfig, geminiWebEnabled: true },
      geminiRuntimePaused: true,
    })
    expect(eGemPaused).toMatchObject({ status: 'danger', targetPage: 'geminiweb' })

    const [, eNoKey] = computePopupHealthLights({
      config: {
        ...baseConfig,
        l1Providers: [
          {
            id: 'openai',
            name: 'OpenAI',
            format: 'openai-compat',
            apiKey: '',
            models: [{ id: 'gpt-4o-mini', enabled: true }],
          },
        ],
      },
    })
    expect(eNoKey).toMatchObject({ status: 'warn', badge: 'API key missing', targetPage: 'engines' })

    // Privacy modes & site paste
    const [, , pRedact] = computePopupHealthLights({
      config: { ...baseConfig, outboundRedactionMode: 'redact' },
      isRedactionSite: true,
    })
    expect(pRedact).toMatchObject({ status: 'ok', badge: 'Auto-redact · Paste' })

    const [, , pLocalUnset] = computePopupHealthLights({
      config: { ...baseConfig, outboundRedactionMode: 'local_only', localFallbackEngine: '' },
    })
    expect(pLocalUnset).toMatchObject({ status: 'warn', badge: 'Local model unset' })
  })

  it('renders single-screen Popup Hub without Chat/Settings tab switch and wires Health Light actions', async () => {
    window.history.replaceState(null, '', '/popup.html?popup=true')
    const prevManifest = Browser.runtime.getManifest
    Browser.runtime.getManifest = () => ({ version: '5.1.3', manifest_version: 3 })
    const querySpy = vi.spyOn(Browser.tabs, 'query').mockImplementation(async (queryInfo) => {
      if (queryInfo?.active) {
        return [{ id: 1, windowId: 1, url: 'https://github.com/org/repo', title: 'Repo' }]
      }
      if (Array.isArray(queryInfo?.url) && queryInfo.url.some((u) => u.includes('ApiServer'))) {
        return []
      }
      return []
    })
    const prevCreate = Browser.tabs.create
    const createTabSpy = vi.fn(async () => ({ id: 99 }))
    Browser.tabs.create = createTabSpy
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue([])
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      ...baseConfig,
      apiServerEnabled: true,
      outboundRedactionMode: 'redact',
    })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)

    try {
      await act(async () => {
        render(
          <Popup
            initialConfig={{
              ...baseConfig,
              apiServerEnabled: true,
              outboundRedactionMode: 'redact',
            }}
          />,
          root,
        )
      })
      await act(tick)
      await act(tick)

      // No Chat/Settings tab switcher
      expect(root.querySelector('[role="tablist"]')).toBeNull()
      // Header shows brand, version, and Full Settings
      expect(root.textContent).toContain('ChatGPTBox')
      expect(root.textContent).toContain('v5.1.3')
      expect(root.textContent).toContain('Full Settings')
      // 4 primary actions with emphasized Side Panel
      const sidePanelBtn = root.querySelector('[data-hub-action="side-panel"]')
      expect(sidePanelBtn).not.toBeNull()
      expect(sidePanelBtn.className).toContain('bg-primary')
      expect(root.querySelector('[data-hub-action="command-bar"]')).not.toBeNull()
      expect(root.querySelector('[data-hub-action="screenshot"]')).not.toBeNull()
      expect(root.querySelector('[data-hub-action="pick-block"]')).not.toBeNull()
      // Current site strip
      expect(root.querySelector('[data-current-site-strip="github.com"]')).not.toBeNull()
      // Ambient Health Lights: Bridge tab closed (warn), Engines ok, Privacy Auto-redact (ok)
      const bridgeLight = root.querySelector('[data-health-light="bridge"]')
      const engineLight = root.querySelector('[data-health-light="engines"]')
      const privacyLight = root.querySelector('[data-health-light="privacy"]')
      expect(bridgeLight.getAttribute('data-health-status')).toBe('warn')
      expect(bridgeLight.textContent).toContain('Bridge tab closed')
      expect(engineLight.getAttribute('data-health-status')).toBe('ok')
      expect(privacyLight.getAttribute('data-health-status')).toBe('ok')
      expect(privacyLight.textContent).toContain('Auto-redact')

      // Clicking Bridge tab closed dispatches OpenApiServer
      await act(async () => {
        bridgeLight.click()
      })
      expect(sendSpy).toHaveBeenCalledWith({ type: RuntimeMessage.OpenApiServer, data: {} })

      // Clicking Privacy light opens options.html?tab=privacy
      await act(async () => {
        privacyLight.click()
      })
      await act(tick)
      expect(createTabSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining('options.html?tab=privacy'),
        }),
      )

      // Quick controls present: Theme, Language (EN / 简体 / 繁體), Selection trigger, Fast & Deep tracks
      expect(root.textContent).toContain('EN')
      expect(root.textContent).toContain('简体')
      expect(root.textContent).toContain('繁體')
      expect(root.querySelector('select[aria-label="Fast track"]')).not.toBeNull()
      expect(root.querySelector('select[aria-label="Deep track"]')).not.toBeNull()
      expect(querySpy).toHaveBeenCalled()
    } finally {
      Browser.runtime.getManifest = prevManifest
      Browser.tabs.create = prevCreate
    }
  })

  it('detects open ApiServer.html tab and Gemini runtime accountPause inside HealthLightsStrip', async () => {
    vi.spyOn(Browser.tabs, 'query').mockResolvedValue([
      { id: 5, url: 'chrome-extension://ext/ApiServer.html' },
    ])
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      geminiWebRuntimeV1: { accountPause: { code: 'GEMINI_CHALLENGE', message: 'Paused' } },
    })
    const onOpenSettings = vi.fn()

    await act(async () => {
      render(
        <HealthLightsStrip
          config={{
            ...baseConfig,
            apiServerEnabled: true,
            geminiWebEnabled: true,
          }}
          host="example.com"
          isRedactionSite={false}
          onOpenSettings={onOpenSettings}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    const bridgeLight = root.querySelector('[data-health-light="bridge"]')
    const engineLight = root.querySelector('[data-health-light="engines"]')
    expect(bridgeLight.getAttribute('data-health-status')).toBe('ok')
    expect(bridgeLight.textContent).toContain('Bridge open')
    expect(engineLight.getAttribute('data-health-status')).toBe('danger')

    await act(async () => {
      engineLight.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('geminiweb')
  })
})
