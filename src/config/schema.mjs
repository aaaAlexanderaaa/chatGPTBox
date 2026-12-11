// Pure configuration metadata registry — zero re2js, zero UI/i18n, zero heavy imports.
// Single owner for built-in sites, domain membership, runtime-state vs preference
// separation, safe reset boundaries, and selective export domains.

import { BUILTIN_SITE_KEYS } from './builtin-site-keys.mjs'

export { BUILTIN_SITE_KEYS }

export const BUILTIN_SITES = Object.freeze([
  // Content sites (12)
  { key: 'github', label: 'GitHub', group: 'content' },
  { key: 'gitlab', label: 'GitLab', group: 'content' },
  { key: 'youtube', label: 'YouTube', group: 'content' },
  { key: 'reddit', label: 'Reddit', group: 'content' },
  { key: 'stackoverflow', label: 'Stack Overflow', group: 'content' },
  { key: 'arxiv', label: 'arXiv', group: 'content' },
  { key: 'bilibili', label: 'Bilibili', group: 'content' },
  { key: 'zhihu', label: 'Zhihu', group: 'content' },
  { key: 'juejin', label: 'Juejin', group: 'content' },
  { key: 'mp.weixin.qq', label: 'WeChat Articles', group: 'content' },
  { key: 'quora', label: 'Quora', group: 'content' },
  { key: 'followin', label: 'Followin', group: 'content' },
  // Primary search engines (4)
  { key: 'google', label: 'Google Search', group: 'search-primary' },
  { key: 'bing', label: 'Bing', group: 'search-primary' },
  { key: 'duckduckgo', label: 'DuckDuckGo', group: 'search-primary' },
  { key: 'kagi', label: 'Kagi', group: 'search-primary' },
  // Other search engines (9 — collapsed by default in Sites settings)
  { key: 'baidu', label: 'Baidu', group: 'search-other' },
  { key: 'brave', label: 'Brave', group: 'search-other' },
  { key: 'yahoo', label: 'Yahoo', group: 'search-other' },
  { key: 'startpage', label: 'Startpage', group: 'search-other' },
  { key: 'yandex', label: 'Yandex', group: 'search-other' },
  { key: 'naver', label: 'Naver', group: 'search-other' },
  { key: 'searx', label: 'Searx', group: 'search-other' },
  { key: 'ecosia', label: 'Ecosia', group: 'search-other' },
  { key: 'presearch', label: 'Presearch', group: 'search-other' },
])

export const RETIRED_SITE_KEYS = Object.freeze(new Set(['neeva']))

// Runtime state, credentials, and host-local grants that must NEVER be wiped by
// "Reset settings" and must NEVER be exported in portable config files.
export const RUNTIME_STATE_KEYS = Object.freeze(
  new Set([
    'providerSchemaVersion',
    'apiMode',
    'accessToken',
    'tokenSavedOn',
    'chatgptTabId',
    'chatgptAccountId',
    'chatgptArkoseReqUrl',
    'chatgptArkoseReqForm',
    'chatgptArkoseReqParams',
    'notificationJumpBackTabId',
    'apiServerEnabled',
    'apiServerBridgeToken',
    'apiServerApiToken',
    'engineExposure',
    'engineExposureVersion',
    'chatgptWebAccountModels',
    'geminiWebReady',
    'geminiWebAccountModels',
    'grokWebSignedIn',
    'grokWebAccountTier',
    'grokWebAccountModels',
    'chatgptNativePasteActivationError',
    'showLegacyProviderNotice',
    'independentPanelSidebarCollapsed',
    'userLanguage',
    'apiModes',
    'selectionTools',
    'selectionToolsDesc',
    'siteAdapters',
    'functionUsageByDomain',
  ]),
)

// Legacy v1 provider keys that should never be exported or treated as portable preferences.
export const LEGACY_CREDENTIAL_KEYS = Object.freeze(
  new Set([
    'apiKey',
    'azureApiKey',
    'azureEndpoint',
    'azureDeploymentName',
    'claudeApiKey',
    'chatglmApiKey',
    'moonshotApiKey',
    'deepSeekApiKey',
    'customApiKey',
    'customModelApiUrl',
    'customModelName',
    'ollamaEndpoint',
    'ollamaModelName',
    'ollamaApiKey',
    'openRouterApiKey',
    'aimlApiKey',
    'customOpenAiApiUrl',
    'customClaudeApiUrl',
    'customApiModes',
    'showDeprecatedModels',
  ]),
)

