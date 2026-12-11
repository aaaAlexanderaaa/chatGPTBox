import { describe, expect, it, vi } from 'vitest'
import {
  normalizeDomainHost,
  normalizeDomainList,
  normalizeOutboundRedactionMode,
  normalizeSitePreferences,
} from '../src/config/native-chatgpt.mjs'
import {
  ACTIVATION_ONLY_KEYS,
  DOMAIN_CONFIG_KEYS,
  RUNTIME_STATE_KEYS,
  getResettableDefaults,
} from '../src/config/schema.mjs'
import { defaultConfig, EXCLUDED_TRANSFER_KEYS } from '../src/config/storage.mjs'
import { exportConfigPayload, sanitizeImportedConfig } from '../src/config/import-export.mjs'
import {
  createAssistantTaskStore,
  incrementDomainFunctionUsage,
  normalizeSourceUrl,
  resolveDualTrackEngine,
  sortFunctionsByDomainUsage,
} from '../src/services/assistant-tasks.mjs'
import { createAssistantTaskService } from '../src/background/assistant-task-service.mjs'
import { resolveActionBadge } from '../src/background/action-badge.mjs'
import { resolveExplicitSiteEngineOverride } from '../src/utils/site-engine.mjs'

function makeMemoryStorage(initial = {}) {
  const data = { ...initial }
  return {
    data,
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: data[keys] }
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((k) => [k, data[k]]))
      }
      if (keys && typeof keys === 'object') {
        const out = {}
        for (const [k, def] of Object.entries(keys)) {
          out[k] = Object.hasOwn(data, k) ? data[k] : def
        }
        return out
      }
      return { ...data }
    },
    async set(patch) {
      Object.assign(data, patch)
    },
  }
}

describe('WP-1 config schema, export/import, and domain normalization', () => {
  it('normalizes hostnames, domain lists, and site preferences safely', () => {
    expect(normalizeDomainHost('HTTPS://Claude.AI/chat/123')).toBe('claude.ai')
    expect(normalizeDomainHost('*.github.com:443/org')).toBe('github.com')
    expect(normalizeDomainHost('not a host!!')).toBe('')
    expect(
      normalizeDomainList(['Claude.ai', 'https://claude.ai/new', 'invalid host', 'github.com']),
    ).toEqual(['claude.ai', 'github.com'])
    expect(normalizeOutboundRedactionMode('redact')).toBe('redact')
    expect(normalizeOutboundRedactionMode('bogus')).toBe('off')
    expect(
      normalizeSitePreferences({
        'https://GitHub.com/': { engine: 'openai/gpt-5', redactOutbound: true, ignored: 1 },
        bad: { engine: 'x' },
      }),
    ).toEqual({
      'github.com': { engine: 'openai/gpt-5', redactOutbound: true },
    })
  })

  it('keeps functionUsageByDomain out of portable exports and resettable defaults', () => {
    expect(RUNTIME_STATE_KEYS.has('functionUsageByDomain')).toBe(true)
    expect(EXCLUDED_TRANSFER_KEYS.has('functionUsageByDomain')).toBe(true)
    expect(DOMAIN_CONFIG_KEYS.general).toContain('selectionTriggerMode')
    expect(DOMAIN_CONFIG_KEYS.general).toContain('inputDraftGuardEnabled')
    expect(DOMAIN_CONFIG_KEYS.engines).toContain('fastEngineSelection')
    expect(DOMAIN_CONFIG_KEYS.engines).toContain('deepEngineSelection')
    expect(ACTIVATION_ONLY_KEYS.has('redactionEnabledSites')).toBe(true)
    expect(EXCLUDED_TRANSFER_KEYS.has('redactionEnabledSites')).toBe(true)
    expect(DOMAIN_CONFIG_KEYS.privacy).toContain('outboundRedactionMode')
    expect(DOMAIN_CONFIG_KEYS.sites).toContain('mutedSites')

    const exported = exportConfigPayload({
      ...defaultConfig,
      selectionTriggerMode: 'modifier',
      mutedSites: ['figma.com'],
      functionUsageByDomain: { 'github.com': { 'builtin.code': 9 } },
    })
    expect(exported.selectionTriggerMode).toBe('modifier')
    expect(exported.mutedSites).toEqual(['figma.com'])
    expect(exported.functionUsageByDomain).toBeUndefined()

    const resetPatch = getResettableDefaults(defaultConfig, 'all')
    expect(resetPatch.selectionTriggerMode).toBe('minimal')
    expect(resetPatch.functionUsageByDomain).toBeUndefined()

    const sanitized = sanitizeImportedConfig({
      selectionTriggerMode: 'invalid',
      outboundRedactionMode: 'local_only',
      mutedSites: ['https://Docs.Google.com/doc/1'],
      redactionEnabledSites: ['claude.ai', 'not-valid!'],
      inputDraftGuardEnabled: false,
    })
    expect(sanitized.selectionTriggerMode).toBe('minimal')
    expect(sanitized.outboundRedactionMode).toBe('local_only')
    expect(sanitized.mutedSites).toEqual(['docs.google.com'])
    expect(sanitized.redactionEnabledSites).toBeUndefined()
    expect(sanitized.inputDraftGuardEnabled).toBe(false)
  })
})

