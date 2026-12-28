// Grok Web login probe (GET-only).
//
// Detects grok.com session cookies and, when an existing grok.com tab is
// available, hard-confirms via GET /api/auth/session + GET /rest/rate-limits
// inside that tab. Never opens a tab. Never POSTs.

import {
  buildGrokProbeConfig,
  parseGrokAuthSession,
  parseGrokRateLimits,
} from '../services/clients/grok-web/session.mjs'
import { isLikelyGrokTabUrl } from '../utils/grok-proxy-tab.mjs'

const GROK_COOKIE_URL = 'https://grok.com/'

function hasCookies(cookies) {
  return Array.isArray(cookies) && cookies.length > 0
}

function isGrokCookieChange(changeInfo) {
  const domain = changeInfo?.cookie?.domain
  if (typeof domain !== 'string' || !domain) return false
  const host = domain.startsWith('.') ? domain.slice(1) : domain
  return host === 'grok.com' || host.endsWith('.grok.com')
}

async function findExistingGrokTab(tabsApi) {
  if (!tabsApi?.query) return null
  try {
    let tabs = await tabsApi.query({ url: 'https://grok.com/*' }).catch(() => [])
    if (!tabs?.length) {
      const all = await tabsApi.query({}).catch(() => [])
      tabs = all || []
    }
    return (tabs || []).find((tab) => tab?.id && isLikelyGrokTabUrl(tab.url)) || null
  } catch {
    return null
  }
}

function preservedGrokAccountState(previousConfig) {
  const tier =
    typeof previousConfig?.grokWebAccountTier === 'string'
      ? previousConfig.grokWebAccountTier
      : ''
  const models = Array.isArray(previousConfig?.grokWebAccountModels)
    ? previousConfig.grokWebAccountModels.filter((item) => typeof item === 'string' && item)
    : []
  return {
    grokWebAccountTier: tier,
    grokWebAccountModels: models,
  }
}

/**
 * Page-context GET probe for an existing grok.com tab.
 * Distinguishes verified session JSON, explicit HTTP 401/403 auth failure,
 * and transient network/Cloudflare/parse errors without ever opening a tab.
 */
export async function fetchGrokProbeOnTab(tabId, { scriptingApi } = {}) {
  if (!scriptingApi?.executeScript) {
    return { ok: false, transient: true, status: 0, sessionJson: null, rateLimitJson: null }
  }
  const results = await scriptingApi.executeScript({
    target: { tabId },
    func: async () => {
      const fetchJson = async (url) => {
        try {
          const resp = await fetch(url, { credentials: 'include', method: 'GET' })
          if (resp.status === 401 || resp.status === 403) {
            return { ok: false, authFailed: true, status: resp.status, json: null }
          }
          if (!resp.ok) {
            return { ok: false, transient: true, status: resp.status, json: null }
          }
          const json = await resp.json().catch(() => null)
          if (json === null) {
            return { ok: false, transient: true, status: resp.status, json: null }
          }
          return { ok: true, status: resp.status, json }
        } catch {
          return { ok: false, transient: true, status: 0, json: null }
        }
      }
      const sessionRes = await fetchJson('https://grok.com/api/auth/session')
      if (!sessionRes.ok) {
        return {
          ok: false,
          ...(sessionRes.authFailed ? { authFailed: true } : { transient: true }),
          status: sessionRes.status,
          sessionJson: null,
          rateLimitJson: null,
        }
      }
      const rateRes = await fetchJson('https://grok.com/rest/rate-limits')
      return {
        ok: true,
        status: sessionRes.status,
        sessionJson: sessionRes.json,
        rateLimitJson: rateRes.ok ? rateRes.json : null,
      }
    },
  })
  return (
    results?.[0]?.result ?? {
      ok: false,
      transient: true,
      status: 0,
      sessionJson: null,
      rateLimitJson: null,
    }
  )
}

/**
 * Pure probe reducer. Uses Task 3 parsers — do not re-parse session/tier here.
 *
 * - no cookies or explicit authFailed (HTTP 401/403) → signed-out config
 * - cookies + session/rate-limit JSON → hard-confirm via parsers
 * - cookies but no session JSON (no open tab or transient error) → optimistic signed-in
 *   preserving previously discovered tier/models
 */
export function applyGrokProbeFromParts({
  cookies,
  sessionJson,
  rateLimitJson,
  authFailed = false,
  previousConfig = null,
} = {}) {
  if (!hasCookies(cookies) || authFailed === true) {
    return buildGrokProbeConfig({ session: { signedIn: false }, tier: '' })
  }

  const preserved = preservedGrokAccountState(previousConfig)
  if (sessionJson === undefined || sessionJson === null) {
    return {
      grokWebSignedIn: true,
      grokWebAccountTier: preserved.grokWebAccountTier,
      grokWebAccountModels: preserved.grokWebAccountModels,
    }
  }

  const session = parseGrokAuthSession(sessionJson)
  if (!session.signedIn) {
    return buildGrokProbeConfig({ session, tier: '' })
  }

  const fallbackTier = ['basic', 'super', 'heavy'].includes(preserved.grokWebAccountTier)
    ? preserved.grokWebAccountTier
    : 'basic'
  const tier =
    rateLimitJson === undefined || rateLimitJson === null
      ? fallbackTier
      : parseGrokRateLimits(rateLimitJson)

  return buildGrokProbeConfig({ session, tier })
}

