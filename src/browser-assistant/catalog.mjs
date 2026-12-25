import { createFunction, validateFunction } from './functions.mjs'
import {
  BUILTIN_PRESETS,
  BUILTIN_SELECTION_TOOLS,
  DEFAULT_ENTRIES,
} from './preset-metadata.mjs'

// Entries consume this catalog. Their names are open strings so adding another
// entry does not require another kind of function or a new configuration store.
export const FUNCTION_ENTRIES = [
  { id: 'function-picker', label: 'Function picker' },
  { id: 'context-menu', label: 'Context menu' },
  { id: 'selection-toolbar', label: 'Selection toolbar' },
]
export { DEFAULT_ENTRIES }

// Prompt templates stay in catalog.mjs (heavy UI / background) so the thin
// <all_urls> shell imports only lightweight preset-metadata.mjs.
const BUILTIN_PROMPTS = Object.freeze({
  'preset.page-overview':
    'Summarize the main ideas and supporting evidence. Point out what is uncertain.',
  'preset.link':
    'Read this link if you can access it and summarize it. If you cannot read it, say so explicitly; do not infer its contents from the URL.',
  'preset.annotations':
    'Give a short reading guide. Select the most important claims and any weak reasoning in the original text, and explain why each passage deserves attention.',
  'preset.rewrite':
    'Improve clarity and flow while preserving the meaning and language. Return only the revised text, with no introduction or code fences.',
  'builtin.explain':
    'Explain this passage clearly, including the context needed to understand it.',
  'builtin.translate':
    'Translate the following text into {{language}}, preserving meaning, tone, and formatting. Return only the translation.',
  'builtin.translateToEn':
    'Translate the following text into English, preserving meaning, tone, and formatting. Return only the translation.',
  'builtin.translateToZh':
    'Translate the following text into Chinese, preserving meaning, tone, and formatting. Return only the translation.',
  'builtin.translateBidi':
    'Translate the following text into {{language}}. If it is already in {{language}}, translate it into English. Preserve meaning, tone, and formatting. Return only the translation.',
  'builtin.summary':
    'Summarize the main ideas and supporting evidence. Point out what is uncertain.',
  'builtin.polish':
    'Improve clarity and flow while preserving the meaning and language. Return only the revised text, with no introduction or code fences.',
  'builtin.sentiment':
    'Analyze the emotional tone of this passage and explain the main signals.',
  'builtin.divide':
    'Divide this text into clear, readable paragraphs without changing its meaning or language.',
  'builtin.code':
    'Explain this code step by step, including its purpose, design choices, and potential issues.',
  'builtin.ask':
    'Analyze this passage and give a concise answer or opinion with a short explanation.',
})

export function localizeFunction(item, t) {
  return item.source === 'builtin' && !item.customized
    ? { ...item, name: t(item.name), prompt: t(item.prompt, { language: '{{language}}' }) }
    : item
}

export function listFunctions(config, { entry, context, includeDisabled = false } = {}) {
  const overrides = config.browserFunctionOverrides || {}
  const presets = BUILTIN_PRESETS.map((item) => ({
    id: item.id,
    name: item.name,
    prompt: BUILTIN_PROMPTS[item.id] || '',
    scope: item.scope,
    output: item.output,
    source: 'builtin',
    engine: '',
    enabled: true,
    iconKey: item.iconKey,
  }))
  const builtins = BUILTIN_SELECTION_TOOLS.map((tool) => ({
    id: tool.id,
    name: tool.name,
    prompt: BUILTIN_PROMPTS[tool.id] || '',
    scope: tool.scope,
    output: tool.output,
    engine: '',
    source: 'builtin',
    legacyKey: tool.key,
    iconKey: tool.iconKey,
    enabled: (config.activeSelectionTools || []).includes(tool.key),
  }))
  const legacy = (config.customSelectionTools || []).flatMap((item, index) =>
    item?.name
      ? [
          {
            id: `legacy.${index}`,
            name: item.name,
            prompt: item.prompt,
            scope: 'selection',
            selectionOrPage: item.usePageContext === true,
            template: true,
            output: 'chat',
            engine: '',
            enabled: item.active !== false,
            iconKey: item.iconKey || 'ask',
            source: 'legacy',
            legacyIndex: index,
          },
        ]
      : [],
  )
  const saved = (config.browserAssistantFunctions || []).map((item) => ({
    ...item,
    source: 'custom',
  }))
  const order = Array.isArray(config.browserFunctionOrder) ? config.browserFunctionOrder : []
  const rank = new Map(order.map((id, idx) => [id, idx]))
  const list = [...presets, ...builtins, ...legacy, ...saved]
    .map((item) => {
      const value = {
        ...item,
        ...overrides[item.id],
        entries: overrides[item.id]?.entries || item.entries || DEFAULT_ENTRIES,
      }
      if (context && value.selectionOrPage) value.scope = context.selection ? 'selection' : 'page'
      return value
    })
    .filter(
      (item) =>
        (includeDisabled || item.enabled !== false) && (!entry || item.entries.includes(entry)),
    )
  if (rank.size === 0) return list
  return list
    .map((item, originalIndex) => ({
      item,
      sortKey: rank.has(item.id) ? rank.get(item.id) : order.length + originalIndex,
    }))
    .sort((a, b) => a.sortKey - b.sortKey)
    .map(({ item }) => item)
}

