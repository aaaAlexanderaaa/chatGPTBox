import Browser from 'webextension-polyfill'
import { isChatgptAccessTokenExpired } from '../utils/chatgpt-auth-token.mjs'
import { defaultExtractor } from './extractors.mjs'
import { clampNumericConfig } from './numeric-config.mjs'
import {
  CHATGPT_WEB_DEFAULT_MODEL_KEY,
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
  DEFAULT_ANSWER_SCROLL_MARGIN,
  DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  DEFAULT_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM,
  DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_ORDER,
  DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  DEFAULT_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  DEFAULT_GEMINI_WEB_HISTORY_SYNC_RPM,
  DEFAULT_MAX_CONVERSATION_CONTEXT_LENGTH,
  DEFAULT_MAX_RESPONSE_TOKEN_LENGTH,
  DEFAULT_PAGE_CONTEXT_MAX_CHARS,
} from './limits.mjs'
import {
  ACTIVATION_ONLY_KEYS,
  LEGACY_CREDENTIAL_KEYS,
  RUNTIME_STATE_KEYS,
} from './schema.mjs'
import { isChatgptWebThinkingEffort } from '../services/clients/chatgpt-web/thinking.mjs'
import { migrateArrayField, normalizeStoredModelSelection } from './migrations.mjs'
import {
  PROVIDER_SCHEMA_VERSION,
  coerceStoredEngineSelection,
  createDefaultL1Providers,
  getSelectionString,
  normalizeL1Providers,
  sanitizeSiteEngineOverrides,
  siteEngineOverridesDiffer,
} from './engine-selection.mjs'

import { normalizeLanguageKey, preferredLanguageKey } from './language-preference.mjs'
import {
  NATIVE_CHATGPT_DEFAULTS,
  nativeChatgptConfig,
  normalizeDomainList,
  normalizeSitePreferences,
} from './native-chatgpt.mjs'
import { engineConfigDefaults } from '../engines/catalog.mjs'

export function getNavigatorLanguage() {
  const l =
    typeof navigator === 'object' && typeof navigator.language === 'string'
      ? navigator.language.toLowerCase()
      : 'en'
  return normalizeLanguageKey(l)
}

/**
 * @typedef {typeof defaultConfig} UserConfig
 */
