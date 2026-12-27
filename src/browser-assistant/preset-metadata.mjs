// Single source of truth for built-in browser-assistant presets, selection keys,
// localized labels (en / zh-hans / zh-hant), and physical context inference.
// Pure metadata only (prompt templates stay in catalog.mjs) so content-script.js
// stays well under 80 KiB with zero Preact, DOM, or heavy runtime imports.

export const DEFAULT_ENTRIES = Object.freeze([
  'function-picker',
  'context-menu',
  'selection-toolbar',
])

function makeLabels(en, zhHans, zhHant) {
  return Object.freeze({
    en,
    'zh-hans': zhHans,
    'zh-hant': zhHant || zhHans,
  })
}

function makePreset(id, en, zhHans, zhHant, scope, output, iconKey) {
  return Object.freeze({
    id,
    name: en,
    labels: makeLabels(en, zhHans, zhHant),
    scope,
    output,
    iconKey,
  })
}

function makeSelectionTool(key, en, zhHans, zhHant) {
  return Object.freeze({
    key,
    id: `builtin.${key}`,
    name: en,
    labels: makeLabels(en, zhHans, zhHant),
    scope: 'selection',
    output: 'chat',
    iconKey: key,
  })
}

export const BUILTIN_PRESETS = Object.freeze([
  makePreset('preset.page-overview', 'Page overview', '网页速览', '網頁速覽', 'page', 'chat', 'summary'),
  makePreset('preset.link', 'Link overview', '链接速览', '連結速覽', 'url', 'chat', 'globe'),
  makePreset('preset.annotations', 'Read and annotate', '导读与原文标注', '導讀與原文標註', 'page', 'annotations', 'book'),
  makePreset('preset.rewrite', 'Rewrite input', '改写输入', '改寫輸入', 'input', 'replacement', 'polish'),
])

export const BUILTIN_SELECTION_TOOLS = Object.freeze([
  makeSelectionTool('explain', 'Explain selection', '解释选文', '解釋選文'),
  makeSelectionTool('translate', 'Translate', '翻译', '翻譯'),
  makeSelectionTool('translateToEn', 'Translate (To English)', '翻译成英文', '翻譯成英文'),
  makeSelectionTool('translateToZh', 'Translate (To Chinese)', '翻译成中文', '翻譯成中文'),
  makeSelectionTool('translateBidi', 'Translate (Bidirectional)', '双向翻译', '雙向翻譯'),
  makeSelectionTool('summary', 'Summary', '总结', '總結'),
  makeSelectionTool('polish', 'Polish', '润色', '潤飾'),
  makeSelectionTool('sentiment', 'Sentiment Analysis', '情感分析'),
  makeSelectionTool('divide', 'Divide Paragraphs', '分段'),
  makeSelectionTool('code', 'Code Explain', '解释代码', '解釋程式碼'),
  makeSelectionTool('ask', 'Ask', '提问', '提問'),
])

export const DEFAULT_ACTIVE_SELECTION_TOOLS = Object.freeze([
  'translate',
  'translateToEn',
  'summary',
  'polish',
  'code',
  'ask',
])

export const ALL_BUILTIN_SELECTION_KEYS = Object.freeze(
  BUILTIN_SELECTION_TOOLS.map((item) => item.key),
)

export const SELECTION_TOOLBAR_PRESETS = Object.freeze(
  BUILTIN_PRESETS.map((item) => Object.freeze({ id: item.id, scope: item.scope })),
)

export function resolvePresetLocale(lang = 'en') {
  const normalized = String(lang || 'en')
    .replace(/_/g, '-')
    .toLowerCase()
  if (/^zh(?:hant|-(?:hant|tw|hk|mo|cht))(?:-|$)/.test(normalized)) return 'zh-hant'
  if (normalized.startsWith('zh')) return 'zh-hans'
  return 'en'
}

export function localizePresetName(item, lang = 'en') {
  if (!item) return ''
  const locale = resolvePresetLocale(lang)
  return (item.labels && (item.labels[locale] || item.labels.en)) || item.name || item.id || ''
}

/**
 * Physical context inference shared by Command Bar (shell-overlays.mjs) and
 * BrowserAssistant (Assistant.jsx):
 * - Cursor inside editable input -> scope: 'input', output: 'replacement' (Diff rewrite), fast track
 * - Active text selection -> scope: 'selection', output: 'chat' (InlineBubble), fast track
 * - Otherwise -> scope: 'page', output: 'chat', deep track
 */
