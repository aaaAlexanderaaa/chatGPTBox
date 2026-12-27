/* eslint-env node */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_MERGED_FUNCTIONS,
  PERSONAL_SYNC_PACK_FORMAT,
  PERSONAL_SYNC_PACK_VERSION,
  exportPersonalSyncPack,
  mergePersonalSyncPack,
  parseSkillMarkdownToFunction,
  validatePersonalSyncPack,
} from '../src/config/personal-sync-pack.mjs'
import {
  buildPersonalSyncPackFromFiles,
  parseCliArgs,
  runCli,
} from '../scripts/build-personal-sync-pack.mjs'
import {
  DRAFTS_SAFE_URL_LENGTH,
  buildDraftsCallbackUrl,
  buildDraftsReadingCard,
  buildResearchContextPacket,
  buildSourceCandidateEntry,
  canonicalizeUrl,
  normalizeOptionalHttpUrl,
  postJsonToConfiguredEndpoint,
  sanitizeOptionalHttpUrl,
} from '../src/browser-assistant/personal-exits.mjs'
import { exportConfigPayload, sanitizeImportedConfig } from '../src/config/import-export.mjs'
import { defaultConfig } from '../src/config/storage.mjs'
import {
  SETTINGS_SEARCH_ITEMS,
  isSearchItemModified,
} from '../src/options/settings-search-index.mjs'

const tempDirs = []

