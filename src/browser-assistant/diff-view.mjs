// Word- and CJK-character-level text diff helper for rewrite previews.
// Uses the repository's existing `diff` dependency.

import { diffChars, diffWordsWithSpace } from 'diff'

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/

function containsCjk(text) {
  return typeof text === 'string' && CJK_RE.test(text)
}

function mergeAdjacentParts(parts) {
  const merged = []
  for (const part of parts) {
    if (!part || !part.value) continue
    const prev = merged[merged.length - 1]
    if (prev && Boolean(prev.added) === Boolean(part.added) && Boolean(prev.removed) === Boolean(part.removed)) {
      prev.value += part.value
    } else {
      merged.push({
        value: part.value,
        added: Boolean(part.added),
        removed: Boolean(part.removed),
      })
    }
  }
  return merged
}

/**
 * Compute a human-readable inline diff between `original` and `revised`.
 * Latin/English runs diff at word granularity; adjacent CJK edit pairs are
 * refined at character granularity so a 1-char Chinese edit does not strike
 * through an entire sentence.
 */
export function computeSmartTextDiff(original = '', revised = '') {
  const before = typeof original === 'string' ? original : ''
  const after = typeof revised === 'string' ? revised : ''
  const isBlankDraft = !before.trim()

  if (!before) {
    return {
      isBlankDraft: true,
      parts: after ? [{ value: after, added: true, removed: false }] : [],
      stats: {
        addedChars: after.length,
        removedChars: 0,
        unchangedChars: 0,
        hasChanges: after.length > 0,
      },
    }
  }

  const rawParts = diffWordsWithSpace(before, after)
  const refined = []

  for (let i = 0; i < rawParts.length; i++) {
    const current = rawParts[i]
    const next = rawParts[i + 1]
    if (
      current?.removed &&
      next?.added &&
      (containsCjk(current.value) || containsCjk(next.value)) &&
      current.value.length + next.value.length <= 4000
    ) {
      const charParts = diffChars(current.value, next.value)
      for (const cp of charParts) {
        refined.push({
          value: cp.value,
          added: Boolean(cp.added),
          removed: Boolean(cp.removed),
        })
      }
      i += 1
      continue
    }
    refined.push({
      value: current.value,
      added: Boolean(current.added),
      removed: Boolean(current.removed),
    })
  }

  const parts = mergeAdjacentParts(refined)
  let addedChars = 0
  let removedChars = 0
  let unchangedChars = 0
  for (const part of parts) {
    if (part.added) addedChars += part.value.length
    else if (part.removed) removedChars += part.value.length
    else unchangedChars += part.value.length
  }

  return {
    isBlankDraft,
    parts,
    stats: {
      addedChars,
      removedChars,
      unchangedChars,
      hasChanges: addedChars > 0 || removedChars > 0,
    },
  }
}
