// Session-memory-only ephemeral placeholder restore map.
//
// Security invariants:
// 1. Lives strictly in volatile JS memory (Map) inside the current document or
//    extension view — NEVER written to chrome.storage, localStorage, sessionStorage,
//    exports, conversation history, or DOM attributes.
// 2. Secret/credential kinds (API keys, JWTs, private keys, connection strings)
//    are strictly irreversible and NEVER stored in this map.
// 3. Callers must clear() on pagehide, URL navigation, or unmount.

import { SECRET_KINDS } from './builtins.mjs'

const SECRET_SENTINEL = '[SECRET REMOVED]'
const MAX_ENTRIES = 200

export function createEphemeralRestoreMap() {
  const map = new Map() // placeholder -> originalValue

  return {
    record(placeholder, originalValue, kind = '') {
      if (!placeholder || typeof placeholder !== 'string') return false
      if (!originalValue || typeof originalValue !== 'string') return false
      if (SECRET_KINDS.has(kind) || placeholder === SECRET_SENTINEL) return false
      if (placeholder === originalValue) return false
      if (map.size >= MAX_ENTRIES && !map.has(placeholder)) return false
      map.set(placeholder, originalValue)
      return true
    },

    recordMatches(originalText, matches = [], selectedIds = null) {
      if (typeof originalText !== 'string' || !Array.isArray(matches)) return []
      const selected =
        Array.isArray(selectedIds) ? new Set(selectedIds) : new Set(matches.map((m) => m.id))
      const added = []
      for (const item of matches) {
        if (!item || !selected.has(item.id)) continue
        if (SECRET_KINDS.has(item.kind) || item.replacement === SECRET_SENTINEL) continue
        const raw = originalText.slice(item.start, item.end)
        if (this.record(item.replacement, raw, item.kind)) {
          added.push({ placeholder: item.replacement, original: raw, kind: item.kind })
        }
      }
      return added
    },

    lookup(placeholder) {
      return map.get(placeholder) || null
    },

    has(placeholder) {
      return map.has(placeholder)
    },

    size() {
      return map.size
    },

    entries() {
      return [...map.entries()].map(([placeholder, original]) => ({ placeholder, original }))
    },

    findInText(text) {
      if (typeof text !== 'string' || !text || map.size === 0) return []
      const keys = [...map.keys()].sort((a, b) => b.length - a.length)
      const spans = []
      for (const placeholder of keys) {
        let from = 0
        while (from < text.length) {
          const idx = text.indexOf(placeholder, from)
          if (idx < 0) break
          const end = idx + placeholder.length
          if (!spans.some((s) => !(end <= s.start || idx >= s.end))) {
            spans.push({
              start: idx,
              end,
              placeholder,
              original: map.get(placeholder),
            })
          }
          from = end
        }
      }
      return spans.sort((a, b) => a.start - b.start)
    },

    restoreDisplayText(text) {
      const spans = this.findInText(text)
      if (!spans.length) return text
      let out = ''
      let cursor = 0
      for (const span of spans) {
        out += text.slice(cursor, span.start) + span.original
        cursor = span.end
      }
      out += text.slice(cursor)
      return out
    },

    clear() {
      map.clear()
    },
  }
}