describe('WP-1 URL normalization, dual-track engine resolver, and function sorting', () => {
  it('normalizes URLs by stripping tracking params and ordinary hashes while keeping SPA hash routes', () => {
    expect(normalizeSourceUrl('https://example.com/article/?utm_source=hn&b=2&a=1#section-3')).toBe(
      'https://example.com/article?a=1&b=2',
    )
    expect(normalizeSourceUrl('https://app.example.com/#/issues/42?utm_medium=email')).toBe(
      'https://app.example.com/#/issues/42?utm_medium=email',
    )
    expect(normalizeSourceUrl('chrome://extensions')).toBe('')
  })

  it('routes fast vs deep scopes to configured dual-track engines and exposes alternateEngine', () => {
    const config = {
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebEnabled: true,
      chatgptWebEnabledModels: ['gpt-6-thinking'],
      fastEngineSelection: 'openai/gpt-4.1-mini',
      deepEngineSelection: 'chatgptweb/gpt-6-thinking',
      l1Providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          format: 'openai-compat',
          enabled: true,
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test',
          models: [{ id: 'gpt-4.1-mini', enabled: true, source: 'manual' }],
        },
      ],
    }
    const fast = resolveDualTrackEngine({ scope: 'selection', output: 'chat', config })
    expect(fast.engine).toBe('openai/gpt-4.1-mini')
    expect(fast.track).toBe('fast')
    expect(fast.alternateEngine).toBe('chatgptweb/gpt-6-thinking')

    const deep = resolveDualTrackEngine({ scope: 'page', output: 'annotations', config })
    expect(deep.engine).toBe('chatgptweb/gpt-6-thinking')
    expect(deep.track).toBe('deep')
    expect(deep.alternateEngine).toBe('openai/gpt-4.1-mini')

    // Ordinary pages have no explicit site override, so dual-track and fnEngine work
    expect(resolveExplicitSiteEngineOverride(config, null)).toBe('')
    expect(resolveExplicitSiteEngineOverride(config, 'github')).toBe('')
    const withFnEngine = resolveDualTrackEngine({
      scope: 'selection',
      output: 'chat',
      fnEngine: 'chatgptweb/gpt-6-thinking',
      siteEngine: resolveExplicitSiteEngineOverride(config, null),
      config,
    })
    expect(withFnEngine.engine).toBe('chatgptweb/gpt-6-thinking')
    expect(withFnEngine.track).toBe('explicit')

    const siteOverrideCfg = {
      ...config,
      siteEngineOverrides: { github: { modelName: 'openai/gpt-4.1-mini' } },
    }
    expect(resolveExplicitSiteEngineOverride(siteOverrideCfg, 'github')).toBe('openai/gpt-4.1-mini')
  })

  it('ranks functions by per-domain usage frequency before global fallback', () => {
    const fns = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    let usage = incrementDomainFunctionUsage({}, 'github.com', 'c')
    usage = incrementDomainFunctionUsage(usage, 'github.com', 'c')
    usage = incrementDomainFunctionUsage(usage, 'example.com', 'b')
    expect(sortFunctionsByDomainUsage(fns, usage, 'github.com').map((f) => f.id)).toEqual([
      'c',
      'b',
      'a',
    ])
  })
})

