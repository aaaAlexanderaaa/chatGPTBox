// Shared pure constants and pruning logic for opt-in input draft loss protection.
// Used by both the background mutation owner (input-draft-service.mjs) and the
// lightweight content-script draft guard (input-draft-guard.mjs).

export const INPUT_DRAFTS_STORAGE_KEY = 'chatgptboxInputDrafts'
export const INPUT_DRAFT_MIN_CHARS = 30
export const INPUT_DRAFT_MAX_CHARS = 20000
export const INPUT_DRAFT_MAX_ENTRIES = 30
export const INPUT_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

export const OBVIOUS_SECRET_RE =
  /(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{20,})/

export function pruneDraftStore(store, now = Date.now()) {
  if (!store || typeof store !== 'object') return {}
  const entries = Object.entries(store)
    .filter(([, item]) => {
      if (!item || typeof item.text !== 'string') return false
      if (item.text.trim().length < INPUT_DRAFT_MIN_CHARS) return false
      if (!Number.isFinite(item.updatedAt) || now - item.updatedAt > INPUT_DRAFT_TTL_MS) return false
      return true
    })
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, INPUT_DRAFT_MAX_ENTRIES)
  return Object.fromEntries(entries)
}
