import { describe, expect, it } from 'vitest'
import {
  REDACTION_BUILTIN_IDS,
  normalizeNativePasteBuiltins,
} from '../src/config/native-chatgpt.mjs'
import { isValidCnIdCard, isValidLuhnCard } from '../src/redaction/builtins.mjs'
import { scanPaste, redactPaste, validateEditedCandidate } from '../src/redaction/engine.mjs'
import { nativeText } from '../src/native-chatgpt/strings.mjs'
import {
  buildAiRedactionPrompt,
  formatDeclarativeRedactionConfig,
  parseDeclarativeRedactionConfig,
} from '../src/redaction/declarative.mjs'
import {
  SETTINGS_SEARCH_ITEMS,
  isSearchItemModified,
  parseRouteFromLocation,
  parseSectionFromLocation,
} from '../src/options/settings-search-index.mjs'
import { defaultConfig } from '../src/config/storage.mjs'

describe('AI-ready 4-layer redaction engine', () => {
  const allBuiltins = normalizeNativePasteBuiltins(
    Object.fromEntries(REDACTION_BUILTIN_IDS.map((id) => [id, true])),
  )

  it('validates Mainland China ID cards with ISO 7064 Mod 11-2 checksum', () => {
    expect(isValidCnIdCard('11010519491231002X')).toBe(true)
    expect(isValidCnIdCard('110105194912310021')).toBe(false)
    expect(isValidCnIdCard('999999199913320000')).toBe(false)
  })

  it('validates payment cards with Luhn checksum and rejects repeated digits', () => {
    expect(isValidLuhnCard('4111-1111-1111-1111')).toBe(true)
    expect(isValidLuhnCard('4111-1111-1111-1112')).toBe(false)
    expect(isValidLuhnCard('4444444444444444')).toBe(false)
  })

  it('detects secrets, cloud keys, JWTs, PEM keys, DB URLs, verified PII, and internal network hosts', () => {
    const sample = [
      'aws=AKIAIOSFODNN7EXAMPLE',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      'db=postgres://admin:supersecret@10.24.0.8/prod',
      'host=prod-db-01.internal public=8.8.8.8',
      'id=11010519491231002X card=4111-1111-1111-1111',
      'email=alice@example.com phone=13812345678',
    ].join('\n')

    const scan = scanPaste(sample, [], { builtins: allBuiltins })
    expect(scan.complete).toBe(true)
    const kinds = new Set(scan.matches.map((m) => m.kind))
    expect(kinds.has('cloudKey')).toBe(true)
    expect(kinds.has('jwt')).toBe(true)
    expect(kinds.has('connString')).toBe(true)
    expect(kinds.has('internalHost')).toBe(true)
    expect(kinds.has('idCard')).toBe(true)
    expect(kinds.has('bankCard')).toBe(true)
    expect(kinds.has('email')).toBe(true)
    expect(kinds.has('phone')).toBe(true)

    const redacted = redactPaste(sample, scan.matches)
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(redacted).not.toContain('supersecret')
    expect(redacted).not.toContain('prod-db-01.internal')
    expect(redacted).not.toContain('11010519491231002X')
    expect(redacted).not.toContain('4111-1111-1111-1111')
    expect(redacted).toContain('public=8.8.8.8')
    expect(redacted).toContain('[EMAIL_1]')
    expect(redacted).toContain('[PHONE_1]')
  })

  it('matches glossary literals longest-first without regex escaping and supports wholeWord / caseSensitive', () => {
    const glossary = [
      { term: 'Acme', replacement: '[Company]' },
      { term: 'Acme Robotics (US)', replacement: '[Client A]' },
      { term: 'cat', replacement: '[PET]', wholeWord: true, caseSensitive: true },
    ]
    const text = 'Acme Robotics (US) works with Acme; cat yes, category no, CAT no.'
    const scan = scanPaste(text, [], { glossary, builtins: {} })
    expect(scan.complete).toBe(true)
    const out = redactPaste(text, scan.matches)
    expect(out).toBe('[Client A] works with [Company]; [PET] yes, category no, CAT no.')
  })

  it('uses page-level monotonic counters across pastes without storing raw text', () => {
    const counters = {}
    const first = scanPaste('a@example.com and a@example.com', [], {
      counters,
      builtins: { email: true },
    })
    expect(redactPaste('a@example.com and a@example.com', first.matches)).toBe(
      '[EMAIL_1] and [EMAIL_1]',
    )

    const second = scanPaste('b@example.com', [], {
      counters,
      builtins: { email: true },
    })
    expect(redactPaste('b@example.com', second.matches)).toBe('[EMAIL_2]')
    expect(counters).toEqual({ email: 2 })
  })

  it('parses simple lines, YAML blocks, and JSON declarative configs and formats back cleanly', () => {
    const lines = parseDeclarativeRedactionConfig(
      'Acme Corp => [Client]\nprod-db -> [DB]\nsecret.internal\t[HOST]\nbare-codename',
    )
    expect(lines.format).toBe('lines')
    expect(lines.glossary).toEqual([
      { term: 'Acme Corp', replacement: '[Client]' },
      { term: 'prod-db', replacement: '[DB]' },
      { term: 'secret.internal', replacement: '[HOST]' },
      { term: 'bare-codename', replacement: '[REDACTED]' },
    ])

    const yamlInput = [
      'glossary:',
      '  Acme Robotics => [Client A]',
      '  - term: API',
      '    replace: "[SVC]"',
      '    caseSensitive: true',
      '    wholeWord: true',
      '',
      'regex:',
      '  - name: Ticket ID',
      "    pattern: 'SEC-\\d{6}'",
      '    flags: i',
      "    replace: '[TICKET]'",
    ].join('\n')
    const parsedYaml = parseDeclarativeRedactionConfig(yamlInput)
    expect(parsedYaml.format).toBe('yaml')
    expect(parsedYaml.glossary).toHaveLength(2)
    expect(parsedYaml.rules).toEqual([
      { name: 'Ticket ID', pattern: 'SEC-\\d{6}', flags: 'i', replacement: '[TICKET]' },
    ])

    const roundTrip = formatDeclarativeRedactionConfig(parsedYaml)
    const reparsed = parseDeclarativeRedactionConfig(roundTrip)
    expect(reparsed.glossary).toEqual(parsedYaml.glossary)
    expect(reparsed.rules).toEqual(parsedYaml.rules)

    const parsedJson = parseDeclarativeRedactionConfig(
      JSON.stringify({
        glossary: [{ term: 'Omega', replace: '[Project]' }],
        regex: [{ name: 'Order', pattern: 'ORD-[0-9]{4}', replace: '[ORDER]' }],
      }),
    )
    expect(parsedJson.format).toBe('json')
    expect(parsedJson.glossary).toEqual([{ term: 'Omega', replacement: '[Project]' }])
    expect(parsedJson.rules).toEqual([
      { name: 'Order', pattern: 'ORD-[0-9]{4}', flags: '', replacement: '[ORDER]' },
    ])
  })

  it('reports RE2 syntax details when parsing invalid regex in settings UI', () => {
    let caught
    try {
      parseDeclarativeRedactionConfig("regex:\n  - pattern: '(?=lookahead)'\n    replace: '[X]'")
    } catch (error) {
      caught = error
    }
    expect(caught).toBeTruthy()
    expect(caught.message).toContain('RE2')
    expect(caught.detail).toBeTruthy()
  })

  it('builds safe AI prompts in English and Chinese', () => {
    expect(buildAiRedactionPrompt('en')).toContain('never real secrets')
    expect(buildAiRedactionPrompt('zh-CN')).toContain('不要让我粘贴真实密钥')
  })

  it('supports high scan limits (50,000+ chars) end-to-end and localizes dynamic limit messages', () => {
    const body = `${'a'.repeat(50000)} alice@example.com`
    const scan = scanPaste(body, [], { builtins: { email: true }, maxChars: 100000 })
    expect(scan.complete).toBe(true)
    expect(scan.matches).toHaveLength(1)
    const redacted = redactPaste(body, scan.matches, undefined, {
      maxChars: 100000,
      builtins: { email: true },
    })
    expect(redacted.endsWith('[EMAIL_1]')).toBe(true)

    const overLimit = scanPaste('x'.repeat(100001), [], {
      builtins: { email: true },
      maxChars: 100000,
    })
    expect(overLimit.complete).toBe(false)
    expect(nativeText('zh')(overLimit.reason)).toContain('100,000')
    expect(nativeText('zh')(overLimit.reason)).toContain('未执行规则扫描')
  })

  it('respects disabled secret detectors and validates user-edited candidates safely', () => {
    const awsText = 'key=AKIAIOSFODNN7EXAMPLE email=alice@example.com'
    const disabledBuiltins = normalizeNativePasteBuiltins({ cloudKey: false, email: true })
    const scanDisabled = scanPaste(awsText, [], { builtins: disabledBuiltins })
    expect(scanDisabled.complete).toBe(true)
    expect(scanDisabled.matches.map((m) => m.kind)).toEqual(['email'])
    expect(
      redactPaste(awsText, scanDisabled.matches, undefined, { builtins: disabledBuiltins }),
    ).toBe('key=AKIAIOSFODNN7EXAMPLE email=[EMAIL_1]')

    const scanAll = scanPaste(awsText, [], { builtins: allBuiltins })
    const emailMatch = scanAll.matches.find((m) => m.kind === 'email')
    // User deselects the AWS key, keeps email selected, then manually edits [EMAIL_1] -> [Alice]
    const editedKeepingDeselected = 'key=AKIAIOSFODNN7EXAMPLE email=[Alice]'
    expect(
      validateEditedCandidate(editedKeepingDeselected, awsText, scanAll.matches, [emailMatch.id], {
        builtins: allBuiltins,
      }),
    ).toBe(editedKeepingDeselected)

    // Typing a new JWT or DB connection string or duplicating the deselected key must fail
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
    expect(() =>
      validateEditedCandidate(`added ${jwt}`, awsText, scanAll.matches, [emailMatch.id], {
        builtins: allBuiltins,
      }),
    ).toThrow(/known key or token/)
    expect(() =>
      validateEditedCandidate(
        'postgres://admin:secret123@10.0.0.1/prod',
        awsText,
        scanAll.matches,
        [emailMatch.id],
        { builtins: allBuiltins },
      ),
    ).toThrow(/known key or token/)
    expect(() =>
      validateEditedCandidate(
        'AKIAIOSFODNN7EXAMPLE and AKIAIOSFODNN7EXAMPLE',
        awsText,
        scanAll.matches,
        [emailMatch.id],
        { builtins: allBuiltins },
      ),
    ).toThrow(/known key or token/)
  })

  it('strips Markdown fences, accepts empty YAML arrays, and round-trips special glossary terms losslessly', () => {
    const fenced = [
      '```yaml',
      'glossary: []',
      'regex:',
      '  - name: Ticket',
      "    pattern: 'SEC-\\d{4}'",
      "    replace: '[TICKET]'",
      '```',
    ].join('\n')
    const parsedFenced = parseDeclarativeRedactionConfig(fenced)
    expect(parsedFenced.glossary).toEqual([])
    expect(parsedFenced.rules).toHaveLength(1)

    const specialGlossary = [
      { term: '#secret-tag', replacement: '[TAG]' },
      { term: '- flag-value', replacement: '[FLAG]' },
      { term: 'a -> b', replacement: '[FLOW]' },
    ]
    const formatted = formatDeclarativeRedactionConfig({ glossary: specialGlossary, rules: [] })
    const reparsed = parseDeclarativeRedactionConfig(formatted)
    expect(reparsed.glossary).toEqual(specialGlossary)
  })
})

