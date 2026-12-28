/* eslint-env node */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  ASSISTANT_TASK_PORT,
  CHATGPT_PROXY_CONTROL_ACTIONS,
  CONVERSATION_CHAT_PORT,
  ChatgptProxyControlAction,
  GROK_PROXY_CONTROL_ACTIONS,
  GeminiProxyControlAction,
  GrokProxyControlAction,
  RUNTIME_MESSAGE_TYPES,
  RuntimeMessage,
} from '../src/protocol/messages.mjs'
import {
  ACTIVATION_ONLY_KEYS,
  BUILTIN_SITES,
  BUILTIN_SITE_KEYS,
  DOMAIN_CONFIG_KEYS,
  LEGACY_CREDENTIAL_KEYS,
  RETIRED_SITE_KEYS,
  RUNTIME_STATE_KEYS,
  getKeysForDomains,
  getResettableDefaults,
} from '../src/config/schema.mjs'
import { EXCLUDED_TRANSFER_KEYS, defaultConfig } from '../src/config/storage.mjs'
import { NUMERIC_FIELDS } from '../src/config/numeric-config.mjs'
import { exportConfigPayload, sanitizeImportedConfig } from '../src/config/import-export.mjs'
import {
  REDACTION_BUILTIN_DEFAULTS,
  REDACTION_BUILTIN_IDS,
} from '../src/config/native-chatgpt.mjs'
import {
  BUILTIN_DETECTORS,
  BUILTIN_PACKS,
  REDACTION_KINDS,
  SECRET_KINDS,
} from '../src/redaction/builtins.mjs'
import {
  WEB_ENGINE_DEFINITIONS,
  engineConfigDefaults,
  findEngineDefinition,
  operationIsImplemented,
} from '../src/engines/catalog.mjs'
import {
  ENGINE_BRIDGE_PROTOCOL,
  ENGINE_CONTRACT_VERSION,
  EngineMethod,
  EngineOperation,
  validateEngineRequest,
} from '../src/engines/contract.mjs'
import { LEGACY_ENGINE_CONTROLS } from '../src/engines/legacy-protocol.mjs'
import { observeEngineBridgeRun } from '../src/engines/bridge-client.mjs'
import { buildEngineBridgeFrame } from '../scripts/lib/engine-bridge.mjs'

const REPO_ROOT = process.cwd()
const SRC_ROOT = resolve(REPO_ROOT, 'src')

function listFiles(dir, exts = ['.mjs', '.jsx']) {
  const out = []
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current)) {
      const full = resolve(current, entry)
      const stat = statSync(full)
      if (stat.isDirectory()) stack.push(full)
      else if (exts.some((ext) => full.endsWith(ext))) out.push(full)
    }
  }
  return out
}

function readRel(relPath) {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8')
}

