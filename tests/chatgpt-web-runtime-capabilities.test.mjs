import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import i18n from 'i18next'
import Browser from 'webextension-polyfill'
import { getChatgptWebPageIntegrityForSender } from '../src/background/chatgpt-page-integrity.mjs'
import { inspectChatgptWebRuntimeInPage } from '../src/services/clients/chatgpt-web/runtime-inspection.mjs'
import {
  hasCompatibleChatgptWebNativeFetch,
  resolveChatgptWebRuntimeCapabilities,
} from '../src/services/clients/chatgpt-web/runtime-capabilities.mjs'

const native = `async function network(url, options, transform, assertCurrent) {
  const headers = { ...options.headers };
  checkIdentity(headers, options.expectedIdentity);
  assertCurrent?.();
  const input = { method: options.method, headers, body: options.body, signal: options.signal };
  const response = await fetch(url, input);
  const noRetry = 'never' === options.retry || options.method === 'POST';
  if (response.status !== 401 || noRetry) return response;
  const retry = await fetch(url, input);
  return retry;
}`
const prepare = `async function prepare(callback) {
  const chatRequirements = await callback('synthetic');
  return { chatRequirements, proofToken: null, turnstileToken: null };
}`
const headers = `function headers(req, proof, turnstile) {
  const result = {};
  result[names.chatRequirementsToken] = req.token;
  result[names.proofToken] = proof;
  result[names.turnstileToken] = turnstile;
  return result;
}`
const browserProfile = `function profile(accountId) {
  const headers = getBrowserHeaders();
  return schema.parse({
    kind: isNativeWindow() ? 'chatgpt-native' : 'chatgpt-browser',
    language: headers[languageHeader], deviceId: headers['oai-did'], accountId,
  });
}`

const fixture = (url = 'https://chatgpt.com/cdn/assets/999999.new-build.js') => ({
  url,
  graph: { request: ['wrapper'], wrapper: ['relocated'] },
  modules: [
    {
      id: 'request',
      source: 'codex_webview',
      requestMethods: { getRequestTarget: 'function target() {}', safePost: 'function post() {}' },
      functions: {},
    },
    {
      id: 'account',
      source: '',
      functions: Object.fromEntries(
        [
          'loadBrowserChatGptAuth',
          'getBrowserChatGptAuthSnapshot',
          'isSameBrowserRequestAuthContext',
        ].map((key) => [key, 'function account() {}']),
      ),
    },
    {
      id: 'verification',
      source: '',
      functions: { renamedPrepare: prepare, renamedHeaders: headers },
    },
    { id: 'relocated', source: '', functions: { renamedFetch: native } },
    {
      id: 'xb',
      source: '',
      functions: { c: 'async function announcement(scope) { return scope.markViewed(); }' },
    },
  ],
})

const tracked = `async function tracked(url, options, attempt) {
  return fetch(url, options);
}`
const trackingFactory = `function(module, exports, load) {
  ${tracked}
  exports.trace = tracked;
}`
const wrappedNative = native.replaceAll(
  'await fetch(url, input)',
  'await (0, transport.trace)(url, input, "initial")',
)
const networkFactory = `function(module, exports, load) {
  const transport = load('tracking');
  ${wrappedNative}
  exports.send = network;
}`

function wrappedFixture() {
  const result = fixture()
  const auth = result.modules.find((module) => module.id === 'account')
  delete auth.functions.isSameBrowserRequestAuthContext
  auth.functions.getBrowserChatGptAuthGeneration = 'function generation() { return generation; }'
  auth.functions.isBrowserWorkspaceSwitchPending = 'function pending() { return false; }'
  const network = result.modules.find((module) => module.id === 'relocated')
  network.source = networkFactory
  network.functions = { send: wrappedNative }
  result.modules.push({ id: 'tracking', source: trackingFactory, functions: { trace: tracked } })
  result.graph.relocated = ['tracking']
  return result
}

