import { normalizePasteGlossary, normalizePasteRules } from '../../../redaction/rules.mjs'

export const GLOSSARY_PAGE_SIZE = 50
export const SANDBOX_MATCH_PREVIEW_LIMIT = 12

export const SAMPLE_SANDBOX_TEXT = [
  'Customer: Acme Robotics (contact: alice@acme.example, +86 13812345678)',
  'Host: prod-db-01.internal (10.24.8.12/24)',
  'Token: AKIAIOSFODNN7EXAMPLE',
].join('\n')

export const FORMAT_NAME_KEYS = {
  yaml: 'YAML',
  json: 'JSON',
  lines: 'Line mappings',
  empty: 'Empty',
}

export function downloadTextFile(text, filename, mime = 'text/yaml;charset=utf-8') {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

let nextGlossaryUid = 0

export function createGlossaryUid() {
  return `glossary-${++nextGlossaryUid}`
}

export function attachGlossaryUids(items) {
  return items.map((item) => ({
    ...item,
    _uid: item._uid || createGlossaryUid(),
  }))
}

export function stripGlossaryUids(items) {
  return items.map((item) => {
    const rest = { ...item }
    delete rest._uid
    return rest
  })
}

export function parseSavedGlossary(raw) {
  if (raw === undefined) return { items: [], invalid: false }
  try {
    return { items: normalizePasteGlossary(raw), invalid: false }
  } catch {
    return { items: [], invalid: true }
  }
}

export function parseSavedRegexRules(raw) {
  if (raw === undefined) return { items: [], invalid: false }
  try {
    return { items: normalizePasteRules(raw), invalid: false }
  } catch {
    return { items: [], invalid: true }
  }
}