/**
 * Register cookie/tab listeners and run an initial probe when Grok Web is enabled.
 * Hard-confirm GETs go only through `fetchOnTab(tabId)` — never open a tab.
 *
 * Accepts `{ cookiesApi, tabsApi, scriptingApi, fetchImpl, fetchOnTab, setUserConfig, getUserConfig }`.
 */
let activeManualProbe = null

export async function triggerManualGrokProbe() {
  if (typeof activeManualProbe !== 'function') {
    return { ok: false, reason: 'unavailable' }
  }
  return activeManualProbe()
}

export function registerGrokProbe(deps = {}) {
  const {
    cookiesApi,
    tabsApi,
    storageApi,
    scriptingApi,
    fetchOnTab: suppliedFetchOnTab,
    setUserConfig,
    getUserConfig,
  } = deps
  const fetchOnTab =
    typeof suppliedFetchOnTab === 'function'
      ? suppliedFetchOnTab
      : scriptingApi?.executeScript
      ? (tabId) => fetchGrokProbeOnTab(tabId, { scriptingApi })
      : null
  if (!cookiesApi || !setUserConfig || typeof fetchOnTab !== 'function') return

  let probing = false
  let rerunRequested = false

  async function readConfig() {
    if (typeof getUserConfig !== 'function') return { grokWebEnabled: true }
    return getUserConfig().catch(() => null)
  }

  async function runProbe({ returnResult = false } = {}) {
    if (probing) {
      rerunRequested = true
      return returnResult ? { ok: false, reason: 'busy' } : undefined
    }
    probing = true
    try {
      const currentConfig = await readConfig()
      if (currentConfig?.grokWebEnabled !== true) {
        return returnResult ? { ok: false, reason: 'disabled' } : undefined
      }
      const cookies = await cookiesApi.getAll({ url: GROK_COOKIE_URL }).catch(() => [])
      const tab = await findExistingGrokTab(tabsApi)
      if (!hasCookies(cookies)) {
        const patch = applyGrokProbeFromParts({ cookies: [] })
        await setUserConfig(patch)
        return returnResult ? { ok: true, hasOpenTab: Boolean(tab?.id), ...patch } : undefined
      }

      if (!tab?.id) {
        const patch = applyGrokProbeFromParts({ cookies, previousConfig: currentConfig })
        await setUserConfig(patch)
        return returnResult ? { ok: true, hasOpenTab: false, ...patch } : undefined
      }

      let probeResult = null
      try {
        probeResult = await fetchOnTab(tab.id)
      } catch {
        // Tab was not ready / inject failed. Cookies still exist — stay
        // optimistic instead of treating a missed GET as a confirmed logout.
        probeResult = { ok: false, transient: true }
      }

      const authFailed =
        probeResult?.authFailed === true ||
        (probeResult?.ok === false &&
          (probeResult?.status === 401 || probeResult?.status === 403))

      if (authFailed) {
        const patch = applyGrokProbeFromParts({ cookies, authFailed: true })
        await setUserConfig(patch)
        return returnResult ? { ok: true, hasOpenTab: true, probedTab: true, ...patch } : undefined
      }

      const sessionJson =
        probeResult?.ok === false || probeResult?.transient === true
          ? null
          : probeResult?.sessionJson
      const rateLimitJson = probeResult?.rateLimitJson

      if (sessionJson == null) {
        const patch = applyGrokProbeFromParts({ cookies, previousConfig: currentConfig })
        await setUserConfig(patch)
        return returnResult ? { ok: true, hasOpenTab: true, probedTab: false, ...patch } : undefined
      }

      const patch = applyGrokProbeFromParts({
        cookies,
        sessionJson,
        rateLimitJson,
        previousConfig: currentConfig,
      })
      await setUserConfig(patch)
      return returnResult ? { ok: true, hasOpenTab: true, probedTab: true, ...patch } : undefined
    } finally {
      probing = false
      if (rerunRequested) {
        rerunRequested = false
        void runProbe()
      }
    }
  }

  activeManualProbe = () => runProbe({ returnResult: true })

  cookiesApi.onChanged?.addListener?.((changeInfo) => {
    if (!isGrokCookieChange(changeInfo)) return
    void runProbe()
  })

  tabsApi?.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
    if (changeInfo?.status !== 'complete') return
    if (!isLikelyGrokTabUrl(tab?.url)) return
    void runProbe()
  })

  const storageChanged = storageApi?.onChanged || storageApi?.local?.onChanged
  storageChanged?.addListener?.((changes) => {
    if (changes?.grokWebEnabled?.newValue === true) void runProbe()
  })

  void runProbe()
}