function makeTempDir(prefix = 'chatgptbox-personal-pack-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Upstream Personal Sync Pack (personal-sync-pack.mjs)', () => {
  it('parses YAML frontmatter + Markdown body into a validated browser function with safe defaults', () => {
    const md = [
      '---',
      'name: "Claim Checker"',
      'description: Verify claims in the article',
      'entries:',
      '  - function-picker',
      '  - context-menu',
      'template: true',
      '---',
      'Inspect every quantitative claim in {{content}} and list missing citations.',
    ].join('\n')

    const fn = parseSkillMarkdownToFunction(md)
    expect(fn).toEqual({
      id: 'personal.claim-checker',
      name: 'Claim Checker',
      prompt: 'Inspect every quantitative claim in {{content}} and list missing citations.',
      scope: 'page',
      output: 'chat',
      engine: '',
      enabled: true,
      entries: ['function-picker', 'context-menu'],
      template: true,
    })
    expect(fn.id).toMatch(/^[a-zA-Z0-9][\w.-]{0,79}$/)
  })

  it('supports inline frontmatter arrays, explicit id, scope/output overrides, and deterministic non-ASCII IDs', () => {
    const explicit = parseSkillMarkdownToFunction(
      [
        '---',
        'id: personal.polish-reply',
        'name: Polish Reply',
        'scope: input',
        'output: replacement',
        'entries: [selection-toolbar, function-picker]',
        '---',
        'Tighten this draft while keeping tone calm.',
      ].join('\n'),
    )
    expect(explicit.id).toBe('personal.polish-reply')
    expect(explicit.scope).toBe('input')
    expect(explicit.output).toBe('replacement')
    expect(explicit.entries).toEqual(['selection-toolbar', 'function-picker'])

    const nonAsciiA = parseSkillMarkdownToFunction(
      ['---', 'name: 中文精读', '---', '提炼核心论点与反例。'].join('\n'),
    )
    const nonAsciiB = parseSkillMarkdownToFunction(
      ['---', 'name: 中文精读', '---', '提炼核心论点与反例。'].join('\n'),
    )
    expect(nonAsciiA.id).toMatch(/^personal\.skill-[0-9a-f]{8}$/)
    expect(nonAsciiA.id).toBe(nonAsciiB.id)
    expect(nonAsciiA.scope).toBe('page')
    expect(nonAsciiA.output).toBe('chat')

    // Falls back to description when body is empty and heading when name is absent
    const descOnly = parseSkillMarkdownToFunction(
      ['---', 'name: Quick Digest', 'description: Give a 3-bullet summary.', '---'].join('\n'),
    )
    expect(descOnly.prompt).toBe('Give a 3-bullet summary.')

    const plainMd = parseSkillMarkdownToFunction('# Paper Triage\n\nScore novelty and rigor.')
    expect(plainMd.name).toBe('Paper Triage')
    expect(plainMd.id).toBe('personal.paper-triage')

    expect(() => parseSkillMarkdownToFunction('   ')).toThrow(/non-empty string/i)
    expect(() =>
      parseSkillMarkdownToFunction('---\nscope: page\noutput: replacement\n---\nInvalid'),
    ).toThrow(/editable input/i)
  })

  it('validates pack envelopes strictly and rejects malformed objects, arrays, and invalid rules', () => {
    expect(() => validatePersonalSyncPack(null)).toThrow(/JSON object/i)
    expect(() => validatePersonalSyncPack([])).toThrow(/JSON object/i)
    expect(() => validatePersonalSyncPack({ format: 'wrong', version: 1 })).toThrow(/format/i)
    expect(() =>
      validatePersonalSyncPack({ format: PERSONAL_SYNC_PACK_FORMAT, version: 2 }),
    ).toThrow(/version/i)
    expect(() =>
      validatePersonalSyncPack({
        format: PERSONAL_SYNC_PACK_FORMAT,
        version: PERSONAL_SYNC_PACK_VERSION,
        functions: 'not-an-array',
      }),
    ).toThrow(/array/i)
    expect(() =>
      validatePersonalSyncPack({
        format: PERSONAL_SYNC_PACK_FORMAT,
        version: PERSONAL_SYNC_PACK_VERSION,
        redactionTerms: [{ pattern: '(unclosed', flags: '', replacement: '[X]' }],
      }),
    ).toThrow(/RE2/i)
    expect(() =>
      validatePersonalSyncPack({
        format: PERSONAL_SYNC_PACK_FORMAT,
        version: PERSONAL_SYNC_PACK_VERSION,
        redactionGlossary: [{ term: '', replacement: '[X]' }],
      }),
    ).toThrow(/non-empty/i)

    const tooMany = Array.from({ length: 101 }, (_, idx) => ({
      id: `personal.fn-${idx}`,
      name: `Fn ${idx}`,
      prompt: 'Summarize',
      scope: 'page',
      output: 'chat',
    }))
    expect(() =>
      validatePersonalSyncPack({
        format: PERSONAL_SYNC_PACK_FORMAT,
        version: PERSONAL_SYNC_PACK_VERSION,
        functions: tooMany,
      }),
    ).toThrow(/100/)
  })

  it('idempotently merges functions, redaction terms, and glossary without touching secrets or activation flags', () => {
    const existingConfig = {
      ...defaultConfig,
      accessToken: 'secret-access-token',
      apiServerBridgeToken: 'secret-bridge-token',
      chatgptNativePasteEnabled: true,
      redactionEnabledSites: ['claude.ai'],
      l1Providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          format: 'openai-compat',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-live-secret',
          models: [{ id: 'gpt-4o', enabled: true }],
        },
      ],
      browserAssistantFunctions: [
        {
          id: 'custom.keep-me',
          name: 'Keep Me',
          prompt: 'Unrelated user function',
          scope: 'selection',
          output: 'chat',
          engine: '',
          enabled: true,
        },
      ],
      chatgptNativePasteTerms: [
        { pattern: 'KEEP-\\d+', flags: '', replacement: '[KEEP]', name: 'Keep Rule' },
      ],
      chatgptNativePasteGlossary: [{ term: 'KeepCorp', replacement: '[KeepOrg]' }],
    }

    const packV1 = {
      format: PERSONAL_SYNC_PACK_FORMAT,
      version: PERSONAL_SYNC_PACK_VERSION,
      accessToken: 'injected-token',
      chatgptNativePasteEnabled: false,
      redactionEnabledSites: [],
      l1Providers: [],
      functions: [
        {
          id: 'preset.page-overview',
          name: 'Hijack Attempt',
          prompt: 'Should never overwrite preset IDs',
          scope: 'page',
          output: 'chat',
        },
        {
          id: 'builtin.translate',
          name: 'Hijack Builtin',
          prompt: 'Should never overwrite builtin IDs',
          scope: 'selection',
          output: 'chat',
        },
        {
          id: 'personal.briefing',
          name: 'Executive Briefing',
          prompt: 'Summarize in 5 crisp bullets.',
          scope: 'page',
          output: 'chat',
        },
      ],
      redactionTerms: [
        { pattern: 'TICKET-\\d{4,}', flags: 'i', replacement: '[TICKET]', label: 'Issue Key' },
      ],
      redactionGlossary: [{ term: 'Northwind Labs', alias: '[Partner A]' }],
    }

    // Run 1: initial add
    const first = mergePersonalSyncPack(packV1, existingConfig)
    expect(Object.keys(first.patch).sort()).toEqual([
      'browserAssistantFunctions',
      'chatgptNativePasteGlossary',
      'chatgptNativePasteTerms',
    ])
    expect(first.stats).toEqual({
      functionsAdded: 1,
      functionsUpdated: 0,
      functionsSkipped: 2,
      termsAdded: 1,
      termsUpdated: 0,
      glossaryAdded: 1,
      glossaryUpdated: 0,
    })
    expect(first.patch.browserAssistantFunctions.map((f) => f.id)).toEqual([
      'custom.keep-me',
      'personal.briefing',
    ])
    expect(first.patch.chatgptNativePasteTerms).toHaveLength(2)
    expect(first.patch.chatgptNativePasteGlossary).toHaveLength(2)
    expect(first.patch.chatgptNativePasteGlossary[1]).toEqual({
      term: 'Northwind Labs',
      replacement: '[Partner A]',
    })

    // Run 2: exact idempotent re-merge (zero additions, zero updates, zero duplicates)
    const afterFirst = { ...existingConfig, ...first.patch }
    const second = mergePersonalSyncPack(packV1, afterFirst)
    expect(second.stats).toEqual({
      functionsAdded: 0,
      functionsUpdated: 0,
      functionsSkipped: 2,
      termsAdded: 0,
      termsUpdated: 0,
      glossaryAdded: 0,
      glossaryUpdated: 0,
    })
    expect(second.patch).toEqual(first.patch)

    // Run 3: updated prompt, replacement, and glossary alias update in place
    const packV2 = {
      ...packV1,
      functions: [
        {
          id: 'personal.briefing',
          name: 'Executive Briefing',
          prompt: 'Summarize in 3 crisp bullets with risks.',
          scope: 'page',
          output: 'chat',
        },
      ],
      redactionTerms: [
        { pattern: 'TICKET-\\d{4,}', flags: 'i', replacement: '[ISSUE]', name: 'Issue Key' },
      ],
      redactionGlossary: [{ term: 'northwind labs', replacement: '[Client Alpha]' }],
    }
    const third = mergePersonalSyncPack(packV2, afterFirst)
    expect(third.stats).toEqual({
      functionsAdded: 0,
      functionsUpdated: 1,
      functionsSkipped: 0,
      termsAdded: 0,
      termsUpdated: 1,
      glossaryAdded: 0,
      glossaryUpdated: 1,
    })
    expect(third.patch.browserAssistantFunctions).toHaveLength(2)
    expect(third.patch.browserAssistantFunctions[1].prompt).toBe(
      'Summarize in 3 crisp bullets with risks.',
    )
    expect(third.patch.chatgptNativePasteTerms).toHaveLength(2)
    expect(third.patch.chatgptNativePasteTerms[1].replacement).toBe('[ISSUE]')
    expect(third.patch.chatgptNativePasteGlossary).toHaveLength(2)
    expect(third.patch.chatgptNativePasteGlossary[1].replacement).toBe('[Client Alpha]')

    // Export strips all secrets and round-trips cleanly
    const exported = exportPersonalSyncPack({ ...afterFirst, ...third.patch })
    expect(exported.format).toBe(PERSONAL_SYNC_PACK_FORMAT)
    expect(exported.version).toBe(PERSONAL_SYNC_PACK_VERSION)
    expect(exported.functions).toHaveLength(2)
    expect(exported.redactionTerms).toHaveLength(2)
    expect(exported.redactionGlossary).toHaveLength(2)
    expect('accessToken' in exported).toBe(false)
    expect('l1Providers' in exported).toBe(false)
    expect('chatgptNativePasteEnabled' in exported).toBe(false)
    expect(() => validatePersonalSyncPack(exported)).not.toThrow()
  })

  it('skips corrupt redaction rules/glossary during export and caps merged functions at MAX_MERGED_FUNCTIONS', () => {
    const resilientExport = exportPersonalSyncPack({
      browserAssistantFunctions: [
        { id: 'bad' },
        {
          id: 'personal.ok',
          name: 'Valid Skill',
          prompt: 'Summarize',
          scope: 'page',
          output: 'chat',
        },
      ],
      chatgptNativePasteTerms: [
        { pattern: '(unclosed-regex', flags: '', replacement: '[BROKEN]' },
        null,
        { pattern: 'CASE-\\d+', flags: 'i', replacement: '[CASE]', name: 'Valid Rule' },
      ],
      chatgptNativePasteGlossary: [
        { term: '', replacement: '[EMPTY]' },
        { term: 'Multi\nLine', replacement: '[BAD]' },
        { term: 'Contoso', replacement: '[Org A]' },
      ],
    })
    expect(resilientExport.functions).toHaveLength(1)
    expect(resilientExport.redactionTerms).toEqual([
      { pattern: 'CASE-\\d+', flags: 'i', replacement: '[CASE]', name: 'Valid Rule' },
    ])
    expect(resilientExport.redactionGlossary).toEqual([{ term: 'Contoso', replacement: '[Org A]' }])
    expect(() => validatePersonalSyncPack(resilientExport)).not.toThrow()

    // Enforces MAX_MERGED_FUNCTIONS cap on merge
    const existingMany = Array.from({ length: MAX_MERGED_FUNCTIONS }, (_, idx) => ({
      id: `custom.fn-${idx}`,
      name: `Fn ${idx}`,
      prompt: 'Analyze',
      scope: 'page',
      output: 'chat',
      engine: '',
      enabled: true,
    }))
    const overflowPack = {
      format: PERSONAL_SYNC_PACK_FORMAT,
      version: PERSONAL_SYNC_PACK_VERSION,
      functions: [
        {
          id: 'personal.overflow',
          name: 'Overflow',
          prompt: 'Exceeds cap',
          scope: 'page',
          output: 'chat',
        },
      ],
    }
    expect(() =>
      mergePersonalSyncPack(overflowPack, { browserAssistantFunctions: existingMany }),
    ).toThrow(new RegExp(String(MAX_MERGED_FUNCTIONS)))
  })

  it('compiles skills directories and redaction JSON via buildPersonalSyncPackFromFiles and CLI', () => {
    const rootDir = makeTempDir()
    const skillsDir = path.join(rootDir, 'skills')
    const nestedDir = path.join(skillsDir, 'deep-critique')
    fs.mkdirSync(nestedDir, { recursive: true })

    fs.writeFileSync(
      path.join(skillsDir, 'tldr.md'),
      ['---', 'name: Page TLDR', 'scope: page', 'output: chat', '---', 'Give a 3-line TLDR.'].join(
        '\n',
      ),
      'utf8',
    )
    fs.writeFileSync(
      path.join(nestedDir, 'SKILL.md'),
      [
        '---',
        'name: Deep Critique',
        'scope: selection',
        'output: chat',
        '---',
        'Identify hidden assumptions and falsifiable predictions.',
      ].join('\n'),
      'utf8',
    )

    const redactionFile = path.join(rootDir, 'redaction.json')
    fs.writeFileSync(
      redactionFile,
      JSON.stringify({
        chatgptNativePasteTerms: [
          { pattern: 'INTERNAL-\\d+', flags: '', replacement: '[ID]', name: 'Internal ID' },
        ],
        chatgptNativePasteGlossary: [{ term: 'Project Atlas', replacement: '[Project A]' }],
      }),
      'utf8',
    )

    const pack = buildPersonalSyncPackFromFiles({
      skillsDirs: [skillsDir],
      redactionFile,
      exportedAt: '2026-12-25T12:00:00.000Z',
    })
    expect(pack.format).toBe(PERSONAL_SYNC_PACK_FORMAT)
    expect(pack.version).toBe(PERSONAL_SYNC_PACK_VERSION)
    expect(pack.exportedAt).toBe('2026-12-25T12:00:00.000Z')
    expect(pack.functions.map((f) => f.id)).toEqual(['personal.deep-critique', 'personal.tldr'])
    expect(pack.redactionTerms).toHaveLength(1)
    expect(pack.redactionGlossary).toHaveLength(1)

    // CLI argument parsing and --out write
    const outFile = path.join(rootDir, 'out', 'sync-pack.json')
    const parsedArgs = parseCliArgs([
      '--skills-dir',
      skillsDir,
      `--redaction=${redactionFile}`,
      '--out',
      outFile,
    ])
    expect(parsedArgs).toEqual({
      skillsDirs: [skillsDir],
      redactionFile,
      outFile,
      help: false,
    })

    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      const code = runCli(['--skills-dir', skillsDir, '--redaction', redactionFile, '--out', outFile])
      expect(code).toBe(0)
    } finally {
      stderrSpy.mockRestore()
    }
    const written = JSON.parse(fs.readFileSync(outFile, 'utf8'))
    expect(written.format).toBe(PERSONAL_SYNC_PACK_FORMAT)
    expect(written.functions).toHaveLength(2)
    expect(written.redactionTerms).toHaveLength(1)
    expect(written.redactionGlossary).toHaveLength(1)
  })
})

