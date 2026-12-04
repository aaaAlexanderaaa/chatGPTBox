/* eslint-env node */
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  hasCompatibleChatgptWebNativeFetch,
  resolveChatgptWebRuntimeCapabilities,
} from '../src/services/clients/chatgpt-web/runtime-capabilities.mjs'
import { hasCompatibleChatgptWebFetchWrapper } from '../src/services/clients/chatgpt-web/runtime-fetch-wrapper.mjs'
import { hasCompatibleChatgptWebFetchDelegate } from '../src/services/clients/chatgpt-web/runtime-fetch-delegate.mjs'
import { hasCompatibleChatgptWebTelemetryRoute } from '../src/services/clients/chatgpt-web/runtime-fetch-telemetry.mjs'
import {
  native,
  tracked,
  trackingFactory,
  wrappedFixture,
  browserFixture,
  octoberFixture,
  diagnosticDelegate,
  diagnosticFactory,
  delegatedTracking,
  delegatedFactory,
  delegatedFixture,
  inlineDelegatedFixture,
  telemetryRoute,
  telemetryRouteFactory,
  splitDiagnosticFactory,
  splitDelegatedFixture,
} from './helpers/chatgpt-fetch-fixtures.mjs'

describe('ChatGPT single-send discovery guards', () => {
  it.each([
    'var noRetry = false;',
    '{ var noRetry = false; }',
    'var [noRetry] = [false];',
    'var options = { retry: "always" };',
    'var response = { status: 401 };',
  ])('rejects initialized var redeclarations before the retry guard: %s', (added) => {
    const source = native
      .replaceAll('const ', 'var ')
      .replace('if (response.status', added + '\nif (response.status')
    expect(hasCompatibleChatgptWebNativeFetch(source)).toBe(false)
    const data = browserFixture()
    const module = data.modules.find((entry) => entry.id === 'relocated')
    module.source = 'function(module, exports, load) { ' + source + '; exports.send = network; }'
    module.functions = { send: source }
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })

  it('allows var initialization and independent nested bindings without a second send', async () => {
    const source = native
      .replaceAll('const ', 'var ')
      .replace(
        'if (response.status',
        '{ let noRetry = false; noRetry = true; }\n' +
          'function separate() { var noRetry = false; noRetry = true; }\n' +
          'if (response.status',
      )
    expect(hasCompatibleChatgptWebNativeFetch(source)).toBe(true)
    const fetch = vi.fn(async () => ({ status: 401 }))
    const send = vm.runInNewContext('(' + source + ')', { fetch, checkIdentity() {} })
    await send('/conversation', { retry: 'never', method: 'POST' }, null, () => {})
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    'const again = () => fetch(url, input); await again();',
    'const sendAgain = fetch; await sendAgain(url, input);',
    "await globalThis['fetch'](url, input);",
    'const changeRetry = () => { noRetry = false }; changeRetry();',
  ])('rejects nested or aliased request/retry changes before the return: %s', (added) => {
    const source = native
      .replace('const noRetry', 'let noRetry')
      .replace('if (response.status', added + '\nif (response.status')
    expect(hasCompatibleChatgptWebNativeFetch(source)).toBe(false)
  })

  it.each(['tracking', 'relocated'])(
    'rejects a factory-local replacement for global fetch in %s',
    (id) => {
      const data = browserFixture()
      const module = data.modules.find((entry) => entry.id === id)
      const shadow =
        'const fetch = async (url, options) => { await globalThis.fetch(url, options); return globalThis.fetch(url, options); };'
      if (id === 'tracking') module.source = module.source.replace('{', '{ ' + shadow)
      else {
        module.source =
          'function(module, exports, load) { ' + shadow + native + '; exports.send = network; }'
        module.functions = { send: native }
      }
      expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
    },
  )
  it.each([
    ['tracking', 'trace'],
    ['diagnostics', 'send'],
  ])('rejects inline %s source that only appears inside a string', (id, name) => {
    const data = inlineDelegatedFixture()
    const module = data.modules.find((entry) => entry.id === id)
    const source = module.functions[name]
    module.source = module.source
      .replace(source, 'function() {}')
      .replace('{', `{ const decoy = ${JSON.stringify(source)};`)
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })

  it.each([
    ['tracking', 'trace', 'return records.set', 'await fetch(url, options); return records.set'],
    ['diagnostics', 'send', 'send(url, options)', 'send(url, {})'],
  ])('rejects changed request behavior in inline %s exports', (id, name, before, after) => {
    const data = inlineDelegatedFixture()
    const module = data.modules.find((entry) => entry.id === id)
    const source = module.functions[name].replace(before, after)
    module.source = module.source.replace(module.functions[name], source)
    module.functions[name] = source
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })

  it.each([
    diagnosticDelegate.replace('return send(url, options);', 'return send(url, {});'),
    diagnosticDelegate.replace('if (!diagnostic)', 'if (diagnostic)'),
    diagnosticDelegate.replace('telemetryUrl(input)', 'telemetryUrl(url)'),
    diagnosticDelegate.replace('!parsed ||', 'parsed ||'),
    diagnosticDelegate.replace('const metadata =', 'await send(url, options); const metadata ='),
    diagnosticDelegate.replace(
      'await send(diagnostic.url, options)',
      'await send(diagnostic.url, {})',
    ),
    diagnosticDelegate.replace('), response;', '), response.json();'),
    diagnosticDelegate.replace('), error;', '), new Error("changed");'),
    diagnosticDelegate.replace(
      "arguments.length > 3 ? arguments[3] : 'initial'",
      '(options.signal = undefined)',
    ),
    diagnosticDelegate.replace('return { url:', 'fetch(input, init); return { url:'),
    diagnosticDelegate.replace(
      'if (!enabled(config)',
      "if ((options.body = 'changed', !enabled(config))",
    ),
    diagnosticDelegate.replace(
      'if (!enabled(config)',
      'if ((init.signal = undefined, !enabled(config))',
    ),
    diagnosticDelegate.replace('if (!enabled(config)', 'if ((send = otherFetch, !enabled(config))'),
    diagnosticDelegate.replace(
      'return report(metadata()), response;',
      'return report(metadata()), response = other, response;',
    ),
    diagnosticDelegate.replace(
      'throw report(metadata()), error;',
      'throw report(metadata()), error = other, error;',
    ),
  ])(
    'rejects changed delegated request, gate, response, error or cancellation behavior',
    (source) => {
      expect(
        hasCompatibleChatgptWebFetchDelegate(
          source,
          diagnosticFactory.replace(diagnosticDelegate, source),
        ),
      ).toBe(false)
      const data = delegatedFixture()
      const delegate = data.modules.find((module) => module.id === 'diagnostics')
      delegate.source = diagnosticFactory.replace(diagnosticDelegate, source)
      delegate.functions.send = source
      expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
    },
  )

  it.each([
    diagnosticFactory.replace('/ces/v1/rgstr', '/backend-api/f/conversation'),
    diagnosticFactory.replace('parsed.origin === window.location.origin &&', ''),
    diagnosticFactory.replace("'' === parsed.password", 'true'),
    diagnosticFactory.replace('new URL(input, window.location.href)', 'otherParser(input)'),
    diagnosticFactory.replace(diagnosticDelegate, ''),
  ])('requires the owned diagnostics function to be restricted to the telemetry URL', (source) => {
    expect(hasCompatibleChatgptWebFetchDelegate(diagnosticDelegate, source)).toBe(false)
  })

  it.each([
    delegatedTracking.replace('options, fetch, attempt', 'options, otherFetch, attempt'),
    delegatedTracking.replace('options, fetch, attempt', 'options, fetch, "other"'),
    delegatedTracking.replace('diagnostics.send', 'unrelated.send'),
  ])(
    'requires the wrapper to pass the original fetch and attempt to its actual import',
    (source) => {
      const data = delegatedFixture()
      const wrapper = data.modules.find((module) => module.id === 'tracking')
      wrapper.source = delegatedFactory.replace(delegatedTracking, source)
      wrapper.functions.trace = source
      expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
    },
  )

  it.each([
    telemetryRouteFactory.replace('/ces/v1/rgstr', '/backend-api/f/conversation'),
    telemetryRouteFactory.replace('/ces/v1/%72gstr', '/backend-api/f/conversation'),
    telemetryRouteFactory.replace('void 0', "'fallback'"),
    telemetryRouteFactory.replace('pathname === rgstr', "pathname !== ''"),
    telemetryRouteFactory.replace('let rgstr', "fetch('/other'); let rgstr"),
    telemetryRouteFactory.replace(
      'load.d(exports',
      "rgstr = '/backend-api/f/conversation'; load.d(exports",
    ),
    telemetryRouteFactory
      .replace('function(pathname)', 'function(rgstr)')
      .replaceAll('pathname', 'rgstr'),
  ])(
    'rejects split telemetry route modules that allow non-telemetry paths or side effects',
    (factorySource) => {
      const data = splitDelegatedFixture()
      const routeModule = data.modules.find((module) => module.id === 'telemetryRoutes')
      const fnMatch =
        factorySource.match(/match:\s*(function[\s\S]*?)\s*\}\)/)?.[1] || telemetryRoute
      expect(hasCompatibleChatgptWebTelemetryRoute(fnMatch, factorySource)).toBe(false)
      routeModule.source = factorySource
      routeModule.functions.match = fnMatch
      expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
    },
  )

  it.each([
    [
      'drop POST check',
      splitDiagnosticFactory.replace("t.method?.toUpperCase() !== 'POST' || ", ''),
    ],
    [
      'drop origin check',
      splitDiagnosticFactory.replace('t.origin === window.location.origin && ', ''),
    ],
    ['drop username check', splitDiagnosticFactory.replace("'' === t.username && ", '')],
    ['drop password check', splitDiagnosticFactory.replace("'' === t.password", 'true')],
    ['drop route match check', splitDiagnosticFactory.replace('void 0 !== r && ', '')],
    [
      'mutate parsed URL pathname',
      splitDiagnosticFactory.replace(
        '{ url: t, route: r }',
        "{ url: (t.pathname = '/backend-api/f/conversation', t), route: r }",
      ),
    ],
    [
      'mutate options in firstRequestGate',
      splitDiagnosticFactory.replace("phase = 'before_diagnostics'", "t.body = 'changed'"),
    ],
    [
      'mutate options in metadata arrow',
      splitDiagnosticFactory.replace(
        '{ diagnostic_id: f.id, request_attempt: o }',
        '(t.signal = undefined, { diagnostic_id: f.id })',
      ),
    ],
    [
      'mutate init in gate',
      splitDiagnosticFactory.replace('u = r.keepalive ?? !1', 'r.signal = undefined, u = !1'),
    ],
    [
      'reassign route import binding',
      splitDiagnosticFactory.replace(
        "var routes = load('telemetryRoutes');",
        "var routes = load('telemetryRoutes'); routes = other;",
      ),
    ],
    [
      'extra fetch call in gate',
      splitDiagnosticFactory.replace(
        'let s = crypto.randomUUID()',
        'fetch(t, r); let s = crypto.randomUUID()',
      ),
    ],
    [
      'extra send call in delegate',
      splitDiagnosticFactory.replace('let w = () =>', 'await r(e, t); let w = () =>'),
    ],
    [
      'extra send call in firstRequestGate',
      splitDiagnosticFactory.replace("phase = 'before_diagnostics'", 'r(e, t)'),
    ],
    [
      'alter passthrough options',
      splitDiagnosticFactory.replace('return r(e, t);', 'return r(e, {});'),
    ],
    [
      'alter attempt options',
      splitDiagnosticFactory.replace('await r(f.url, t)', 'await r(f.url, {})'),
    ],
    ['alter response', splitDiagnosticFactory.replace('), s;', '), s.json();')],
    ['alter thrown error', splitDiagnosticFactory.replace('), err;', '), new Error("changed");')],
  ])('rejects split telemetry delegate mutation: %s', (_label, factorySource) => {
    expect(factorySource).not.toBe(splitDiagnosticFactory)
    const data = splitDelegatedFixture()
    const diagnostics = data.modules.find((module) => module.id === 'diagnostics')
    const fnMatch = factorySource.match(/send:\s*(async function[\s\S]*?)\s*\}\);\s*\}\s*$/)?.[1]
    expect(fnMatch).toBeTruthy()
    diagnostics.source = factorySource
    diagnostics.functions.send = fnMatch
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })

  it('accepts compatible optional parameters and changes after the no-retry return', () => {
    expect(
      hasCompatibleChatgptWebNativeFetch(
        native
          .replace('assertCurrent)', 'assertCurrent, mode = "request", rebuild = null)')
          .replace('const retry =', 'await rebuild?.(); const retry ='),
      ),
    ).toBe(true)
  })
  it.each([
    native.replace("'never' === options.retry", "'sometimes' === options.retry"),
    native.replace(' || noRetry', ' && noRetry'),
    native.replace('return response;', 'return response.json();'),
    native.replace('  assertCurrent?.();', ''),
    native.replace('options.expectedIdentity', 'options.otherIdentity'),
    native.replace(
      'if (response.status',
      'const extra = await fetch(url, input); if (response.status',
    ),
    native.replace('if (response.status', 'await fetch(url, input); if (response.status'),
    native.replace(
      'checkIdentity(headers, options.expectedIdentity);',
      'if (headers.enabled) checkIdentity(headers, options.expectedIdentity);',
    ),
    native.replace('assertCurrent?.();', 'for (const item of []) assertCurrent?.();'),
    native.replace('if (response.status', 'noRetry = false; if (response.status'),
    native.replace('await fetch(url, input)', 'await fetch(url, { method: "POST" })'),
    native.replace('const response =', 'input.signal = undefined; const response ='),
    native.replace('  assertCurrent?.();', 'assertCurrent = () => {}; assertCurrent?.();'),
  ])('rejects changed no-retry, response or identity behavior', (source) => {
    expect(hasCompatibleChatgptWebNativeFetch(source)).toBe(false)
  })

  it.each([
    tracked.replace('return records.set', 'await fetch(url, options); return records.set'),
    tracked.replace('fetch(url, options)', 'fetch(url, {})'),
    tracked.replace('), response;', '), response.json();'),
    tracked.replace('throw null !=', 'return null !='),
    tracked.replace('), error;', '), new Error("changed");'),
    tracked.replace(
      'cloudflareJsdStateAtRequestStart: state',
      'cloudflareJsdStateAtRequestStart: getState()',
    ),
  ])('rejects wrappers that alter request, retry, response or error behavior', (source) => {
    expect(
      hasCompatibleChatgptWebFetchWrapper(source, trackingFactory.replace(tracked, source)),
    ).toBe(false)
    const data = wrappedFixture()
    const wrapper = data.modules.find((module) => module.id === 'tracking')
    wrapper.source = trackingFactory.replace(tracked, source)
    wrapper.functions.trace = source
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })
  it.each([
    trackingFactory.replace('new WeakMap()', 'new Map()'),
    trackingFactory.replace('exports.trace', 'records = new Map(); exports.trace'),
    trackingFactory.replace('exports.trace', 'records.set = fetch; exports.trace'),
    trackingFactory.replace(tracked, ''),
  ])(
    'requires the exported wrapper to belong to its unchanged private tracking module',
    (source) => {
      expect(hasCompatibleChatgptWebFetchWrapper(tracked, source)).toBe(false)
    },
  )
})

