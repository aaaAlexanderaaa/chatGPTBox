import { defaultConfig, EXCLUDED_TRANSFER_KEYS } from './storage.mjs'
import { getKeysForDomains } from './schema.mjs'
import { clampNumericConfig } from './numeric-config.mjs'
import { PROVIDER_SCHEMA_VERSION, normalizeL1Providers } from './engine-selection.mjs'
import {
  normalizeDomainList,
  normalizeNativeModelLockEffort,
  normalizeNativeModelLockSlug,
  normalizeNativeModelLockSource,
  normalizeNativePasteBuiltins,
  normalizeNativePasteRichTextPolicy,
  normalizeNativePasteScanLimit,
  normalizeOutboundRedactionMode,
  normalizeSitePreferences,
} from './native-chatgpt.mjs'
import { validatePasteRules, validatePasteGlossary } from '../redaction/rules.mjs'
import { sanitizeOptionalHttpUrl } from '../browser-assistant/personal-exits.mjs'

// Lives outside storage.mjs so importing user config keeps re2js out of
// shared.js, background.js, and headless site proxy bundles.

/**
 * Build a portable configuration export object.
 * Strips runtime state, host-local credentials, and (by default) API keys and webhook URLs.
 */
export function exportConfigPayload(config = {}, { domains = 'all', includeSecrets = false } = {}) {
  const domainKeys = getKeysForDomains(domains || 'all')
  const exportable = {}
  for (const [key, value] of Object.entries(config)) {
    if (EXCLUDED_TRANSFER_KEYS.has(key)) continue
    if (!domainKeys.has(key)) continue
    if (key === 'l1Providers' && Array.isArray(value)) {
      exportable.l1Providers = includeSecrets
        ? value
        : value.map((provider) =>
            provider && typeof provider === 'object' ? { ...provider, apiKey: '' } : provider,
          )
      continue
    }
    if (!includeSecrets && (key === 'outboundWebhookUrl' || key === 'sourceInboxWebhookUrl')) {
      exportable[key] = ''
      continue
    }
    exportable[key] = value
  }
  return exportable
}

/**
 * Validate and sanitize an imported config object.
 * When `existingConfig` is supplied, stripped/empty `apiKey` fields on matching
 * `l1Providers` preserve the user's already-configured local key instead of wiping it.
 */
