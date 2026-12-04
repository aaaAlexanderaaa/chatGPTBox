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
  let metadata = { cloudflareJsdStateAtRequestStart: state, requestAttempt: attempt };
  try {
    let response = await fetch(url, options);
    return records.set(response, metadata), response;
  } catch (error) {
    throw null != error && 'object' === typeof error && records.set(error, metadata), error;
  }
}`
const trackingFactory = `function(module, exports, load) {
  let state = 'not_started', records = new WeakMap();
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

// Synthetic forms of the October 30 runtime: four-character module IDs,
// identity checks in a for-of initializer, and a read-only 403 response check.
// No captured account, verification implementation or conversation is included.
const octoberNative = wrappedNative
  .replace(
    'checkIdentity(headers, options.expectedIdentity);\n  assertCurrent?.();',
    `for (const [key, value] of (
      options.signal?.throwIfAborted(),
      checkIdentity(headers, options.expectedIdentity),
      assertCurrent?.(),
      Object.entries({})
    )) headers[key] = value;`,
  )
  .replace(
    '  const noRetry =',
    `  if (response.status === 403) {
      const blocked = await readBlockedWorkspace(response.clone());
      if (blocked) return response;
    }
    const noRetry =`,
  )

function octoberFixture() {
  const result = browserFixture()
  const ids = {
    request: 'Kwur',
    wrapper: 'HFSu',
    account: 'QdUF',
    verification: 'lXEa',
    relocated: 'wl0r',
    tracking: 'y3uJ',
    xb: 'old-name',
  }
  for (const module of result.modules) {
    module.id = ids[module.id]
    if (module.id === 'wl0r') {
      module.source = networkFactory.replace(wrappedNative, octoberNative)
      module.functions = { d: octoberNative }
    }
    module.source = module.source.replaceAll("load('tracking')", "load('y3uJ')")
  }
  result.graph = Object.fromEntries(
    Object.entries(result.graph).map(([id, dependencies]) => [
      ids[id],
      dependencies.map((dependency) => ids[dependency]),
    ]),
  )
  result.graph.HFSu = ['GDNt']
  result.graph.GDNt = ['KthI']
  result.graph.KthI = ['wl0r']
  return result
}

const diagnosticDelegate = `async function diagnosticFetch(url, options, send) {
  let response, attempt = arguments.length > 3 ? arguments[3] : 'initial', configuration = state;
  if (!configuration) return send(url, options);
  const diagnostic = function(config, input, init) {
    try {
      if (!enabled(config) || init.method !== 'POST') return;
      const parsed = telemetryUrl(input);
      if (!parsed || parsed.searchParams.has('ces_diag_id')) return;
      return { url: input + '?ces_diag_id=synthetic' };
    } catch { return; }
  }(configuration, url, options);
  if (!diagnostic) return send(url, options);
  const metadata = () => ({ request_attempt: attempt });
  try { response = await send(diagnostic.url, options); }
  catch (error) { throw report(metadata()), error; }
  return report(metadata()), response;
}`
const diagnosticFactory = `function(module, exports, load) {
  let state;
  function telemetryUrl(input) {
    const parsed = new URL(input, window.location.href);
    return parsed.origin === window.location.origin &&
      '/ces/v1/rgstr' === parsed.pathname && '' === parsed.username && '' === parsed.password
      ? parsed : void 0;
  }
  ${diagnosticDelegate}
  exports.send = diagnosticFetch;
}`
const delegatedTracking = tracked.replace(
  'fetch(url, options)',
  '(0, diagnostics.send)(url, options, fetch, attempt)',
)
const delegatedFactory = trackingFactory
  .replace('let state =', "const diagnostics = load('diagnostics'); let state =")
  .replace(tracked, delegatedTracking)

function delegatedFixture() {
  const data = browserFixture()
  const tracking = data.modules.find((module) => module.id === 'tracking')
  tracking.source = delegatedFactory
  tracking.functions.trace = delegatedTracking
  data.modules.push({
    id: 'diagnostics',
    source: diagnosticFactory,
    functions: { send: diagnosticDelegate },
  })
  data.graph.tracking = ['diagnostics']
  return data
}

function inlineDelegatedFixture() {
  const data = delegatedFixture()
  for (const [id, name, declared, local] of [
    ['tracking', 'trace', delegatedTracking, 'tracked'],
    ['diagnostics', 'send', diagnosticDelegate, 'diagnosticFetch'],
  ]) {
    const module = data.modules.find((entry) => entry.id === id)
    const inline = declared.replace(`function ${local}(`, 'function(')
    module.source = module.source
      .replace(declared, '')
      .replace(`exports.${name} = ${local};`, `load.d(exports, {}, { ${name}: ${inline} });`)
    module.functions[name] = inline
  }
  return data
}

const telemetryRoute = `function(pathname) {
  return pathname === rgstr ? 'rgstr' : pathname === encodedRgstr ? 'encoded_rgstr' : void 0;
}`
const telemetryRouteFactory = `function(module, exports, load) {
  let rgstr = '/ces/v1/rgstr', encodedRgstr = '/ces/v1/%72gstr';
  load.d(exports, {}, { match: ${telemetryRoute} });
}`
const splitDiagnosticDelegate = `async function(e, t, r) {
  let s, o = arguments.length > 3 && void 0 !== arguments[3] ? arguments[3] : 'initial',
    u = activeState,
    f = u ? function(e, t, r) {
      try {
        if (!canReport(e, 'request') || e.attemptsInWindow >= limits.request) return;
        let n = checkPost(t, r);
        if (!n || n.url.searchParams.has(diagParam)) return;
        let s = crypto.randomUUID(), u = null, p = null;
        try { u = r.keepalive ?? !1, p = r.signal ?? void 0; } catch {}
        return e.attemptsInWindow++, { url: t + '?ces_diag_id=' + s, id: s, route: n.route, keepalive: u, signal: p };
      } catch { return; }
    }(u, e, t) : void 0;
  if ('pending' === phase && 'initial' === o && (void 0 !== f || function(e, t) {
    try { return void 0 !== checkPost(e, t); } catch { return !1; }
  }(e, t)) && (phase = 'before_diagnostics', u && f && reportEvent(u, 'first_request_start', () => ({ diagnostic_id: f.id })) && (phase = 'observed')), !u || !f)
    return r(e, t);
  let w = () => ({ diagnostic_id: f.id, request_attempt: o });
  try { s = await r(f.url, t); }
  catch (err) { throw reportEvent(u, 'request', () => ({ ...w(), native_failure_kind: 'other' })), err; }
  return reportEvent(u, 'request', () => ({ ...w(), http_status: s.status })), s;
}`
const splitDiagnosticFactory = `function(module, exports, load) {
  let activeState, phase = 'unarmed', diagParam = 'ces_diag_id', limits = { request: 29 };
  var routes = load('telemetryRoutes');
  function checkPost(e, t) {
    if (!(t.method?.toUpperCase() !== 'POST' || '' === e || e.startsWith('#')) && e.trim() === e)
      return checkUrl(e);
  }
  function checkUrl(e) {
    let t = new URL(e, window.location.href),
      r = (0, routes.match)(t.pathname);
    return t.origin === window.location.origin && void 0 !== r && '' === t.username && '' === t.password
      ? { url: t, route: r }
      : void 0;
  }
  function canReport() { return false; }
  function reportEvent() { return false; }
  load.d(exports, {}, { send: ${splitDiagnosticDelegate} });
}`

function splitDelegatedFixture() {
  const data = inlineDelegatedFixture()
  const diagnostics = data.modules.find((module) => module.id === 'diagnostics')
  diagnostics.source = splitDiagnosticFactory
  diagnostics.functions = { send: splitDiagnosticDelegate }
  data.modules.push({
    id: 'telemetryRoutes',
    source: telemetryRouteFactory,
    functions: { match: telemetryRoute },
  })
  data.graph.diagnostics = ['telemetryRoutes']
  return data
}

export {
  native,
  prepare,
  headers,
  browserProfile,
  fixture,
  tracked,
  trackingFactory,
  wrappedNative,
  networkFactory,
  wrappedFixture,
  browserFixture,
  octoberNative,
  octoberFixture,
  diagnosticDelegate,
  diagnosticFactory,
  delegatedTracking,
  delegatedFactory,
  delegatedFixture,
  inlineDelegatedFixture,
  telemetryRoute,
  telemetryRouteFactory,
  splitDiagnosticDelegate,
  splitDiagnosticFactory,
  splitDelegatedFixture,
}
