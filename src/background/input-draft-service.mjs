// Single background mutation owner for opt-in input draft backups.
// Serializes cross-tab save/clear mutations to storage.local['chatgptboxInputDrafts']
// so concurrent edits in separate tabs never overwrite one another.

import Browser from 'webextension-polyfill'
import {
  INPUT_DRAFTS_STORAGE_KEY,
  INPUT_DRAFT_MAX_CHARS,
  INPUT_DRAFT_MIN_CHARS,
  OBVIOUS_SECRET_RE,
  pruneDraftStore,
} from '../services/input-draft-store.mjs'

export function createInputDraftService({ storage = Browser.storage?.local } = {}) {
  let writeQueue = Promise.resolve()

  const enqueue = (fn) => {
    const task = writeQueue.catch(() => {}).then(fn)
    writeQueue = task.then(
      () => {},
      () => {},
    )
    return task
  }

  const readStore = async () => {
    const raw = await storage
      .get({ [INPUT_DRAFTS_STORAGE_KEY]: {} })
      .catch(() => ({ [INPUT_DRAFTS_STORAGE_KEY]: {} }))
    return pruneDraftStore(raw?.[INPUT_DRAFTS_STORAGE_KEY] || {})
  }

  return {
    saveDraft({ key, text, url = '' } = {}) {
      if (typeof key !== 'string' || !key) return Promise.resolve({ ok: false })
      return enqueue(async () => {
        const store = await readStore()
        const normalized = typeof text === 'string' ? text : ''
        if (
          normalized.trim().length < INPUT_DRAFT_MIN_CHARS ||
          OBVIOUS_SECRET_RE.test(normalized)
        ) {
          if (key in store) {
            delete store[key]
            await storage.set({ [INPUT_DRAFTS_STORAGE_KEY]: pruneDraftStore(store) })
          }
          return { ok: true, saved: false }
        }
        store[key] = {
          text: normalized.slice(0, INPUT_DRAFT_MAX_CHARS),
          updatedAt: Date.now(),
          url: typeof url === 'string' ? url : '',
        }
        await storage.set({ [INPUT_DRAFTS_STORAGE_KEY]: pruneDraftStore(store) })
        return { ok: true, saved: true }
      })
    },
    clearDraft({ key } = {}) {
      if (typeof key !== 'string' || !key) return Promise.resolve({ ok: false })
      return enqueue(async () => {
        const store = await readStore()
        if (key in store) {
          delete store[key]
          await storage.set({ [INPUT_DRAFTS_STORAGE_KEY]: pruneDraftStore(store) })
        }
        return { ok: true }
      })
    },
  }
}