export function sanitizeImportedConfig(imported, existingConfig = null) {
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
  if ('chatgptNativePasteGlossary' in filtered) {
    filtered.chatgptNativePasteGlossary = validatePasteGlossary(filtered.chatgptNativePasteGlossary)
  }
  if ('chatgptNativePasteBuiltins' in filtered) {
    filtered.chatgptNativePasteBuiltins = normalizeNativePasteBuiltins(
      filtered.chatgptNativePasteBuiltins,
    )
  }
  if ('chatgptNativePasteRichTextPolicy' in filtered) {
    filtered.chatgptNativePasteRichTextPolicy = normalizeNativePasteRichTextPolicy(
      filtered.chatgptNativePasteRichTextPolicy,
    )
  }
  if ('chatgptNativePasteScanLimit' in filtered) {
    filtered.chatgptNativePasteScanLimit = normalizeNativePasteScanLimit(
      filtered.chatgptNativePasteScanLimit,
    )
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
  if ('sendMessageShortcut' in filtered) {
    filtered.sendMessageShortcut =
      filtered.sendMessageShortcut === 'mod+enter' ? 'mod+enter' : 'enter'
  }
  if ('selectionTriggerMode' in filtered) {
    filtered.selectionTriggerMode = ['minimal', 'modifier', 'off'].includes(
      filtered.selectionTriggerMode,
    )
      ? filtered.selectionTriggerMode
      : 'minimal'
  }
  if ('fastEngineSelection' in filtered) {
    filtered.fastEngineSelection =
      typeof filtered.fastEngineSelection === 'string' ? filtered.fastEngineSelection.trim() : ''
  }
  if ('deepEngineSelection' in filtered) {
    filtered.deepEngineSelection =
      typeof filtered.deepEngineSelection === 'string' ? filtered.deepEngineSelection.trim() : ''
  }
  if ('mutedSites' in filtered) {
    filtered.mutedSites = normalizeDomainList(filtered.mutedSites)
  }
  if ('outboundRedactionMode' in filtered) {
    filtered.outboundRedactionMode = normalizeOutboundRedactionMode(filtered.outboundRedactionMode)
  }
  if ('localFallbackEngine' in filtered) {
    filtered.localFallbackEngine =
      typeof filtered.localFallbackEngine === 'string' ? filtered.localFallbackEngine.trim() : ''
  }
  if ('sitePreferences' in filtered) {
    filtered.sitePreferences = normalizeSitePreferences(filtered.sitePreferences)
  }
  if ('inputDraftGuardEnabled' in filtered) {
    filtered.inputDraftGuardEnabled = filtered.inputDraftGuardEnabled === true
  }
  if ('geminiWebThinkingLevel' in filtered) {
    filtered.geminiWebThinkingLevel = ['', 'low', 'medium', 'high'].includes(
      filtered.geminiWebThinkingLevel,
    )
      ? filtered.geminiWebThinkingLevel
      : ''
  }
  if ('geminiWebHistorySyncEnabled' in filtered) {
    filtered.geminiWebHistorySyncEnabled = filtered.geminiWebHistorySyncEnabled === true
  }
  if ('geminiWebHistoryAutoSyncMode' in filtered) {
    filtered.geminiWebHistoryAutoSyncMode = ['off', 'adaptive', 'fixed'].includes(
      filtered.geminiWebHistoryAutoSyncMode,
    )
      ? filtered.geminiWebHistoryAutoSyncMode
      : 'off'
  }
  if ('geminiWebHistorySyncOnlyWhenIdle' in filtered) {
    filtered.geminiWebHistorySyncOnlyWhenIdle = filtered.geminiWebHistorySyncOnlyWhenIdle !== false
  }
  if ('geminiWebHistoryHydrateOrder' in filtered) {
    filtered.geminiWebHistoryHydrateOrder = ['updated', 'oldest'].includes(
      filtered.geminiWebHistoryHydrateOrder,
    )
      ? filtered.geminiWebHistoryHydrateOrder
      : 'updated'
  }
  if ('geminiWebHistoryHydrateRefreshListFirst' in filtered) {
    filtered.geminiWebHistoryHydrateRefreshListFirst =
      filtered.geminiWebHistoryHydrateRefreshListFirst === true
  }
  if ('grokWebEnabled' in filtered) {
    filtered.grokWebEnabled = filtered.grokWebEnabled === true
  }
  if ('grokWebEnabledModels' in filtered) {
    filtered.grokWebEnabledModels = Array.isArray(filtered.grokWebEnabledModels)
      ? filtered.grokWebEnabledModels.filter((slug) => typeof slug === 'string' && slug.trim())
      : []
  }
  if ('themeMode' in filtered && !['auto', 'light', 'dark'].includes(filtered.themeMode)) {
    filtered.themeMode = defaultConfig.themeMode
  }
  if ('outboundWebhookUrl' in filtered) {
    const raw = filtered.outboundWebhookUrl
    const sanitized = sanitizeOptionalHttpUrl(raw)
    const existing = sanitizeOptionalHttpUrl(existingConfig?.outboundWebhookUrl)
    filtered.outboundWebhookUrl =
      !sanitized && typeof raw === 'string' && raw.trim() === '' && existing ? existing : sanitized
  }
  if ('sourceInboxWebhookUrl' in filtered) {
    const raw = filtered.sourceInboxWebhookUrl
    const sanitized = sanitizeOptionalHttpUrl(raw)
    const existing = sanitizeOptionalHttpUrl(existingConfig?.sourceInboxWebhookUrl)
    filtered.sourceInboxWebhookUrl =
      !sanitized && typeof raw === 'string' && raw.trim() === '' && existing ? existing : sanitized
  }
  if ('l1Providers' in filtered) {
    const normalized = normalizeL1Providers(filtered.l1Providers)
    const existingKeys = new Map(
      (Array.isArray(existingConfig?.l1Providers) ? existingConfig.l1Providers : [])
        .filter((p) => p?.id && p?.apiKey)
        .map((p) => [p.id, p.apiKey]),
    )
    filtered.l1Providers = normalized.map((provider) =>
      !provider.apiKey && existingKeys.has(provider.id)
        ? { ...provider, apiKey: existingKeys.get(provider.id) }
        : provider,
    )
    filtered.providerSchemaVersion = PROVIDER_SCHEMA_VERSION
  }

  // Clamp any numeric preference fields present in the import payload.
  const numericDefaults = {}
  for (const key of Object.keys(filtered)) {
    if (typeof defaultConfig[key] === 'number') numericDefaults[key] = defaultConfig[key]
  }
  if (Object.keys(numericDefaults).length > 0) {
    const { clampedValues } = clampNumericConfig(filtered, numericDefaults)
    Object.assign(filtered, clampedValues)
  }

  if (Object.keys(filtered).length === 0) {
    throw new Error('No recognized ChatGPTBox settings found in this file.')
  }
  return filtered
}
