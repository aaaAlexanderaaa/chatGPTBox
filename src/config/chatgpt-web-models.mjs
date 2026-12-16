// Current ChatGPT Web model catalog and legacy v1 key compatibility mapping.
// Pickers use `chatgptweb/<slug>` directly; this file supplies human-readable
// labels for known ChatGPT Web slugs and maps stored v1 keys during upgrades.

export const CHATGPT_WEB_CHAT_MODELS = Object.freeze([
  { slug: 'gpt-6-thinking', label: 'GPT-6 Thinking', legacyKey: 'chatgptWeb6Thinking' },
  { slug: 'gpt-6', label: 'GPT-6', legacyKey: 'chatgptWeb6Auto' },
  { slug: 'gpt-6-instant', label: 'GPT-6 Instant', legacyKey: 'chatgptWeb6Instant' },
  { slug: 'gpt-6-t-mini', label: 'GPT-6 Thinking Mini', legacyKey: 'chatgptWeb6TMini' },
  { slug: 'gpt-6-mini', label: 'GPT-6 Mini', legacyKey: 'chatgptWeb6Mini' },
  { slug: 'gpt-6-2-thinking', label: 'GPT-6.2 Thinking', legacyKey: 'chatgptWeb62Thinking' },
  { slug: 'gpt-6-2', label: 'GPT-6.2', legacyKey: 'chatgptWeb62Auto' },
  { slug: 'gpt-6-2-instant', label: 'GPT-6.2 Instant', legacyKey: 'chatgptWeb62Instant' },
  { slug: 'gpt-5-6-thinking', label: 'GPT-5.6 Thinking', legacyKey: 'chatgptWeb56Thinking' },
  { slug: 'gpt-5-6', label: 'GPT-5.6', legacyKey: 'chatgptWeb56Auto' },
  { slug: 'gpt-5-6-instant', label: 'GPT-5.6 Instant', legacyKey: 'chatgptWeb56Instant' },
  { slug: 'gpt-6-pro', label: 'GPT-6 Pro', legacyKey: 'chatgptWeb6Pro' },
  { slug: 'gpt-5-6-pro', label: 'GPT-5.6 Pro', legacyKey: 'chatgptWeb56Pro' },
  { slug: 'gpt-5-6-t-mini', label: 'GPT-5.6 Thinking Mini', legacyKey: 'chatgptWeb56TMini' },
  { slug: 'gpt-5-6-mini', label: 'GPT-5.6 Mini', legacyKey: 'chatgptWeb56Mini' },
  { slug: 'gpt-5-5-thinking', label: 'GPT-5.5 Thinking', legacyKey: 'chatgptWeb55Thinking' },
  { slug: 'gpt-5-5', label: 'GPT-5.5', legacyKey: 'chatgptWeb55Auto' },
  { slug: 'gpt-5-5-instant', label: 'GPT-5.5 Instant', legacyKey: 'chatgptWeb55Instant' },
  { slug: 'gpt-5-5-pro', label: 'GPT-5.5 Pro', legacyKey: 'chatgptWeb55Pro' },
  { slug: 'gpt-5-5-mini', label: 'GPT-5.5 Mini', legacyKey: 'chatgptWeb55Mini' },
])

