import { defaultConfig, EXCLUDED_TRANSFER_KEYS } from './storage.mjs'
import { PROVIDER_SCHEMA_VERSION, normalizeL1Providers } from './engine-selection.mjs'
import {
  normalizeNativeModelLockEffort,
  normalizeNativeModelLockSlug,
  normalizeNativeModelLockSource,
} from './native-chatgpt.mjs'
import { validatePasteRules } from '../native-chatgpt/paste-rules.mjs'

// Lives outside storage.mjs so importing user config keeps re2js out of
// shared.js, background.js, and headless site proxy bundles.
export function sanitizeImportedConfig(imported) {
  if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
    throw new Error('Config file must contain a JSON object.')
  }
  const allowedKeys = new Set(
    Object.keys(defaultConfig).filter((key) => !EXCLUDED_TRANSFER_KEYS.has(key)),
  )
  const filtered = {}
  for (const [key, value] of Object.entries(imported)) {
    if (allowedKeys.has(key)) filtered[key] = value
  }
  if ('chatgptNativePasteTerms' in filtered) {
    filtered.chatgptNativePasteTerms = validatePasteRules(filtered.chatgptNativePasteTerms)
  }
  if ('chatgptNativeModelLockSource' in filtered) {
    filtered.chatgptNativeModelLockSource = normalizeNativeModelLockSource(
      filtered.chatgptNativeModelLockSource,
    )
  }
  if ('chatgptNativeModelLockSlug' in filtered) {
    filtered.chatgptNativeModelLockSlug = normalizeNativeModelLockSlug(
      filtered.chatgptNativeModelLockSlug,
    )
  }
  if ('chatgptNativeModelLockEffort' in filtered) {
    filtered.chatgptNativeModelLockEffort = normalizeNativeModelLockEffort(
      filtered.chatgptNativeModelLockEffort,
    )
  }
  if ('l1Providers' in filtered) {
    filtered.l1Providers = normalizeL1Providers(filtered.l1Providers)
    filtered.providerSchemaVersion = PROVIDER_SCHEMA_VERSION
  }
  if (Object.keys(filtered).length === 0) {
    throw new Error('No recognized ChatGPTBox settings found in this file.')
  }
  return filtered
}