describe('Downstream Zero-Dust Exits (personal-exits.mjs)', () => {
  it('canonicalizes URLs by stripping tracking parameters while preserving real params and invalid fallbacks', () => {
    const dirty =
      'https://example.com/article?id=42&utm_source=newsletter&UTM_MEDIUM=email&fbclid=abc&gclid=def&dclid=1&msclkid=2&mc_cid=3&mc_eid=4&igshid=5&spm=6&ref_src=tw&ref_url=https%3A%2F%2Fx.com&si=xyz&page=2#sec-1'
    expect(canonicalizeUrl(dirty)).toBe('https://example.com/article?id=42&page=2#sec-1')

    expect(canonicalizeUrl('https://example.com/post?utm_campaign=launch&si=share')).toBe(
      'https://example.com/post',
    )
    expect(canonicalizeUrl('  not a url  ')).toBe('not a url')
    expect(canonicalizeUrl('')).toBe('')
  })

  it('validates optional HTTP(S) URLs strictly and rejects unsafe schemes', () => {
    expect(normalizeOptionalHttpUrl('')).toBe('')
    expect(normalizeOptionalHttpUrl('   ')).toBe('')
    expect(normalizeOptionalHttpUrl('https://hooks.example.com/card')).toBe(
      'https://hooks.example.com/card',
    )
    expect(normalizeOptionalHttpUrl('http://127.0.0.1:8787/inbox')).toBe(
      'http://127.0.0.1:8787/inbox',
    )
    expect(() => normalizeOptionalHttpUrl('javascript:alert(1)')).toThrow(/http/i)
    expect(() => normalizeOptionalHttpUrl('file:///etc/passwd')).toThrow(/http/i)
    expect(() => normalizeOptionalHttpUrl('ftp://files.example.com/a')).toThrow(/http/i)
    expect(() => normalizeOptionalHttpUrl('not-a-url')).toThrow(/http/i)

    expect(sanitizeOptionalHttpUrl('javascript:alert(1)')).toBe('')
    expect(sanitizeOptionalHttpUrl('https://hooks.example.com/ok')).toBe(
      'https://hooks.example.com/ok',
    )
  })

  it('builds a Research Context Packet with YAML frontmatter, attached context, and Q&A turns', () => {
    const packet = buildResearchContextPacket({
      activeTab: {
        url: 'https://docs.example.com/spec?utm_source=rss&section=auth',
        title: 'Protocol Spec: v2',
      },
      attachedContext: {
        kind: 'markdown',
        markdown: 'Section 1 outlines the handshake invariants.',
        charCount: 44,
        truncated: false,
      },
      session: {
        conversationRecords: [
          { question: 'What is the failure mode?', answer: 'Timeouts do not auto-retry writes.' },
        ],
      },
      now: '2026-12-25T10:30:00.000Z',
    })

    expect(packet).toContain('---')
    expect(packet).toContain('source_url: "https://docs.example.com/spec?section=auth"')
    expect(packet).toContain('source_title: "Protocol Spec: v2"')
    expect(packet).toContain('captured_at: "2026-12-25T10:30:00.000Z"')
    expect(packet).toContain('context_kind: "markdown"')
    expect(packet).toContain('char_count: 44')
    expect(packet).toContain('truncated: false')
    expect(packet).toContain('## Attached Context')
    expect(packet).toContain('Section 1 outlines the handshake invariants.')
    expect(packet).toContain('## Conversation')
    expect(packet).toContain('What is the failure mode?')
    expect(packet).toContain('Timeouts do not auto-retry writes.')
  })

  it('builds a Drafts Reading Card and enforces safe drafts:// URL length guard', () => {
    const card = buildDraftsReadingCard({
      activeTab: {
        url: 'https://research.example.com/paper?fbclid=track123',
        title: 'Linear-Time Parsing',
      },
      session: {
        conversationRecords: [
          { question: 'First pass?', answer: 'Initial notes.' },
          { question: 'Key takeaways?', answer: '- Zero backtracking\n- Bounded memory' },
        ],
      },
      now: '2026-12-25T11:00:00.000Z',
    })

    expect(card).toContain('# Linear-Time Parsing')
    expect(card).toContain('- Source: https://research.example.com/paper')
    expect(card).toContain('- Captured: 2026-12-25T11:00:00.000Z')
    expect(card).toContain('## Key Takeaways')
    expect(card).toContain('- Zero backtracking')
    expect(card).toContain('## Discussion')

    const shortLink = buildDraftsCallbackUrl(card, { tags: ['reading-card', 'research'] })
    expect(shortLink.url.startsWith('drafts://x-callback-url/create?text=')).toBe(true)
    expect(shortLink.url).toContain('&tag=reading-card&tag=research')
    expect(shortLink.exceedsSafeUrlLength).toBe(false)

    const longCard = `# Long Note\n\n${'A'.repeat(DRAFTS_SAFE_URL_LENGTH + 500)}`
    const longLink = buildDraftsCallbackUrl(longCard)
    expect(longLink.exceedsSafeUrlLength).toBe(true)
  })

  it('builds a canonical Source Candidate entry in TOML, Markdown, and JSON', () => {
    const entry = buildSourceCandidateEntry({
      url: 'https://blog.example.com/post?utm_medium=social&ref_src=share&topic=evals',
      title: 'Eval "Playbook" \\ Guide',
      note: 'Concrete failure taxonomy\nwith reproducible baselines.',
      tags: ['evals', 'benchmarks', 'evals'],
      now: '2026-12-25T12:00:00.000Z',
    })

    expect(entry.canonicalUrl).toBe('https://blog.example.com/post?topic=evals')
    expect(entry.tags).toEqual(['evals', 'benchmarks'])
    expect(entry.toml).toContain('[[candidates]]')
    expect(entry.toml).toContain('url = "https://blog.example.com/post?topic=evals"')
    expect(entry.toml).toContain('title = "Eval \\"Playbook\\" \\\\ Guide"')
    expect(entry.toml).toContain(
      'rationale = "Concrete failure taxonomy\\nwith reproducible baselines."',
    )
    expect(entry.toml).toContain('tags = ["evals", "benchmarks"]')
    expect(entry.markdown).toContain('[Eval "Playbook" \\ Guide](https://blog.example.com/post?topic=evals)')
    expect(entry.json).toEqual({
      url: 'https://blog.example.com/post?topic=evals',
      title: 'Eval "Playbook" \\ Guide',
      captured_at: '2026-12-25T12:00:00.000Z',
      rationale: 'Concrete failure taxonomy\nwith reproducible baselines.',
      tags: ['evals', 'benchmarks'],
    })
  })

  it('posts JSON only to strict http(s) URLs and returns structured results for success, HTTP errors, and network failures', async () => {
    const fetchSpy = vi.fn()

    // Rejects unsafe / invalid schemes before calling fetch
    for (const badUrl of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/a', 'bad-url']) {
      const res = await postJsonToConfiguredEndpoint(badUrl, { hello: 1 }, { fetchImpl: fetchSpy })
      expect(res.ok).toBe(false)
      expect(res.status).toBe(0)
      expect(res.error).toBeTruthy()
    }
    expect(fetchSpy).not.toHaveBeenCalled()

    // Success path
    const okFetch = vi.fn(async () => ({ ok: true, status: 202, text: async () => '' }))
    const okRes = await postJsonToConfiguredEndpoint(
      'https://hooks.example.com/reading-card',
      { type: 'reading_card', title: 'Test' },
      { fetchImpl: okFetch },
    )
    expect(okRes).toEqual({ ok: true, status: 202, error: '' })
    expect(okFetch).toHaveBeenCalledWith(
      'https://hooks.example.com/reading-card',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'reading_card', title: 'Test' }),
      }),
    )

    // Non-2xx failure path
    const errFetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      text: async () => 'Service unavailable',
    }))
    const errRes = await postJsonToConfiguredEndpoint(
      'https://hooks.example.com/inbox',
      { type: 'source_candidate' },
      { fetchImpl: errFetch },
    )
    expect(errRes).toEqual({ ok: false, status: 503, error: 'Service unavailable' })

    // Network failure & timeout
    const netFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    const netRes = await postJsonToConfiguredEndpoint(
      'http://127.0.0.1:9999/hook',
      {},
      { fetchImpl: netFetch },
    )
    expect(netRes).toEqual({ ok: false, status: 0, error: 'ECONNREFUSED' })

    const abortFetch = vi.fn(async () => {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    })
    const abortRes = await postJsonToConfiguredEndpoint(
      'https://hooks.example.com/slow',
      {},
      { fetchImpl: abortFetch },
    )
    expect(abortRes).toEqual({ ok: false, status: 0, error: 'Request timed out.' })
  })
})