describe('physical send behavior through discovered wrappers', () => {
  it.each([browserFixture, delegatedFixture, inlineDelegatedFixture, splitDelegatedFixture])(
    'forwards exactly once on success and failure (%s)',
    async (makeFixture) => {
      for (const failed of [false, true]) {
        const data = makeFixture()
        const mapping = resolveChatgptWebRuntimeCapabilities([data])
        expect(mapping).toBeTruthy()
        const response = { status: 401 }
        const failure = new Error('Synthetic connection loss')
        const fetch = vi.fn(async () => {
          if (failed) throw failure
          return response
        })
        const context = vm.createContext({
          fetch,
          checkIdentity() {},
          URL,
          window: { location: { origin: 'https://chatgpt.com', href: 'https://chatgpt.com/' } },
        })
        const loaded = new Map()
        const load = (id) => {
          if (loaded.has(id)) return loaded.get(id)
          const module = data.modules.find((entry) => entry.id === id)
          const exports = {}
          loaded.set(id, exports)
          vm.runInContext('(' + module.source + ')', context)({}, exports, load)
          return exports
        }
        load.d = (exports, _unused, values) => Object.assign(exports, values)
        const abort = new AbortController()
        const pending = load(mapping.fetchModule)[mapping.fetchExport](
          '/backend-api/f/conversation',
          { method: 'POST', body: 'synthetic', signal: abort.signal, retry: 'never' },
          undefined,
          () => {},
        )
        if (failed) await expect(pending).rejects.toBe(failure)
        else await expect(pending).resolves.toBe(response)
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(fetch).toHaveBeenCalledWith(
          '/backend-api/f/conversation',
          expect.objectContaining({ body: 'synthetic', signal: abort.signal }),
        )
      }
    },
  )
  it('retains the checked October transport shape', () => {
    expect(resolveChatgptWebRuntimeCapabilities([octoberFixture()])).toMatchObject({
      fetchModule: 'wl0r',
    })
  })
  it.each([
    'await fetch(url, options); return fetch(url, options);',
    'try { return await fetch(url, options) } catch { return fetch(url, options) }',
    'for (let i = 0; i < 2; i++) await fetch(url, options);',
    'return Promise.all([fetch(url, options), fetch(url, options)]);',
    'const again = () => fetch(url, options); await again(); return again();',
    'return fetch(url, { ...options, signal: undefined });',
  ])('rejects unsafe forwarding wrappers: %s', (body) => {
    const data = browserFixture()
    const module = data.modules.find((entry) => entry.id === 'tracking')
    const source = 'async function tracked(url, options, attempt) { ' + body + ' }'
    module.source = trackingFactory.replace(tracked, source)
    module.functions.trace = source
    expect(resolveChatgptWebRuntimeCapabilities([data])).toBeNull()
  })
})
