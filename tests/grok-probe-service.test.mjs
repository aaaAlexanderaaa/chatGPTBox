import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  applyGrokProbeFromParts,
  fetchGrokProbeOnTab,
  registerGrokProbe,
  triggerManualGrokProbe,
} from '../src/background/grok-probe-service.mjs'

describe('applyGrokProbeFromParts', () => {
  it('clears state when cookies are missing', () => {
    expect(applyGrokProbeFromParts({ cookies: [] })).toMatchObject({
      grokWebSignedIn: false,
      grokWebAccountModels: [],
    })
  })

  it('hard-confirms from session + rate limit JSON', () => {
    const cfg = applyGrokProbeFromParts({
      cookies: [{ name: 'sso', value: 'x' }],
      sessionJson: { user: { userId: 'u1' } },
      rateLimitJson: { tier: 'heavy' },
    })
    expect(cfg.grokWebSignedIn).toBe(true)
    expect(cfg.grokWebAccountTier).toBe('heavy')
    expect(cfg.grokWebAccountModels).toContain('grok-chat-heavy')
  })

  it('cookies without session JSON stay optimistic without inventing tier', () => {
    expect(
      applyGrokProbeFromParts({
        cookies: [{ name: 'sso', value: 'x' }],
      }),
    ).toEqual({
      grokWebSignedIn: true,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })

  it('signed-out session clears config even when cookies exist', () => {
    expect(
      applyGrokProbeFromParts({
        cookies: [{ name: 'sso', value: 'x' }],
        sessionJson: { status: 'unauthenticated' },
        rateLimitJson: { tier: 'heavy' },
      }),
    ).toMatchObject({
      grokWebSignedIn: false,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })
})

describe('probe source safety', () => {
  it('does not create tabs', () => {
    const src = readFileSync(
      new URL('../src/background/grok-probe-service.mjs', import.meta.url),
      'utf8',
    )
    expect(src).not.toMatch(/tabs\.create/)
    expect(src).not.toMatch(/conversations\/new/)
  })
})

function createProbeHarness({ cookies = [], tabs = [], fetchOnTab, grokWebEnabled = true } = {}) {
  const setUserConfig = vi.fn(async () => {})
  const getUserConfig = vi.fn(async () => ({ grokWebEnabled }))
  const cookieListeners = []
  const tabListeners = []
  const cookiesApi = {
    getAll: vi.fn(async () => cookies),
    onChanged: {
      addListener: (fn) => cookieListeners.push(fn),
    },
  }
  const tabsApi = {
    query: vi.fn(async () => tabs),
    onUpdated: {
      addListener: (fn) => tabListeners.push(fn),
    },
  }
  const storageListeners = []
  const storageApi = {
    onChanged: {
      addListener: (fn) => storageListeners.push(fn),
    },
  }
  const fetchImpl = vi.fn()
  registerGrokProbe({
    cookiesApi,
    tabsApi,
    storageApi,
    fetchImpl,
    fetchOnTab:
      fetchOnTab ||
      (async () => ({
        sessionJson: { user: { userId: 'u1' } },
        rateLimitJson: { tier: 'basic' },
      })),
    setUserConfig,
    getUserConfig,
  })
  return {
    setUserConfig,
    getUserConfig,
    cookiesApi,
    tabsApi,
    storageApi,
    fetchImpl,
    cookieListeners,
    tabListeners,
    storageListeners,
  }
}

describe('registerGrokProbe', () => {
  it('writes signed-out config when cookies are missing', async () => {
    const { setUserConfig } = createProbeHarness({ cookies: [] })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalled())
    expect(setUserConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        grokWebSignedIn: false,
        grokWebAccountModels: [],
      }),
    )
  })

  it('hard-confirms via fetchOnTab when a grok.com tab exists', async () => {
    const fetchOnTab = vi.fn(async () => ({
      sessionJson: { user: { userId: 'u1' } },
      rateLimitJson: { tier: 'super' },
    }))
    const { setUserConfig } = createProbeHarness({
      cookies: [{ name: 'sso', value: 'x' }],
      tabs: [{ id: 7, url: 'https://grok.com/chat' }],
      fetchOnTab,
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalled())
    expect(fetchOnTab).toHaveBeenCalledWith(7)
    expect(setUserConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        grokWebSignedIn: true,
        grokWebAccountTier: 'super',
      }),
    )
  })

  it('stays optimistic without inventing tier when cookies exist but no grok tab', async () => {
    const fetchOnTab = vi.fn()
    const { setUserConfig } = createProbeHarness({
      cookies: [{ name: 'sso', value: 'x' }],
      tabs: [{ id: 1, url: 'https://example.com/' }],
      fetchOnTab,
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalled())
    expect(fetchOnTab).not.toHaveBeenCalled()
    expect(setUserConfig).toHaveBeenCalledWith({
      grokWebSignedIn: true,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })

  it('stays optimistic when a grok tab exists but fetchOnTab throws', async () => {
    const { setUserConfig } = createProbeHarness({
      cookies: [{ name: 'sso', value: 'x' }],
      tabs: [{ id: 7, url: 'https://grok.com/?chatgptbox_proxy=1' }],
      fetchOnTab: async () => {
        throw new Error('tab not ready')
      },
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalled())
    expect(setUserConfig).toHaveBeenCalledWith({
      grokWebSignedIn: true,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })

  it('stays optimistic when a grok tab exists but session JSON is null', async () => {
    const { setUserConfig } = createProbeHarness({
      cookies: [{ name: 'sso', value: 'x' }],
      tabs: [{ id: 7, url: 'https://grok.com/chat' }],
      fetchOnTab: async () => ({ sessionJson: null, rateLimitJson: null }),
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalled())
    expect(setUserConfig).toHaveBeenCalledWith({
      grokWebSignedIn: true,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })

  it('does not read cookies or inject into grok.com tabs when Grok Web is disabled', async () => {
    const fetchOnTab = vi.fn()
    const { cookiesApi, tabsApi, setUserConfig, getUserConfig } = createProbeHarness({
      cookies: [{ name: 'sso', value: 'x' }],
      tabs: [{ id: 7, url: 'https://grok.com/chat' }],
      fetchOnTab,
      grokWebEnabled: false,
    })
    await vi.waitFor(() => expect(getUserConfig).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(cookiesApi.getAll).not.toHaveBeenCalled()
    expect(tabsApi.query).not.toHaveBeenCalled()
    expect(fetchOnTab).not.toHaveBeenCalled()
    expect(setUserConfig).not.toHaveBeenCalled()
  })

  it('probes immediately when grokWebEnabled turns true in storage', async () => {
    let enabled = false
    const getUserConfig = vi.fn(async () => ({ grokWebEnabled: enabled }))
    const setUserConfig = vi.fn(async () => {})
    const storageListeners = []
    const cookiesApi = {
      getAll: vi.fn(async () => [{ name: 'sso', value: 'x' }]),
      onChanged: { addListener: vi.fn() },
    }
    const tabsApi = {
      query: vi.fn(async () => []),
      onUpdated: { addListener: vi.fn() },
    }
    registerGrokProbe({
      cookiesApi,
      tabsApi,
      storageApi: { onChanged: { addListener: (fn) => storageListeners.push(fn) } },
      fetchOnTab: async () => ({ sessionJson: null, rateLimitJson: null }),
      setUserConfig,
      getUserConfig,
    })
    await vi.waitFor(() => expect(getUserConfig).toHaveBeenCalledTimes(1))
    expect(setUserConfig).not.toHaveBeenCalled()

    enabled = true
    storageListeners[0]({ grokWebEnabled: { oldValue: false, newValue: true } })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalledTimes(1))
    expect(setUserConfig).toHaveBeenCalledWith({
      grokWebSignedIn: true,
      grokWebAccountTier: '',
      grokWebAccountModels: [],
    })
  })

  it('manual probe reports hasOpenTab accurately when grok.com is open without cookies', async () => {
    const setUserConfig = vi.fn(async () => {})
    registerGrokProbe({
      cookiesApi: {
        getAll: vi.fn(async () => []),
        onChanged: { addListener: vi.fn() },
      },
      tabsApi: {
        query: vi.fn(async () => [{ id: 42, url: 'https://grok.com/' }]),
        onUpdated: { addListener: vi.fn() },
      },
      fetchOnTab: vi.fn(async () => ({ sessionJson: null, rateLimitJson: null })),
      setUserConfig,
      getUserConfig: async () => ({ grokWebEnabled: true }),
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalledTimes(1))

    const res = await triggerManualGrokProbe()
    expect(res).toMatchObject({
      ok: true,
      hasOpenTab: true,
      grokWebSignedIn: false,
      grokWebAccountModels: [],
    })
  })

  it('preserves cached tier and models when no grok.com tab is open or on transient probe failure', async () => {
    const cachedConfig = {
      grokWebEnabled: true,
      grokWebSignedIn: true,
      grokWebAccountTier: 'super',
      grokWebAccountModels: ['grok-chat-fast', 'grok-chat-expert'],
    }
    const setUserConfig = vi.fn(async () => {})
    registerGrokProbe({
      cookiesApi: {
        getAll: vi.fn(async () => [{ name: 'sso', value: 'x' }]),
        onChanged: { addListener: vi.fn() },
      },
      tabsApi: {
        query: vi.fn(async () => []),
        onUpdated: { addListener: vi.fn() },
      },
      fetchOnTab: vi.fn(),
      setUserConfig,
      getUserConfig: async () => cachedConfig,
    })
    await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalledTimes(1))
    expect(setUserConfig).toHaveBeenLastCalledWith({
      grokWebSignedIn: true,
      grokWebAccountTier: 'super',
      grokWebAccountModels: ['grok-chat-fast', 'grok-chat-expert'],
    })

    // Transient failure on an open tab preserves cached tier/models and reports probedTab: false
    const setOnTransient = vi.fn(async () => {})
    registerGrokProbe({
      cookiesApi: {
        getAll: vi.fn(async () => [{ name: 'sso', value: 'x' }]),
        onChanged: { addListener: vi.fn() },
      },
      tabsApi: {
        query: vi.fn(async () => [{ id: 8, url: 'https://grok.com/chat' }]),
        onUpdated: { addListener: vi.fn() },
      },
      fetchOnTab: vi.fn(async () => ({
        ok: false,
        transient: true,
        status: 503,
        sessionJson: null,
        rateLimitJson: null,
      })),
      setUserConfig: setOnTransient,
      getUserConfig: async () => cachedConfig,
    })
    await vi.waitFor(() => expect(setOnTransient).toHaveBeenCalledTimes(1))
    const manualTransient = await triggerManualGrokProbe()
    expect(manualTransient).toEqual({
      ok: true,
      hasOpenTab: true,
      probedTab: false,
      grokWebSignedIn: true,
      grokWebAccountTier: 'super',
      grokWebAccountModels: ['grok-chat-fast', 'grok-chat-expert'],
    })
  })

  it.each([401, 403])(
    'treats HTTP %s from /api/auth/session as signed out and clears cached tier/models',
    async (status) => {
      const setUserConfig = vi.fn(async () => {})
      registerGrokProbe({
        cookiesApi: {
          getAll: vi.fn(async () => [{ name: 'sso', value: 'stale' }]),
          onChanged: { addListener: vi.fn() },
        },
        tabsApi: {
          query: vi.fn(async () => [{ id: 9, url: 'https://grok.com/' }]),
          onUpdated: { addListener: vi.fn() },
        },
        fetchOnTab: vi.fn(async () => ({
          ok: false,
          authFailed: true,
          status,
          sessionJson: null,
          rateLimitJson: null,
        })),
        setUserConfig,
        getUserConfig: async () => ({
          grokWebEnabled: true,
          grokWebSignedIn: true,
          grokWebAccountTier: 'heavy',
          grokWebAccountModels: ['grok-chat-fast', 'grok-chat-expert', 'grok-chat-heavy'],
        }),
      })
      await vi.waitFor(() => expect(setUserConfig).toHaveBeenCalledTimes(1))
      const res = await triggerManualGrokProbe()
      expect(res).toEqual({
        ok: true,
        hasOpenTab: true,
        probedTab: true,
        grokWebSignedIn: false,
        grokWebAccountTier: '',
        grokWebAccountModels: [],
      })
    },
  )

  it('fetchGrokProbeOnTab distinguishes 200 session, 401/403 auth failure, and transient errors', async () => {
    const origFetch = globalThis.fetch
    const runWithMockFetch = async (mockFetch) => {
      globalThis.fetch = mockFetch
      try {
        return await fetchGrokProbeOnTab(12, {
          scriptingApi: {
            executeScript: async ({ func }) => [{ result: await func() }],
          },
        })
      } finally {
        globalThis.fetch = origFetch
      }
    }

    const okRes = await runWithMockFetch(async (url) => {
      if (String(url).includes('/api/auth/session')) {
        return new Response(JSON.stringify({ user: { userId: 'u1' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ tier: 'super' }), { status: 200 })
    })
    expect(okRes).toEqual({
      ok: true,
      status: 200,
      sessionJson: { user: { userId: 'u1' } },
      rateLimitJson: { tier: 'super' },
    })

    const auth401 = await runWithMockFetch(async () => new Response('unauth', { status: 401 }))
    expect(auth401).toEqual({
      ok: false,
      authFailed: true,
      status: 401,
      sessionJson: null,
      rateLimitJson: null,
    })

    const auth403 = await runWithMockFetch(async () => new Response('forbidden', { status: 403 }))
    expect(auth403).toEqual({
      ok: false,
      authFailed: true,
      status: 403,
      sessionJson: null,
      rateLimitJson: null,
    })

    const transient502 = await runWithMockFetch(async () => new Response('bad gw', { status: 502 }))
    expect(transient502).toEqual({
      ok: false,
      transient: true,
      status: 502,
      sessionJson: null,
      rateLimitJson: null,
    })

    const transientNetwork = await runWithMockFetch(async () => {
      throw new Error('network offline')
    })
    expect(transientNetwork).toEqual({
      ok: false,
      transient: true,
      status: 0,
      sessionJson: null,
      rateLimitJson: null,
    })
  })
})
