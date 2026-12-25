import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import runtimeContracts from '../../../../resources/chatgpt-web/integrity/runtime-contracts.json'

// Known mappings are a fast path. The background can also supply a mapping
// discovered from this page's public module code and verified by capabilities.
export const CHATGPT_WEB_INTEGRITY_RUNTIMES = Object.freeze(
  runtimeContracts.map((contract) => Object.freeze(contract)),
)

// Executed in the page's MAIN world. Keep it self-contained for executeScript.
// Only the already-loaded official runtime generates challenge results; this
// extension neither implements challenges nor copies previously captured tokens.
export async function getChatgptWebPageIntegrityInPage(
  contracts,
  loadModuleOrBinding,
  binding = {},
) {
  const loadModule =
    typeof loadModuleOrBinding === 'function'
      ? loadModuleOrBinding
      : (url) => import(/* webpackIgnore: true */ url)
  if (loadModuleOrBinding && typeof loadModuleOrBinding === 'object') binding = loadModuleOrBinding
  const failure = (code, message) => ({ ok: false, code, message })
  const isJwtExpired = (token, skewMs = 120000) => {
    if (typeof token !== 'string') return false
    const raw = token.trim().replace(/^Bearer\s+/i, '')
    const parts = raw.split('.')
    if (parts.length !== 3 || !parts[1]) return false
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
      const payload = JSON.parse(atob(padded))
      return typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
        ? payload.exp * 1000 <= Date.now() + skewMs
        : false
    } catch {
      return false
    }
  }
  if (location.origin !== 'https://chatgpt.com' || window.top !== window) {
    return failure('CHATGPT_WEB_PAGE_REQUIRED', 'Open the ChatGPT proxy tab and sign in first.')
  }
  let timer
  let expired = false
  const checkDeadline = () => {
    if (expired) throw new Error('ChatGPT page integrity check timed out.')
  }
  const work = async () => {
    // Same-document boot imports remain available without script/preload nodes
    // or resource timing. Keep this in sync with runtime-inspection.mjs; these
    // functions are serialized independently into MAIN.
    const manifest = window.__reactRouterManifest
    const entries = [manifest?.entry, manifest?.routes?.root]
    const urls = [
      ...[...document.scripts].map((node) => node.src),
      ...[...document.querySelectorAll('link[rel="modulepreload"]')].map((node) => node.href),
      ...performance.getEntriesByType('resource').map((entry) => entry.name),
      ...entries.flatMap((entry) => [
        entry?.module,
        ...(Array.isArray(entry?.imports) ? entry.imports.slice(0, 256) : []),
      ]),
    ]
    const seenRuntimeUrls = new Map()
    let conflictingUrls = false
    const candidates = [...new Set(urls)].flatMap((raw) => {
      try {
        if (typeof raw !== 'string' || !raw) return []
        const url = new URL(raw, location.origin)
        if (
          !(
            url.protocol === 'https:' &&
            !url.username &&
            !url.password &&
            ['chatgpt.com', 'cdn.oaistatic.com'].includes(url.hostname)
          )
        )
          return []
        const contract = contracts.find((entry) =>
          url.pathname.endsWith(`/assets/${entry.filename}`),
        )
        if (!contract) return []
        const key = url.origin + url.pathname
        if (seenRuntimeUrls.has(key)) {
          if (seenRuntimeUrls.get(key) !== url.href) conflictingUrls = true
          return []
        }
        seenRuntimeUrls.set(key, url.href)
        return [{ url: url.href, contract }]
      } catch {
        return []
      }
    })
    if (conflictingUrls || candidates.length !== 1) {
      return failure(
        'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
        'The loaded ChatGPT page runtime is not supported. Refresh the proxy tab and check for a ChatGPTBox protocol update.',
      )
    }
    const { url, contract } = candidates[0]
    const runtime = await loadModule(url)
    checkDeadline()
    if (contract.kind === 'rspack') return await connectNativeTransport(runtime, contract)
    const finalize = runtime[contract.finalize]
    const proof = runtime[contract.proof]
    const turnstile = runtime[contract.turnstile]
    const authHeaders = runtime[contract.authHeaders]
    const integrityHeaders = runtime[contract.integrityHeaders]
    if (
      typeof finalize !== 'function' ||
      typeof authHeaders !== 'function' ||
      typeof integrityHeaders !== 'function' ||
      typeof proof?.getEnforcementTokenSync !== 'function' ||
      typeof proof?.getEnforcementToken !== 'function' ||
      typeof turnstile?.getEnforcementTokenSync !== 'function' ||
      typeof turnstile?.getEnforcementToken !== 'function'
    ) {
      return failure(
        'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
        'The ChatGPT page integrity API has changed.',
      )
    }
    const before = new Headers(authHeaders())
    // The native function consumes a valid prefetch or performs prepare,
    // the required challenges, and finalize. Never accept prepared-only here.
    const requirements = await finalize(false, 'none')
    checkDeadline()
    if (requirements?.force_login) {
      return failure('UNAUTHORIZED', 'ChatGPT requires you to sign in again in the proxy tab.')
    }
    if (typeof requirements?.token !== 'string' || !requirements.token.trim()) {
      return failure(
        'CHATGPT_WEB_INTEGRITY_INCOMPLETE',
        'ChatGPT did not finalize request integrity. No question was submitted.',
      )
    }
    const [proofToken, turnstileToken] = await Promise.all([
      proof.getEnforcementTokenSync(requirements) ??
        proof.getEnforcementToken(requirements, { forceSync: true }),
      turnstile.getEnforcementTokenSync(requirements) ??
        turnstile.getEnforcementToken(requirements),
    ])
    checkDeadline()
    const isToken = (value) => typeof value === 'string' && value.trim().length > 0
    if (
      (requirements.proofofwork?.required && !isToken(proofToken)) ||
      ((requirements.turnstile?.required || requirements.turnstile?.dx) && !isToken(turnstileToken))
    ) {
      return failure(
        'CHATGPT_WEB_INTEGRITY_INCOMPLETE',
        'ChatGPT has not completed the required browser verification. Open the proxy tab before retrying.',
      )
    }
    // The native Turnstile implementation can return a serialized error.
    if (
      typeof turnstileToken === 'string' &&
      /Turnstile-(?:Internal|Client)-Error/.test(turnstileToken)
    ) {
      return failure(
        'CHATGPT_WEB_INTEGRITY_INCOMPLETE',
        'ChatGPT browser verification failed. No question was submitted.',
      )
    }
    const after = new Headers(authHeaders())
    for (const key of ['authorization', 'chatgpt-account-id', 'oai-session-id', 'oai-device-id']) {
      if (before.get(key) !== after.get(key)) {
        return failure(
          'CHATGPT_WEB_AUTH_CHANGED',
          'The ChatGPT account or session changed during verification. Retry in the current account.',
        )
      }
    }
    if (!after.get('authorization')) return failure('UNAUTHORIZED', 'Sign in to ChatGPT first.')
    if (isJwtExpired(after.get('authorization'))) {
      return failure('CHATGPT_WEB_TOKEN_EXPIRED', 'ChatGPT session token expired in the proxy tab.')
    }
    // Obtain telemetry from the real page if its SDK is already initialized.
    // Do not manufacture editor activity or telemetry for an automated request.
    const sdk = window.SentinelSDK
    if (typeof sdk?.token === 'function') {
      Promise.resolve(sdk.token('conversation')).catch(() => {})
    }
    const timing = typeof sdk?.timing === 'function' ? sdk.timing() : null
    const headers = integrityHeaders(requirements, turnstileToken, proofToken, null, null, timing)
    const integrityTelemetry = {
      powDifficulty:
        typeof requirements?.proofofwork?.difficulty === 'string'
          ? requirements.proofofwork.difficulty
          : null,
      powRequired: Boolean(requirements?.proofofwork?.required),
      turnstileRequired: Boolean(requirements?.turnstile?.required || requirements?.turnstile?.dx),
    }
    return {
      ok: true,
      baseHeaders: Object.fromEntries(after),
      integrityHeaders: headers,
      integrityTelemetry,
    }
  }

  // The new frontend owns authentication and integrity-state recovery in its
  // browser transport. Keep credentials in MAIN and relay only response bytes.
  // This function is nested because executeScript serializes its enclosing function.
  async function connectNativeTransport(runtime, contract) {
    const require = runtime.__webpack_require__
    const ids = [
      contract.requestModule,
      contract.authModule,
      contract.integrityModule,
      contract.fetchModule,
    ]
    if (typeof require !== 'function' || ids.some((id) => typeof require.m?.[id] !== 'function')) {
      return failure(
        'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
        'The ChatGPT native modules are not ready. Reload the proxy tab.',
      )
    }
    const request = require(contract.requestModule).Request
    const auth = require(contract.authModule)
    const integrity = require(contract.integrityModule)
    const prepareIntegrity = integrity[contract.integrityPrepareExport || 'f']
    const makeIntegrityHeaders = integrity[contract.integrityHeadersExport || 'b']
    const nativeFetch = require(contract.fetchModule)[contract.fetchExport || 'b']
    const generationContext = contract.authContext === 'generation'
    if (
      typeof request?.getRequestTarget !== 'function' ||
      typeof request?.safePost !== 'function' ||
      typeof auth.loadBrowserChatGptAuth !== 'function' ||
      typeof auth.getBrowserChatGptAuthSnapshot !== 'function' ||
      (generationContext
        ? typeof auth.getBrowserChatGptAuthGeneration !== 'function'
        : typeof auth.isSameBrowserRequestAuthContext !== 'function') ||
      typeof prepareIntegrity !== 'function' ||
      typeof makeIntegrityHeaders !== 'function' ||
      typeof nativeFetch !== 'function'
    ) {
      return failure(
        'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
        'The ChatGPT native transport API has changed.',
      )
    }
    const check = contract.capabilityCheck
    const identity = await auth.loadBrowserChatGptAuth()
    checkDeadline()
    if (!identity?.accessToken || !identity.userId || !identity.accountId) {
      return failure('UNAUTHORIZED', 'Sign in to ChatGPT in the proxy tab first.')
    }
    if (isJwtExpired(identity.accessToken)) {
      return failure('CHATGPT_WEB_TOKEN_EXPIRED', 'ChatGPT session token expired in the proxy tab.')
    }
    // The October 10 runtime removed token-context comparison. Its native auth
    // generation changes on session updates; pin both generation and token so
    // an identity change cannot cross this transport channel's lifetime.
    const authGeneration = generationContext ? auth.getBrowserChatGptAuthGeneration() : null
    if (generationContext && (!Number.isSafeInteger(authGeneration) || authGeneration < 0))
      return failure(
        'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
        'The ChatGPT native authentication generation is unavailable. Reload the proxy tab.',
      )
    const expectedIdentity = { accountId: identity.accountId, userId: identity.userId }
    let accountFingerprint = null
    if (binding.salt) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${binding.salt}:${identity.accountId}:${identity.userId}`),
      )
      accountFingerprint = [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
      if (binding.expectedFingerprint && accountFingerprint !== binding.expectedFingerprint)
        return failure(
          'BINDING_CHANGED',
          'The original ChatGPT account or workspace changed. No question was submitted.',
        )
    }
    const assertCurrent = () => {
      const current = auth.getBrowserChatGptAuthSnapshot()
      if (
        !current ||
        auth.isBrowserWorkspaceSwitchPending?.() ||
        current.accountId !== identity.accountId ||
        current.userId !== identity.userId
      ) {
        const err = new Error('ChatGPT account or session changed. Retry in the current account.')
        err.code = 'BINDING_CHANGED'
        throw err
      }
      const tokenRotated = generationContext
        ? auth.getBrowserChatGptAuthGeneration() !== authGeneration ||
          current.accessToken !== identity.accessToken
        : !auth.isSameBrowserRequestAuthContext(identity.accessToken, current.accessToken)
      if (tokenRotated) {
        const err = new Error('ChatGPT session token rotated. Retry with a fresh snapshot.')
        err.code = 'CHATGPT_WEB_TOKEN_ROTATED'
        throw err
      }
    }
    assertCurrent()
    if (check?.preflight) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 12000)
      try {
        const target = request.getRequestTarget('/models', {
          additionalHeaders: { 'ChatGPT-Account-ID': identity.accountId },
        })
        const response = await nativeFetch(
          target.url,
          {
            method: 'GET',
            headers: target.headers,
            signal: controller.signal,
            expectedIdentity: { accountId: identity.accountId, userId: identity.userId },
            retry: 'never',
          },
          undefined,
          assertCurrent,
          'request',
        )
        assertCurrent()
        checkDeadline()
        if (response?.status === 401)
          return failure('UNAUTHORIZED', 'Sign in to ChatGPT in the proxy tab first.')
        if (
          typeof response?.headers?.get !== 'function' ||
          typeof response?.json !== 'function' ||
          (response.body && typeof response.body.getReader !== 'function')
        )
          return failure(
            'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
            'ChatGPT native transport did not return an HTTP response.',
          )
        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          return failure(
            'CHATGPT_WEB_INTEGRITY_FAILED',
            `ChatGPT read-only transport check failed (${response.status}). No question was submitted.`,
          )
        }
        const models = await response.json()
        if (
          !models ||
          !['models', 'categories', 'versions'].some((key) => Array.isArray(models[key]))
        )
          return failure(
            'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
            'ChatGPT model catalog has an unsupported response format.',
          )
        assertCurrent()
      } finally {
        clearTimeout(timeout)
        controller.abort()
      }
    }
    const channel = crypto.randomUUID()
    const active = new Map()
    let submitted = false
    let closed = false
    let idleTimer
    const emit = (id, type, data = {}) =>
      window.postMessage(
        { source: 'chatgptbox-native-response', channel, id, type, ...data },
        location.origin,
      )
    const close = () => {
      closed = true
      clearTimeout(idleTimer)
      window.removeEventListener('message', receive)
      window.removeEventListener('pagehide', close)
      for (const controller of active.values()) controller.abort()
      active.clear()
    }
    const armExpiry = () => {
      clearTimeout(idleTimer)
      if (!closed && active.size === 0) idleTimer = setTimeout(close, 60000)
    }
    async function finalizedHeaders(signal) {
      const options = {
        signal,
        expectedIdentity,
        assertRequestCurrent: assertCurrent,
        retry: 'never',
        additionalHeaders: { 'ChatGPT-Account-ID': identity.accountId },
      }
      const prepared = await prepareIntegrity((p) =>
        request.safePost('/sentinel/chat-requirements/prepare', {
          ...options,
          requestBody: { p },
        }),
      )
      signal.throwIfAborted()
      assertCurrent()
      const req = prepared?.chatRequirements
      const isToken = (value) => typeof value === 'string' && value.trim().length > 0
      if (
        !isToken(req?.prepare_token) ||
        req.force_login ||
        (req.proofofwork?.required && !isToken(prepared.proofToken)) ||
        ((req.turnstile?.required || req.turnstile?.dx) && !isToken(prepared.turnstileToken)) ||
        /Turnstile-(?:Internal|Client)-Error/.test(prepared.turnstileToken || '')
      ) {
        throw new Error('ChatGPT browser verification is incomplete.')
      }
      const finalized = await request.safePost('/sentinel/chat-requirements/finalize', {
        ...options,
        requestBody: {
          prepare_token: req.prepare_token,
          proofofwork: prepared.proofToken ?? undefined,
          turnstile: prepared.turnstileToken ?? undefined,
        },
      })
      signal.throwIfAborted()
      assertCurrent()
      if (!isToken(finalized?.token) || finalized.force_login)
        throw new Error('ChatGPT browser verification was not finalized.')
      const difficulty =
        typeof finalized?.proofofwork?.difficulty === 'string'
          ? finalized.proofofwork.difficulty
          : typeof req?.proofofwork?.difficulty === 'string'
          ? req.proofofwork.difficulty
          : null
      const telemetry = {
        powDifficulty: difficulty,
        powRequired: Boolean(finalized?.proofofwork?.required ?? req?.proofofwork?.required),
        turnstileRequired: Boolean(
          finalized?.turnstile?.required ||
            finalized?.turnstile?.dx ||
            req?.turnstile?.required ||
            req?.turnstile?.dx,
        ),
      }
      return {
        headers: makeIntegrityHeaders(
          { ...req, ...finalized },
          prepared.proofToken,
          prepared.turnstileToken,
        ),
        telemetry,
      }
    }
    async function receive(event) {
      const message = event.data
      if (
        closed ||
        event.source !== window ||
        event.origin !== location.origin ||
        message?.source !== 'chatgptbox-native-request' ||
        message.channel !== channel
      )
        return
      if (message.type === 'close') {
        close()
        return
      }
      const { id } = message
      if (typeof id !== 'string' || id.length > 100) return
      if (message.type === 'abort') {
        active.get(id)?.abort()
        return
      }
      if (message.type !== 'fetch' || active.has(id)) return
      const controller = new AbortController()
      active.set(id, controller)
      clearTimeout(idleTimer)
      let reader
      let ownsPrompt = false
      let promptFetchAttempted = false
      try {
        const target = new URL(message.url)
        const method = message.method || 'GET'
        const path = target.pathname
        const postAllowed = [
          '/backend-api/f/conversation',
          '/backend-api/f/conversation/prepare',
          '/backend-api/f/conversation/resume',
          '/backend-api/conversation/init',
          '/backend-api/stop_conversation',
          '/backend-api/files',
          '/backend-api/files/process_upload_stream',
          '/backend-api/estuary/upload_content_bytes',
        ].includes(path)
        let decodedPath = path
        try {
          decodedPath = decodeURIComponent(path)
        } catch {
          throw new Error('Unsupported ChatGPT native request.')
        }
        const getAllowed =
          /^\/backend-api\/(?:models(?:\/|$)|tpp\/models(?:\/|$)|conversations(?:\/|$)|conversation\/|files\/|gizmos\/)/.test(
            path,
          ) && !/(?:^|\/)\.\.?(?:\/|$)/.test(decodedPath)
        if (
          target.origin !== location.origin ||
          target.username ||
          target.password ||
          target.hash ||
          !(
            (method === 'POST' &&
              postAllowed &&
              (!target.search || path === '/backend-api/estuary/upload_content_bytes')) ||
            (method === 'GET' && getAllowed)
          )
        ) {
          throw new Error('Unsupported ChatGPT native request.')
        }
        if (method === 'POST' && path === '/backend-api/f/conversation') {
          if (submitted) throw new Error('This ChatGPT request was already dispatched.')
          submitted = true
          ownsPrompt = true
        }
        assertCurrent()
        if (
          message.formData &&
          (path !== '/backend-api/estuary/upload_content_bytes' || method !== 'POST')
        )
          throw new Error('Invalid ChatGPT image upload body.')
        const additionalHeaders = { 'ChatGPT-Account-ID': identity.accountId }
        const inputHeaders = new Headers(message.headers)
        const conduit = inputHeaders.get('x-conduit-token')
        if (conduit) additionalHeaders['X-Conduit-Token'] = conduit
        let integrityTelemetry = null
        if (path === '/backend-api/f/conversation') {
          const finalizedResult = await finalizedHeaders(controller.signal)
          Object.assign(additionalHeaders, finalizedResult.headers)
          integrityTelemetry = finalizedResult.telemetry
        }
        const nativeTarget = request.getRequestTarget(
          path.slice('/backend-api'.length) + target.search,
          { additionalHeaders },
        )
        let body = method === 'POST' ? message.body : undefined
        let fetchHeaders = nativeTarget.headers
        if (message.formData) {
          const input = message.formData
          if (
            path !== '/backend-api/estuary/upload_content_bytes' ||
            method !== 'POST' ||
            typeof input.base64 !== 'string' ||
            input.base64.length > 11184812 ||
            !['image/jpeg', 'image/png', 'image/webp'].includes(input.mimeType) ||
            typeof input.name !== 'string' ||
            input.name.length > 160 ||
            input.uploadUrl !== target.href
          )
            throw new Error('Invalid ChatGPT image upload body.')
          body = new FormData()
          body.append(
            'file',
            new Blob([Uint8Array.from(atob(input.base64), (char) => char.charCodeAt(0))], {
              type: input.mimeType,
            }),
            input.name,
          )
          body.append('upload_url', target.searchParams.get('upload_url') || target.href)
          const headers = new Headers(nativeTarget.headers)
          headers.delete('Content-Type')
          // Native fetch copies a plain header object with object spread.
          fetchHeaders = Object.fromEntries(headers)
        }
        if (ownsPrompt) promptFetchAttempted = true
        const response = await nativeFetch(
          nativeTarget.url,
          {
            method,
            headers: fetchHeaders,
            body,
            signal: controller.signal,
            expectedIdentity,
            retry: 'never',
          },
          undefined,
          assertCurrent,
          path.startsWith('/backend-api/f/conversation') && !path.endsWith('/prepare')
            ? 'stream'
            : 'request',
        )
        controller.signal.throwIfAborted()
        emit(id, 'headers', {
          status: response.status,
          statusText: response.statusText,
          headers: Object.fromEntries(
            [...response.headers].filter(([key]) =>
              ['content-type', 'x-conduit-token', 'retry-after'].includes(key),
            ),
          ),
          ...(integrityTelemetry ? { integrityTelemetry } : {}),
        })
        reader = response.body?.getReader()
        if (reader) {
          const cancel = () => {
            void reader.cancel().catch(() => {})
          }
          controller.signal.addEventListener('abort', cancel, { once: true })
          try {
            while (!controller.signal.aborted) {
              const chunk = await reader.read()
              controller.signal.throwIfAborted()
              if (chunk.done) break
              emit(id, 'chunk', { bytes: Array.from(chunk.value) })
            }
            controller.signal.throwIfAborted()
          } finally {
            controller.signal.removeEventListener('abort', cancel)
          }
        }
        emit(id, 'end')
      } catch (err) {
        // Native exceptions may contain credentials or response bodies.
        const isTokenRotated = err?.code === 'CHATGPT_WEB_TOKEN_ROTATED'
        const isBindingChanged = err?.code === 'BINDING_CHANGED'
        const isAuthError =
          !isTokenRotated &&
          !isBindingChanged &&
          (err?.status === 401 ||
            err?.response?.status === 401 ||
            /\b401\b|token[_\s-]*expired|authentication token has expired|unauthorized/i.test(
              String(err?.message || ''),
            ))
        const notDispatched = !ownsPrompt || !promptFetchAttempted
        emit(id, 'error', {
          aborted: controller.signal.aborted,
          ...(ownsPrompt && !promptFetchAttempted ? { dispatched: false } : {}),
          ...(isTokenRotated && notDispatched
            ? { code: 'CHATGPT_WEB_TOKEN_ROTATED' }
            : isBindingChanged
            ? { code: 'BINDING_CHANGED' }
            : isAuthError
            ? { code: 'CHATGPT_WEB_TOKEN_EXPIRED' }
            : {}),
          message: isTokenRotated
            ? 'ChatGPT refreshed its session token before sending. Retry with a fresh snapshot.'
            : isAuthError
            ? 'ChatGPT session token expired in the proxy tab.'
            : 'ChatGPT native request failed. Check the proxy tab login and browser verification.',
        })
      } finally {
        if (reader) {
          await reader.cancel().catch(() => {})
          reader.releaseLock()
        }
        active.delete(id)
        armExpiry()
      }
    }
    window.addEventListener('message', receive)
    window.addEventListener('pagehide', close, { once: true })
    armExpiry()
    return {
      ok: true,
      profile: contract.profile,
      transport: 'native',
      channel,
      accountFingerprint,
      baseHeaders: {},
      integrityHeaders: {},
    }
  }
  try {
    return await Promise.race([
      work(),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          expired = true
          resolve(
            failure(
              'CHATGPT_WEB_INTEGRITY_TIMEOUT',
              'ChatGPT browser verification timed out. No question was submitted.',
            ),
          )
        }, 45000)
      }),
    ])
  } catch (err) {
    if (err?.code === 'BINDING_CHANGED') {
      return failure(
        'BINDING_CHANGED',
        'The original ChatGPT account or workspace changed. No question was submitted.',
      )
    }
    if (err?.code === 'CHATGPT_WEB_TOKEN_ROTATED') {
      return failure(
        'CHATGPT_WEB_TOKEN_ROTATED',
        'ChatGPT refreshed its session token during setup. Retry with a fresh snapshot.',
      )
    }
    // Exceptions from page code may include response bodies or tokens.
    return failure(
      'CHATGPT_WEB_INTEGRITY_FAILED',
      'ChatGPT browser verification failed. Open the proxy tab, complete any required sign-in or verification, then retry.',
    )
  } finally {
    clearTimeout(timer)
  }
}

export async function getChatgptWebPageIntegrity({ signal, apiUrl, apiPath, binding }) {
  if (
    apiUrl?.replace(/\/$/, '') !== 'https://chatgpt.com' ||
    !['/backend-api/f/conversation', '/backend-api/conversation'].includes(
      apiPath?.replace(/\/$/, ''),
    )
  ) {
    throw new Error(
      'ChatGPT Web page verification requires the official https://chatgpt.com conversation endpoint.',
    )
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal?.addEventListener('abort', abort, { once: true })
  })
  try {
    const result = await Promise.race([
      Browser.runtime.sendMessage({
        type: RuntimeMessage.ChatgptWebPageIntegrity,
        data: { binding },
      }),
      cancelled,
    ])
    if (!result?.ok || !result.baseHeaders || !result.integrityHeaders) {
      const error = new Error(
        result?.message ||
          'ChatGPT page verification is unavailable. Reload the extension and proxy tab.',
      )
      error.code = result?.code || 'CHATGPT_WEB_INTEGRITY_UNAVAILABLE'
      // The transport channel has not been opened, so no question can have left
      // this document. Preserve this fact through the bridge's error messages.
      error.chatgptWebNotDispatched = true
      throw error
    }
    return result
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

export function buildChatgptWebPageHeaders(
  context,
  { apiPath, turnTraceId, conduitToken, integrity = false, accept = 'text/event-stream' } = {},
) {
  const headers = new Headers(context.baseHeaders)
  if (context.transport === 'native') {
    if (conduitToken) headers.set('X-Conduit-Token', conduitToken)
    return Object.fromEntries(headers)
  }
  if (integrity) {
    for (const [name, value] of Object.entries(context.integrityHeaders)) headers.set(name, value)
  }
  headers.set('Accept', accept)
  headers.set('Content-Type', 'application/json')
  headers.set('X-Openai-Target-Path', apiPath)
  headers.set('X-Openai-Target-Route', apiPath)
  if (turnTraceId) headers.set('X-Oai-Turn-Trace-Id', turnTraceId)
  if (conduitToken) headers.set('X-Conduit-Token', conduitToken)
  return Object.fromEntries(headers)
}