function browserFixture() {
  const result = wrappedFixture()
  const request = result.modules.find((module) => module.id === 'request')
  request.source = 'Request: getChatGptRequestProfile chatgpt-browser chatgpt-native'
  request.functions.getChatGptRequestProfile = browserProfile
  return result
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ChatGPT capability discovery', () => {
  it('resolves direct, wrapped, and browser-profile runtimes with preflight', () => {
    expect(resolveChatgptWebRuntimeCapabilities([fixture()])).toMatchObject({
      filename: '999999.new-build.js',
      requestModule: 'request',
      authModule: 'account',
      integrityModule: 'verification',
      fetchModule: 'relocated',
      fetchExport: 'renamedFetch',
      capabilityCheck: { preflight: true },
    })
    expect(resolveChatgptWebRuntimeCapabilities([browserFixture()])).toMatchObject({
      filename: '999999.new-build.js',
      authContext: 'generation',
      fetchModule: 'relocated',
      fetchExport: 'send',
      capabilityCheck: { preflight: true },
    })
  })

  it('rejects native fetch candidates missing retry=never, identity check, or signal', () => {
    expect(hasCompatibleChatgptWebNativeFetch(native)).toBe(true)
    expect(
      hasCompatibleChatgptWebNativeFetch(native.replace("'never' === options.retry", 'false')),
    ).toBe(false)
    expect(
      hasCompatibleChatgptWebNativeFetch(
        native.replace('checkIdentity(headers, options.expectedIdentity);', ''),
      ),
    ).toBe(false)
    expect(hasCompatibleChatgptWebNativeFetch(native.replace('assertCurrent?.();', ''))).toBe(false)
    expect(hasCompatibleChatgptWebNativeFetch(native.replace(', signal: options.signal', ''))).toBe(
      false,
    )
  })

  it('rejects disconnected, ambiguous, incomplete, or untrusted runtimes', () => {
    const disconnected = fixture()
    disconnected.graph = {}
    expect(resolveChatgptWebRuntimeCapabilities([disconnected])).toBeNull()
    expect(
      resolveChatgptWebRuntimeCapabilities([
        fixture(),
        fixture('https://chatgpt.com/cdn/assets/other.js'),
      ]),
    ).toBeNull()
    const missing = fixture()
    missing.modules = missing.modules.filter((x) => x.id !== 'account')
    expect(resolveChatgptWebRuntimeCapabilities([missing])).toBeNull()
    expect(
      resolveChatgptWebRuntimeCapabilities([fixture('https://example.com/assets/test.js')]),
    ).toBeNull()
  })

  it('inspects a renamed runtime in MAIN and resolves its capability mapping', async () => {
    const data = browserFixture()
    const sources = Object.fromEntries(data.modules.map((module) => [module.id, module.source]))
    sources.request = `function(module, exports, load) {
      load('wrapper');
      Object.assign(exports, { Request: {}, getChatGptRequestProfile: () => 'chatgpt-browser' });
    }`
    sources.wrapper = `function(module, exports, load) { load('relocated'); }`
    sources.account = `function(module, exports, load) {
      Object.assign(exports, {loadBrowserChatGptAuth(){}, getBrowserChatGptAuthSnapshot(){},
        getBrowserChatGptAuthGeneration(){}, isBrowserWorkspaceSwitchPending(){}});
    }`
    sources.verification = `function(module, exports, load) {
      const names = ['OpenAI-Sentinel-Chat-Requirements-Token', 'OpenAI-Sentinel-Proof-Token', 'OpenAI-Sentinel-Turnstile-Token'];
    }`
    sources.tracking = `function(module, exports, load) {
      const records = new WeakMap();
      ${tracked}
      exports.trace = tracked;
    }`
    const compile = (source) => Function(`return (${source})`)()
    const factories = Object.fromEntries(
      Object.entries(sources)
        .filter(([, source]) => source)
        .map(([id, source]) => [id, compile(source)]),
    )
    const exports = Object.fromEntries(
      data.modules.map((module) => [
        module.id,
        Object.fromEntries(
          Object.entries(module.functions).map(([key, source]) => [key, compile(source)]),
        ),
      ]),
    )
    exports.request.Request = Object.fromEntries(
      Object.entries(data.modules[0].requestMethods).map(([key, source]) => [key, compile(source)]),
    )
    const require = Object.assign((id) => exports[id], { m: factories })
    const page = {}
    page.top = page
    vi.stubGlobal('window', page)
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' })
    vi.stubGlobal('document', {
      scripts: [{ src: 'https://chatgpt.com/cdn/assets/633146.future-build.js' }],
      querySelectorAll: () => [],
    })
    vi.stubGlobal('performance', { getEntriesByType: () => [] })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('export { require as __webpack_require__ }')),
    )
    const inspected = await inspectChatgptWebRuntimeInPage(
      [{ filename: '633146.older-build.js' }],
      async () => ({ __webpack_require__: require }),
    )
    expect(resolveChatgptWebRuntimeCapabilities(inspected)).toMatchObject({
      filename: '633146.future-build.js',
      authContext: 'generation',
      fetchModule: 'relocated',
      capabilityCheck: { preflight: true },
    })
  })

  it('discovers a runtime when the request profile export name is minified', async () => {
    const data = browserFixture()
    const requestModule = data.modules.find((module) => module.id === 'request')
    requestModule.source = `function(module, exports, load) {
      load('wrapper');
      function k(accountId) {
        const headers = getBrowserHeaders();
        return schema.parse({
          kind: isNativeWindow() ? 'chatgpt-native' : 'chatgpt-browser',
          language: headers[languageHeader], deviceId: headers['oai-did'], accountId,
        });
      }
      load.d(exports, { Request: () => ({}), d: () => k });
    }`
    requestModule.functions = { d: browserProfile }

    // Rejects when request module lacks both codex_webview and a valid profile function
    const invalidRequest = structuredClone(data)
    invalidRequest.modules.find((module) => module.id === 'request').functions = {
      d: 'function k() { return { kind: "other" }; }',
    }
    expect(resolveChatgptWebRuntimeCapabilities([invalidRequest])).toBeNull()

    const sources = Object.fromEntries(data.modules.map((module) => [module.id, module.source]))
    sources.wrapper = `function(module, exports, load) { load('relocated'); }`
    sources.account = `function(module, exports, load) {
      Object.assign(exports, {loadBrowserChatGptAuth(){}, getBrowserChatGptAuthSnapshot(){},
        getBrowserChatGptAuthGeneration(){}, isBrowserWorkspaceSwitchPending(){}});
    }`
    sources.verification = `function(module, exports, load) {
      const names = ['OpenAI-Sentinel-Chat-Requirements-Token', 'OpenAI-Sentinel-Proof-Token', 'OpenAI-Sentinel-Turnstile-Token'];
    }`
    sources.tracking = `function(module, exports, load) {
      const records = new WeakMap();
      ${tracked}
      exports.trace = tracked;
    }`
    const compile = (source) => Function(`return (${source})`)()
    const factories = Object.fromEntries(
      Object.entries(sources)
        .filter(([, source]) => source)
        .map(([id, source]) => [id, compile(source)]),
    )
    const exports = Object.fromEntries(
      data.modules.map((module) => [
        module.id,
        Object.fromEntries(
          Object.entries(module.functions).map(([key, source]) => [key, compile(source)]),
        ),
      ]),
    )
    exports.request.Request = Object.fromEntries(
      Object.entries(data.modules[0].requestMethods).map(([key, source]) => [key, compile(source)]),
    )
    const require = Object.assign((id) => exports[id], { m: factories })
    const page = {}
    page.top = page
    vi.stubGlobal('window', page)
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' })
    vi.stubGlobal('document', {
      scripts: [{ src: 'https://chatgpt.com/cdn/assets/633146.minified-profile.js' }],
      querySelectorAll: () => [],
    })
    vi.stubGlobal('performance', { getEntriesByType: () => [] })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('export { require as __webpack_require__ }')),
    )
    const inspected = await inspectChatgptWebRuntimeInPage(
      [{ filename: '633146.older-build.js' }],
      async () => ({ __webpack_require__: require }),
    )
    expect(resolveChatgptWebRuntimeCapabilities(inspected)).toMatchObject({
      filename: '633146.minified-profile.js',
      requestModule: 'request',
      authModule: 'account',
      authContext: 'generation',
      integrityModule: 'verification',
      fetchModule: 'relocated',
      fetchExport: 'send',
      capabilityCheck: { preflight: true },
    })
  })

  it('discovers an unknown runtime once, verifies it in MAIN and caches the public mapping', async () => {
    const sender = {
      id: Browser.runtime.id,
      frameId: 0,
      tab: { id: 954 },
      documentId: 'new-runtime',
      url: 'https://chatgpt.com/?chatgptbox_proxy=1',
    }
    const execute = vi
      .spyOn(Browser.scripting, 'executeScript')
      .mockResolvedValueOnce([{ result: { ok: false, code: 'CHATGPT_WEB_RUNTIME_UNSUPPORTED' } }])
      .mockResolvedValueOnce([{ result: [fixture()] }])
      .mockResolvedValueOnce([{ result: { ok: true, transport: 'native', channel: 'synthetic' } }])
      .mockResolvedValueOnce([{ result: { ok: true, transport: 'native', channel: 'next' } }])
    expect(await getChatgptWebPageIntegrityForSender(sender)).toMatchObject({ ok: true })
    expect(execute.mock.calls[1][0]).toMatchObject({
      func: inspectChatgptWebRuntimeInPage,
      target: { tabId: 954, documentIds: ['new-runtime'] },
      world: 'MAIN',
    })
    expect(execute.mock.calls[2][0].args[0][0].capabilityCheck.preflight).toBe(true)
    expect(await getChatgptWebPageIntegrityForSender(sender)).toMatchObject({ ok: true })
    expect(execute).toHaveBeenCalledTimes(4)
    expect(execute.mock.calls[3][0].args[0][0]).toMatchObject({
      filename: '999999.new-build.js',
      capabilityCheck: { preflight: false },
    })
  })

  it.each([
    ['en', 'en', 'This error does not indicate that your account is suspended.'],
    ['zh', 'zh-hans', '这条错误不表示账号被封禁'],
    ['zhHant', 'zh-hant', '這條錯誤不表示帳號被封鎖'],
  ])(
    'explains compatibility failures in %s without implying an account ban',
    async (language, locale, expected) => {
      const en = JSON.parse(
        fs.readFileSync(new URL('../src/_locales/en/main.json', import.meta.url)),
      )
      const translation = JSON.parse(
        fs.readFileSync(new URL(`../src/_locales/${locale}/main.json`, import.meta.url)),
      )
      await i18n.init({
        lng: language,
        fallbackLng: 'en',
        resources: { en: { translation: en }, [language]: { translation } },
      })
      const sender = {
        id: Browser.runtime.id,
        frameId: 0,
        tab: { id: 963 },
        url: 'https://chatgpt.com/?chatgptbox_proxy=1',
      }
      const execute = vi.spyOn(Browser.scripting, 'executeScript')
      for (const inspections of [[], [browserFixture()]]) {
        execute
          .mockResolvedValueOnce([
            { result: { ok: false, code: 'CHATGPT_WEB_RUNTIME_UNSUPPORTED' } },
          ])
          .mockResolvedValueOnce([{ result: inspections }])
        if (inspections.length)
          execute.mockResolvedValueOnce([
            {
              result: {
                ok: false,
                code: 'CHATGPT_WEB_RUNTIME_UNSUPPORTED',
                message: 'Native API changed',
              },
            },
          ])
        const result = await getChatgptWebPageIntegrityForSender(sender)
        expect(result).toMatchObject({ ok: false, code: 'CHATGPT_WEB_RUNTIME_UNSUPPORTED' })
        expect(result.message).toContain(expected)
      }
      const signedOut = { ok: false, code: 'UNAUTHORIZED', message: 'Sign in to ChatGPT first.' }
      execute.mockResolvedValueOnce([{ result: signedOut }])
      expect(await getChatgptWebPageIntegrityForSender(sender)).toEqual(signedOut)
      await i18n.changeLanguage('en')
    },
  )
})