export const defaultConfig = {
  ...NATIVE_CHATGPT_DEFAULTS,
  ...engineConfigDefaults(),
  engineExposureVersion: 0,
  engineExposure: {},
  chatgptNativePasteActivationError: '',
  browserAssistantEnabled: true,
  browserAssistantFunctions: [],
  browserFunctionOverrides: {},
  browserFunctionOrder: [],
  // general

  /** @type {keyof TriggerMode}*/
  triggerMode: 'manually',
  /** @type {keyof ThemeMode}*/
  themeMode: 'auto',
  /**
   * Accent (bubble / highlight) color settings.
   * Stored separately for light/dark so users can tune both.
   */
  accentColorLight: 'blue',
  accentStrengthLight: 'normal',
  accentColorDark: 'blue',
  accentStrengthDark: 'normal',
  /**
   * Code block syntax highlight theme (light/dark).
   * These map to the themes defined in frontend_redesign.
   */
  codeThemeLight: 'github-light',
  codeThemeDark: 'github-dark',
  /** @type {string} */
  modelName: CHATGPT_WEB_DEFAULT_MODEL_KEY,
  fastEngineSelection: '',
  deepEngineSelection: '',
  apiMode: null,

  preferredLanguage: getNavigatorLanguage(),
  clickIconAction: 'popup',
  selectionTriggerMode: 'minimal',
  mutedSites: [],
  sitePreferences: {},
  inputDraftGuardEnabled: false,
  functionUsageByDomain: {},
  allowEscToCloseAll: false,
  lockWhenAnswer: true,
  answerScrollMargin: DEFAULT_ANSWER_SCROLL_MARGIN,
  autoRegenAfterSwitchModel: false,
  focusAfterAnswer: true,
  sendMessageShortcut: 'enter',
  pageContextMaxChars: DEFAULT_PAGE_CONTEXT_MAX_CHARS,

  azureApiKey: '',
  azureEndpoint: '',
  azureDeploymentName: '',

  claudeApiKey: '',
  customModelName: 'gpt-4.1',

  ollamaEndpoint: 'http://127.0.0.1:11434',
  ollamaApiKey: '',
  ollamaKeepAliveTime: '5m',

  // advanced

  maxResponseTokenLength: DEFAULT_MAX_RESPONSE_TOKEN_LENGTH,
  maxConversationContextLength: DEFAULT_MAX_CONVERSATION_CONTEXT_LENGTH,
  temperature: 1,
  apiServerEnabled: false,
  apiServerPort: 18080,
  // Shared secret printed by scripts/api-server.mjs on startup; without it the
  // gateway refuses the bridge connection.
  apiServerBridgeToken: '',
  // Separate credential for HTTP endpoints used by the bridge page itself.
  apiServerApiToken: '',
  apiServerKeepHistory: false,
  apiServerRequestTimeoutSeconds: DEFAULT_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  apiServerThinkingTimeoutSeconds: DEFAULT_API_SERVER_THINKING_TIMEOUT_SECONDS,
  customChatGptWebApiUrl: 'https://chatgpt.com',
  customChatGptWebApiPath: '/backend-api/f/conversation',
  chatgptWebThinkingEffort: CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
  chatgptWebConversationPollTimeoutSeconds: DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  chatgptWebConversationPollIntervalSeconds: DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  chatgptWebHistorySyncEnabled: false,
  chatgptWebHistoryAutoSyncMode: 'off',
  chatgptWebHistorySyncRpm: DEFAULT_CHATGPT_WEB_HISTORY_SYNC_RPM,
  chatgptWebHistorySyncIntervalHours: DEFAULT_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  chatgptWebHistorySyncArchived: false,
  chatgptWebHistorySyncOnlyWhenIdle: true,
  chatgptWebHistoryHydrateLimit: DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  chatgptWebHistoryHydrateOffset: DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  chatgptWebHistoryHydrateRetryCount: DEFAULT_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  chatgptWebHistoryHydrateOrder: 'updated',
  chatgptWebHistoryHydrateIncludeArchived: false,
  chatgptWebHistoryHydrateRefreshListFirst: false,
  geminiWebHistorySyncEnabled: false,
  geminiWebHistoryAutoSyncMode: 'off',
  geminiWebHistorySyncRpm: DEFAULT_GEMINI_WEB_HISTORY_SYNC_RPM,
  geminiWebHistorySyncIntervalHours: DEFAULT_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  geminiWebHistorySyncOnlyWhenIdle: true,
  geminiWebHistoryHydrateLimit: DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  geminiWebHistoryHydrateRetryCount: DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  geminiWebHistoryHydrateOrder: DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_ORDER,
  geminiWebHistoryHydrateRefreshListFirst: false,
  customOpenAiApiUrl: 'https://api.openai.com',
  customClaudeApiUrl: 'https://api.anthropic.com',
  disableWebModeHistory: true,
  debugChatgptWebRequests: false,
  protocolProbeEnabled: true,
  outboundWebhookUrl: '',
  sourceInboxWebhookUrl: '',
  hideContextMenu: false,
  cropText: true,
  siteRegex: 'match nothing',
  useSiteRegexOnly: false,
  providerSchemaVersion: PROVIDER_SCHEMA_VERSION,
  l1Providers: createDefaultL1Providers(),
  geminiWebReady: false,
  geminiWebAccountModels: [],
  geminiWebThinkingLevel: '',
  chatgptWebEnabledModels: [CHATGPT_WEB_DEFAULT_MODEL_SLUG],
  grokWebEnabledModels: [],
  showLegacyProviderNotice: false,
  // Account-available ChatGPT Web slugs (D-15): written by the background
  // whenever the model catalog refreshes; empty = unknown, pickers filter
  // nothing.
  chatgptWebAccountModels: [],
  grokWebSignedIn: false,
  grokWebAccountTier: '',
  grokWebAccountModels: [],
  // Per-site engine assignment (D-14): site key -> { modelName, apiMode }.
  // An absent/empty entry means "follow the global default engine".
  siteEngineOverrides: {},

  // others

  independentPanelSidebarCollapsed: false,
  customApiModes: [
    {
      groupName: '',
      itemName: '',
      isCustom: false,
      displayName: '',
      customName: '',
      customUrl: '',
      apiKey: '',
      active: false,
    },
  ],
  activeSelectionTools: ['translate', 'translateToEn', 'summary', 'polish', 'code', 'ask'],
  customSelectionTools: [
    {
      name: '',
      iconKey: 'explain',
      prompt: 'sample prompt: {{selection}}',
      active: false,
      usePageContext: false,
    },
  ],
  customContentExtractors: [{ ...defaultExtractor }],
  accessToken: '',
  tokenSavedOn: 0,
  notificationJumpBackTabId: 0,
  chatgptTabId: 0,
  chatgptArkoseReqUrl: '',
  chatgptArkoseReqForm: '',
  // Observed from chatgpt.com requests for Team/Enterprise account scoping.
  chatgptAccountId: '',

  // unchangeable

  userLanguage: getNavigatorLanguage(),
  chatgptArkoseReqParams: 'cgb=vhwi',
  selectionTools: [
    'explain',
    'translate',
    'translateToEn',
    'summary',
    'polish',
    'sentiment',
    'divide',
    'code',
    'ask',
  ],
}

