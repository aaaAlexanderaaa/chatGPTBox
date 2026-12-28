import {
  Cpu,
  Database,
  Globe,
  Palette,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react'
import { defaultConfig } from '../config/storage.mjs'
import { isConfigKeyModified } from '../config/schema.mjs'

export const ENGINE_PAGES = [
  {
    id: 'chatgptweb',
    label: 'ChatGPT Web',
    description: 'Account session, models, thinking effort, and polling',
    configKey: 'chatgptWebEnabled',
    enabled: (config) => config.chatgptWebEnabled !== false,
    enableHint: 'ChatGPT Web is currently off.',
  },
  {
    id: 'geminiweb',
    label: 'Gemini Web',
    description: 'Signed-in Gemini models, thinking depth, and tab slots',
    configKey: 'geminiWebEnabled',
    enabled: (config) => config.geminiWebEnabled === true,
    enableHint: 'Gemini Web is currently off.',
  },
  {
    id: 'grokweb',
    label: 'Grok Web',
    description: 'Signed-in grok.com account probe and enabled models',
    configKey: 'grokWebEnabled',
    enabled: (config) => config.grokWebEnabled === true,
    enableHint: 'Grok Web is currently off.',
  },
]

export const SETTINGS_NAV_GROUPS = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      {
        id: 'general',
        label: 'General & Shortcuts',
        icon: SlidersHorizontal,
        description: 'Language, toolbar action, selection trigger, context menu, and browser shortcuts',
      },
      {
        id: 'appearance',
        label: 'Appearance & Interaction',
        icon: Palette,
        description: 'Theme, send shortcut, accent colors, and reading comfort',
      },
      {
        id: 'functions',
        label: 'Functions',
        icon: Wrench,
        description: 'Reusable page, selection, input, and rewrite functions',
      },
    ],
  },
  {
    id: 'engines-group',
    label: 'Engines',
    items: [
      {
        id: 'engines',
        label: 'Engines & API',
        icon: Cpu,
        description: 'Default engine, custom API providers, web engines, and generation parameters',
        children: ENGINE_PAGES,
      },
    ],
  },
  {
    id: 'sites-privacy',
    label: 'Sites & Privacy',
    items: [
      {
        id: 'privacy',
        label: 'Privacy & Redaction',
        icon: ShieldCheck,
        description: 'Local paste redaction packs, glossary, bulk YAML rules, and live test sandbox',
      },
      {
        id: 'sites',
        label: 'Sites & Enhancements',
        icon: Globe,
        description: 'ChatGPT site enhancements, muted sites, per-site engine overrides, and extraction',
      },
    ],
  },
  {
    id: 'gateway-data',
    label: 'Gateway & Data',
    items: [
      {
        id: 'gateway',
        label: 'Local API & MCP',
        icon: Plug,
        description: 'Local HTTP/MCP bridge connection, tokens, external engine access, and timeouts',
      },
      {
        id: 'data',
        label: 'Data, History & Diagnostics',
        icon: Database,
        description:
          'Config backup, local chat export, ChatGPT & Gemini history sync, debug logs, and reset',
      },
    ],
  },
]

export const SETTINGS_SECTIONS = SETTINGS_NAV_GROUPS.flatMap((group) => group.items)

export const ALL_PAGE_MAP = new Map([
  ...SETTINGS_SECTIONS.map((item) => [item.id, item]),
  ...ENGINE_PAGES.map((item) => [item.id, { ...item, icon: Cpu, isEngineSubpage: true }]),
])

export function parseRouteFromLocation(searchStr = '', hashStr = '') {
  const params = new URLSearchParams(searchStr)
  const rawTab = params.get('tab') || ''
  const rawEngine = params.get('engine') || ''

  if (rawTab === 'engines' && ENGINE_PAGES.some((e) => e.id === rawEngine)) {
    return rawEngine
  }
  if (rawTab === 'advanced') {
    return hashStr === '#api-server-bridge' ? 'gateway' : 'data'
  }
  if (rawTab === 'behavior') return 'appearance'
  if (rawTab === 'tools') return 'functions'
  if (rawTab === 'features') return 'sites'
  if (ALL_PAGE_MAP.has(rawTab)) return rawTab
  return 'general'
}

