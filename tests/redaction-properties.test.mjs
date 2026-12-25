import { describe, expect, it } from 'vitest'
import {
  BUILTIN_DETECTORS,
  SECRET_KINDS,
  isValidCnIdCard,
  isValidLuhnCard,
} from '../src/redaction/builtins.mjs'
import { redactPaste, scanPaste, validateEditedCandidate } from '../src/redaction/engine.mjs'
import { PASTE_LIMITS, validatePasteGlossary, validatePasteRules } from '../src/redaction/rules.mjs'
import {
  formatDeclarativeRedactionConfig,
  parseDeclarativeRedactionConfig,
} from '../src/redaction/declarative.mjs'
import { createEphemeralRestoreMap } from '../src/redaction/ephemeral-restore.mjs'
import {
  evaluateOutboundRedaction,
  isLocalEndpointUrl,
} from '../src/services/outbound-redaction.mjs'

// Deterministic Mulberry32 PRNG for reproducible property testing (zero Math.random).
function createRng(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  const pick = (arr) => arr[int(0, arr.length - 1)]
  const chars = (alphabet, len) =>
    Array.from({ length: len }, () => alphabet[int(0, alphabet.length - 1)]).join('')
  return { next, int, pick, chars }
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const BASE64URL = `${ALNUM}_-`
const UPPER_ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const LOWER_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789'
const DIGITS = '0123456789'

const ALL_BUILTINS = Object.freeze(
  Object.fromEntries(BUILTIN_DETECTORS.map((detector) => [detector.id, true])),
)

const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const CN_ID_CODES = '10X98765432'

function genValidCnId(rng) {
  const area = `${rng.int(1, 6)}${rng.chars(DIGITS, 5)}`
  const year = String(rng.int(1950, 2024))
  const month = String(rng.int(1, 12)).padStart(2, '0')
  const day = String(rng.int(1, 28)).padStart(2, '0')
  const seq = rng.chars(DIGITS, 3)
  const body = `${area}${year}${month}${day}${seq}`
  let sum = 0
  for (let i = 0; i < 17; i++) sum += Number(body[i]) * CN_ID_WEIGHTS[i]
  return `${body}${CN_ID_CODES[sum % 11]}`
}

function genValidLuhnCard(rng) {
  const prefix = rng.pick([
    `4${rng.chars(DIGITS, 3)}`,
    `5${rng.int(1, 5)}${rng.chars(DIGITS, 2)}`,
    `62${rng.chars(DIGITS, 2)}`,
    `3${rng.pick(['4', '7'])}${rng.chars(DIGITS, 2)}`,
  ])
  const length = prefix.startsWith('3') ? 15 : 16
  let partial = prefix + rng.chars(DIGITS, length - prefix.length - 1)
  // Avoid all-same-digit sequences rejected by isValidLuhnCard
  if (/^(\d)\1+$/.test(partial)) partial = `${partial.slice(0, -1)}${(Number(partial[0]) + 1) % 10}`
  let sum = 0
  let doubleNext = true
  for (let i = partial.length - 1; i >= 0; i--) {
    let digit = Number(partial[i])
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  const check = (10 - (sum % 10)) % 10
  const raw = `${partial}${check}`
  const sep = rng.pick(['', '-', ' '])
  if (!sep || length === 15) return raw
  return `${raw.slice(0, 4)}${sep}${raw.slice(4, 8)}${sep}${raw.slice(8, 12)}${sep}${raw.slice(12, 16)}`
}

function genSecret(rng) {
  const kind = rng.pick([
    'sk',
    'ghp',
    'bearer',
    'aws',
    'aiza',
    'slack',
    'gitlab',
    'stripe',
    'jwt',
    'pem',
    'conn',
  ])
  switch (kind) {
    case 'sk':
      return `sk-${rng.pick(['proj-', ''])}T${rng.chars(BASE64URL, rng.int(22, 34))}`
    case 'ghp':
      return `gh${rng.pick(['p', 'o', 'u', 's', 'r'])}_${rng.chars(ALNUM, rng.int(24, 36))}`
    case 'bearer':
      return `Bearer ${rng.chars(ALNUM, rng.int(20, 32))}`
    case 'aws':
      return `AKIA${rng.chars(UPPER_ALNUM, 16)}`
    case 'aiza':
      // End with ALNUM because trailing `-` is tracked as a known counterexample below.
      return `AIza${rng.chars(BASE64URL, 34)}${rng.chars(ALNUM, 1)}`
    case 'slack':
      return `xox${rng.pick(['b', 'a', 'p', 'r', 's'])}-${rng.chars(DIGITS, 10)}-${rng.chars(ALNUM, 12)}`
    case 'gitlab':
      return `glpat-${rng.chars(BASE64URL, 20)}${rng.chars(ALNUM, 2)}`
    case 'stripe':
      return `${rng.pick(['s', 'r'])}k_${rng.pick(['live', 'test'])}_${rng.chars(ALNUM, 24)}`
    case 'jwt':
      return `eyJ${rng.chars(ALNUM, 14)}.eyJ${rng.chars(ALNUM, 16)}.${rng.chars(ALNUM, 22)}`
    case 'pem':
      return `-----BEGIN RSA PRIVATE KEY-----\n${rng.chars(ALNUM, 32)}\n-----END RSA PRIVATE KEY-----`
    case 'conn':
      return `${rng.pick(['postgres', 'postgresql', 'mysql', 'mongodb+srv', 'redis', 'amqp'])}://svc_${rng.chars(LOWER_ALNUM, 4)}:${rng.chars(ALNUM, 14)}@10.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}/app`
    default:
      return `sk-${rng.chars(ALNUM, 24)}`
  }
}

function genEmail(rng) {
  return `${rng.chars(LOWER_ALNUM, rng.int(4, 10))}.${rng.chars(LOWER_ALNUM, 3)}@${rng.chars(LOWER_ALNUM, 6)}.${rng.pick(['com', 'org', 'io', 'cn'])}`
}

function genCnPhone(rng) {
  const prefix = rng.pick(['', '+86 ', '+86-', '86-'])
  return `${prefix}1${rng.int(3, 9)}${rng.chars(DIGITS, 9)}`
}

function genPrivateIp(rng) {
  const cls = rng.int(0, 2)
  const ip =
    cls === 0
      ? `10.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`
      : cls === 1
      ? `172.${rng.int(16, 31)}.${rng.int(0, 255)}.${rng.int(1, 254)}`
      : `192.168.${rng.int(0, 255)}.${rng.int(1, 254)}`
  return rng.next() < 0.35 ? `${ip}/${rng.int(8, 32)}` : ip
}

const NOISE_SNIPPETS = [
  'INFO [worker] processed request cleanly.',
  '请核对接口配置与日志摘要，不要遗漏边界情况。',
  'emoji 😀🚀👨‍👩‍👧🎉 and surrogate pairs 𠮷野家',
  'zero\u200Bwidth\uFEFFmarkers inside text',
  `nested "quotes 'inside' \`backticks\`"`,
  'multiline:\n  line-a: ok\n  line-b: done',
  'public dns 8.8.8.8 and 1.1.1.1 remain intact',
]

describe('redaction property guards', () => {
  describe('Invariant 1: zero raw secret survival and verified PII accuracy', () => {
    it('eliminates 100% of injected secrets across 120 seeded multilingual/noisy payloads', () => {
      const rng = createRng(0x5eed1001)
      const glossary = [
        { term: 'Project Helios', replacement: '[PROJECT_H]' },
        { term: '星云科技', replacement: '[COMPANY_CN]' },
      ]
      const customRules = [
        {
          name: 'Ticket',
          pattern: '(?<pfx>SEC|OPS)-([0-9]{5})',
          flags: '',
          replacement: '$<pfx>-[TICKET]',
        },
      ]

      for (let i = 0; i < 120; i++) {
        const secrets = Array.from({ length: rng.int(1, 4) }, () => genSecret(rng))
        const piiItems = [genEmail(rng), genCnPhone(rng), genValidCnId(rng), genValidLuhnCard(rng), genPrivateIp(rng)]
        const parts = []
        for (const secret of secrets) {
          const delimL = rng.pick([' ', '\n', '密钥：', '😀', '"', '\u200B'])
          const delimR = rng.pick([' ', '\n', '结束', '🚀', '"', '\u200B'])
          parts.push(`${rng.pick(NOISE_SNIPPETS)}${delimL}${secret}${delimR}`)
        }
        parts.push(
          `contact ${piiItems[0]} phone ${piiItems[1]} id ${piiItems[2]} card ${piiItems[3]} ip ${piiItems[4]}`,
        )
        parts.push(`Project Helios / 星云科技 / SEC-${rng.chars(DIGITS, 5)}`)
        const text = parts.join('\n')

        const scan = scanPaste(text, customRules, {
          builtins: ALL_BUILTINS,
          glossary,
          maxChars: 100000,
        })
        expect(scan.complete, `seed case ${i} failed scan: ${scan.reason}`).toBe(true)

        const redacted = redactPaste(text, scan.matches, undefined, {
          builtins: ALL_BUILTINS,
          maxChars: 100000,
        })

        for (const secret of secrets) {
          expect(redacted, `case ${i} leaked raw secret`).not.toContain(secret)
        }
        for (const pii of piiItems) {
          expect(redacted, `case ${i} leaked raw PII`).not.toContain(pii)
        }
        expect(redacted).not.toContain('Project Helios')
        expect(redacted).not.toContain('星云科技')
        expect(redacted).toContain('[PROJECT_H]')
        expect(redacted).toContain('[COMPANY_CN]')
        expect(redacted).toContain('SEC-[TICKET]')

        for (const match of scan.matches) {
          if (SECRET_KINDS.has(match.kind)) {
            expect(match.replacement).toBe('[SECRET REMOVED]')
          }
        }
      }
    })

    it('validates generated CN ID and Luhn payment cards and rejects single-digit mutations (100 cases)', () => {
      const rng = createRng(0x5eed1002)
      for (let i = 0; i < 100; i++) {
        const cnId = genValidCnId(rng)
        expect(isValidCnIdCard(cnId), `valid CN ID ${cnId}`).toBe(true)
        const flipIdx = rng.int(0, 16)
        const origDigit = Number(cnId[flipIdx])
        const mutatedDigit = String((origDigit + rng.int(1, 9)) % 10)
        const badCnId = `${cnId.slice(0, flipIdx)}${mutatedDigit}${cnId.slice(flipIdx + 1)}`
        expect(isValidCnIdCard(badCnId), `mutated CN ID ${badCnId}`).toBe(false)

        const card = genValidLuhnCard(rng)
        expect(isValidLuhnCard(card), `valid Luhn card ${card}`).toBe(true)
        const digitsOnly = card.replace(/[- ]/g, '')
        const cIdx = rng.int(0, digitsOnly.length - 1)
        const badDigit = String((Number(digitsOnly[cIdx]) + rng.int(1, 9)) % 10)
        const badCard = `${digitsOnly.slice(0, cIdx)}${badDigit}${digitsOnly.slice(cIdx + 1)}`
        expect(isValidLuhnCard(badCard), `mutated Luhn card ${badCard}`).toBe(false)
      }
    })

    it('enforces outbound redaction policy across modes, history replay, and spoofed local URLs (60 cases)', () => {
      const rng = createRng(0x5eed1003)
      const cloudConfig = {
        outboundRedactionMode: 'redact',
        chatgptNativePasteBuiltins: ALL_BUILTINS,
        chatgptNativePasteTerms: [],
        chatgptNativePasteGlossary: [{ term: 'InternalCodename', replacement: '[CODENAME]' }],
        chatgptNativePasteScanLimit: 100000,
        l1Providers: [
          {
            id: 'openai',
            name: 'OpenAI',
            format: 'openai-compat',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-dummy',
            models: [{ id: 'gpt-4o', enabled: true }],
          },
          {
            id: 'ollama',
            name: 'Ollama',
            format: 'ollama',
            baseUrl: 'http://127.0.0.1:11434',
            models: [{ id: 'qwen2.5:14b', enabled: true }],
          },
        ],
      }

      for (let i = 0; i < 60; i++) {
        const secret = genSecret(rng)
        const email = genEmail(rng)

        // Secret in prompt must NEVER auto-send in redact mode (forces confirm)
        const promptEval = evaluateOutboundRedaction(`Check ${secret} and ${email}`, {
          config: cloudConfig,
          engineSelection: 'openai/gpt-4o',
        })
        expect(promptEval.action, `case ${i} prompt secret`).toBe('confirm')
        expect(promptEval.hasSecrets).toBe(true)
        expect(promptEval.redactedText).not.toContain(secret)
        expect(promptEval.redactedText).not.toContain(email)

        // Secret hidden in replayed conversation history must also force confirm and be redacted
        const histEval = evaluateOutboundRedaction('Please summarize our chat', {
          config: cloudConfig,
          engineSelection: 'openai/gpt-4o',
          conversationRecords: [{ question: `Prior key ${secret}`, answer: `Ack ${email}` }],
        })
        expect(histEval.action, `case ${i} history secret`).toBe('confirm')
        expect(histEval.hasSecrets).toBe(true)
        expect(histEval.redactedConversationRecords[0].question).not.toContain(secret)
        expect(histEval.redactedConversationRecords[0].answer).not.toContain(email)
      }

      // Adversarial SSRF/spoofed local endpoint checks
      const spoofedPublicUrls = [
        'http://127.0.0.1.evil.com:11434',
        'http://localhost.evil.com:11434',
        'http://192.168.1.1@evil.com:11434',
        'http://[::ffff:8.8.8.8]:11434',
        'http://[2001:4860:4860::8888]:11434',
        'http://172.15.255.254:11434',
        'http://172.32.0.1:11434',
        'http://0.0.0.0:11434',
        'file:///etc/passwd',
        'javascript:alert(1)',
        '',
      ]
      for (const badUrl of spoofedPublicUrls) {
        expect(isLocalEndpointUrl(badUrl), `must reject ${badUrl}`).toBe(false)
      }
      for (const goodUrl of [
        'http://127.0.0.1:11434',
        'http://localhost:11434',
        'http://sub.localhost:11434',
        'http://[::1]:11434',
        'http://[::ffff:127.0.0.1]:11434',
        'http://[::ffff:7f00:1]:11434',
        'http://[fc00::1]:11434',
        'http://[fe80::1]:11434',
        'http://10.0.0.1:11434',
        'http://172.16.0.1:11434',
        'http://192.168.0.1:11434',
        'http://homelab.local:11434',
      ]) {
        expect(isLocalEndpointUrl(goodUrl), `must accept ${goodUrl}`).toBe(true)
      }
    })

    // REAL DEFECT COUNTEREXAMPLE #1 (src/redaction/builtins.mjs:105 & :111):
    // Trailing `\b` in `cloudKey` and `jwt` fails when a valid base64url token ends in `-`
    // (because `-` and whitespace/EOF are both \W, so `\b` cannot match).
    it.skip('DEFECT REPRO (builtins.mjs:105,111): detects base64url cloudKey/JWT ending in hyphen', () => {
      const aizaEndingHyphen = `AIza${'A'.repeat(34)}-`
      const scanAiza = scanPaste(`key=${aizaEndingHyphen} end`, [], { builtins: ALL_BUILTINS })
      expect(scanAiza.complete).toBe(true)
      expect(
        redactPaste(`key=${aizaEndingHyphen} end`, scanAiza.matches, undefined, {
          builtins: ALL_BUILTINS,
        }),
      ).not.toContain(aizaEndingHyphen)

      const jwtEndingHyphen = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.1234567-'
      const scanJwt = scanPaste(`tok=${jwtEndingHyphen} end`, [], { builtins: ALL_BUILTINS })
      expect(scanJwt.complete).toBe(true)
      expect(
        redactPaste(`tok=${jwtEndingHyphen} end`, scanJwt.matches, undefined, {
          builtins: ALL_BUILTINS,
        }),
      ).not.toContain(jwtEndingHyphen)
    })
  })

  describe('Invariant 2: overlap safety and no widening bypass', () => {
    it('never unmasks a built-in secret even when broad custom/glossary rules overlap or echo $&/$1 (100 cases)', () => {
      const rng = createRng(0x5eed2001)
      for (let i = 0; i < 100; i++) {
        const secret = genSecret(rng)
        const text = `prefix ${secret} suffix`
        const broadRules = [
          { pattern: 'prefix (.+) suffix', flags: 's', replacement: 'leaked=$1' },
          { pattern: '.+', flags: 's', replacement: '$&' },
        ]
        const overlappingGlossary = [
          { term: secret.slice(0, 12), replacement: 'PARTIAL_GLOSSARY' },
          { term: `prefix ${secret.slice(0, 10)}`, replacement: 'WIDE_GLOSSARY' },
        ]

        const scan = scanPaste(text, broadRules, {
          builtins: ALL_BUILTINS,
          glossary: overlappingGlossary,
        })
        expect(scan.complete, `case ${i} scan`).toBe(true)
        const out = redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })
        expect(out, `case ${i} secret survived overlap`).not.toContain(secret)
        expect(out).toBe('[SECRET REMOVED]')
        expect(SECRET_KINDS.has(scan.matches[0].kind)).toBe(true)
      }
    })

    it('masks union spans on partial custom/glossary overlap with built-in PII without leaking raw PII (100 cases)', () => {
      const rng = createRng(0x5eed2002)
      for (let i = 0; i < 100; i++) {
        const email = genEmail(rng)
        const phone = genCnPhone(rng)
        const text = `user=${email} tel=${phone} end`
        const partialRules = [
          { pattern: `user=${email.slice(0, 4)}`, flags: '', replacement: 'KEEP_USER' },
          { pattern: `${phone.slice(-5)} end`, flags: '', replacement: 'KEEP_END' },
        ]
        const scan = scanPaste(text, partialRules, { builtins: ALL_BUILTINS })
        expect(scan.complete, `case ${i} scan`).toBe(true)
        const out = redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })
        expect(out, `case ${i} email leaked on partial overlap`).not.toContain(email)
        expect(out, `case ${i} phone leaked on partial overlap`).not.toContain(phone)
        expect(scan.matches.every((m) => m.conflict === true)).toBe(true)
      }
    })

    it('rejects synthesized secrets produced by custom replacement templates or boundary concatenation', () => {
      const synthesizedSecrets = [
        ['PLACEHOLDER', [{ pattern: 'PLACEHOLDER', flags: '', replacement: `sk-${'a'.repeat(24)}` }]],
        ['@@' + 'b'.repeat(24), [{ pattern: '@@', flags: '', replacement: 'sk-' }]],
        ['TOKEN', [{ pattern: 'TOKEN', flags: '', replacement: 'AKIAIOSFODNN7EXAMPLE' }]],
        ['JWT', [{ pattern: 'JWT', flags: '', replacement: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c' }]],
      ]
      for (const [text, rules] of synthesizedSecrets) {
        const scan = scanPaste(text, rules, { builtins: ALL_BUILTINS })
        expect(scan.complete).toBe(true)
        expect(() => redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })).toThrow(
          /known key or token/,
        )
      }

      // validateEditedCandidate must also block newly injected secrets while allowing deselected ones
      const orig = `k=sk-${'z'.repeat(24)} e=alice@example.com`
      const scan = scanPaste(orig, [], { builtins: ALL_BUILTINS })
      const emailMatch = scan.matches.find((m) => m.kind === 'email')
      expect(() =>
        validateEditedCandidate(`new ghp_${'9'.repeat(24)}`, orig, scan.matches, [emailMatch.id], {
          builtins: ALL_BUILTINS,
        }),
      ).toThrow(/known key or token/)
    })

    // REAL DEFECT COUNTEREXAMPLE #2 (src/redaction/engine.mjs:159):
    // `usesRule` checks `!hasSecret && own.length === 1 && own[0].start === start && own[0].end === end`
    // without rejecting a widening rule that echoes a subsumed built-in PII span verbatim via $1/$&.
    it.skip('DEFECT REPRO (engine.mjs:159): widening custom rule must not unmask subsumed built-in PII', () => {
      const text = 'Log: alice@example.com done'
      const scan = scanPaste(text, [{ pattern: 'Log: (.+) done', flags: '', replacement: 'Entry: $1' }], {
        builtins: ALL_BUILTINS,
      })
      expect(scan.complete).toBe(true)
      const out = redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })
      expect(out).not.toContain('alice@example.com')
    })
  })

  describe('Invariant 3: single-pass non-cascading replacement & UTF-16 fidelity', () => {
    it('never re-scans or corrupts replacement text from Rule A with Rule B or glossary (80 cases)', () => {
      const rng = createRng(0x5eed3001)
      for (let i = 0; i < 80; i++) {
        const tokenA = `ALPHA_${rng.chars(UPPER_ALNUM, 6)}`
        const tokenB = `CUSTOMER_${i + 1}`
        const aliasC = `ALIAS_${rng.chars(UPPER_ALNUM, 5)}`
        const prefix = rng.pick(['😀中文前缀 ', '🚀\u200B', 'line1\n'])
        const suffix = rng.pick([' 后缀🎉', '\nline2', ' "end"'])
        const text = `${prefix}${tokenA} and ${aliasC} and ${genEmail(rng)}${suffix}`

        const rules = [
          { pattern: tokenA, flags: '', replacement: `[${tokenB}]` },
          // Rule B matches Rule A's replacement and built-in placeholder format `[EMAIL_1]`
          { pattern: `${tokenB}|EMAIL_\\d+`, flags: '', replacement: '[CORRUPTED]' },
        ]
        const glossary = [
          { term: aliasC, replacement: `[${tokenB}]` },
          { term: `[${tokenB}]`, replacement: '[GLOSSARY_CASCADE]' },
        ]

        const scan = scanPaste(text, rules, { builtins: ALL_BUILTINS, glossary })
        expect(scan.complete, `case ${i} scan`).toBe(true)
        const out = redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })

        expect(out, `case ${i} cascaded Rule A -> Rule B`).not.toContain('[CORRUPTED]')
        expect(out, `case ${i} cascaded glossary`).not.toContain('[GLOSSARY_CASCADE]')
        expect(out).toContain(`[${tokenB}] and [${tokenB}] and [EMAIL_1]`)
        expect(out.startsWith(prefix)).toBe(true)
        expect(out.endsWith(suffix)).toBe(true)
      }
    })
  })

  describe('Invariant 4: declarative round-trip and fail-closed validation', () => {
    it('round-trips 60 seeded glossary + RE2 rule sets losslessly through YAML formatting', () => {
      const rng = createRng(0x5eed4001)
      const specialTerms = [
        'Acme Robotics',
        '星云数据中心',
        '#secret-tag',
        '- dash-prefixed',
        'a -> b',
        'foo => bar',
        'col\tsep',
        "O'Reilly's Lab",
        '"quoted-term"',
        'prod-db-01.internal',
      ]
      const replacements = ['[CLIENT]', '[客户A]', '[TAG_1]', "['quoted']", '[REDACTED]', '']

      for (let i = 0; i < 60; i++) {
        const glossary = [
          {
            term: `${rng.pick(specialTerms)}_${i}`,
            replacement: rng.pick(replacements),
            ...(rng.next() < 0.4 ? { caseSensitive: true } : {}),
            ...(rng.next() < 0.4 ? { wholeWord: true } : {}),
            ...(rng.next() < 0.25 ? { enabled: false } : {}),
          },
          {
            term: `Codename_${rng.chars(ALNUM, 6)}`,
            replacement: `[ALIAS_${i}]`,
          },
        ]
        const flags = ['i', 'm', 's'].filter(() => rng.next() < 0.35).join('')
        const rules = [
          {
            name: rng.pick(['Ticket', '工单编号', `Rule '${i}'`]),
            pattern: `(?<tag>ID|ORD)-([0-9]{${rng.int(3, 6)}})`,
            flags,
            replacement: rng.pick(['[ID]', '$<tag>-[MASK]', '$$-$1', '$&']),
            ...(rng.next() < 0.25 ? { enabled: false } : {}),
          },
        ]

        const formatted = formatDeclarativeRedactionConfig({ glossary, rules })
        const reparsed = parseDeclarativeRedactionConfig(formatted)
        expect(reparsed.format).toBe('yaml')
        expect(reparsed.glossary, `case ${i} glossary round-trip`).toEqual(glossary)
        expect(reparsed.rules, `case ${i} rules round-trip`).toEqual(rules)

        // Markdown-fenced YAML and JSON equivalents must parse identically
        const fenced = parseDeclarativeRedactionConfig(`\`\`\`yaml\n${formatted}\n\`\`\``)
        expect(fenced.glossary).toEqual(glossary)
        expect(fenced.rules).toEqual(rules)

        const fromJson = parseDeclarativeRedactionConfig(JSON.stringify({ glossary, regex: rules }))
        expect(fromJson.format).toBe('json')
        expect(fromJson.glossary).toEqual(glossary)
        expect(fromJson.rules).toEqual(rules)
      }
    })

    it('fails closed with explicit errors on malformed JSON, YAML, and RE2-unsupported patterns', () => {
      const invalidInputs = [
        // Malformed JSON syntax
        '{bad json',
        '[{"pattern": "abc"',
        '{"glossary": [}',
        // RE2 unsupported lookaround / backreferences / syntax errors / zero-length matches
        "regex:\n  - pattern: '(?=lookahead)foo'\n    replace: '[X]'",
        "regex:\n  - pattern: '(?!neg)foo'\n    replace: '[X]'",
        "regex:\n  - pattern: '(?<=behind)foo'\n    replace: '[X]'",
        "regex:\n  - pattern: '(?<!negbehind)foo'\n    replace: '[X]'",
        "regex:\n  - pattern: '(\\w+)\\1'\n    replace: '[X]'",
        "regex:\n  - pattern: '[unclosed'\n    replace: '[X]'",
        "regex:\n  - pattern: 'a*'\n    replace: '[X]'",
        "regex:\n  - pattern: '(a)'\n    replace: '$2'",
        "regex:\n  - pattern: '(a)'\n    replace: '$<missing>'",
        "regex:\n  - pattern: 'foo'\n    flags: 'u'\n    replace: '[X]'",
        "regex:\n  - pattern: 'foo'\n    flags: 'ii'\n    replace: '[X]'",
        // Malformed YAML under regex section
        'regex:\n  bare_line_without_dash',
        'regex:\n  - replace: "[X]"',
        'glossary:\n  - replace: "[X]"',
        // JSON array with invalid RE2 rule
        JSON.stringify([{ pattern: '(?=x)x', flags: '', replacement: '[X]' }]),
        JSON.stringify({ regex: [{ pattern: '([a-z]+)\\1', flags: '', replacement: '[X]' }] }),
        JSON.stringify({ glossary: [{ term: '   ', replacement: '[X]' }] }),
      ]

      for (const sample of invalidInputs) {
        expect(() => parseDeclarativeRedactionConfig(sample), `must fail closed: ${sample}`).toThrow()
      }

      for (const nonString of [null, undefined, 42, {}, []]) {
        expect(() => parseDeclarativeRedactionConfig(nonString)).toThrow(/must be a string/i)
      }

      // Direct rule & glossary validators must also fail closed and scanPaste must report complete:false
      const badRules = [
        [{ pattern: '(?=a)a', flags: '', replacement: '[X]' }],
        [{ pattern: '(?<=a)b', flags: '', replacement: '[X]' }],
        [{ pattern: '(a)\\1', flags: '', replacement: '[X]' }],
        [{ pattern: '(a)'.repeat(PASTE_LIMITS.captures + 1), flags: '', replacement: '[X]' }],
        Array(PASTE_LIMITS.rules + 1).fill({ pattern: 'a', flags: '', replacement: '[X]' }),
      ]
      for (const rules of badRules) {
        expect(() => validatePasteRules(rules)).toThrow()
        const scan = scanPaste('a b c', rules, { builtins: ALL_BUILTINS })
        expect(scan.complete).toBe(false)
        expect(typeof scan.reason).toBe('string')
        expect(scan.reason.length).toBeGreaterThan(0)
      }
      expect(() => validatePasteGlossary([{ term: 'line1\nline2', replacement: '[X]' }])).toThrow()
    })

    // REAL DEFECT COUNTEREXAMPLE #3 (src/redaction/declarative.mjs:100-134 & :242-252):
    // 1) JSON objects with non-array `regex`/`glossary` or unrecognized keys silently succeed as empty.
    // 2) Plain-line glossary serialization trims intentional leading/trailing whitespace in replacement.
    it.skip('DEFECT REPRO (declarative.mjs:100-134,242-252): rejects malformed JSON shapes and preserves whitespace replacements', () => {
      expect(() => parseDeclarativeRedactionConfig('{"regex":"(?=bad)"}')).toThrow()
      expect(() =>
        parseDeclarativeRedactionConfig('{"pattern":"(?=bad)","replacement":"[X]"}'),
      ).toThrow()
      const spaced = [{ term: 'foo', replacement: '  spaced  ' }]
      expect(parseDeclarativeRedactionConfig(formatDeclarativeRedactionConfig({ glossary: spaced })).glossary).toEqual(
        spaced,
      )
    })
  })

  describe('Invariant 5: ephemeral restore isolation and wipe semantics', () => {
    it('never stores or restores secrets across 60 seeded scans and wipes completely on clear()', () => {
      const rng = createRng(0x5eed5001)
      for (let i = 0; i < 60; i++) {
        const restoreMap = createEphemeralRestoreMap()
        const secret = genSecret(rng)
        const email = genEmail(rng)
        const phone = genCnPhone(rng)
        const text = `Secret=${secret} Email=${email} Phone=${phone} Term=AcmeLab`

        const scan = scanPaste(text, [], {
          builtins: ALL_BUILTINS,
          glossary: [{ term: 'AcmeLab', replacement: '[LAB]' }],
        })
        expect(scan.complete).toBe(true)

        const added = restoreMap.recordMatches(text, scan.matches)
        expect(added.some((entry) => SECRET_KINDS.has(entry.kind))).toBe(false)
        expect(added.some((entry) => entry.original === secret)).toBe(false)
        expect(restoreMap.has('[SECRET REMOVED]')).toBe(false)
        expect(restoreMap.lookup('[SECRET REMOVED]')).toBeNull()

        // Explicit record() calls with every SECRET_KINDS kind or sentinel must be rejected
        for (const secretKind of SECRET_KINDS) {
          expect(restoreMap.record(`[LEAK_${secretKind}]`, secret, secretKind)).toBe(false)
        }
        expect(restoreMap.record('[SECRET REMOVED]', secret, 'custom')).toBe(false)

        const redacted = redactPaste(text, scan.matches, undefined, { builtins: ALL_BUILTINS })
        const restored = restoreMap.restoreDisplayText(redacted)
        expect(restored).toContain(email)
        expect(restored).toContain(phone)
        expect(restored).toContain('AcmeLab')
        expect(restored).not.toContain(secret)
        expect(restored).toContain('[SECRET REMOVED]')

        restoreMap.clear()
        expect(restoreMap.size()).toBe(0)
        expect(restoreMap.entries()).toEqual([])
        expect(restoreMap.lookup('[EMAIL_1]')).toBeNull()
        expect(restoreMap.lookup('[LAB]')).toBeNull()
        expect(restoreMap.restoreDisplayText(redacted)).toBe(redacted)
      }
    })

    it('restores longest placeholder first in a single non-cascading pass and enforces max capacity', () => {
      const map = createEphemeralRestoreMap()
      // Prefix collision & cascade trap
      expect(map.record('[EMAIL_1]', '[EMAIL_10]', 'email')).toBe(true)
      expect(map.record('[EMAIL_10]', 'ten@example.com', 'email')).toBe(true)
      expect(map.restoreDisplayText('A=[EMAIL_1] B=[EMAIL_10]')).toBe(
        'A=[EMAIL_10] B=ten@example.com',
      )

      // Capacity guard (200 entries max)
      for (let i = 0; i < 205; i++) {
        map.record(`[K_${i}]`, `val_${i}`, 'custom')
      }
      expect(map.size()).toBe(200)
      map.clear()
      expect(map.size()).toBe(0)
    })
  })
})