export function inferPhysicalContext(context) {
  if (context && context.input) {
    return {
      scope: 'input',
      output: 'replacement',
      track: 'fast',
      defaultFunctionId: 'preset.rewrite',
    }
  }
  if (context && typeof context.selection === 'string' && context.selection.trim()) {
    return {
      scope: 'selection',
      output: 'chat',
      track: 'fast',
      defaultFunctionId: 'builtin.explain',
    }
  }
  return {
    scope: 'page',
    output: 'chat',
    track: 'deep',
    defaultFunctionId: 'preset.page-overview',
  }
}

/**
 * Build the enabled function list for the lightweight content-script shell
 * directly from preset-metadata.mjs while honoring activeSelectionTools,
 * browserFunctionOverrides, browserFunctionOrder, custom functions, and
 * per-domain usage frequency.
 */
export function listLightweightFunctions(config, options) {
  const cfg = config || {}
  const opts = options || {}
  const lang = opts.lang || 'en'
  const entry = opts.entry === undefined ? 'function-picker' : opts.entry
  const overrides =
    cfg.browserFunctionOverrides && typeof cfg.browserFunctionOverrides === 'object'
      ? cfg.browserFunctionOverrides
      : {}
  const activeBuiltins = Array.isArray(cfg.activeSelectionTools)
    ? cfg.activeSelectionTools
    : DEFAULT_ACTIVE_SELECTION_TOOLS

  const combined = []
  for (let i = 0; i < BUILTIN_PRESETS.length; i++) {
    const item = BUILTIN_PRESETS[i]
    combined.push({
      id: item.id,
      name: localizePresetName(item, lang),
      prompt: '',
      scope: item.scope,
      output: item.output,
      enabled: true,
      source: 'builtin',
    })
  }
  for (let i = 0; i < BUILTIN_SELECTION_TOOLS.length; i++) {
    const tool = BUILTIN_SELECTION_TOOLS[i]
    combined.push({
      id: tool.id,
      name: localizePresetName(tool, lang),
      prompt: '',
      scope: tool.scope,
      output: tool.output,
      enabled: activeBuiltins.includes(tool.key),
      source: 'builtin',
    })
  }
  const legacyTools = Array.isArray(cfg.customSelectionTools) ? cfg.customSelectionTools : []
  for (let i = 0; i < legacyTools.length; i++) {
    const item = legacyTools[i]
    if (!item || !item.name) continue
    combined.push({
      id: `legacy.${i}`,
      name: item.name,
      prompt: item.prompt || '',
      scope: 'selection',
      selectionOrPage: item.usePageContext === true,
      output: 'chat',
      enabled: item.active !== false,
      source: 'legacy',
    })
  }
  const customFns = Array.isArray(cfg.browserAssistantFunctions)
    ? cfg.browserAssistantFunctions
    : []
  for (let i = 0; i < customFns.length; i++) {
    const item = customFns[i]
    if (!item || !item.id || !item.name) continue
    combined.push({
      id: item.id,
      name: item.name,
      prompt: item.prompt || '',
      scope: item.scope || 'selection',
      output: item.output || 'chat',
      selectionOrPage: item.selectionOrPage === true,
      enabled: item.enabled !== false,
      entries: item.entries,
      source: 'custom',
    })
  }

  let list = []
  for (let i = 0; i < combined.length; i++) {
    const item = combined[i]
    const override = overrides[item.id]
    const merged = override ? Object.assign({}, item, override) : item
    const entries = Array.isArray(merged.entries) ? merged.entries : DEFAULT_ENTRIES
    if (merged.enabled === false) continue
    if (entry && !entries.includes(entry)) continue
    merged.entries = entries
    list.push(merged)
  }

  const order = Array.isArray(cfg.browserFunctionOrder) ? cfg.browserFunctionOrder : []
  if (order.length > 0) {
    const rank = new Map()
    for (let i = 0; i < order.length; i++) rank.set(order[i], i)
    list = list
      .map((item, idx) => ({
        item,
        sortKey: rank.has(item.id) ? rank.get(item.id) : order.length + idx,
      }))
      .sort((a, b) => a.sortKey - b.sortKey)
      .map((row) => row.item)
  }

  const usage = cfg.functionUsageByDomain
  const host =
    typeof opts.normalizeHost === 'function'
      ? opts.normalizeHost(opts.hostname || '')
      : opts.hostname || ''
  const domainBucket = host && usage && usage[host] ? usage[host] : null
  const globalBucket = usage && usage.__global ? usage.__global : null
  if (!domainBucket && !globalBucket) return list

  return list
    .map((item, idx) => ({
      item,
      idx,
      ds: Number(domainBucket && domainBucket[item.id]) || 0,
      gs: Number(globalBucket && globalBucket[item.id]) || 0,
    }))
    .sort((a, b) => b.ds - a.ds || b.gs - a.gs || a.idx - b.idx)
    .map((row) => row.item)
}
