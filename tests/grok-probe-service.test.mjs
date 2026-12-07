import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  applyGrokProbeFromParts,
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
})