describe('cross-boundary contract 1: RuntimeMessage & Port parity', () => {
  const allSrcFiles = listFiles(SRC_ROOT).filter((file) => !file.endsWith('protocol/messages.mjs'))
  const fileContents = allSrcFiles.map((file) => ({
    rel: file.replace(`${REPO_ROOT}/`, ''),
    source: readFileSync(file, 'utf8'),
  }))

  it('guarantees every RuntimeMessage and control-action enum value is globally unique and well-formed', () => {
    const messageEntries = Object.entries(RuntimeMessage)
    const messageValues = messageEntries.map(([, value]) => value)
    expect(new Set(messageValues).size, 'duplicate RuntimeMessage value').toBe(messageValues.length)
    expect(RUNTIME_MESSAGE_TYPES.size).toBe(messageValues.length)
    for (const [key, value] of messageEntries) {
      expect(typeof value).toBe('string')
      expect(value, `RuntimeMessage.${key}`).toMatch(/^[A-Z][A-Z0-9_]*$/)
    }

    const controlValues = [
      ...Object.values(ChatgptProxyControlAction),
      ...Object.values(GrokProxyControlAction),
      ...Object.values(GeminiProxyControlAction),
    ]
    expect(new Set(controlValues).size, 'duplicate proxy control action').toBe(controlValues.length)
    expect(CHATGPT_PROXY_CONTROL_ACTIONS.size).toBe(Object.values(ChatgptProxyControlAction).length)
    expect(GROK_PROXY_CONTROL_ACTIONS.size).toBe(Object.values(GrokProxyControlAction).length)

    // Port names must be distinct non-empty strings referenced by both sides
    expect(CONVERSATION_CHAT_PORT).not.toBe(ASSISTANT_TASK_PORT)
    for (const portConst of ['CONVERSATION_CHAT_PORT', 'ASSISTANT_TASK_PORT']) {
      const users = fileContents.filter(({ source }) => source.includes(portConst))
      expect(users.length, `${portConst} must be referenced by both connector and listener`).toBeGreaterThanOrEqual(
        2,
      )
    }
  })

  it('verifies every RuntimeMessage used by a sender has a live handler and zero orphan message types exist', () => {
    const routerSource = readRel('src/background/message-router.mjs')
    const legacyMessageValues = new Set(LEGACY_ENGINE_CONTROLS.map((entry) => entry.message))

    const unhandledBySenders = []
    const deadWithoutSenders = []

    for (const [name, value] of Object.entries(RuntimeMessage)) {
      const inRouter = routerSource.includes(`[RuntimeMessage.${name}]`)
      const inLegacyBridge = legacyMessageValues.has(value)

      const recvRe = new RegExp(
        `(\\[RuntimeMessage\\.${name}\\]\\s*:|(?:===|!==)\\s*RuntimeMessage\\.${name}\\b|case\\s+RuntimeMessage\\.${name}\\b)`,
      )
      const sendRe = new RegExp(
        `(type:\\s*RuntimeMessage\\.${name}\\b|action\\(RuntimeMessage\\.${name}\\))`,
      )

      const receiverFiles = fileContents
        .filter(({ source }) => recvRe.test(source))
        .map(({ rel }) => rel)
      const senderFiles = fileContents
        .filter(({ source }) => sendRe.test(source))
        .map(({ rel }) => rel)

      const hasHandler = inRouter || inLegacyBridge || receiverFiles.length > 0
      const hasSender = senderFiles.length > 0 || inLegacyBridge

      if (senderFiles.length > 0 && !hasHandler) {
        unhandledBySenders.push(`${name} (${value}) sent by [${senderFiles.join(', ')}] has no handler`)
      }
      if (!hasSender || !hasHandler) {
        deadWithoutSenders.push(
          `${name} (${value}): hasSender=${hasSender} hasHandler=${hasHandler}`,
        )
      }
    }

    expect(unhandledBySenders, 'sent RuntimeMessages missing handlers').toEqual([])
    expect(deadWithoutSenders, 'orphan/unpaired RuntimeMessages').toEqual([])
  })
})