export const CHATGPT_WEB_WORK_MODELS = Object.freeze([
  { slug: 'gpt-6.3-astra-wm', label: 'Work, GPT-6.3 Astra', legacyKey: 'chatgptWeb63AstraWork' },
  { slug: 'gpt-6-astra-wm', label: 'Work, GPT-6 Astra', legacyKey: 'chatgptWeb6AstraWork' },
  { slug: 'gpt-6.2-astra-wm', label: 'Work, GPT-6.2 Astra', legacyKey: 'chatgptWeb62AstraWork' },
  { slug: 'gpt-6.2-sol-wm', label: 'Work, GPT-6.2 Sol', legacyKey: 'chatgptWeb62SolWork' },
  {
    slug: 'gpt-6-2-thinking-wm',
    label: 'Work, GPT-6.2 Thinking',
    legacyKey: 'chatgptWeb62ThinkingWork',
  },
  { slug: 'gpt-6.1-sol-wm', label: 'Work, GPT-6.1 Sol', legacyKey: 'chatgptWeb61SolWork' },
  { slug: 'gpt-6.1-terra-wm', label: 'Work, GPT-6.1 Terra', legacyKey: 'chatgptWeb61TerraWork' },
  { slug: 'gpt-6-sol-wm', label: 'Work, GPT-6 Sol', legacyKey: 'chatgptWeb6SolWork' },
  { slug: 'gpt-6-luna-wm', label: 'Work, GPT-6 Luna', legacyKey: 'chatgptWeb6LunaWork' },
  { slug: 'gpt-5.6-sol-wm', label: 'Work, GPT-5.6 Sol', legacyKey: 'chatgptWeb56SolWork' },
  { slug: 'gpt-5.6-terra-wm', label: 'Work, GPT-5.6 Terra', legacyKey: 'chatgptWeb56TerraWork' },
  { slug: 'gpt-5.6-luna-wm', label: 'Work, GPT-5.6 Luna', legacyKey: 'chatgptWeb56LunaWork' },
  { slug: 'gpt-5.5-wm', label: 'Work, GPT-5.5', legacyKey: 'chatgptWeb55Work' },
])

export const CHATGPT_WEB_CHAT_SLUGS = Object.freeze(CHATGPT_WEB_CHAT_MODELS.map((m) => m.slug))
export const CHATGPT_WEB_WORK_SLUGS = Object.freeze(CHATGPT_WEB_WORK_MODELS.map((m) => m.slug))

export const CHATGPT_WEB_MODEL_LABELS = new Map(
  [...CHATGPT_WEB_CHAT_MODELS, ...CHATGPT_WEB_WORK_MODELS].map((m) => [
    m.slug.toLowerCase(),
    m.label,
  ]),
)

// Historical v1 storage keys mapped to current ChatGPT Web slugs for upgrades.
export const LEGACY_CHATGPT_WEB_KEY_TO_SLUG = Object.freeze({
  ...Object.fromEntries(
    [...CHATGPT_WEB_CHAT_MODELS, ...CHATGPT_WEB_WORK_MODELS].map((m) => [m.legacyKey, m.slug]),
  ),
  chatgptWeb54Thinking: 'gpt-5-4-thinking',
  chatgptWeb54Auto: 'gpt-5-4',
  chatgptWeb54Instant: 'gpt-5-4-instant',
  chatgptWeb54Pro: 'gpt-5-4-pro',
  chatgptWeb53Thinking: 'gpt-5-3-thinking',
  chatgptWeb53Auto: 'gpt-5-3',
  chatgptWeb53Instant: 'gpt-5-3-instant',
  chatgptWeb52Thinking: 'gpt-5-2-thinking',
  chatgptWeb52Auto: 'gpt-5-2',
  chatgptWeb52Instant: 'gpt-5-2-instant',
  chatgptWeb52Pro: 'gpt-5-2-pro',
  chatgptWeb51Thinking: 'gpt-5-1-thinking',
  chatgptWeb51Auto: 'gpt-5-1',
  chatgptWeb51Instant: 'gpt-5-1-instant',
  chatgptWeb51Pro: 'gpt-5-1-pro',
  chatgptFree35: 'auto',
  chatgptFree4o: 'gpt-4o',
  chatgptFree4oMini: 'gpt-4o-mini',
  chatgptPlus4: 'gpt-4',
  chatgptPlus4Browsing: 'gpt-4',
  chatgptFree35Mobile: 'text-davinci-002-render-sha-mobile',
  chatgptPlus4Mobile: 'gpt-4-mobile',
})