function sanitizeStoredHttpUrl(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname
      ? parsed.toString()
      : ''
  } catch {
    return ''
  }
}

function applyDefaults(target, source) {
  const result = { ...target }
  for (const [key, value] of Object.entries(source)) {
    if (result[key] === undefined) result[key] = value
  }
  return result
}

const CONFIG_STORAGE_KEYS = [...Object.keys(defaultConfig), 'customScriptMigrationDone']
const CONFIG_STORAGE_KEY_SET = new Set(CONFIG_STORAGE_KEYS)

let cachedUserConfig = null
let cachedConfigGetter = null
let inflightUserConfig = null
let configCacheEpoch = 0
let boundOnChangedTarget = null

export function invalidateUserConfigCache() {
  configCacheEpoch += 1
  cachedUserConfig = null
  inflightUserConfig = null
}

function cloneUserConfig(config) {
  if (typeof structuredClone === 'function') return structuredClone(config)
  return JSON.parse(JSON.stringify(config))
}

function bindConfigCacheInvalidation() {
  const onChanged = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
  if (typeof onChanged?.addListener !== 'function') return false
  if (boundOnChangedTarget === onChanged) return true
  try {
    onChanged.addListener((changes, area) => {
      if (area && area !== 'local') return
      if (!changes || typeof changes !== 'object') {
        invalidateUserConfigCache()
        return
      }
      if (Object.keys(changes).some((key) => CONFIG_STORAGE_KEY_SET.has(key))) {
        invalidateUserConfigCache()
      }
    })
    boundOnChangedTarget = onChanged
    return true
  } catch {
    return false
  }
}

/**
 * get user config from local storage
 * @returns {Promise<UserConfig>}
 */