describe('WP-1 persistent task store, background runner, and action badge priority', () => {
  it('persists active/completed tasks, reconciles orphans on restart, and preserves badge priority', async () => {
    const storage = makeMemoryStorage()
    const store = createAssistantTaskStore(storage)
    await store.upsert({ taskId: 't1', status: 'streaming', answer: 'partial', unread: false })
    await store.upsert({ taskId: 't2', status: 'completed', answer: 'done', unread: true })

    const reconciled = await store.reconcileOrphaned(new Set())
    const t1 = reconciled.find((item) => item.taskId === 't1')
    expect(t1.status).toBe('incomplete')
    expect(t1.outcome).toBe('incomplete')

    expect(resolveActionBadge({ dshWaiting: 2, rateLimited: true, unreadTasks: 5 }).text).toBe('2')
    expect(resolveActionBadge({ dshWaiting: 0, rateLimited: true, unreadTasks: 5 }).text).toBe(
      '429',
    )
    expect(resolveActionBadge({ dshWaiting: 0, rateLimited: false, unreadTasks: 3 }).text).toBe('3')
  })

  it('runs a background assistant task to completion even with no attached UI subscriber', async () => {
    const storage = makeMemoryStorage({
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebEnabled: true,
      chatgptWebEnabledModels: ['gpt-6-thinking'],
    })
    const fakeBrowser = {
      runtime: { id: 'ext-id', getURL: (p) => `chrome-extension://ext-id/${p}` },
      storage: { local: storage },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
    }
    const store = createAssistantTaskStore(storage)
    const executeApi = vi.fn(async (_session, port) => {
      port.postMessage({ accepted: true, started: true })
      port.postMessage({ answer: 'Hello ' })
      port.postMessage({
        answer: 'Hello world',
        finalContent: 'Hello world',
        done: true,
        outcome: 'completed',
      })
    })
    const service = createAssistantTaskService({
      executeApi,
      browser: fakeBrowser,
      store,
    })

    const receipt = await service.startTask(
      { prompt: 'Explain this', scope: 'selection', sourceUrl: 'https://example.com/doc' },
      { id: 'ext-id', tab: { id: 12, url: 'https://example.com/doc', title: 'Doc' } },
    )
    expect(receipt.taskId).toBeTruthy()
    await new Promise((r) => setTimeout(r, 30))

    const saved = await store.get(receipt.taskId)
    expect(saved.status).toBe('completed')
    expect(saved.finalContent).toBe('Hello world')
    expect(saved.unread).toBe(true)
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '1' })
  })

  it('updates a handed-off session with the terminal answer when a running task finishes after handoff', async () => {
    const storage = makeMemoryStorage({
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebEnabled: true,
      chatgptWebEnabledModels: ['gpt-6-thinking'],
    })
    const fakeBrowser = {
      runtime: { id: 'ext-id', getURL: (p) => `chrome-extension://ext-id/${p}` },
      storage: { local: storage },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
    }
    const sessions = new Map()
    const sessionStore = {
      createSession: vi.fn(async (s) => {
        sessions.set(s.sessionId, structuredClone(s))
        return { session: s, currentSessions: [...sessions.values()] }
      }),
      getSession: vi.fn(async (id) => ({
        session: sessions.get(id) ? structuredClone(sessions.get(id)) : undefined,
        currentSessions: [...sessions.values()],
      })),
      updateSession: vi.fn(async (s) => {
        sessions.set(s.sessionId, structuredClone(s))
        return [...sessions.values()]
      }),
    }
    let finishStream
    const executeApi = vi.fn(
      (_session, port) =>
        new Promise((resolve) => {
          port.postMessage({ accepted: true, started: true })
          port.postMessage({ answer: 'Partial...' })
          finishStream = () => {
            port.postMessage({
              answer: 'Complete final answer',
              finalContent: 'Complete final answer',
              done: true,
              outcome: 'completed',
            })
            resolve()
          }
        }),
    )
    const store = createAssistantTaskStore(storage)
    const service = createAssistantTaskService({
      executeApi,
      browser: fakeBrowser,
      store,
      sessionStore,
    })

    const receipt = await service.startTask(
      { prompt: 'Explain this', displayPrompt: 'Explain this', scope: 'selection' },
      { id: 'ext-id', tab: { id: 12, url: 'https://example.com/doc', title: 'Doc' } },
    )
    await new Promise((r) => setTimeout(r, 20))

    // Handoff while task is still streaming
    const handed = await service.handoffTaskToSession(receipt.taskId)
    expect(handed.sessionId).toBeTruthy()
    expect(sessions.get(handed.sessionId).handedOffTaskId).toBe(receipt.taskId)
    expect(sessions.get(handed.sessionId).conversationRecords[0].answer).toBe('Partial...')

    // Now finish the background task
    finishStream()
    await new Promise((r) => setTimeout(r, 40))

    // Handed-off session must now hold the final answer and clear handedOffTaskId
    const finalizedSession = sessions.get(handed.sessionId)
    expect(finalizedSession.conversationRecords[0].answer).toBe('Complete final answer')
    expect(finalizedSession.handedOffTaskId).toBeNull()
  })
})