export function parseSectionFromLocation(searchStr = '', hashStr = '') {
  const params = new URLSearchParams(searchStr)
  const fromSearch = params.get('section') || ''
  if (fromSearch) return fromSearch
  const cleanedHash = String(hashStr || '').replace(/^#/, '').trim()
  return cleanedHash && cleanedHash !== 'api-server-bridge' ? cleanedHash : ''
}

export function buildUrlForPage(pageId) {
  const resolved = ALL_PAGE_MAP.has(pageId) ? pageId : 'general'
  const url = new URL(window.location.href)
  url.searchParams.set('tab', resolved)
  url.searchParams.delete('engine')
  url.searchParams.delete('section')
  url.hash = ''
  return url
}

export const SETTINGS_SEARCH_ITEMS = [
  // General & Shortcuts
  { id: 'language', page: 'general', label: 'Preferred Language', keywords: 'language locale zh en ui', configKey: 'preferredLanguage' },
  { id: 'click-icon', page: 'general', label: 'When Icon Clicked', keywords: 'toolbar popup side panel click action', configKey: 'clickIconAction' },
  { id: 'selection-trigger', page: 'general', label: 'Text Selection Trigger', keywords: 'selection capsule minimal modifier off', configKey: 'selectionTriggerMode' },
  { id: 'input-draft-guard', page: 'general', label: 'Protect unsent long drafts', keywords: 'draft backup restore textarea loss protection', configKey: 'inputDraftGuardEnabled' },
  { id: 'context-menu', page: 'general', label: 'Hide context menu', keywords: 'right click menu hide', configKey: 'hideContextMenu' },
  { id: 'shortcuts', page: 'general', sectionId: 'keyboard-shortcuts', label: 'Keyboard Shortcuts', keywords: 'hotkey command keybinding chrome shortcuts' },

  // Appearance & Interaction
  { id: 'theme-mode', page: 'appearance', label: 'Theme', keywords: 'dark light auto appearance', configKey: 'themeMode' },
  { id: 'send-shortcut', page: 'appearance', label: 'Send message shortcut', keywords: 'enter cmd ctrl newline submit', configKey: 'sendMessageShortcut' },
  { id: 'esc-close', page: 'appearance', label: 'Allow ESC to close windows', keywords: 'escape close', configKey: 'allowEscToCloseAll' },
  { id: 'accent-code', page: 'appearance', sectionId: 'accent-code-theme', label: 'Accent & Code Themes', keywords: 'color accent prism highlight code font', configKey: 'accentColorLight' },
  { id: 'scroll-margin', page: 'appearance', sectionId: 'window-layout-advanced', label: 'Auto-scroll lock threshold', keywords: 'scroll margin reading comfort px', configKey: 'answerScrollMargin' },

  // Functions
  { id: 'functions-picker', page: 'functions', label: 'Show function picker', keywords: 'selection toolbar menu functions', configKey: 'browserAssistantEnabled' },
  { id: 'functions-custom', page: 'functions', label: 'Custom Functions & Templates', keywords: 'prompt template variables rewrite reorder', configKey: 'browserAssistantFunctions' },

  // Engines & API
  { id: 'default-engine', page: 'engines', label: 'Default engine', keywords: 'model provider openai anthropic deepseek ollama', configKey: 'modelName' },
  { id: 'fast-engine', page: 'engines', label: 'Fast track engine', keywords: 'fast quick selection translate rewrite model', configKey: 'fastEngineSelection' },
  { id: 'deep-engine', page: 'engines', label: 'Deep track engine', keywords: 'deep thinking page pdf multi tab model', configKey: 'deepEngineSelection' },
  { id: 'l1-providers', page: 'engines', label: 'API providers', keywords: 'api key base url custom openrouter ollama keep alive', configKey: 'l1Providers' },
  { id: 'api-generation', page: 'engines', sectionId: 'api-generation', label: 'API Generation Parameters', keywords: 'max tokens context length temperature crop text regenerate', configKey: 'maxResponseTokenLength' },

  // Engine subpages
  { id: 'chatgpt-thinking', page: 'chatgptweb', label: 'ChatGPT Web Thinking Effort', keywords: 'thinking effort min standard extended xhigh', configKey: 'chatgptWebThinkingEffort' },
  { id: 'chatgpt-history-keep', page: 'chatgptweb', label: 'Keep ChatGPTBox chats in ChatGPT history', keywords: 'temporary chat official history', configKey: 'disableWebModeHistory' },
  { id: 'chatgpt-polling', page: 'chatgptweb', sectionId: 'chatgpt-polling', label: 'ChatGPT Web Polling & Custom Endpoint', keywords: 'poll interval timeout custom url path', configKey: 'chatgptWebConversationPollTimeoutSeconds' },
  { id: 'gemini-thinking', page: 'geminiweb', label: 'Gemini Web Default Thinking Level', keywords: 'gemini thinking low medium high', configKey: 'geminiWebThinkingLevel' },
  { id: 'gemini-tabs', page: 'geminiweb', sectionId: 'gemini-maintenance', label: 'Gemini Interrupted Requests & Tabs', keywords: 'gemini hold slots close idle tabs' },
  { id: 'grok-probe', page: 'grokweb', label: 'Grok Web Account & Models', keywords: 'grok refresh probe tier catalog', configKey: 'grokWebEnabledModels' },

  // Privacy & Redaction
  { id: 'paste-check', page: 'privacy', label: 'Local paste redaction', keywords: 'privacy redaction clipboard chatgpt projects', configKey: 'chatgptNativePasteEnabled' },
  { id: 'redaction-sites', page: 'privacy', sectionId: 'all-site-redaction', label: 'Protected AI websites', keywords: 'claude gemini grok deepseek perplexity domains all site', configKey: 'redactionEnabledSites' },
  { id: 'outbound-redaction', page: 'privacy', sectionId: 'all-site-redaction', label: 'Outbound prompt redaction', keywords: 'outbound policy warn redact local only ollama fallback', configKey: 'outboundRedactionMode' },
  { id: 'local-fallback', page: 'privacy', sectionId: 'all-site-redaction', label: 'Local fallback model', keywords: 'ollama local privacy fallback', configKey: 'localFallbackEngine' },
  { id: 'builtin-packs', page: 'privacy', label: 'Built-in Detector Packs', keywords: 'secrets pii network aws jwt email phone id card bank card ip', configKey: 'chatgptNativePasteBuiltins' },
  { id: 'glossary', page: 'privacy', sectionId: 'glossary', label: 'Glossary & Aliases', keywords: 'glossary alias literal terms names', configKey: 'chatgptNativePasteGlossary' },
  { id: 'bulk-yaml', page: 'privacy', sectionId: 'bulk', label: 'Bulk Config (AI-Ready YAML / JSON)', keywords: 'yaml json bulk import ai prompt re2 regex', configKey: 'chatgptNativePasteTerms' },
  { id: 'redaction-advanced', page: 'privacy', sectionId: 'redaction-advanced', label: 'Rich-text Paste Policy & Scan Limit', keywords: 'rich text html plain review scan limit chars', configKey: 'chatgptNativePasteRichTextPolicy' },

  // Sites & Enhancements
  { id: 'muted-sites', page: 'sites', label: 'Muted Websites', keywords: 'mute quiet disable selection capsule domains', configKey: 'mutedSites' },
  { id: 'chatgpt-rewrite', page: 'sites', label: 'ChatGPT Rewrite Draft & Model Lock', keywords: 'rewrite draft default model lock chatgpt.com', configKey: 'chatgptNativeModelLockEnabled' },
  { id: 'site-rules', page: 'sites', label: 'Per-Site Engine Overrides', keywords: 'github youtube reddit bilibili zhihu domain override model', configKey: 'siteEngineOverrides' },
  { id: 'site-preferences', page: 'sites', label: 'Custom Domain Overrides', keywords: 'domain override custom host engine sitePreferences', configKey: 'sitePreferences' },
  { id: 'site-matching', page: 'sites', sectionId: 'site-matching', label: 'Custom Site Regex Matching', keywords: 'siteRegex useSiteRegexOnly domain regex', configKey: 'siteRegex' },
  { id: 'content-extraction', page: 'sites', sectionId: 'content-extraction', label: 'Content Extraction & Page Context Limit', keywords: 'extractor selector readability pageContextMaxChars', configKey: 'pageContextMaxChars' },

  // Local API & MCP
  { id: 'bridge-connection', page: 'gateway', label: 'API Server Bridge Port & Tokens', keywords: 'api server mcp port 18080 bearer bridge token', configKey: 'apiServerPort' },
  { id: 'external-access', page: 'gateway', label: 'External Engine Access', keywords: 'exposure external api mcp unresolved runs', configKey: 'engineExposure' },
  { id: 'gateway-timeouts', page: 'gateway', sectionId: 'gateway-timeouts', label: 'API Timeouts & History', keywords: 'request timeout thinking timeout keep history', configKey: 'apiServerRequestTimeoutSeconds' },
  { id: 'gateway-snippets', page: 'gateway', sectionId: 'gateway-snippets', label: 'CLI & MCP Quick Start Commands', keywords: 'curl npm run api-server snippet' },

  // Data, History & Diagnostics
  { id: 'config-transfer', page: 'data', label: 'Export & Import Configuration', keywords: 'backup json export import secrets api key' },
  { id: 'personal-sync-pack', page: 'data', sectionId: 'personal-sync-pack', label: 'Personal Sync Pack', keywords: 'personal sync pack skills markdown redaction glossary bundle import export cli' },
  { id: 'personal-exit-endpoints', page: 'data', sectionId: 'personal-exit-endpoints', label: 'Personal Exit Endpoints', keywords: 'personal exit endpoints webhook outbound reading card drafts source inbox url', configKey: 'outboundWebhookUrl' },
  { id: 'local-sessions', page: 'data', label: 'Local Conversations Backup', keywords: 'independent panel local chats export import' },
  { id: 'history-library', page: 'data', sectionId: 'chatgpt-history-library', label: 'ChatGPT Web History Library & Sync', keywords: 'history sync hydrate backup ndjson', configKey: 'chatgptWebHistorySyncEnabled' },
  { id: 'gemini-history-library', page: 'data', sectionId: 'gemini-history-library', label: 'Gemini Web History Library & Sync', keywords: 'gemini history sync hydrate backup export markdown json', configKey: 'geminiWebHistorySyncEnabled' },
  { id: 'diagnostics', page: 'data', sectionId: 'developer-diagnostics', label: 'Developer Diagnostics & Protocol Checks', keywords: 'debug logs protocol probe fingerprints', configKey: 'debugChatgptWebRequests' },
  { id: 'reset-settings', page: 'data', label: 'Reset Settings to Defaults', keywords: 'reset factory defaults restore' },
]

export function isSearchItemModified(item, config) {
  if (!item.configKey || !config || typeof config !== 'object') return false
  if (item.configKey === 'engineExposure') {
    return Object.values(config.engineExposure || {}).some(
      (entry) => entry && entry.externalEnabled === true,
    )
  }
  if (item.id === 'personal-exit-endpoints') {
    return (
      isConfigKeyModified('outboundWebhookUrl', config.outboundWebhookUrl, defaultConfig.outboundWebhookUrl) ||
      isConfigKeyModified(
        'sourceInboxWebhookUrl',
        config.sourceInboxWebhookUrl,
        defaultConfig.sourceInboxWebhookUrl,
      )
    )
  }
  return isConfigKeyModified(item.configKey, config[item.configKey], defaultConfig[item.configKey])
}