export function findFunction(config, id, context) {
  const key =
    id === 'preset.selection'
      ? 'builtin.explain'
      : id === 'summarizePage'
      ? 'preset.page-overview'
      : BUILTIN_SELECTION_TOOLS.some((tool) => tool.key === id)
      ? `builtin.${id}`
      : id?.startsWith('custom_')
      ? `legacy.${id.slice(7)}`
      : id
  return listFunctions(config, { context, includeDisabled: true }).find((item) => item.id === key)
}

export function canRunFunction(item, context) {
  return item.scope === 'selection'
    ? !!context.selection || item.selectionOrPage
    : item.scope === 'input'
    ? !!context.input
    : true
}

export function updateFunctionPatch(config, item, patch) {
  if (item.source === 'builtin') {
    return {
      browserFunctionOverrides: {
        ...config.browserFunctionOverrides,
        [item.id]: { ...config.browserFunctionOverrides?.[item.id], ...patch },
      },
    }
  }
  if (item.source === 'legacy') {
    const customSelectionTools = [...config.customSelectionTools]
    if ('enabled' in patch)
      customSelectionTools[item.legacyIndex] = {
        ...customSelectionTools[item.legacyIndex],
        active: patch.enabled,
      }
    return {
      customSelectionTools,
      browserFunctionOverrides: {
        ...config.browserFunctionOverrides,
        [item.id]: { ...config.browserFunctionOverrides?.[item.id], ...patch },
      },
    }
  }
  return {
    browserAssistantFunctions: (config.browserAssistantFunctions || []).map((value) =>
      value.id === item.id ? validateFunction({ ...value, ...patch }) : value,
    ),
  }
}

export function saveFunctionPatch(config, draft) {
  const copy =
    draft.source === 'builtin' ||
    draft.id.startsWith('preset.') ||
    draft.id.startsWith('builtin.') ||
    draft.id.startsWith('legacy.')
  const item = copy ? createFunction({ ...draft, id: undefined }) : validateFunction(draft)
  const patch = {
    browserAssistantFunctions: [
      ...(config.browserAssistantFunctions || []).filter((value) => value.id !== item.id),
      item,
    ],
  }
  if (draft.source === 'legacy') Object.assign(patch, withoutLegacy(config, draft.legacyIndex))
  return { item, patch }
}

export function deleteFunctionPatch(config, item) {
  if (item.source === 'legacy') return withoutLegacy(config, item.legacyIndex)
  return {
    browserAssistantFunctions: (config.browserAssistantFunctions || []).filter(
      (value) => value.id !== item.id,
    ),
  }
}

function withoutLegacy(config, removed) {
  const overrides = {}
  for (const [id, value] of Object.entries(config.browserFunctionOverrides || {})) {
    const match = /^legacy\.(\d+)$/.exec(id)
    if (!match) overrides[id] = value
    else if (Number(match[1]) !== removed)
      overrides[`legacy.${Number(match[1]) > removed ? Number(match[1]) - 1 : match[1]}`] = value
  }
  return {
    customSelectionTools: config.customSelectionTools.filter((_, index) => index !== removed),
    browserFunctionOverrides: overrides,
  }
}