describe('cross-boundary contract 2: config schema, storage defaults, numeric limits, and redaction builtins', () => {
  const defaultKeys = new Set(Object.keys(defaultConfig))
  const allDomainKeys = getKeysForDomains('all')

  // Legacy stored keys intentionally kept in RUNTIME_STATE_KEYS to prevent old storage entries
  // from leaking into portable exports even after removal from defaultConfig.
  const DOCUMENTED_LEGACY_RUNTIME_EXCLUSIONS = new Set(['apiModes', 'selectionToolsDesc'])

  it('has zero typos or ghost keys in ACTIVATION_ONLY_KEYS, DOMAIN_CONFIG_KEYS, and NUMERIC_FIELDS', () => {
    expect([...ACTIVATION_ONLY_KEYS].filter((k) => !defaultKeys.has(k))).toEqual([])
    expect([...allDomainKeys].filter((k) => !defaultKeys.has(k))).toEqual([])
    expect(NUMERIC_FIELDS.map((f) => f.key).filter((k) => !defaultKeys.has(k))).toEqual([])

    // RUNTIME_STATE_KEYS entries outside defaultConfig must only be documented legacy exclusions
    const unexpectedRuntimeGhosts = [...RUNTIME_STATE_KEYS].filter(
      (k) => !defaultKeys.has(k) && !DOCUMENTED_LEGACY_RUNTIME_EXCLUSIONS.has(k),
    )
    expect(unexpectedRuntimeGhosts).toEqual([])

    // No duplicate key across DOMAIN_CONFIG_KEYS domains
    const seenDomainKeys = new Set()
    const duplicates = []
    for (const [domain, keys] of Object.entries(DOMAIN_CONFIG_KEYS)) {
      for (const key of keys) {
        if (seenDomainKeys.has(key)) duplicates.push(`${domain}:${key}`)
        seenDomainKeys.add(key)
      }
    }
    expect(duplicates).toEqual([])
  })

  it('partitions every defaultConfig key into exactly one mutually disjoint schema bucket', () => {
    // Disjointness across all 4 buckets
    const buckets = [
      ['DOMAIN_CONFIG_KEYS', allDomainKeys],
      ['RUNTIME_STATE_KEYS', RUNTIME_STATE_KEYS],
      ['ACTIVATION_ONLY_KEYS', ACTIVATION_ONLY_KEYS],
      ['LEGACY_CREDENTIAL_KEYS', LEGACY_CREDENTIAL_KEYS],
    ]
    for (let i = 0; i < buckets.length; i++) {
      for (let j = i + 1; j < buckets.length; j++) {
        const [nameA, setA] = buckets[i]
        const [nameB, setB] = buckets[j]
        const overlap = [...setA].filter((k) => setB.has(k))
        expect(overlap, `overlap between ${nameA} and ${nameB}`).toEqual([])
      }
    }

    // Completeness: every defaultConfig key belongs to a declared schema bucket
    const classified = new Set([
      ...allDomainKeys,
      ...RUNTIME_STATE_KEYS,
      ...ACTIVATION_ONLY_KEYS,
      ...LEGACY_CREDENTIAL_KEYS,
    ])
    const unclassified = [...defaultKeys].filter((k) => !classified.has(k))
    expect(unclassified, 'unclassified defaultConfig keys').toEqual([])
  })

  it('keeps EXCLUDED_TRANSFER_KEYS, export/import sanitization, and resettable defaults strictly aligned', () => {
    const expectedExcluded = new Set([
      ...RUNTIME_STATE_KEYS,
      ...ACTIVATION_ONLY_KEYS,
      ...LEGACY_CREDENTIAL_KEYS,
    ])
    expect([...EXCLUDED_TRANSFER_KEYS].sort()).toEqual([...expectedExcluded].sort())

    // Portable export must strip every excluded key and redact l1Provider API keys by default
    const sampleConfig = {
      ...defaultConfig,
      accessToken: 'secret-token',
      apiServerBridgeToken: 'bridge-secret',
      apiServerApiToken: 'api-secret',
      chatgptNativePasteEnabled: true,
      redactionEnabledSites: ['chatgpt.com'],
      l1Providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-should-be-stripped',
          models: [{ id: 'gpt-4o', enabled: true }],
        },
      ],
    }
    const exported = exportConfigPayload(sampleConfig, { domains: 'all', includeSecrets: false })
    for (const excludedKey of EXCLUDED_TRANSFER_KEYS) {
      expect(Object.hasOwn(exported, excludedKey), `exported leaked ${excludedKey}`).toBe(false)
    }
    expect(exported.l1Providers[0].apiKey).toBe('')

    // Import sanitization must never accept EXCLUDED_TRANSFER_KEYS
    const imported = sanitizeImportedConfig({
      themeMode: 'dark',
      accessToken: 'injected-token',
      apiServerBridgeToken: 'injected-bridge',
      chatgptNativePasteEnabled: true,
      redactionEnabledSites: ['evil.example'],
    })
    expect(imported.themeMode).toBe('dark')
    for (const excludedKey of EXCLUDED_TRANSFER_KEYS) {
      expect(Object.hasOwn(imported, excludedKey), `import accepted ${excludedKey}`).toBe(false)
    }

    // Safe reset patch must never touch RUNTIME_STATE_KEYS
    const resetPatch = getResettableDefaults(defaultConfig, 'all')
    for (const runtimeKey of RUNTIME_STATE_KEYS) {
      expect(Object.hasOwn(resetPatch, runtimeKey), `reset touched ${runtimeKey}`).toBe(false)
    }
  })

  it('keeps NUMERIC_FIELDS bounds valid against defaultConfig and BUILTIN_SITES / redaction builtins aligned', () => {
    const seenNumeric = new Set()
    for (const spec of NUMERIC_FIELDS) {
      expect(seenNumeric.has(spec.key), `duplicate numeric spec ${spec.key}`).toBe(false)
      seenNumeric.add(spec.key)
      const defVal = defaultConfig[spec.key]
      expect(typeof defVal, `defaultConfig.${spec.key} must be number`).toBe('number')
      expect(defVal, `defaultConfig.${spec.key} >= min`).toBeGreaterThanOrEqual(spec.min)
      expect(defVal, `defaultConfig.${spec.key} <= max`).toBeLessThanOrEqual(spec.max)
    }

    // Built-in site registry parity
    const siteKeysFromMeta = BUILTIN_SITES.map((s) => s.key)
    expect(new Set(siteKeysFromMeta).size).toBe(siteKeysFromMeta.length)
    expect(siteKeysFromMeta).toEqual([...BUILTIN_SITE_KEYS])
    for (const key of siteKeysFromMeta) {
      expect(RETIRED_SITE_KEYS.has(key), `active site ${key} is retired`).toBe(false)
    }

    // Redaction built-in ID parity between config/native-chatgpt.mjs and redaction/builtins.mjs
    const detectorIds = BUILTIN_DETECTORS.map((d) => d.id)
    expect([...REDACTION_BUILTIN_IDS]).toEqual(detectorIds)
    expect(Object.keys(REDACTION_BUILTIN_DEFAULTS)).toEqual(detectorIds)

    const packedIds = BUILTIN_PACKS.flatMap((pack) => pack.detectors)
    expect(packedIds.sort()).toEqual([...detectorIds].sort())
    for (const id of detectorIds) {
      expect(Object.hasOwn(REDACTION_KINDS, id), `REDACTION_KINDS missing ${id}`).toBe(true)
    }
    const secretPackIds = new Set(BUILTIN_PACKS.find((p) => p.id === 'secrets').detectors)
    expect([...SECRET_KINDS].sort()).toEqual([...secretPackIds].sort())
  })
})

