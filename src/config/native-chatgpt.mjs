// Kept dependency-free: document-start entries read only these settings,
// without importing engine configuration, credentials or migration machinery.
export const NATIVE_MODEL_LOCK_SOURCES = Object.freeze(['follow', 'custom'])
export const NATIVE_MODEL_LOCK_EFFORTS = Object.freeze([
  '',
  'min',
  'standard',
  'extended',
  'xhigh',
  'max',
])

const MODEL_SLUG_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const MODEL_LOCK_EFFORT_SET = new Set(NATIVE_MODEL_LOCK_EFFORTS)

export function normalizeNativeModelLockSource(value) {
  return value === 'custom' ? 'custom' : 'follow'
}

export function normalizeNativeModelLockSlug(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().toLowerCase()
  return MODEL_SLUG_RE.test(trimmed) ? trimmed : ''
}

export function normalizeNativeModelLockEffort(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().toLowerCase()
  return MODEL_LOCK_EFFORT_SET.has(trimmed) ? trimmed : ''
}

export function resolveNativeModelLockSlugFromConfig(config = {}, fallbackSlug = 'gpt-6-thinking') {
  const source = normalizeNativeModelLockSource(config?.chatgptNativeModelLockSource)
  if (source === 'custom') {
    const customSlug = normalizeNativeModelLockSlug(config?.chatgptNativeModelLockSlug)
    if (customSlug) return customSlug
  }
  if (typeof config?.modelName === 'string' && config.modelName.startsWith('chatgptweb/')) {
    const followedSlug = normalizeNativeModelLockSlug(config.modelName.slice('chatgptweb/'.length))
    if (followedSlug) return followedSlug
  }
  return normalizeNativeModelLockSlug(fallbackSlug) || 'gpt-6-thinking'
}

export const NATIVE_CHATGPT_DEFAULTS = Object.freeze({
  chatgptNativeRewriteEnabled: false,
  chatgptNativePasteEnabled: false,
  chatgptNativePasteTerms: [],
  chatgptNativeModelLockEnabled: false,
  chatgptNativeModelLockSource: 'follow',
  chatgptNativeModelLockSlug: '',
  chatgptNativeModelLockEffort: '',
})

export function nativeChatgptConfig(value = {}) {
  return {
    chatgptNativeRewriteEnabled: value.chatgptNativeRewriteEnabled === true,
    chatgptNativePasteEnabled: value.chatgptNativePasteEnabled === true,
    chatgptNativePasteTerms:
      value.chatgptNativePasteTerms === undefined ? [] : value.chatgptNativePasteTerms,
    chatgptNativeModelLockEnabled: value.chatgptNativeModelLockEnabled === true,
    chatgptNativeModelLockSource: normalizeNativeModelLockSource(
      value.chatgptNativeModelLockSource,
    ),
    chatgptNativeModelLockSlug: normalizeNativeModelLockSlug(value.chatgptNativeModelLockSlug),
    chatgptNativeModelLockEffort: normalizeNativeModelLockEffort(
      value.chatgptNativeModelLockEffort,
    ),
  }
}
