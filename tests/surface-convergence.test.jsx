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
import {
  buildLightweightFunctionList,
  resolveShellLang,
} from '../src/content-script/shell.mjs'
import { mountCommandBarShell } from '../src/content-script/shell-overlays.mjs'
import { config as menuConfig } from '../src/content-script/menu-tools/index.mjs'
import { computePopupHealthLights } from '../src/popup/health-lights.mjs'
import { HealthLightsStrip } from '../src/popup/components/HealthLightsStrip.jsx'
import { GeneralTab } from '../src/popup/components/GeneralTab.jsx'
import { EnginesTab } from '../src/popup/components/EnginesTab.jsx'
import { GrokWebTab } from '../src/popup/components/GrokWebTab.jsx'
import { DataDiagnosticsPage } from '../src/options/pages/DataDiagnosticsPage.jsx'
import SettingsCenter from '../src/options/SettingsCenter.jsx'
import {
  SETTINGS_SEARCH_ITEMS,
  parseSectionFromLocation,
} from '../src/options/settings-search-index.mjs'
import { PageContextBar } from '../src/pages/IndependentPanel/PageContextBar.jsx'
import { isHttpUrl, postJsonToConfiguredEndpoint } from '../src/browser-assistant/personal-exits.mjs'
import { resolveLocalFallbackEngine } from '../src/config/local-fallback.mjs'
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
    accessToken: 'tok-active',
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

    // Runtime auth pause -> danger (ghost config keys ignored); missing/expired ChatGPT token -> warn
    const [, eGhostIgnored] = computePopupHealthLights({
      config: { ...baseConfig, chatgptWebAccountPaused: true, geminiWebAccountPaused: true },
    })
    expect(eGhostIgnored.status).toBe('ok')

    const [, ePaused] = computePopupHealthLights({
      config: baseConfig,
      chatgptRuntimePaused: true,
    })
    expect(ePaused).toMatchObject({
      status: 'warn',
      badge: 'ChatGPT sync paused',
      targetPage: 'data',
      targetSection: 'chatgpt-history-library',
      degradationInfo: { kind: 'history_sync_rate_limited', engine: 'ChatGPT Web' },
    })
    expect(ePaused.degradationDetail).toContain('normal chat still works')

    const [, eGemSyncPaused] = computePopupHealthLights({
      config: { ...baseConfig, geminiWebEnabled: true },
      geminiHistorySyncRateLimited: true,
    })
    expect(eGemSyncPaused).toMatchObject({
      status: 'warn',
      badge: 'Gemini sync paused',
      targetPage: 'data',
      targetSection: 'gemini-history-library',
      degradationInfo: { kind: 'history_sync_rate_limited', engine: 'Gemini Web' },
    })

    const [, eBothSyncPaused] = computePopupHealthLights({
      config: { ...baseConfig, geminiWebEnabled: true },
      chatgptHistorySyncRateLimited: true,
      geminiHistorySyncRateLimited: true,
    })
    expect(eBothSyncPaused).toMatchObject({
      status: 'warn',
      badge: 'History sync paused',
      targetPage: 'data',
      targetSection: 'chatgpt-history-library',
      degradationInfo: { kind: 'history_sync_rate_limited', engine: 'ChatGPT & Gemini' },
    })

    const [, eGrokDisabled] = computePopupHealthLights({
      config: {
        ...baseConfig,
        grokWebEnabled: false,
        fastEngineSelection: 'grokweb/grok-4',
      },
    })
    expect(eGrokDisabled).toMatchObject({
      status: 'warn',
      badge: 'Grok Web disabled',
      targetPage: 'engines',
    })

    const [, eNoToken] = computePopupHealthLights({
      config: { ...baseConfig, accessToken: '' },
    })
    expect(eNoToken).toMatchObject({
      status: 'warn',
      badge: 'Sign in to ChatGPT',
      targetPage: 'chatgptweb',
    })

    const expiredPayload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 600 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    const [, eExpiredToken] = computePopupHealthLights({
      config: { ...baseConfig, accessToken: `hdr.${expiredPayload}.sig` },
    })
    expect(eExpiredToken).toMatchObject({
      status: 'warn',
      badge: 'Sign in to ChatGPT',
      targetPage: 'chatgptweb',
    })

    const [, eGemPaused] = computePopupHealthLights({
      config: { ...baseConfig, geminiWebEnabled: true },
      geminiRuntimePaused: true,
    })
    expect(eGemPaused).toMatchObject({
      status: 'danger',
      badge: 'Gemini paused',
      targetPage: 'geminiweb',
      targetSection: 'gemini-maintenance',
    })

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

    // Privacy modes & single-source local fallback resolution
    const [, , pRedact] = computePopupHealthLights({
      config: { ...baseConfig, outboundRedactionMode: 'redact' },
      isRedactionSite: true,
    })
    expect(pRedact).toMatchObject({ status: 'ok', badge: 'Auto-redact · Paste' })

    const [, , pLocalUnset] = computePopupHealthLights({
      config: { ...baseConfig, outboundRedactionMode: 'local_only', localFallbackEngine: '' },
    })
    expect(pLocalUnset).toMatchObject({ status: 'warn', badge: 'Local model unset' })

    // Auto-detected enabled local Ollama shows ok even when localFallbackEngine is empty
    const ollamaConfig = {
      ...baseConfig,
      outboundRedactionMode: 'local_only',
      localFallbackEngine: '',
      l1Providers: [
        ...baseConfig.l1Providers,
        {
          id: 'ollama',
          name: 'Ollama',
          format: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          models: [{ id: 'qwen2.5:14b', enabled: true }],
        },
      ],
    }
    expect(resolveLocalFallbackEngine(ollamaConfig)).toBe('ollama/qwen2.5:14b')
    const [, , pLocalAutoOk] = computePopupHealthLights({ config: ollamaConfig })
    expect(pLocalAutoOk).toMatchObject({ status: 'ok', badge: 'Local Ollama' })

    // Non-local / deleted explicit fallback without local Ollama accurately warns
    const [, , pLocalHostedWarn] = computePopupHealthLights({
      config: {
        ...baseConfig,
        outboundRedactionMode: 'local_only',
        localFallbackEngine: 'openai/gpt-4o-mini',
      },
    })
    expect(pLocalHostedWarn).toMatchObject({ status: 'warn', badge: 'Local model unset' })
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
    expect(onOpenSettings).toHaveBeenCalledWith('geminiweb', 'gemini-maintenance')
  })

  it('reads ChatGPT and Gemini rate_limited safetyLocks as warn lights and exposes localized aria-label/title for PoW degradation in HealthLightsStrip', async () => {
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      chatgptWebConversationMeta: { safetyLock: { reason: 'rate_limited' } },
    })
    const onOpenSettings = vi.fn()

    await act(async () => {
      render(
        <HealthLightsStrip
          config={baseConfig}
          host="example.com"
          isRedactionSite={false}
          onOpenSettings={onOpenSettings}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    const pausedLight = root.querySelector('[data-health-light="engines"]')
    expect(pausedLight.getAttribute('data-health-status')).toBe('warn')
    expect(pausedLight.textContent).toContain('ChatGPT sync paused')
    expect(pausedLight.getAttribute('title')).toContain(
      'ChatGPT Web history sync paused after HTTP 429 (normal chat still works)',
    )
    await act(async () => {
      pausedLight.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('data', 'chatgpt-history-library')

    act(() => render(null, root))
    onOpenSettings.mockClear()

    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      geminiWebConversationMeta: { safetyLock: { reason: 'rate_limited' } },
    })

    await act(async () => {
      render(
        <HealthLightsStrip
          config={{ ...baseConfig, geminiWebEnabled: true }}
          host="example.com"
          isRedactionSite={false}
          onOpenSettings={onOpenSettings}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    const gemSyncLight = root.querySelector('[data-health-light="engines"]')
    expect(gemSyncLight.getAttribute('data-health-status')).toBe('warn')
    expect(gemSyncLight.textContent).toContain('Gemini sync paused')
    expect(gemSyncLight.getAttribute('aria-label')).toContain(
      'Gemini Web history sync paused after HTTP 429 (normal chat still works)',
    )
    await act(async () => {
      gemSyncLight.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('data', 'gemini-history-library')

    act(() => render(null, root))

    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({
      chatgptWebHealthTelemetryV1: {
        observedAt: Date.now(),
        requestedModel: 'gpt-6-thinking',
        actualModel: 'gpt-6-thinking',
        modelMismatch: false,
        powDifficulty: '000032',
        powSeverity: 'severe',
      },
    })

    await act(async () => {
      render(
        <HealthLightsStrip
          config={baseConfig}
          host="example.com"
          isRedactionSite={false}
          onOpenSettings={() => {}}
        />,
        root,
      )
    })
    await act(tick)
    await act(tick)

    const powLight = root.querySelector('[data-health-light="engines"]')
    expect(powLight.getAttribute('data-health-status')).toBe('warn')
    expect(powLight.getAttribute('aria-label')).toContain('000032')
    expect(powLight.getAttribute('aria-label')).toContain('Severe')
    expect(powLight.getAttribute('aria-label')).not.toContain('(severe)')
  })
})

describe('R1 Surface & UX polish (Command Bar, Settings, Side Panel Exits)', () => {
  it('skips preferredLanguage "auto" in resolveShellLang and renders full zh-Hant copy + safe empty-input navigation in Command Bar', () => {
    expect(resolveShellLang({ preferredLanguage: 'auto', userLanguage: '' }, 'en-US')).toBe('en-US')
    expect(resolveShellLang({ preferredLanguage: 'auto', userLanguage: 'zh' }, 'en-US')).toBe('zh')
    expect(resolveShellLang({ preferredLanguage: 'auto', userLanguage: '' }, '')).toBe('en')
    expect(resolveShellLang({ preferredLanguage: 'zhHant', userLanguage: 'en' }, 'en-US')).toBe(
      'zhHant',
    )

    const submissions = []
    const bar = mountCommandBarShell({
      doc: document,
      context: { input: null, selection: '', url: 'https://example.com' },
      lang: 'zh-TW',
      functions: [
        { id: 'preset.page-overview', name: '網頁速覽', scope: 'page', output: 'chat' },
        { id: 'builtin.summary', name: '總結', scope: 'page', output: 'chat' },
      ],
      onSubmit: (payload) => submissions.push(payload),
    })

    // Authentic zh-Hant copy (not zh-Hans fallback)
    const textarea = bar.shadow.querySelector('textarea')
    expect(textarea.placeholder).toContain('直接提問')
    expect(bar.shadow.querySelector('.cb-footer').textContent).toContain('控制項')
    expect(bar.shadow.querySelector('.cb-chip.is-active').title).toContain('點擊或按 Alt+S')

    // Empty input must NOT pre-select item 0 or trigger on accidental Enter
    expect(bar.shadow.querySelectorAll('.cb-item.is-selected')).toHaveLength(0)
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(submissions).toHaveLength(0)

    // ArrowDown highlights first item and Enter runs it
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    const selected = bar.shadow.querySelectorAll('.cb-item.is-selected')
    expect(selected).toHaveLength(1)
    expect(selected[0].textContent).toContain('網頁速覽')
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(submissions).toHaveLength(1)
    expect(submissions[0].functionId).toBe('preset.page-overview')
  })

  it('cleans GeneralTab, EnginesTab, settings-search-index, and supports @modified in SettingsCenter', async () => {
    const prevManifest = Browser.runtime.getManifest
    const prevCreate = Browser.tabs.create
    const prevStorageOnChanged = Browser.storage.local.onChanged
    Browser.runtime.getManifest = () => ({ version: '6.0.0', manifest_version: 3 })
    Browser.tabs.create = vi.fn(async () => ({ id: 1 }))
    Browser.storage.local.onChanged = { addListener: vi.fn(), removeListener: vi.fn() }
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ themeMode: 'dark' })

    try {
      // GeneralTab: no Trigger Mode row, single Side Panel option
      await act(async () => {
        render(
          <GeneralTab
            config={{ preferredLanguage: 'auto', clickIconAction: 'popup' }}
            updateConfig={vi.fn()}
          />,
          root,
        )
      })
      expect(root.textContent).not.toContain('Trigger Mode')
      const clickOptions = [...root.querySelectorAll('option')].map((o) => o.value)
      expect(clickOptions).toContain('sidepanel')
      expect(clickOptions).not.toContain('openSidePanel')

      // EnginesTab: Web Engines wording (no "Web & Agent Engines")
      act(() => render(null, root))
      await act(async () => {
        render(
          <EnginesTab
            config={{
              modelName: 'chatgptweb/gpt-6-thinking',
              chatgptWebEnabled: true,
              chatgptWebEnabledModels: ['gpt-6-thinking'],
              l1Providers: [],
            }}
            updateConfig={vi.fn()}
            expandedSection="api-generation"
            openNonce={1}
          />,
          root,
        )
      })
      expect(root.textContent).toContain('Web Engines')
      expect(root.textContent).not.toContain('Web & Agent Engines')
      expect(root.textContent).not.toContain('web or agent engine')

      // settings-search-index: dead trigger-mode removed, Wave 3 sectionIds wired, hash section parsed
      expect(SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'trigger-mode')).toBeUndefined()
      expect(SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'personal-sync-pack')?.sectionId).toBe(
        'personal-sync-pack',
      )
      expect(
        SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'personal-exit-endpoints')?.sectionId,
      ).toBe('personal-exit-endpoints')
      expect(
        SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'gemini-history-library')?.sectionId,
      ).toBe('gemini-history-library')
      expect(parseSectionFromLocation('?tab=data&settings_only=true', '#personal-exit-endpoints')).toBe(
        'personal-exit-endpoints',
      )

      // SettingsCenter: typing @modified filters modified settings
      act(() => render(null, root))
      window.history.replaceState(null, '', '/options.html?tab=general')
      await act(async () => {
        render(<SettingsCenter />, root)
      })
      await act(tick)
      const searchInput = root.querySelector('input[aria-label="Search settings…"]')
      expect(searchInput).not.toBeNull()
      await act(async () => {
        searchInput.value = '@modified'
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(tick)
      expect(root.textContent).toContain('Theme')
      expect(root.textContent).not.toContain('No matching settings')

      // SettingsCenter: clearing #hash on hashchange allows repeat popup deep-link clicks to re-expand
      act(() => render(null, root))
      window.history.replaceState(null, '', '/options.html?tab=data')
      await act(async () => {
        render(<SettingsCenter />, root)
      })
      await act(tick)
      await act(async () => {
        window.history.replaceState(null, '', '/options.html?tab=data#gemini-history-library')
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
      await act(tick)
      expect(window.location.hash).toBe('')
      const gemDisclosureBtn = root.querySelector('#gemini-history-library > button')
      expect(gemDisclosureBtn.getAttribute('aria-expanded')).toBe('true')

      // Collapse disclosure manually, then fire the exact same #hash deep-link a second time
      await act(async () => {
        gemDisclosureBtn.click()
      })
      expect(gemDisclosureBtn.getAttribute('aria-expanded')).toBe('false')
      await act(async () => {
        window.history.replaceState(null, '', '/options.html?tab=data#gemini-history-library')
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
      await act(tick)
      expect(window.location.hash).toBe('')
      expect(gemDisclosureBtn.getAttribute('aria-expanded')).toBe('true')
    } finally {
      act(() => render(null, root))
      Browser.runtime.getManifest = prevManifest
      Browser.tabs.create = prevCreate
      Browser.storage.local.onChanged = prevStorageOnChanged
    }
  })

  it('renders localized Grok plan labels, handles probedTab === false before signedIn, and uses role="alert" for probe errors in GrokWebTab', async () => {
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage')

    for (const [tier, expectedLabel] of [
      ['basic', 'Grok Basic'],
      ['super', 'SuperGrok'],
      ['heavy', 'SuperGrok Heavy'],
    ]) {
      act(() => render(null, root))
      await act(async () => {
        render(
          <GrokWebTab
            config={{
              grokWebEnabled: true,
              grokWebSignedIn: true,
              grokWebAccountTier: tier,
              grokWebAccountModels: ['grok-chat-fast'],
              grokWebEnabledModels: ['grok-chat-fast'],
            }}
            updateConfig={vi.fn()}
          />,
          root,
        )
      })
      expect(root.textContent).toContain(`Grok plan: ${expectedLabel}`)
      expect(root.textContent).not.toContain(`Grok plan: ${tier}`)
    }

    // probedTab === false with grokWebSignedIn: true must NOT falsely report 0 models detected
    sendSpy.mockResolvedValueOnce({
      ok: true,
      hasOpenTab: true,
      probedTab: false,
      grokWebSignedIn: true,
      grokWebAccountModels: [],
    })
    const refreshBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Refresh account & models'),
    )
    await act(async () => {
      refreshBtn.click()
    })
    await act(tick)
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      'did not respond to the account check',
    )
    expect(root.textContent).not.toContain('Detected 0 models')

    // Catch / error path renders role="alert" with text-destructive
    sendSpy.mockRejectedValueOnce(new Error('Background offline'))
    await act(async () => {
      refreshBtn.click()
    })
    await act(tick)
    const alertEl = root.querySelector('[role="alert"]')
    expect(alertEl).not.toBeNull()
    expect(alertEl.className).toContain('text-destructive')
    expect(alertEl.textContent).toContain('Background offline')
  })

  it('guards Sync Pack on configReadState, renames Side Panel label, and reports paste-guard reset errors in DataDiagnosticsPage', async () => {
    const prevManifest = Browser.runtime.getManifest
    Browser.runtime.getManifest = () => ({ version: '6.0.0', manifest_version: 3 })
    vi.spyOn(Browser.storage.local, 'get').mockResolvedValue({ sessions: [] })
    vi.spyOn(Browser.storage.local, 'set').mockResolvedValue(undefined)
    vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
      if (msg?.type === RuntimeMessage.SetNativePasteEnabled) {
        throw new Error('scripting failed')
      }
      return { ok: true }
    })

    try {
      await act(async () => {
        render(
          <DataDiagnosticsPage
            config={{ chatgptNativePasteEnabled: true, redactionEnabledSites: ['claude.ai'] }}
            updateConfig={vi.fn()}
            configReadState="loading"
          />,
          root,
        )
      })
      await act(tick)

      expect(root.textContent).toContain('Local Conversations (Side Panel)')
      expect(root.textContent).not.toContain('Local Conversations (Independent Panel)')

      const importBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Import Sync Pack'),
      )
      const exportBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Export Sync Pack'),
      )
      expect(importBtn.disabled).toBe(true)
      expect(exportBtn.disabled).toBe(true)

      // Trigger Safe Reset when SetNativePasteEnabled fails -> shows explicit warning notice
      const resetTrigger = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Reset to Defaults'),
      )
      await act(async () => {
        resetTrigger.click()
      })
      const confirmBtn = [...root.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Confirm',
      )
      await act(async () => {
        confirmBtn.click()
      })
      await act(tick)
      expect(root.textContent).toContain('Could not deactivate site paste guard during reset.')
    } finally {
      Browser.runtime.getManifest = prevManifest
    }
  })

  it('enforces http(s) filter, note/tag reset, Escape close, ARIA states, and webhook setup link in PageContextBar', async () => {
    const prevCreate = Browser.tabs.create
    const createTabSpy = vi.fn(async () => ({ id: 88 }))
    Browser.tabs.create = createTabSpy
    vi.spyOn(Browser.runtime, 'connect').mockReturnValue({
      postMessage: vi.fn(),
      disconnect: vi.fn(),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
    })
    vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue([])

    expect(isHttpUrl('https://example.com/a')).toBe(true)
    expect(isHttpUrl('chrome://extensions')).toBe(false)
    expect(isHttpUrl('about:blank')).toBe(false)
    expect(isHttpUrl('edge://settings')).toBe(false)
    expect(isHttpUrl('chrome-extension://abc/options.html')).toBe(false)

    const badWebhook = await postJsonToConfiguredEndpoint('ftp://bad.example/hook', {})
    expect(badWebhook.error).toBe('Webhook URL must use http:// or https://.')

    try {
      // 1. Non-http(s) tab disables Source Candidate and shows hint + webhook footer link
      await act(async () => {
        render(
          <PageContextBar
            activeTab={{ id: 1, url: 'chrome://extensions', title: 'Extensions' }}
            attachedContext={null}
            config={{ outboundWebhookUrl: '', sourceInboxWebhookUrl: '' }}
            onAttachContext={() => {}}
            onClearContext={() => {}}
            restoreCount={2}
            restoreDisplayEnabled={true}
            onToggleRestoreDisplay={() => {}}
          />,
          root,
        )
      })
      await act(tick)

      const tabsBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('+ Tabs'),
      )
      expect(tabsBtn.getAttribute('aria-expanded')).toBe('false')
      const restoreBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Showing local originals'),
      )
      expect(restoreBtn.getAttribute('aria-pressed')).toBe('true')

      const exitsToggle = root.querySelector('[data-exits-toggle="true"]')
      await act(async () => {
        exitsToggle.click()
      })
      expect(root.querySelector('[data-exits-popover="true"]')).not.toBeNull()
      expect(root.textContent).toContain('Open an http(s) webpage to capture a source candidate.')
      const copyTomlBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Copy TOML'),
      )
      expect(copyTomlBtn.disabled).toBe(true)

      // Webhook setup footer link opens Data, History & Diagnostics exit endpoints
      const configWebhooksBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Configure exit webhooks in Data, History & Diagnostics'),
      )
      expect(configWebhooksBtn).toBeTruthy()
      await act(async () => {
        configWebhooksBtn.click()
      })
      expect(createTabSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining('options.html?tab=data&settings_only=true#personal-exit-endpoints'),
        }),
      )

      // Escape closes Export / Send popover
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(root.querySelector('[data-exits-popover="true"]')).toBeNull()

      // 2. Switching activeTab URL resets candidateNote & candidateTags
      await act(async () => {
        render(
          <PageContextBar
            activeTab={{ id: 2, url: 'https://example.com/a', title: 'Article A' }}
            attachedContext={null}
            config={{}}
            onAttachContext={() => {}}
            onClearContext={() => {}}
          />,
          root,
        )
      })
      await act(async () => {
        root.querySelector('[data-exits-toggle="true"]').click()
      })
      const noteInput = root.querySelector('input[aria-label="Source candidate note"]')
      const tagsInput = root.querySelector('input[aria-label="Source candidate tags"]')
      await act(async () => {
        noteInput.value = 'Strong benchmark'
        noteInput.dispatchEvent(new Event('input', { bubbles: true }))
        tagsInput.value = 'evals'
        tagsInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(noteInput.value).toBe('Strong benchmark')

      await act(async () => {
        render(
          <PageContextBar
            activeTab={{ id: 3, url: 'https://example.com/b', title: 'Article B' }}
            attachedContext={null}
            config={{}}
            onAttachContext={() => {}}
            onClearContext={() => {}}
          />,
          root,
        )
      })
      await act(tick)
      expect(root.querySelector('input[aria-label="Source candidate note"]').value).toBe('')
      expect(root.querySelector('input[aria-label="Source candidate tags"]').value).toBe('')
    } finally {
      Browser.tabs.create = prevCreate
    }
  })
})