// Portable preference keys grouped by domain for selective export/import,
// safe reset, and @modified filtering.
export const DOMAIN_CONFIG_KEYS = Object.freeze({
  general: [
    'triggerMode',
    'preferredLanguage',
    'clickIconAction',
    'hideContextMenu',
    'selectionTriggerMode',
    'inputDraftGuardEnabled',
  ],
  appearance: [
    'themeMode',
    'accentColorLight',
    'accentStrengthLight',
    'accentColorDark',
    'accentStrengthDark',
    'codeThemeLight',
    'codeThemeDark',
    'insertAtTop',
    'alwaysFloatingSidebar',
    'alwaysPinWindow',
    'alwaysCreateNewConversationWindow',
    'lockWhenAnswer',
    'answerScrollMargin',
    'focusAfterAnswer',
    'allowEscToCloseAll',
    'selectionToolsNextToInputBox',
    'sendMessageShortcut',
    'floatingWindowWidth',
    'floatingWindowHeight',
  ],
  functions: [
    'browserAssistantEnabled',
    'browserAssistantFunctions',
    'browserFunctionOverrides',
    'browserFunctionOrder',
    'activeSelectionTools',
    'customSelectionTools',
  ],
  engines: [
    'modelName',
    'fastEngineSelection',
    'deepEngineSelection',
    'l1Providers',
    'maxResponseTokenLength',
    'maxConversationContextLength',
    'temperature',
    'cropText',
    'autoRegenAfterSwitchModel',
    'ollamaKeepAliveTime',
    'chatgptWebEnabled',
    'chatgptWebEnabledModels',
    'chatgptWebThinkingEffort',
    'disableWebModeHistory',
    'chatgptWebConversationPollTimeoutSeconds',
    'chatgptWebConversationPollIntervalSeconds',
    'customChatGptWebApiUrl',
    'customChatGptWebApiPath',
    'geminiWebEnabled',
    'geminiWebThinkingLevel',
    'grokWebEnabled',
    'grokWebEnabledModels',
    'dshModuleEnabled',
    'dshEndpoint',
  ],
  privacy: [
    'chatgptNativePasteTerms',
    'chatgptNativePasteGlossary',
    'chatgptNativePasteBuiltins',
    'chatgptNativePasteRichTextPolicy',
    'chatgptNativePasteScanLimit',
    'outboundRedactionMode',
    'localFallbackEngine',
  ],
  sites: [
    'chatgptNativeRewriteEnabled',
    'chatgptNativeModelLockSource',
    'chatgptNativeModelLockSlug',
    'chatgptNativeModelLockEffort',
    'activeSiteAdapters',
    'siteEngineOverrides',
    'mutedSites',
    'sitePreferences',
    'siteRegex',
    'useSiteRegexOnly',
    'inputQuery',
    'prependQuery',
    'appendQuery',
    'customContentExtractors',
    'pageContextMaxChars',
  ],
  gateway: [
    'apiServerPort',
    'apiServerKeepHistory',
    'apiServerRequestTimeoutSeconds',
    'apiServerThinkingTimeoutSeconds',
  ],
  data: [
    'chatgptWebHistorySyncEnabled',
    'chatgptWebHistoryAutoSyncMode',
    'chatgptWebHistorySyncRpm',
    'chatgptWebHistorySyncIntervalHours',
    'chatgptWebHistorySyncArchived',
    'chatgptWebHistorySyncOnlyWhenIdle',
    'chatgptWebHistoryHydrateLimit',
    'chatgptWebHistoryHydrateOffset',
    'chatgptWebHistoryHydrateRetryCount',
    'chatgptWebHistoryHydrateOrder',
    'chatgptWebHistoryHydrateIncludeArchived',
    'chatgptWebHistoryHydrateRefreshListFirst',
    'debugChatgptWebRequests',
    'protocolProbeEnabled',
  ],
})

// Activation flags that require explicit host opt-in / dynamic script registration
// (excluded from portable transfers, reset safely through activation services).
export const ACTIVATION_ONLY_KEYS = Object.freeze(
  new Set([
    'chatgptNativePasteEnabled',
    'redactionEnabledSites',
    'chatgptNativeModelLockEnabled',
  ]),
)

export const CONFIG_DOMAINS = Object.freeze(Object.keys(DOMAIN_CONFIG_KEYS))

export function getKeysForDomains(domains = 'all') {
  const list =
    domains === 'all' || !Array.isArray(domains) || domains.length === 0
      ? CONFIG_DOMAINS
      : domains.filter((domain) => Object.hasOwn(DOMAIN_CONFIG_KEYS, domain))
  const result = new Set()
  for (const domain of list) {
    for (const key of DOMAIN_CONFIG_KEYS[domain]) result.add(key)
  }
  return result
}

/**
 * Build a safe reset patch containing only user preference keys.
 * Preserves login sessions, account caches, gateway tokens, and external grants.
 */
export function getResettableDefaults(defaultConfig, domains = 'all') {
  const allowed = getKeysForDomains(domains)
  const patch = {}
  for (const key of allowed) {
    if (RUNTIME_STATE_KEYS.has(key)) continue
    if (Object.hasOwn(defaultConfig, key)) {
      patch[key] = defaultConfig[key]
    }
  }
  if (domains === 'all' || (Array.isArray(domains) && domains.includes('sites'))) {
    patch.chatgptNativeModelLockEnabled = false
  }
  return patch
}

export function isConfigKeyModified(key, value, defaultValue) {
  if (value === undefined) return false
  if (value === defaultValue) return false
  if (typeof value !== 'object' || value === null || typeof defaultValue !== 'object' || defaultValue === null) {
    return value !== defaultValue
  }
  try {
    return JSON.stringify(value) !== JSON.stringify(defaultValue)
  } catch {
    return true
  }
}