export async function getUserConfig() {
  const getter = Browser.storage?.local?.get
  if (cachedConfigGetter !== getter) {
    cachedConfigGetter = getter
    invalidateUserConfigCache()
  }
  const canCache = bindConfigCacheInvalidation()
  if (canCache && cachedUserConfig) {
    return cloneUserConfig(cachedUserConfig)
  }
  if (inflightUserConfig) {
    const resolved = await inflightUserConfig
    return cloneUserConfig(resolved)
  }

  const startEpoch = configCacheEpoch
  const loadPromise = (async () => {
    const raw = await Browser.storage.local.get(CONFIG_STORAGE_KEYS)
    const options = raw && typeof raw === 'object' ? { ...raw } : {}
    const customScriptMigrationDone = Boolean(options.customScriptMigrationDone)
    delete options.customScriptMigrationDone
    if (options.customChatGptWebApiUrl === 'https://chat.openai.com')
      options.customChatGptWebApiUrl = 'https://chatgpt.com'
    const storedProviderSchemaVersion = options.providerSchemaVersion
    const config = applyDefaults(options, defaultConfig)
    Object.assign(config, nativeChatgptConfig(config))
    const migrationPatch = {}

    // Provider schema v2 is a cut, not a vendor-config migration. Old
    // enabledProviders / customApiModes / per-vendor API keys stay in storage
    // for Advanced export but are not read into l1Providers. Do not rewrite
    // modelName here: leftover vendor keys are coerced later, and a stored
    // ChatGPT Web / still-valid engine must survive the upgrade.
    if (storedProviderSchemaVersion !== PROVIDER_SCHEMA_VERSION) {
      const hadExistingConfig = Object.keys(options).length > 0
      config.providerSchemaVersion = PROVIDER_SCHEMA_VERSION
      config.l1Providers = createDefaultL1Providers()
      config.chatgptWebEnabled = true
      config.grokWebEnabled = false
      config.chatgptWebEnabledModels = [CHATGPT_WEB_DEFAULT_MODEL_SLUG]
      config.grokWebEnabledModels = []
      config.apiMode = null
      config.siteEngineOverrides = sanitizeSiteEngineOverrides(config.siteEngineOverrides, config)
      Object.assign(migrationPatch, {
        providerSchemaVersion: PROVIDER_SCHEMA_VERSION,
        l1Providers: config.l1Providers,
        chatgptWebEnabled: true,
        grokWebEnabled: false,
        chatgptWebEnabledModels: config.chatgptWebEnabledModels,
        grokWebEnabledModels: [],
        apiMode: null,
        siteEngineOverrides: config.siteEngineOverrides,
      })
      if (hadExistingConfig) {
        config.showLegacyProviderNotice = true
        migrationPatch.showLegacyProviderNotice = true
      }
    } else {
      config.l1Providers = normalizeL1Providers(config.l1Providers)
    }
    const sanitizedSiteOverrides = sanitizeSiteEngineOverrides(config.siteEngineOverrides, config)
    if (siteEngineOverridesDiffer(config.siteEngineOverrides, sanitizedSiteOverrides)) {
      config.siteEngineOverrides = sanitizedSiteOverrides
      migrationPatch.siteEngineOverrides = sanitizedSiteOverrides
    } else {
      config.siteEngineOverrides = sanitizedSiteOverrides
    }
    config.chatgptWebEnabled = config.chatgptWebEnabled !== false
    config.grokWebEnabled = config.grokWebEnabled === true
    if (!Array.isArray(config.chatgptWebEnabledModels)) {
      config.chatgptWebEnabledModels = [CHATGPT_WEB_DEFAULT_MODEL_SLUG]
    }
    if (!Array.isArray(config.grokWebEnabledModels)) {
      config.grokWebEnabledModels = []
    }

    // Guard against invalid numeric values (e.g. NaN) persisted by user input/imports.
    // Table-driven: each numeric field is declared once in numeric-config.mjs;
    // the clamp, change-detection, and write-back are all derived from that one
    // table. Adding a numeric field means adding one row — no 3-place edit.
    const { clampedValues: numericFix, needsFix } = clampNumericConfig(config, defaultConfig)
    if (needsFix) {
      Object.assign(config, numericFix)
      Object.assign(migrationPatch, numericFix)
    }

    // Only treat an explicit boolean `true` as enabled.
    config.debugChatgptWebRequests = config.debugChatgptWebRequests === true
    config.protocolProbeEnabled = config.protocolProbeEnabled !== false
    config.outboundWebhookUrl = sanitizeStoredHttpUrl(config.outboundWebhookUrl)
    config.sourceInboxWebhookUrl = sanitizeStoredHttpUrl(config.sourceInboxWebhookUrl)
    config.apiServerEnabled = config.apiServerEnabled === true
    config.apiServerKeepHistory = config.apiServerKeepHistory === true
    if (!['enter', 'mod+enter'].includes(config.sendMessageShortcut)) {
      config.sendMessageShortcut = 'enter'
      migrationPatch.sendMessageShortcut = 'enter'
    }
    if (!['minimal', 'modifier', 'off'].includes(config.selectionTriggerMode)) {
      config.selectionTriggerMode = 'minimal'
      migrationPatch.selectionTriggerMode = 'minimal'
    }
    config.fastEngineSelection =
      typeof config.fastEngineSelection === 'string' ? config.fastEngineSelection.trim() : ''
    config.deepEngineSelection =
      typeof config.deepEngineSelection === 'string' ? config.deepEngineSelection.trim() : ''
    config.mutedSites = normalizeDomainList(config.mutedSites)
    config.sitePreferences = normalizeSitePreferences(config.sitePreferences)
    config.inputDraftGuardEnabled = config.inputDraftGuardEnabled === true
    if (
      !config.functionUsageByDomain ||
      typeof config.functionUsageByDomain !== 'object' ||
      Array.isArray(config.functionUsageByDomain)
    ) {
      config.functionUsageByDomain = {}
    }
    if (!['', 'low', 'medium', 'high'].includes(config.geminiWebThinkingLevel)) {
      config.geminiWebThinkingLevel = ''
      migrationPatch.geminiWebThinkingLevel = ''
    }
    if (!Array.isArray(config.browserFunctionOrder)) {
      config.browserFunctionOrder = []
    }
    config.chatgptWebHistorySyncEnabled = config.chatgptWebHistorySyncEnabled === true
    config.chatgptWebHistorySyncArchived = config.chatgptWebHistorySyncArchived === true
    config.chatgptWebHistorySyncOnlyWhenIdle = config.chatgptWebHistorySyncOnlyWhenIdle !== false
    config.chatgptWebHistoryHydrateIncludeArchived =
      config.chatgptWebHistoryHydrateIncludeArchived === true
    config.chatgptWebHistoryHydrateRefreshListFirst =
      config.chatgptWebHistoryHydrateRefreshListFirst === true
    if (
      !['updated', 'updated_asc', 'created', 'created_asc'].includes(
        config.chatgptWebHistoryHydrateOrder,
      )
    ) {
      config.chatgptWebHistoryHydrateOrder = 'updated'
      migrationPatch.chatgptWebHistoryHydrateOrder = 'updated'
    }
    if (!['off', 'adaptive', 'fixed'].includes(config.chatgptWebHistoryAutoSyncMode)) {
      config.chatgptWebHistoryAutoSyncMode = 'off'
      migrationPatch.chatgptWebHistoryAutoSyncMode = 'off'
    }
    config.geminiWebHistorySyncEnabled = config.geminiWebHistorySyncEnabled === true
    config.geminiWebHistorySyncOnlyWhenIdle = config.geminiWebHistorySyncOnlyWhenIdle !== false
    config.geminiWebHistoryHydrateRefreshListFirst =
      config.geminiWebHistoryHydrateRefreshListFirst === true
    if (!['updated', 'oldest'].includes(config.geminiWebHistoryHydrateOrder)) {
      config.geminiWebHistoryHydrateOrder = DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_ORDER
      migrationPatch.geminiWebHistoryHydrateOrder = DEFAULT_GEMINI_WEB_HISTORY_HYDRATE_ORDER
    }
    if (!['off', 'adaptive', 'fixed'].includes(config.geminiWebHistoryAutoSyncMode)) {
      config.geminiWebHistoryAutoSyncMode = 'off'
      migrationPatch.geminiWebHistoryAutoSyncMode = 'off'
    }

    const normalizedChatgptWebThinkingEffort = isChatgptWebThinkingEffort(
      config.chatgptWebThinkingEffort,
    )
      ? config.chatgptWebThinkingEffort
      : CHATGPT_WEB_DEFAULT_THINKING_EFFORT
    if (normalizedChatgptWebThinkingEffort !== config.chatgptWebThinkingEffort) {
      config.chatgptWebThinkingEffort = normalizedChatgptWebThinkingEffort
      migrationPatch.chatgptWebThinkingEffort = config.chatgptWebThinkingEffort
    }

    if (storedProviderSchemaVersion !== PROVIDER_SCHEMA_VERSION) {
      let apiModeNeedsFix = false
      if (config.apiMode && typeof config.apiMode === 'object') {
        if (typeof config.apiMode.displayName !== 'string') {
          config.apiMode.displayName = ''
          apiModeNeedsFix = true
        }
      }

      if (Array.isArray(config.customApiModes)) {
        await migrateArrayField(
          config,
          'customApiModes',
          (apiMode) => {
            if (!apiMode || typeof apiMode !== 'object') return apiMode
            if (typeof apiMode.displayName === 'string') return apiMode
            return { ...apiMode, displayName: '' }
          },
          migrationPatch,
        )
      }

      if (apiModeNeedsFix) {
        migrationPatch.apiMode = config.apiMode
      }
    }

    // Strip the removed 'custom script' extractor field and coerce its method to 'auto'.
    // The dynamic-script extraction path was unsafe and has been removed.
    // Gated behind a one-shot flag so we don't re-walk the array on every load.
    if (!customScriptMigrationDone) {
      await migrateArrayField(
        config,
        'customContentExtractors',
        (ex) => {
          if (!ex || typeof ex !== 'object') return ex
          const hasCustomScript = 'customScript' in ex
          const hasCustomMethod = ex.method === 'custom'
          if (!hasCustomScript && !hasCustomMethod) return ex
          // eslint-disable-next-line no-unused-vars
          const { customScript, ...rest } = ex
          return hasCustomMethod ? { ...rest, method: 'auto' } : rest
        },
        migrationPatch,
      )
      migrationPatch.customScriptMigrationDone = true
    }

    const normalizedModelName = normalizeStoredModelSelection(config.modelName)
    if (normalizedModelName !== config.modelName) {
      config.modelName = normalizedModelName
      migrationPatch.modelName = config.modelName
    }

    if (storedProviderSchemaVersion !== PROVIDER_SCHEMA_VERSION) {
      if (config.apiMode && typeof config.apiMode === 'object') {
        const nextItemName = normalizeStoredModelSelection(config.apiMode.itemName)
        if (nextItemName !== config.apiMode.itemName) {
          config.apiMode = {
            ...config.apiMode,
            itemName: nextItemName,
            isCustom: false,
          }
          migrationPatch.apiMode = config.apiMode
        }
      }

      if (Array.isArray(config.customApiModes)) {
        let migratedCustomModesChanged = false
        const migratedCustomApiModes = config.customApiModes.map((apiMode) => {
          if (!apiMode || typeof apiMode !== 'object') return apiMode
          if (apiMode.groupName !== 'chatgptWebModelKeys') return apiMode
          const nextItemName = normalizeStoredModelSelection(apiMode.itemName)
          if (nextItemName === apiMode.itemName) return apiMode
          migratedCustomModesChanged = true
          return {
            ...apiMode,
            itemName: nextItemName,
            isCustom: false,
          }
        })
        if (migratedCustomModesChanged) {
          config.customApiModes = migratedCustomApiModes
          migrationPatch.customApiModes = config.customApiModes
        }
      }
    }

    const coercedSelection = coerceStoredEngineSelection(getSelectionString(config), config)
    if (config.modelName !== coercedSelection || config.apiMode != null) {
      config.modelName = coercedSelection
      config.apiMode = null
      migrationPatch.modelName = coercedSelection
      migrationPatch.apiMode = null
    }

    if (Object.keys(migrationPatch).length > 0) {
      await Browser.storage.local.set(migrationPatch)
    }

    return config
  })()

  inflightUserConfig = loadPromise
  try {
    const config = await loadPromise
    const snapshot = cloneUserConfig(config)
    if (canCache && cachedConfigGetter === getter && configCacheEpoch === startEpoch) {
      cachedUserConfig = snapshot
    }
    return cloneUserConfig(snapshot)
  } finally {
    if (inflightUserConfig === loadPromise) inflightUserConfig = null
  }
}

/**
 * set user config to local storage
 * @param {Partial<UserConfig>} value
 */
export async function setUserConfig(value) {
  invalidateUserConfigCache()
  try {
    await Browser.storage.local.set(value)
  } finally {
    invalidateUserConfigCache()
  }
}

export async function getPreferredLanguageKey() {
  const config = await getUserConfig()
  return preferredLanguageKey(config, getNavigatorLanguage())
}

export async function setAccessToken(accessToken) {
  await setUserConfig({ accessToken, tokenSavedOn: Date.now() })
}

const TOKEN_DURATION = 30 * 24 * 3600 * 1000

export const EXCLUDED_TRANSFER_KEYS = new Set([
  ...RUNTIME_STATE_KEYS,
  ...ACTIVATION_ONLY_KEYS,
  ...LEGACY_CREDENTIAL_KEYS,
])

export async function clearOldAccessToken() {
  const config = await getUserConfig()
  const duration = Date.now() - config.tokenSavedOn
  if (
    duration > TOKEN_DURATION ||
    (config.accessToken && isChatgptAccessTokenExpired(config.accessToken))
  ) {
    await setAccessToken('')
  }
}
