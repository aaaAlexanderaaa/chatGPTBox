// @vitest-environment jsdom
/* eslint-env node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import Browser from 'webextension-polyfill'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, vars) => {
      if (!vars || typeof vars !== 'object') return key
      return String(key).replace(/\{\{(\w+)\}\}/g, (match, name) =>
        Object.hasOwn(vars, name) && vars[name] !== undefined ? String(vars[name]) : match,
      )
    },
    i18n: { language: 'en' },
  }),
}))

vi.mock('../src/services/clients/gemini-web/history-transfer.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    importGeminiHistoryData: vi.fn((...args) => actual.importGeminiHistoryData(...args)),
  }
})

vi.mock('../src/popup/file-transfer.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    pickJsonFiles: vi.fn((...args) => actual.pickJsonFiles(...args)),
  }
})

import { RuntimeMessage } from '../src/protocol/messages.mjs'
import { CHATGPT_WEB_CONVERSATION_META_KEY } from '../src/services/clients/chatgpt-web/conversation-cache.mjs'
import {
  GEMINI_WEB_CONVERSATION_INDEX_KEY,
  GEMINI_WEB_CONVERSATION_META_KEY,
  geminiSnapshotStorageKey,
} from '../src/services/clients/gemini-web/history-cache.mjs'
import { importGeminiHistoryData } from '../src/services/clients/gemini-web/history-transfer.mjs'
import GeminiHistoryBrowser from '../src/components/GeminiHistoryBrowser/index.jsx'
import { HistorySyncSection as ChatgptHistorySyncSection } from '../src/popup/components/chatgpt-web/HistorySyncSection.jsx'
import { HistorySyncSection } from '../src/popup/components/gemini-web/HistorySyncSection.jsx'
import { HistoryHydrateSection } from '../src/popup/components/gemini-web/HistoryHydrateSection.jsx'
import { HistoryBackupSection } from '../src/popup/components/gemini-web/HistoryBackupSection.jsx'
import { GeminiWebTab } from '../src/popup/components/GeminiWebTab.jsx'
import { DataDiagnosticsPage } from '../src/options/pages/DataDiagnosticsPage.jsx'
import { openFullSettingsTab } from '../src/popup/PopupNew.jsx'
import {
  buildChatgptHistoryVolumeFilename,
  buildGeminiHistoryVolumeFilename,
  downloadGeminiHistoryVolumes,
  pickJsonFiles,
} from '../src/popup/file-transfer.mjs'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function readBlobText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'))
    reader.readAsText(blob)
  })
}

function createMemoryStorageMock(initial = {}) {
  const store = new Map(Object.entries(structuredClone(initial)))
  const listeners = new Set()
  const get = vi.fn(async (keys) => {
    if (keys == null) return Object.fromEntries([...store.entries()])
    if (typeof keys === 'string') {
      return store.has(keys) ? { [keys]: structuredClone(store.get(keys)) } : {}
    }
    if (Array.isArray(keys)) {
      const out = {}
      for (const k of keys) {
        if (store.has(k)) out[k] = structuredClone(store.get(k))
      }
      return out
    }
    const out = {}
    for (const [k, fallback] of Object.entries(keys)) {
      out[k] = store.has(k) ? structuredClone(store.get(k)) : fallback
    }
    return out
  })
  const set = vi.fn(async (patch) => {
    const changes = {}
    for (const [k, v] of Object.entries(patch)) {
      changes[k] = { oldValue: store.get(k), newValue: structuredClone(v) }
      store.set(k, structuredClone(v))
    }
    for (const fn of listeners) fn(changes, 'local')
  })
  const getKeys = vi.fn(async () => [...store.keys()])
  return {
    store,
    get,
    set,
    getKeys,
    onChanged: {
      addListener: vi.fn((fn) => listeners.add(fn)),
      removeListener: vi.fn((fn) => listeners.delete(fn)),
    },
    emitChange(changes) {
      for (const fn of listeners) fn(changes, 'local')
    },
  }
}

let root
let origStorageGet
let origStorageSet
let origStorageGetKeys
let origStorageOnChanged
let origLocalOnChanged
let origCreateObjectURL
let origRevokeObjectURL

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')
  origStorageGet = Browser.storage.local.get
  origStorageSet = Browser.storage.local.set
  origStorageGetKeys = Browser.storage.local.getKeys
  origStorageOnChanged = Browser.storage.onChanged
  origLocalOnChanged = Browser.storage.local.onChanged
  origCreateObjectURL = URL.createObjectURL
  origRevokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = vi.fn(() => 'blob:mock-url')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  act(() => render(null, root))
  Browser.storage.local.get = origStorageGet
  Browser.storage.local.set = origStorageSet
  Browser.storage.local.getKeys = origStorageGetKeys
  Browser.storage.onChanged = origStorageOnChanged
  Browser.storage.local.onChanged = origLocalOnChanged
  URL.createObjectURL = origCreateObjectURL
  URL.revokeObjectURL = origRevokeObjectURL
  vi.restoreAllMocks()
})

describe('Gemini history file transfer helpers & PopupNew section anchor', () => {
  it('builds Gemini volume filenames with chatgptbox-gemini-history prefix while preserving ChatGPT filenames', async () => {
    expect(buildGeminiHistoryVolumeFilename('2026-12-28T10:00:00.000Z', 1, 3)).toBe(
      'chatgptbox-gemini-history-2026-12-28T10-00-00-000Z-part01-of-03.json',
    )
    expect(buildChatgptHistoryVolumeFilename('2026-12-28T10:00:00.000Z', 2, 3)).toBe(
      'chatgptbox-chatgpt-history-2026-12-28T10-00-00-000Z-part02-of-03.json',
    )

    const downloadedNames = []
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      downloadedNames.push(this.download)
    }
    try {
      const res = await downloadGeminiHistoryVolumes(
        {
          volumes: [
            {
              exportedAt: '2026-12-28T10:00:00.000Z',
              volume: { index: 1, count: 1 },
              index: {},
              snapshots: {},
            },
          ],
        },
        { delayMs: 0 },
      )
      expect(res.count).toBe(1)
      expect(downloadedNames).toEqual([
        'chatgptbox-gemini-history-2026-12-28T10-00-00-000Z-part01-of-01.json',
      ])
    } finally {
      HTMLAnchorElement.prototype.click = origClick
    }
  })

  it('includes #section hash in openFullSettingsTab when section is supplied', async () => {
    const prevCreate = Browser.tabs.create
    const createSpy = vi.fn(async () => ({ id: 77 }))
    Browser.tabs.create = createSpy
    vi.spyOn(Browser.tabs, 'query').mockResolvedValue([])
    try {
      await openFullSettingsTab('data', 'gemini-history-library')
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining('options.html?tab=data&settings_only=true#gemini-history-library'),
        }),
      )
    } finally {
      Browser.tabs.create = prevCreate
    }
  })
})

describe('GeminiHistoryBrowser', () => {
  it('filters, searches, previews cached snapshot, refreshes from Gemini, and exports Markdown/JSON', async () => {
    const convA = {
      id: 'c_alpha1234',
      title: 'Alpha Pinned Research',
      pinned: true,
      updatedAt: '2026-12-28T09:00:00.000Z',
      hasSnapshot: true,
      completeness: 'complete',
      messageCount: 2,
      turnCount: 1,
    }
    const convB = {
      id: 'c_beta5678',
      title: 'Beta Missing Body',
      pinned: false,
      updatedAt: '2026-12-27T09:00:00.000Z',
      hasSnapshot: false,
      completeness: null,
      messageCount: 0,
      turnCount: 0,
    }
    const convC = {
      id: 'c_gamma9012',
      title: 'Gamma Partial History',
      pinned: false,
      updatedAt: '2026-12-26T09:00:00.000Z',
      hasSnapshot: true,
      completeness: 'partial',
      messageCount: 2,
      turnCount: 1,
    }
    const snapshotA = {
      conversationId: 'c_alpha1234',
      title: 'Alpha Pinned Research',
      pinned: true,
      updatedAt: '2026-12-28T09:00:00.000Z',
      completeness: 'complete',
      messages: [
        { id: 't1/user', role: 'user', content: 'Explain Gemini batch protocol' },
        { id: 't1/assistant', role: 'assistant', content: 'It uses MaZiqc and hNvQHb.' },
      ],
    }

    const mem = createMemoryStorageMock({
      [GEMINI_WEB_CONVERSATION_INDEX_KEY]: {
        [convA.id]: convA,
        [convB.id]: convB,
        [convC.id]: convC,
      },
      [geminiSnapshotStorageKey(convA.id)]: snapshotA,
    })
    Browser.storage.local.get = mem.get
    Browser.storage.local.set = mem.set
    Browser.storage.local.getKeys = mem.getKeys

    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockImplementation(async (msg) => {
      if (msg?.type === RuntimeMessage.GeminiWebReadConversationForExport) {
        if (msg.data?.refresh) {
          return {
            ...snapshotA,
            messages: [
              ...snapshotA.messages,
              { id: 't2/assistant', role: 'assistant', content: 'Freshly refreshed turn.' },
            ],
          }
        }
        return snapshotA
      }
      return null
    })

    const copiedTexts = []
    const origClipboard = navigator.clipboard
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async (text) => copiedTexts.push(text)) },
    })

    const downloaded = []
    const capturedBlobs = []
    URL.createObjectURL = vi.fn((blob) => {
      capturedBlobs.push(blob)
      return `blob:mock-url-${capturedBlobs.length}`
    })
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      downloaded.push({ name: this.download, blob: capturedBlobs[capturedBlobs.length - 1] })
    }

    try {
      await act(async () => {
        render(<GeminiHistoryBrowser />, root)
      })
      await act(tick)
      await act(tick)

      expect(root.textContent).toContain('Alpha Pinned Research')
      expect(root.textContent).toContain('Beta Missing Body')
      expect(root.textContent).toContain('Gamma Partial History')

      // Filter by Pinned
      const filterSelect = root.querySelector('select[aria-label="Gemini conversation filter"]')
      await act(async () => {
        filterSelect.value = 'pinned'
        filterSelect.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await act(tick)
      expect(root.textContent).toContain('Alpha Pinned Research')
      expect(root.textContent).not.toContain('Beta Missing Body')

      // Filter by Partial
      await act(async () => {
        filterSelect.value = 'partial'
        filterSelect.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await act(tick)
      expect(root.textContent).toContain('Gamma Partial History')
      expect(root.textContent).not.toContain('Alpha Pinned Research')

      // Filter back to All and click Alpha to preview
      await act(async () => {
        filterSelect.value = 'all'
        filterSelect.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await act(tick)

      const alphaBtn = [...root.querySelectorAll('button.history-browser-title')].find((b) =>
        b.textContent.includes('Alpha Pinned Research'),
      )
      expect(
        root.querySelector('.history-browser-list[role="region"][aria-label="Gemini conversation list"]'),
      ).not.toBeNull()
      expect(
        root.querySelector(
          '.history-browser-preview[role="region"][aria-label="Gemini conversation preview"]',
        ),
      ).not.toBeNull()
      await act(async () => {
        alphaBtn.click()
      })
      await act(tick)
      await act(tick)

      expect(alphaBtn.getAttribute('aria-current')).toBe('true')
      const betaBtn = [...root.querySelectorAll('button.history-browser-title')].find((b) =>
        b.textContent.includes('Beta Missing Body'),
      )
      expect(betaBtn.getAttribute('aria-current')).toBeNull()

      expect(sendSpy).toHaveBeenCalledWith({
        type: RuntimeMessage.GeminiWebReadConversationForExport,
        data: { reference: 'c_alpha1234', cachedOnly: true },
      })
      expect(root.textContent).toContain('It uses MaZiqc and hNvQHb.')

      // Refresh from Gemini
      const refreshBtn = [...root.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Refresh from Gemini',
      )
      await act(async () => {
        refreshBtn.click()
      })
      await act(tick)
      await act(tick)
      expect(sendSpy).toHaveBeenCalledWith({
        type: RuntimeMessage.GeminiWebReadConversationForExport,
        data: { reference: 'c_alpha1234', refresh: true },
      })
      expect(root.textContent).toContain('Freshly refreshed turn.')

      // Direct gemini.google.com/app/... URL lookup + Copy Markdown
      const refInput = root.querySelector('input[aria-label="Gemini conversation ID or link"]')
      await act(async () => {
        refInput.value = 'https://gemini.google.com/app/alpha1234'
        refInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(tick)

      const copyMdBtn = [...root.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Copy Markdown',
      )
      await act(async () => {
        copyMdBtn.click()
      })
      await act(tick)
      await act(tick)
      expect(copiedTexts[0]).toContain('source: gemini-web')
      expect(copiedTexts[0]).toContain('conversation_id: c_alpha1234')

      // Download Markdown + Download JSON
      const dlMdBtn = [...root.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Download Markdown',
      )
      const dlJsonBtn = [...root.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Download JSON',
      )
      await act(async () => {
        dlMdBtn.click()
      })
      await act(tick)
      await act(async () => {
        dlJsonBtn.click()
      })
      await act(tick)
      const mdEntry = downloaded.find(
        (item) => item.name.startsWith('gemini-') && item.name.endsWith('.md'),
      )
      const jsonEntry = downloaded.find(
        (item) => item.name.startsWith('gemini-') && item.name.endsWith('.json'),
      )
      expect(mdEntry).toBeTruthy()
      expect(jsonEntry).toBeTruthy()
      const exportedJson = JSON.parse(await readBlobText(jsonEntry.blob))
      expect(exportedJson).toMatchObject({
        format: 'chatgptbox.gemini-web-conversation',
        scope: 'gemini-web-history',
        schemaVersion: 1,
        conversation: expect.objectContaining({
          conversationId: 'c_alpha1234',
          url: 'https://gemini.google.com/app/alpha1234',
        }),
      })
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: origClipboard })
      HTMLAnchorElement.prototype.click = origClick
    }
  })
})

describe('Gemini HistorySyncSection, HistoryHydrateSection, and HistoryBackupSection', () => {
  it('renders HTTP 429 unlock button and dispatches GeminiWebUnlockConversationSync, plus start/stop sync', async () => {
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({})
    const updateConfig = vi.fn()
    const onMetaChanged = vi.fn()

    await act(async () => {
      render(
        <HistorySyncSection
          config={{
            geminiWebEnabled: true,
            geminiWebHistorySyncEnabled: true,
            geminiWebHistoryAutoSyncMode: 'fixed',
            geminiWebHistorySyncRpm: 6,
            geminiWebHistorySyncIntervalHours: 12,
            geminiWebHistorySyncOnlyWhenIdle: true,
          }}
          updateConfig={updateConfig}
          historySyncMeta={{
            safetyLock: { reason: 'rate_limited', status: 429 },
            syncState: { status: 'rate_limited', itemsFetched: 40, pagesCompleted: 1 },
            requestStats: { total: 5, list: 5, detail: 0, rateLimited: 1, recent: [], hourly: {} },
          }}
          historyLibraryStats={{
            conversationCount: 40,
            pinnedCount: 2,
            snapshotCount: 10,
            completeSnapshotCount: 8,
            partialSnapshotCount: 2,
            missingBodyCount: 30,
          }}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })

    expect(root.textContent).toContain('Normal Gemini chats still work')
    expect(root.textContent).toContain('40 conversations (2 pinned)')
    const unlockBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Unlock after reviewing settings'),
    )
    expect(unlockBtn).toBeTruthy()
    await act(async () => {
      unlockBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebUnlockConversationSync,
    })
    expect(onMetaChanged).toHaveBeenCalled()

    // Re-render unlocked and start full list sync
    await act(async () => {
      render(
        <HistorySyncSection
          config={{
            geminiWebEnabled: true,
            geminiWebHistorySyncEnabled: true,
            geminiWebHistoryAutoSyncMode: 'adaptive',
            geminiWebHistorySyncRpm: 6,
            geminiWebHistorySyncOnlyWhenIdle: true,
          }}
          updateConfig={updateConfig}
          historySyncMeta={{
            safetyLock: null,
            syncState: { status: 'idle' },
            requestStats: { total: 0, list: 0, detail: 0, rateLimited: 0, recent: [], hourly: {} },
          }}
          historyLibraryStats={null}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })
    const startBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Start full list sync'),
    )
    await act(async () => {
      startBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebSyncConversations,
      data: {
        mode: 'full',
        automatic: false,
        reason: 'manual_full_sync',
        resume: false,
      },
    })
  })

  it('always shows HTTP 429 unlock banner even when history sync toggle is OFF for both Gemini and ChatGPT, and handles pause_requested cleanly', async () => {
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({})
    const onMetaChanged = vi.fn()

    // 1. Gemini sync OFF + 429 locked -> unlock banner STILL visible with role="alert"
    await act(async () => {
      render(
        <HistorySyncSection
          config={{
            geminiWebEnabled: true,
            geminiWebHistorySyncEnabled: false,
          }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            safetyLock: { reason: 'rate_limited', status: 429 },
            syncState: { status: 'rate_limited' },
            lastSyncError: 'HTTP 429: Gemini history synchronization was stopped',
          }}
          historyLibraryStats={null}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })
    const gemAlert = root.querySelector('[data-gemini-history-rate-limited="true"]')
    expect(gemAlert).not.toBeNull()
    expect(gemAlert.getAttribute('role')).toBe('alert')
    const gemUnlockBtn = [...gemAlert.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Unlock after reviewing settings'),
    )
    expect(gemUnlockBtn).toBeTruthy()
    await act(async () => {
      gemUnlockBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebUnlockConversationSync,
    })

    // 2. ChatGPT sync OFF + 429 locked -> unlock banner STILL visible with role="alert"
    act(() => render(null, root))
    sendSpy.mockClear()
    await act(async () => {
      render(
        <ChatgptHistorySyncSection
          config={{
            chatgptWebHistorySyncEnabled: false,
          }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            safetyLock: { reason: 'rate_limited', status: 429 },
            syncState: { status: 'rate_limited' },
            lastSyncError: 'HTTP 429: ChatGPT history synchronization was stopped',
          }}
          historyLibraryStats={null}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })
    const chatgptAlert = root.querySelector('[data-chatgpt-history-rate-limited="true"]')
    expect(chatgptAlert).not.toBeNull()
    expect(chatgptAlert.getAttribute('role')).toBe('alert')
    const chatgptUnlockBtn = [...chatgptAlert.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Unlock after reviewing settings'),
    )
    expect(chatgptUnlockBtn).toBeTruthy()
    await act(async () => {
      chatgptUnlockBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.ChatgptWebUnlockConversationSync,
    })

    // 3. Gemini pause_requested: Start disabled, Resume hidden, Stop disabled, error alert styled
    act(() => render(null, root))
    await act(async () => {
      render(
        <HistorySyncSection
          config={{
            geminiWebEnabled: true,
            geminiWebHistorySyncEnabled: true,
          }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            safetyLock: null,
            syncState: { status: 'pause_requested' },
            lastSyncError: 'Another Gemini history sync or hydration task is already running.',
          }}
          historyLibraryStats={null}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })
    const startBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Start full list sync'),
    )
    const resumeBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Resume',
    )
    const stoppingBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'pause_requested',
    )
    expect(startBtn.disabled).toBe(true)
    expect(resumeBtn).toBeUndefined()
    expect(stoppingBtn).toBeTruthy()
    expect(stoppingBtn.disabled).toBe(true)
    const errEl = root.querySelector('[role="alert"].text-destructive')
    expect(errEl?.textContent).toContain(
      'Another Gemini history sync or hydration task is already running.',
    )
  })

  it('disables Retry failed when rate-limited and hides Resume during pause_requested in HistoryHydrateSection', async () => {
    await act(async () => {
      render(
        <HistoryHydrateSection
          config={{ geminiWebEnabled: true }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            safetyLock: { reason: 'rate_limited', status: 429 },
            hydrateState: { status: 'pause_requested' },
            lastHydrateError: 'HTTP 429: Gemini history hydration was stopped',
            hydrateFailures: {
              c_fail0002: {
                conversationId: 'c_fail0002',
                title: 'Locked Failure',
                error: 'timeout',
              },
            },
          }}
          onMetaChanged={vi.fn()}
        />,
        root,
      )
    })
    const startBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Start body backup'),
    )
    const resumeBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Resume',
    )
    const retryBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Retry failed',
    )
    expect(startBtn.disabled).toBe(true)
    expect(resumeBtn).toBeUndefined()
    expect(retryBtn.disabled).toBe(true)
    expect(root.querySelector('[role="alert"].text-destructive')?.textContent).toContain(
      'HTTP 429: Gemini history hydration was stopped',
    )

    // Even when hydrateState is idle, isRateLimited alone must disable Retry failed
    await act(async () => {
      render(
        <HistoryHydrateSection
          config={{ geminiWebEnabled: true }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            safetyLock: { reason: 'rate_limited', status: 429 },
            hydrateState: { status: 'idle' },
            hydrateFailures: {
              c_fail0002: {
                conversationId: 'c_fail0002',
                title: 'Locked Failure',
                error: 'timeout',
              },
            },
          }}
          onMetaChanged={vi.fn()}
        />,
        root,
      )
    })
    const retryBtnWhenIdleLocked = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Retry failed',
    )
    expect(retryBtnWhenIdleLocked.disabled).toBe(true)
  })

  it('dispatches hydrate start, reset circuit, retry failed, and clear failed messages', async () => {
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({})
    const onMetaChanged = vi.fn()

    await act(async () => {
      render(
        <HistoryHydrateSection
          config={{
            geminiWebEnabled: true,
            geminiWebHistoryHydrateOrder: 'oldest',
            geminiWebHistoryHydrateLimit: 25,
            geminiWebHistoryHydrateRetryCount: 2,
            geminiWebHistoryHydrateRefreshListFirst: true,
          }}
          updateConfig={vi.fn()}
          historySyncMeta={{
            hydrateState: { status: 'circuit_open', hydrated: 3, skippedFresh: 1, failed: 5 },
            hydrateFailures: {
              c_fail0001: {
                conversationId: 'c_fail0001',
                title: 'Failed Thread',
                error: 'timeout',
                failedAt: '2026-12-28T09:00:00.000Z',
              },
            },
          }}
          onMetaChanged={onMetaChanged}
        />,
        root,
      )
    })

    const resetBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Reset circuit',
    )
    const retryBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Retry failed',
    )
    const clearBtn = [...root.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Clear failed',
    )
    await act(async () => {
      resetBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebResetHydrateCircuit,
    })

    await act(async () => {
      retryBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebRetryHydrateFailure,
      data: { conversationId: 'c_fail0001' },
    })

    await act(async () => {
      clearBtn.click()
    })
    await act(tick)
    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.GeminiWebClearHydrateFailures,
    })
  })

  it('exports Gemini history volumes via HistoryBackupSection', async () => {
    const mem = createMemoryStorageMock({
      [GEMINI_WEB_CONVERSATION_INDEX_KEY]: {
        c_export01: {
          id: 'c_export01',
          title: 'Exportable Chat',
          pinned: false,
          updatedAt: '2026-12-28T08:00:00.000Z',
          hasSnapshot: true,
          completeness: 'complete',
          messageCount: 2,
          turnCount: 1,
        },
      },
      [geminiSnapshotStorageKey('c_export01')]: {
        conversationId: 'c_export01',
        title: 'Exportable Chat',
        completeness: 'complete',
        messages: [
          { id: 't1/user', role: 'user', content: 'Hi' },
          { id: 't1/assistant', role: 'assistant', content: 'Hello' },
        ],
      },
    })
    Browser.storage.local.get = mem.get
    Browser.storage.local.set = mem.set
    Browser.storage.local.getKeys = mem.getKeys

    const downloaded = []
    const capturedBlobs = []
    URL.createObjectURL = vi.fn((blob) => {
      capturedBlobs.push(blob)
      return `blob:mock-url-${capturedBlobs.length}`
    })
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      downloaded.push({ name: this.download, blob: capturedBlobs[capturedBlobs.length - 1] })
    }

    const onStatsChanged = vi.fn()
    try {
      await act(async () => {
        render(
          <HistoryBackupSection onStatsChanged={onStatsChanged} onMetaChanged={vi.fn()} />,
          root,
        )
      })
      await act(tick)
      const exportBtn = [...root.querySelectorAll('button')].find((b) =>
        b.textContent.includes('Export Gemini History'),
      )
      await act(async () => {
        exportBtn.click()
      })
      await act(tick)
      await act(tick)
      const volumeEntry = downloaded.find((n) => n.name.startsWith('chatgptbox-gemini-history-'))
      expect(volumeEntry).toBeTruthy()
      const exportedVolume = JSON.parse(await readBlobText(volumeEntry.blob))
      expect(exportedVolume.format).toBe('chatgptbox.gemini-web-history')
      expect(root.textContent).toContain('Exported Gemini history: 1 conversations, 1 snapshots')
      expect(onStatsChanged).toHaveBeenCalled()
    } finally {
      HTMLAnchorElement.prototype.click = origClick
    }
  })

  it('shows amber missing-volume warning banner on partial-volume import in HistoryBackupSection', async () => {
    pickJsonFiles.mockResolvedValueOnce([
      {
        text: async () =>
          JSON.stringify({
            format: 'chatgptbox.gemini-web-history',
            schemaVersion: 1,
            exportId: 'exp-partial',
            volume: { index: 1, count: 3 },
            index: { c_part01: { id: 'c_part01', title: 'Part 1' } },
            snapshots: {},
          }),
      },
    ])
    importGeminiHistoryData.mockResolvedValueOnce({
      keysWritten: 1,
      importedConversations: 1,
      importedSnapshots: 0,
      missingVolumes: [2, 3],
      expectedVolumeCount: 3,
      after: { conversationCount: 1, snapshotCount: 0 },
    })

    const onMetaChanged = vi.fn()
    await act(async () => {
      render(
        <HistoryBackupSection onStatsChanged={vi.fn()} onMetaChanged={onMetaChanged} />,
        root,
      )
    })
    await act(tick)
    const importBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Import Gemini History'),
    )
    expect(importBtn.parentElement.className).toContain('flex-wrap')
    await act(async () => {
      importBtn.click()
    })
    await act(tick)
    await act(tick)

    const alertBanner = root.querySelector('[role="alert"]')
    expect(alertBanner).not.toBeNull()
    expect(alertBanner.textContent).toContain('Some backup volumes were missing (volume 2, 3 of 3)')
    expect(onMetaChanged).toHaveBeenCalled()
  })
})

describe('DataDiagnosticsPage and GeminiWebTab integration', () => {
  it('mounts both ChatGPT and Gemini history libraries in DataDiagnosticsPage and reconciles Gemini hydrate state', async () => {
    const prevManifest = Browser.runtime.getManifest
    Browser.runtime.getManifest = () => ({ version: '6.1.0', manifest_version: 3 })
    const mem = createMemoryStorageMock({
      sessions: [],
      [GEMINI_WEB_CONVERSATION_META_KEY]: {
        syncState: { status: 'idle' },
        hydrateState: { status: 'idle' },
      },
    })
    Browser.storage.local.get = mem.get
    Browser.storage.local.set = mem.set
    Browser.storage.local.getKeys = mem.getKeys
    Browser.storage.onChanged = mem.onChanged
    Browser.storage.local.onChanged = mem.onChanged
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({ ok: true })

    try {
      await act(async () => {
        render(
          <DataDiagnosticsPage
            config={{
              chatgptWebHistorySyncEnabled: true,
              geminiWebEnabled: true,
              geminiWebHistorySyncEnabled: true,
            }}
            updateConfig={vi.fn()}
            expandedSection="gemini-history-library"
            openNonce={1}
          />,
          root,
        )
      })
      await act(tick)
      await act(tick)

      expect(root.querySelector('#chatgpt-history-library')).not.toBeNull()
      expect(root.querySelector('#gemini-history-library')).not.toBeNull()
      expect(root.textContent).toContain('ChatGPT Web History Library & Sync')
      expect(root.textContent).toContain('Gemini Web History Library & Sync')
      expect(sendSpy).toHaveBeenCalledWith({ type: RuntimeMessage.GeminiWebReconcileHydrate })
      expect(root.querySelector('[data-gemini-history-browser="true"]')).not.toBeNull()
    } finally {
      Browser.runtime.getManifest = prevManifest
    }
  })

  it('surfaces HTTP 429 rate-limit status inside collapsed Disclosure summaries for both ChatGPT and Gemini history libraries', async () => {
    const prevManifest = Browser.runtime.getManifest
    Browser.runtime.getManifest = () => ({ version: '6.1.0', manifest_version: 3 })
    const mem = createMemoryStorageMock({
      sessions: [],
      [CHATGPT_WEB_CONVERSATION_META_KEY]: {
        safetyLock: { reason: 'rate_limited', status: 429 },
      },
      [GEMINI_WEB_CONVERSATION_META_KEY]: {
        safetyLock: { reason: 'rate_limited', status: 429 },
      },
    })
    Browser.storage.local.get = mem.get
    Browser.storage.local.set = mem.set
    Browser.storage.local.getKeys = mem.getKeys
    Browser.storage.onChanged = mem.onChanged
    Browser.storage.local.onChanged = mem.onChanged

    try {
      await act(async () => {
        render(
          <DataDiagnosticsPage
            config={{
              chatgptWebHistorySyncEnabled: false,
              geminiWebHistorySyncEnabled: false,
            }}
            updateConfig={vi.fn()}
          />,
          root,
        )
      })
      await act(tick)
      await act(tick)

      const chatgptSection = root.querySelector('#chatgpt-history-library')
      const geminiSection = root.querySelector('#gemini-history-library')
      expect(chatgptSection.querySelector('button').getAttribute('aria-expanded')).toBe('false')
      expect(geminiSection.querySelector('button').getAttribute('aria-expanded')).toBe('false')
      expect(chatgptSection.textContent).toContain('Rate-limited (429)')
      expect(geminiSection.textContent).toContain('Rate-limited (429)')

      // Clearing Gemini safetyLock via storage.onChanged clears the summary badge live
      await act(async () => {
        mem.emitChange({
          [GEMINI_WEB_CONVERSATION_META_KEY]: { newValue: { safetyLock: null } },
        })
      })
      await act(tick)
      expect(chatgptSection.textContent).toContain('Rate-limited (429)')
      expect(geminiSection.textContent).not.toContain('Rate-limited (429)')
    } finally {
      Browser.runtime.getManifest = prevManifest
    }
  })

  it('renders Data, History & Diagnostics quick link card in GeminiWebTab', async () => {
    const onOpenData = vi.fn()
    await act(async () => {
      render(
        <GeminiWebTab
          config={{ geminiWebEnabled: true, geminiWebReady: true }}
          updateConfig={vi.fn()}
          onOpenData={onOpenData}
        />,
        root,
      )
    })
    expect(root.textContent).toContain(
      'History sync, local history backups, and export for Gemini Web live in Data, History & Diagnostics.',
    )
    const linkBtn = [...root.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Open Data, History & Diagnostics'),
    )
    expect(linkBtn).toBeTruthy()
    await act(async () => {
      linkBtn.click()
    })
    expect(onOpenData).toHaveBeenCalledTimes(1)
  })
})
