import { describe, expect, it } from 'vitest'
import {
  PROVIDERS,
  detectExecutionRoute,
  executeApi,
} from '../src/background/providers/registry.mjs'
import { createDefaultL1Providers } from '../src/config/engine-selection.mjs'

function l1Config(format, id, modelId, extra = {}) {
  return {
    l1Providers: [
      {
        id,
        name: id,
        format,
        baseUrl: extra.baseUrl || 'https://example.com/v1',
        apiKey: '',
        models: [{ id: modelId, enabled: true, source: 'manual' }],
      },
    ],
  }
}

const SESSION_BY_ROUTE = {
  'custom-api': {
    session: { modelName: 'tokendance/deepseek-v4.1-flash' },
    config: { l1Providers: createDefaultL1Providers() },
  },
  'chatgpt-web': {
    session: { modelName: 'chatgptweb/gpt-5-6-thinking' },
    config: {},
  },
  'grok-web': {
    session: { modelName: 'grokweb/grok-chat-fast' },
    config: { grokWebEnabled: true },
  },
  'gemini-web': {
    session: { modelName: 'geminiweb/gemini-4-neon-high' },
    config: { geminiWebEnabled: true },
  },
  'claude-api': {
    session: { modelName: 'anth/claude-sonnet' },
    config: l1Config('anthropic', 'anth', 'claude-sonnet'),
  },
  'ollama-api': {
    session: { modelName: 'local/llama' },
    config: l1Config('ollama', 'local', 'llama', { baseUrl: 'http://127.0.0.1:11434' }),
  },
  'azure-openai-api': {
    session: { modelName: 'az/deploy' },
    config: l1Config('azure', 'az', 'deploy'),
  },
  'gpt-completion-api': {
    session: { modelName: 'comp/davinci' },
    config: l1Config('completions', 'comp', 'davinci'),
  },
}

describe('provider registry', () => {
  it('has exactly 8 providers', () => {
    expect(PROVIDERS.length).toBe(8)
  })

  it('each provider exposes { route, match, run }', () => {
    for (const p of PROVIDERS) {
      expect(typeof p.route).toBe('string')
      expect(typeof p.match).toBe('function')
      expect(typeof p.run).toBe('function')
    }
  })

  it('routes are unique', () => {
    const routes = PROVIDERS.map((p) => p.route)
    expect(new Set(routes).size).toBe(routes.length)
  })

  const EXPECTED_ORDER = [
    'custom-api',
    'chatgpt-web',
    'grok-web',
    'gemini-web',
    'claude-api',
    'ollama-api',
    'azure-openai-api',
    'gpt-completion-api',
  ]

  it('preserves L1/L2 routing order', () => {
    expect(PROVIDERS.map((p) => p.route)).toEqual(EXPECTED_ORDER)
  })

  for (const route of EXPECTED_ORDER) {
    it(`${route}: matches a session using its own model and reports the correct route`, () => {
      const { session, config } = SESSION_BY_ROUTE[route]
      const provider = PROVIDERS.find((p) => p.route === route)
      expect(provider.match(session, config)).toBe(true)
      expect(detectExecutionRoute(session, config)).toBe(route)
    })
  }

  it('returns "unknown" for a session matching no provider', () => {
    expect(detectExecutionRoute({ modelName: 'does-not-exist' }, {})).toBe('unknown')
  })

  it('does not match ChatGPT Web when the enable slide is off', () => {
    const session = { modelName: 'chatgptweb/gpt-5-6-thinking' }
    expect(detectExecutionRoute(session, { chatgptWebEnabled: false })).toBe('unknown')
  })

  it('does not keep retired DSH, moonshot, or vendor API routes', () => {
    expect(PROVIDERS.map((p) => p.route)).not.toContain('dsh-bridge')
    expect(PROVIDERS.map((p) => p.route)).not.toContain('moonshot-web')
    expect(PROVIDERS.map((p) => p.route)).not.toContain('chatgpt-api')
    expect(PROVIDERS.map((p) => p.route)).not.toContain('openrouter-api')
  })

  it('posts error and done when no provider matches', async () => {
    const posts = []
    await executeApi({ modelName: 'claudeApi' }, { postMessage: (msg) => posts.push(msg) }, {})
    expect(posts.some((msg) => typeof msg?.error === 'string' && msg.error.length > 0)).toBe(true)
    expect(posts.some((msg) => msg?.done === true)).toBe(true)
  })

  it('tells the user when ChatGPT Web is selected but disabled', async () => {
    const posts = []
    await executeApi(
      { modelName: 'chatgptweb/gpt-5-6-thinking', question: 'Explain the supplied proposal' },
      { postMessage: (msg) => posts.push(msg) },
      { chatgptWebEnabled: false },
    )
    expect(posts[0]).toMatchObject({
      errorCode: 'ENGINE_DISABLED',
      dispatched: false,
    })
    expect(posts[0].error).toMatch(/ChatGPT Web is disabled/)
    expect(posts[1]).toEqual({ done: true, outcome: 'failed' })
  })

  it('tells the user when Grok Web is selected but disabled', async () => {
    const posts = []
    await executeApi(
      { modelName: 'grokweb/grok-chat-fast', question: 'Explain the supplied proposal' },
      { postMessage: (msg) => posts.push(msg) },
      { grokWebEnabled: false },
    )
    expect(posts[0]).toMatchObject({
      errorCode: 'ENGINE_DISABLED',
      dispatched: false,
    })
    expect(posts[0].error).toMatch(/Grok Web is disabled/)
    expect(posts[1]).toEqual({ done: true, outcome: 'failed' })
  })
})