describe('cross-boundary contract 3: engine catalog, contract, bridge, runtime, and gateway parity', () => {
  it('shares identical engine IDs, enabled config keys, and legacy control mappings across catalog & protocol', () => {
    const catalogIds = WEB_ENGINE_DEFINITIONS.map((def) => def.id)
    expect(new Set(catalogIds).size).toBe(catalogIds.length)
    expect(catalogIds).toEqual(expect.arrayContaining(['chatgptweb', 'grokweb', 'geminiweb']))

    const engineDefaults = engineConfigDefaults()
    const engineDomainKeys = new Set(DOMAIN_CONFIG_KEYS.engines)
    for (const def of WEB_ENGINE_DEFINITIONS) {
      expect(Object.hasOwn(defaultConfig, def.enabledKey), `defaultConfig missing ${def.enabledKey}`).toBe(
        true,
      )
      expect(defaultConfig[def.enabledKey]).toBe(engineDefaults[def.enabledKey])
      expect(engineDomainKeys.has(def.enabledKey), `engines domain missing ${def.enabledKey}`).toBe(
        true,
      )
      // Every engine must accept a canonical generation.start request shape
      expect(() =>
        validateEngineRequest({
          contractVersion: ENGINE_CONTRACT_VERSION,
          engineId: def.id,
          operation: EngineOperation.Generate,
          input: { prompt: 'contract probe' },
        }),
      ).not.toThrow()
    }

    // Every legacy engine control must map to a registered engine, RuntimeMessage, and supported operation
    for (const entry of LEGACY_ENGINE_CONTROLS) {
      const def = findEngineDefinition(entry.engineId)
      expect(def, `unknown engineId ${entry.engineId} in LEGACY_ENGINE_CONTROLS`).toBeTruthy()
      expect(
        RUNTIME_MESSAGE_TYPES.has(entry.message),
        `unknown RuntimeMessage ${entry.message}`,
      ).toBe(true)
      const supported =
        entry.operation === EngineOperation.ReadRun || operationIsImplemented(def, entry.operation)
      expect(supported, `unsupported op ${entry.operation} for ${entry.engineId}`).toBe(true)
    }
  })

  it('enforces exact protocol version & frame contract between scripts/lib/engine-bridge.mjs and src/engines/*', () => {
    expect(ENGINE_CONTRACT_VERSION).toBe(1)
    expect(ENGINE_BRIDGE_PROTOCOL).toBe('chatgptbox-engine/1')

    const validIdentity = {
      engineProtocol: ENGINE_BRIDGE_PROTOCOL,
      installationId: 'inst-contract-1',
    }

    // Rejects wrong protocol version or missing installationId fail-closed
    expect(() =>
      buildEngineBridgeFrame(
        { type: 'control_request', id: 'req-1', action: 'engine.request', payload: { method: EngineMethod.List } },
        { engineProtocol: 'chatgptbox-engine/999', installationId: 'inst-contract-1' },
      ),
    ).toThrow(/reconnect the extension bridge/i)
    expect(() =>
      buildEngineBridgeFrame(
        { type: 'control_request', id: 'req-1', action: 'engine.request', payload: { method: EngineMethod.List } },
        { engineProtocol: ENGINE_BRIDGE_PROTOCOL, installationId: '' },
      ),
    ).toThrow(/reconnect the extension bridge/i)

    // Every LEGACY_ENGINE_CONTROLS action must build a valid compat.control frame with exact protocol
    for (const entry of LEGACY_ENGINE_CONTROLS) {
      const frame = buildEngineBridgeFrame(
        {
          type: 'control_request',
          id: `id-${entry.action}`,
          action: entry.action,
          payload: { probe: true },
        },
        validIdentity,
      )
      expect(frame.command.protocol).toBe(ENGINE_BRIDGE_PROTOCOL)
      expect(frame.command.method).toBe('compat.control')
      expect(frame.command.payload.type).toBe(entry.message)
      expect(frame.command.installationId).toBe(validIdentity.installationId)
    }

    // Unknown compatibility action fails closed
    expect(() =>
      buildEngineBridgeFrame(
        { type: 'control_request', id: 'id-unknown', action: 'nonexistent_action', payload: {} },
        validIdentity,
      ),
    ).toThrow(/Unknown compatibility interface/i)

    // Completion request frame stamps exact protocol and rejects mismatched installationId
    const completionFrame = buildEngineBridgeFrame(
      {
        type: 'request',
        id: 'req-comp-1',
        model: 'chatgptweb/gpt-5',
        messages: [{ role: 'user', content: 'hi' }],
        contractVersion: ENGINE_CONTRACT_VERSION,
      },
      validIdentity,
    )
    expect(completionFrame.command.protocol).toBe(ENGINE_BRIDGE_PROTOCOL)
    expect(completionFrame.command.method).toBe('compat.completion')
    expect(completionFrame.command.installationId).toBe(validIdentity.installationId)
    expect(() =>
      buildEngineBridgeFrame(
        {
          type: 'request',
          id: 'req-comp-2',
          installationId: 'inst-other',
          model: 'chatgptweb/gpt-5',
          messages: [{ role: 'user', content: 'hi' }],
        },
        validIdentity,
      ),
    ).toThrow(/no longer connected/i)

    // Every EngineMethod used by scripts/lib/engine-http.mjs must be dispatched in src/engines/browser-runtime.mjs
    const httpSrc = readRel('scripts/lib/engine-http.mjs')
    const browserRuntimeSrc = readRel('src/engines/browser-runtime.mjs')
    for (const [key, methodVal] of Object.entries(EngineMethod)) {
      expect(
        browserRuntimeSrc.includes(`case EngineMethod.${key}:`),
        `browser-runtime.mjs missing case for EngineMethod.${key} (${methodVal})`,
      ).toBe(true)
    }
    const usedInHttp = [...httpSrc.matchAll(/EngineMethod\.(\w+)/g)].map((m) => m[1])
    expect(usedInHttp.length).toBeGreaterThan(0)
    for (const key of usedInHttp) {
      expect(Object.hasOwn(EngineMethod, key), `engine-http.mjs references unknown EngineMethod.${key}`).toBe(
        true,
      )
    }

    // engine-gateway.mjs must match ENGINE_CONTRACT_VERSION and EngineOperation.Generate
    const gatewaySrc = readRel('scripts/lib/engine-gateway.mjs')
    expect(gatewaySrc).toContain(`contractVersion: ${ENGINE_CONTRACT_VERSION}`)
    expect(gatewaySrc).toContain(`operation: '${EngineOperation.Generate}'`)
  })

  it('maintains consistent terminal phase, outcome, and submission enums across runtime, bridge, and gateway', async () => {
    const ALLOWED_PHASES = new Set(['preparing', 'running', 'settled'])
    const ALLOWED_OUTCOMES = new Set(['completed', 'failed', 'stopped', 'unknown'])
    const ALLOWED_SUBMISSIONS = new Set(['not_attempted', 'possibly_submitted', 'accepted'])

    const crossBoundaryFiles = [
      'src/engines/runtime.mjs',
      'src/engines/store.mjs',
      'src/engines/bridge-client.mjs',
      'src/engines/browser-runtime.mjs',
      'src/engines/execution-sink.mjs',
      'scripts/lib/engine-bridge.mjs',
      'scripts/lib/engine-gateway.mjs',
      'scripts/lib/gateway-bridge-session.mjs',
    ]

    for (const relPath of crossBoundaryFiles) {
      const src = readRel(relPath)
      const phases = [...src.matchAll(/\.phase\s*(?:===|!==)\s*'([^']+)'|\bphase:\s*'([^']+)'/g)].map(
        (m) => m[1] || m[2],
      )
      const outcomes = [
        ...src.matchAll(/\.outcome\s*(?:===|!==)\s*'([^']+)'|\boutcome:\s*'([^']+)'/g),
      ].map((m) => m[1] || m[2])
      const submissions = [
        ...src.matchAll(/\.submission\s*(?:===|!==)\s*'([^']+)'|\bsubmission:\s*'([^']+)'/g),
      ].map((m) => m[1] || m[2])

      for (const phase of phases) {
        expect(ALLOWED_PHASES.has(phase), `${relPath} uses unknown phase '${phase}'`).toBe(true)
      }
      for (const outcome of outcomes) {
        expect(ALLOWED_OUTCOMES.has(outcome), `${relPath} uses unknown outcome '${outcome}'`).toBe(
          true,
        )
      }
      for (const submission of submissions) {
        expect(
          ALLOWED_SUBMISSIONS.has(submission),
          `${relPath} uses unknown submission '${submission}'`,
        ).toBe(true)
      }
    }

    // Behavioral check: observeEngineBridgeRun settles cleanly on phase='settled' + outcome='completed'
    // and rejects non-completed terminal outcomes with EngineError.
    const frame = buildEngineBridgeFrame(
      { type: 'control_request', id: 'obs-1', action: 'engine.request', payload: { method: EngineMethod.Read } },
      { engineProtocol: ENGINE_BRIDGE_PROTOCOL, installationId: 'inst-1' },
    )
    const completed = await observeEngineBridgeRun(
      frame,
      {
        runId: 'run-ok',
        phase: 'settled',
        outcome: 'completed',
        submission: 'accepted',
        result: { content: 'verified final answer', format: 'markdown' },
      },
      async () => {
        throw new Error('should not poll settled receipt')
      },
    )
    expect(completed).toEqual({
      answer: 'verified final answer',
      format: 'markdown',
      runId: 'run-ok',
    })

    for (const nonCompletedOutcome of ['failed', 'stopped', 'unknown']) {
      await expect(
        observeEngineBridgeRun(
          frame,
          {
            runId: `run-${nonCompletedOutcome}`,
            phase: 'settled',
            outcome: nonCompletedOutcome,
            submission: 'possibly_submitted',
          },
          async () => {
            throw new Error('should not poll settled receipt')
          },
        ),
      ).rejects.toMatchObject({ code: 'RESULT_UNCERTAIN' })
    }
  })
})