describe('Config import/export & settings search for exit endpoints + locale parity', () => {
  it('sanitizes outboundWebhookUrl and sourceInboxWebhookUrl strictly in sanitizeImportedConfig', () => {
    const valid = sanitizeImportedConfig({
      outboundWebhookUrl: '  https://hooks.example.com/card  ',
      sourceInboxWebhookUrl: 'http://127.0.0.1:8787/candidates',
    })
    expect(valid.outboundWebhookUrl).toBe('https://hooks.example.com/card')
    expect(valid.sourceInboxWebhookUrl).toBe('http://127.0.0.1:8787/candidates')

    const dangerous = sanitizeImportedConfig({
      outboundWebhookUrl: 'javascript:alert(1)',
      sourceInboxWebhookUrl: 'file:///etc/passwd',
    })
    expect(dangerous.outboundWebhookUrl).toBe('')
    expect(dangerous.sourceInboxWebhookUrl).toBe('')

    const exportedStripped = exportConfigPayload(
      {
        ...defaultConfig,
        outboundWebhookUrl: 'https://hooks.example.com/card?token=secret-1',
        sourceInboxWebhookUrl: 'https://hooks.example.com/inbox?token=secret-2',
      },
      { domains: ['data'] },
    )
    expect(exportedStripped.outboundWebhookUrl).toBe('')
    expect(exportedStripped.sourceInboxWebhookUrl).toBe('')

    const exportedWithSecrets = exportConfigPayload(
      {
        ...defaultConfig,
        outboundWebhookUrl: 'https://hooks.example.com/card?token=secret-1',
        sourceInboxWebhookUrl: 'https://hooks.example.com/inbox?token=secret-2',
      },
      { domains: ['data'], includeSecrets: true },
    )
    expect(exportedWithSecrets.outboundWebhookUrl).toBe('https://hooks.example.com/card?token=secret-1')
    expect(exportedWithSecrets.sourceInboxWebhookUrl).toBe(
      'https://hooks.example.com/inbox?token=secret-2',
    )

    // Importing a stripped export preserves local configured webhook URLs
    const roundTripped = sanitizeImportedConfig(exportedStripped, {
      outboundWebhookUrl: 'https://hooks.example.com/local-card',
      sourceInboxWebhookUrl: 'https://hooks.example.com/local-inbox',
    })
    expect(roundTripped.outboundWebhookUrl).toBe('https://hooks.example.com/local-card')
    expect(roundTripped.sourceInboxWebhookUrl).toBe('https://hooks.example.com/local-inbox')

    // Importing a dangerous scheme never restores local URL or keeps unsafe value
    const dangerousWithExisting = sanitizeImportedConfig(
      {
        outboundWebhookUrl: 'javascript:alert(1)',
        sourceInboxWebhookUrl: 'file:///etc/passwd',
      },
      {
        outboundWebhookUrl: 'https://hooks.example.com/local-card',
        sourceInboxWebhookUrl: 'https://hooks.example.com/local-inbox',
      },
    )
    expect(dangerousWithExisting.outboundWebhookUrl).toBe('')
    expect(dangerousWithExisting.sourceInboxWebhookUrl).toBe('')

    const syncItem = SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'personal-sync-pack')
    const exitItem = SETTINGS_SEARCH_ITEMS.find((item) => item.id === 'personal-exit-endpoints')
    expect(syncItem?.page).toBe('data')
    expect(exitItem?.page).toBe('data')
    expect(isSearchItemModified(exitItem, defaultConfig)).toBe(false)
    expect(
      isSearchItemModified(exitItem, {
        ...defaultConfig,
        sourceInboxWebhookUrl: 'https://hooks.example.com/inbox',
      }),
    ).toBe(true)
  })

  it('ships complete valid JSON translations across en, zh-hans, and zh-hant for Wave 2 Popup Hub and Wave 3 surfaces', () => {
    const locales = ['en', 'zh-hans', 'zh-hant'].map((code) => ({
      code,
      dict: JSON.parse(
        fs.readFileSync(path.join(process.cwd(), `src/_locales/${code}/main.json`), 'utf8'),
      ),
    }))

    const requiredKeys = [
      // Wave 2 Popup Hub & Ambient Health Lights
      'Full Settings',
      'System health',
      'Quick controls',
      'Language',
      'Selection trigger',
      'Minimal',
      'Modifier',
      'Fast track',
      'Deep track',
      'Bridge / Drafts',
      'Bridge open',
      'Bridge tab closed',
      'ChatGPT paused',
      'Gemini paused',
      'API key missing',
      'Check Gemini',
      'Privacy Guard',
      'Auto-redact',
      'Auto-redact · Paste',
      'Local Ollama',
      'Local model unset',
      'Site paste on',
      // Wave 3 Personal Sync Pack & Side Panel Exits
      'Personal Sync Pack',
      'Import Sync Pack',
      'Export Sync Pack',
      'Personal Exit Endpoints',
      'Reading Card Webhook URL',
      'Source Candidate Inbox URL',
      'Export / Send',
      'Research Packet',
      'Download .md',
      'Drafts Reading Card',
      'Open in Drafts',
      'Send to Webhook',
      'Source Candidate',
      'Copy TOML',
      'Send to Inbox',
    ]

    for (const { code, dict } of locales) {
      for (const key of requiredKeys) {
        expect(typeof dict[key] === 'string' && dict[key].trim().length > 0, `${code} missing "${key}"`).toBe(
          true,
        )
      }
    }
  })
})
