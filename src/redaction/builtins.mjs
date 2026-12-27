// Built-in local redaction detectors organized into toggleable packs.
// Pure functions — no browser APIs, no re2js import.

export const BUILTIN_PACKS = Object.freeze([
  {
    id: 'secrets',
    label: 'Secrets & Tokens',
    description: 'API keys, cloud credentials, JWTs, PEM private keys, and credentialed URLs',
    detectors: ['secret', 'cloudKey', 'jwt', 'privateKey', 'connString'],
  },
  {
    id: 'pii',
    label: 'Personal Identity (PII)',
    description: 'Emails, Mainland China mobile phones, verified ID cards, and payment cards',
    detectors: ['email', 'phone', 'idCard', 'bankCard'],
  },
  {
    id: 'network',
    label: 'Internal Network & Hosts',
    description: 'Private RFC1918 IPv4 addresses/CIDRs and internal corporate/homelab hostnames',
    detectors: ['privateIp', 'internalHost'],
  },
])

export const REDACTION_KINDS = Object.freeze({
  secret: 'API key or bearer token',
  cloudKey: 'Cloud or service key',
  jwt: 'JWT token',
  privateKey: 'PEM private key',
  connString: 'Credentialed connection URL',
  email: 'Email',
  phone: 'Mainland China phone candidate',
  idCard: 'Mainland China ID card',
  bankCard: 'Payment card number',
  privateIp: 'Private IP address',
  internalHost: 'Internal hostname',
  glossary: 'Glossary term',
  custom: 'Custom regex rule',
})

export const SECRET_KINDS = Object.freeze(
  new Set(['secret', 'cloudKey', 'jwt', 'privateKey', 'connString']),
)

export const PLACEHOLDER_PREFIX = Object.freeze({
  email: 'EMAIL',
  phone: 'PHONE',
  idCard: 'ID_CARD',
  bankCard: 'CARD',
  privateIp: 'IP',
  internalHost: 'HOST',
  glossary: 'TERM',
  custom: 'CUSTOM',
})

// Preserved verbatim for backward-compatible secret rescanning.
export const secretPattern = () =>
  /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer[ \t]+[A-Za-z0-9._~+/=-]{16,})/g

// ISO 7064 Mod 11-2 checksum validation for Mainland China 18-digit Resident IDs.
const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const CN_ID_CODES = '10X98765432'

export function isValidCnIdCard(raw) {
  const value = raw.toUpperCase()
  if (!/^[1-6]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9X]$/.test(value))
    return false
  let sum = 0
  for (let i = 0; i < 17; i++) sum += Number(value[i]) * CN_ID_WEIGHTS[i]
  return CN_ID_CODES[sum % 11] === value[17]
}

// Luhn checksum validation for payment cards (13-19 digits, optional spaces/hyphens).
export function isValidLuhnCard(raw) {
  const digits = raw.replace(/[- ]/g, '')
  if (!/^\d{13,19}$/.test(digits)) return false
  // Avoid matching long repeated zeros/ones or common timestamps.
  if (/^(\d)\1+$/.test(digits)) return false
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i])
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

export const BUILTIN_DETECTORS = Object.freeze([
  {
    id: 'secret',
    pack: 'secrets',
    label: 'OpenAI / GitHub / Bearer tokens',
    createRegex: secretPattern,
  },
  {
    id: 'cloudKey',
    pack: 'secrets',
    label: 'Cloud & SaaS keys (AWS / Google / Slack / GitLab / Stripe)',
    createRegex: () =>
      /\b(?:AKIA[0-9A-Z]{16}\b|AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])|xox[baprs]-[0-9A-Za-z-]{10,}(?![0-9A-Za-z-])|glpat-[0-9A-Za-z_-]{20,}(?![0-9A-Za-z_-])|[sr]k_(?:live|test)_[0-9A-Za-z]{20,}\b)/g,
  },
  {
    id: 'jwt',
    pack: 'secrets',
    label: 'JWT tokens',
    createRegex: () =>
      /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
  },
  {
    id: 'privateKey',
    pack: 'secrets',
    label: 'PEM private key blocks',
    createRegex: () =>
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{10,}?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    id: 'connString',
    pack: 'secrets',
    label: 'Database / broker URLs with passwords',
    createRegex: () =>
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|mssql):\/\/[^\s:@/]+:[^\s@/]+@[^\s"'`]+/gi,
  },
  {
    id: 'email',
    pack: 'pii',
    label: 'Email addresses',
    createRegex: () => /[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,189}\.[a-z]{2,24}\b/gi,
  },
  {
    id: 'phone',
    pack: 'pii',
    label: 'Mainland China mobile numbers',
    createRegex: () => /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g,
  },
  {
    id: 'idCard',
    pack: 'pii',
    label: 'Mainland China 18-digit ID cards (checksum verified)',
    createRegex: () => /(?<!\d)[1-6]\d{5}(?:19|20)\d{9}[0-9Xx](?!\d)/g,
    validate: isValidCnIdCard,
  },
  {
    id: 'bankCard',
    pack: 'pii',
    label: 'Payment card numbers (Luhn verified)',
    createRegex: () => /(?<!\d)(?:4\d{3}|5[1-5]\d{2}|62\d{2}|3[47]\d{2})(?:[- ]?\d{4}){2,3}(?:[- ]?\d{1,3})?(?!\d)/g,
    validate: isValidLuhnCard,
  },
  {
    id: 'privateIp',
    pack: 'network',
    label: 'Private RFC1918 IPv4 addresses & CIDRs',
    createRegex: () =>
      /(?<![\d.])(?:10(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2}|192\.168(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2})(?:\/(?:3[0-2]|[12]?\d))?(?![\d.])/g,
  },
  {
    id: 'internalHost',
    pack: 'network',
    label: 'Internal hostnames (.internal, .corp, .local, .lan)',
    createRegex: () =>
      /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:internal|corp|local|lan|intranet|home\.arpa)\b/gi,
  },
])

export const SECRET_DETECTORS = Object.freeze(
  BUILTIN_DETECTORS.filter((detector) => SECRET_KINDS.has(detector.id)),
)

// Legacy default set used when scanPaste() is called without an explicit builtins map
// so existing callers & tests retain exact 3-detector compatibility.
export const LEGACY_BUILTIN_SET = Object.freeze({
  secret: true,
  email: true,
  phone: true,
})
