// Pure, zero-dependency domain host normalization helpers.
// Shared by lightweight content-script shell, config modules, and UI surfaces.

const HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/i

export function normalizeDomainHost(value) {
  if (typeof value !== 'string') return ''
  let raw = value.trim().toLowerCase()
  if (!raw) return ''
  if (raw.includes('://')) {
    try {
      raw = new URL(raw).hostname.toLowerCase()
    } catch {
      return ''
    }
  } else {
    raw = raw.split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^\*\./, '')
  }
  return HOSTNAME_RE.test(raw) ? raw : ''
}

export function normalizeDomainList(list, max = 100) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list) {
    const host = normalizeDomainHost(item)
    if (!host || seen.has(host)) continue
    seen.add(host)
    out.push(host)
    if (out.length >= max) break
  }
  return out
}