describe('settings route backward compatibility', () => {
  it('maps legacy tabs, hashes, and deep-link sections onto the grouped 8-page architecture', () => {
    expect(parseRouteFromLocation('?tab=advanced', '#api-server-bridge')).toBe('gateway')
    expect(parseRouteFromLocation('?tab=advanced', '')).toBe('data')
    expect(parseRouteFromLocation('?tab=behavior', '')).toBe('appearance')
    expect(parseRouteFromLocation('?tab=tools', '')).toBe('functions')
    expect(parseRouteFromLocation('?tab=features', '')).toBe('sites')
    expect(parseRouteFromLocation('?tab=engines&engine=chatgptweb', '')).toBe('chatgptweb')
    expect(parseRouteFromLocation('?tab=privacy', '')).toBe('privacy')
    expect(parseRouteFromLocation('', '')).toBe('general')
    expect(parseSectionFromLocation('?tab=data&section=chatgpt-history-library')).toBe(
      'chatgpt-history-library',
    )
  })

  it('reports 0 modified settings for defaultConfig and detects individual overrides accurately', () => {
    const baseline = SETTINGS_SEARCH_ITEMS.filter((item) =>
      isSearchItemModified(item, defaultConfig),
    )
    expect(baseline).toHaveLength(0)

    // Populated all-false engineExposure must not count as modified
    const exposureAllOff = SETTINGS_SEARCH_ITEMS.filter((item) =>
      isSearchItemModified(item, {
        ...defaultConfig,
        engineExposure: { chatgptweb: { externalEnabled: false } },
      }),
    )
    expect(exposureAllOff).toHaveLength(0)

    const exposureOn = SETTINGS_SEARCH_ITEMS.filter((item) =>
      isSearchItemModified(item, {
        ...defaultConfig,
        engineExposure: { chatgptweb: { externalEnabled: true } },
      }),
    )
    expect(exposureOn.map((i) => i.id)).toEqual(['external-access'])

    const changed = SETTINGS_SEARCH_ITEMS.filter((item) =>
      isSearchItemModified(item, { ...defaultConfig, themeMode: 'dark' }),
    )
    expect(changed.map((i) => i.id)).toEqual(['theme-mode'])
  })
})
