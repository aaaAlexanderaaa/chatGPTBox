import PropTypes from 'prop-types'
import { ChevronDown, ChevronRight, ExternalLink, Plus, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import {
  DisclosureSection,
  Divider,
  NumberRow,
  SettingRow,
  SettingSection,
  ToggleRow,
  ToggleSwitch,
} from './SettingComponents.jsx'
import { SearchableSelect } from './SearchableSelect.jsx'
import { buildEngineOptions, patchEngineSelection } from '../../config/engine-options.mjs'
import { cn } from '../../utils/cn.mjs'
import { parseFloatWithClamp, parseIntWithClamp } from '../../utils/index.mjs'
import {
  DEFAULT_MAX_CONVERSATION_CONTEXT_LENGTH,
  DEFAULT_MAX_RESPONSE_TOKEN_LENGTH,
  MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT,
  MAX_RESPONSE_TOKEN_LENGTH_LIMIT,
} from '../../config/limits.mjs'
import {
  deriveV1BaseUrlFromEndpoint,
  fetchOllamaTags,
  fetchV1Models,
} from '../../services/model-lists.mjs'
import {
  L1_FORMATS,
  L1_PROVIDER_PRESETS,
  createBlankL1Provider,
  createL1ProviderFromPreset,
  firstEnabledSelection,
  getSelectionString,
  isUsingL1Engine,
  keysUrlForL1Provider,
  normalizeL1Providers,
} from '../../config/engine-selection.mjs'

const inputClassName =
  'h-9 px-3 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all text-foreground placeholder:text-muted-foreground'

const FORMAT_LABELS = {
  'openai-compat': 'OpenAI-compatible',
  anthropic: 'Anthropic',
  ollama: 'Ollama',
  completions: 'GPT Completions',
  azure: 'Azure',
}
const MODEL_PAGE_SIZE = 50

function baseUrlHintForFormat(format, t) {
  switch (format) {
    case 'azure':
      return t('Full Azure OpenAI deployment endpoint (including api-version query parameter).')
    case 'ollama':
      return t('Local or remote Ollama server origin (e.g. http://127.0.0.1:11434).')
    case 'anthropic':
      return t('Anthropic API base URL (e.g. https://api.anthropic.com).')
    default:
      return t('Store the /v1 origin. Chat uses {base}/chat/completions.')
  }
}

function baseUrlPlaceholderForFormat(format) {
  switch (format) {
    case 'azure':
      return 'https://<resource>.openai.azure.com/openai/deployments/<name>/chat/completions?api-version=2024-02-01'
    case 'ollama':
      return 'http://127.0.0.1:11434'
    case 'anthropic':
      return 'https://api.anthropic.com'
    default:
      return 'https://api.example.com/v1'
  }
}

function persistProviders(updateConfig, providers) {
  updateConfig({ l1Providers: normalizeL1Providers(providers) })
}

function mergeFetchedModels(existing, ids) {
  const next = new Map((existing || []).map((model) => [model.id, model]))
  for (const id of ids) {
    if (!id) continue
    if (!next.has(id)) next.set(id, { id, enabled: false, source: 'fetched' })
  }
  return [...next.values()]
}

function L1ProviderRow({ provider, expanded, onToggle, config, updateConfig, t }) {
  const [draftModel, setDraftModel] = useState('')
  const [modelFilter, setModelFilter] = useState('')
  const [onlyEnabledModels, setOnlyEnabledModels] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(MODEL_PAGE_SIZE)
  const [fetchError, setFetchError] = useState('')
  const [fetching, setFetching] = useState(false)
  const keysUrl = keysUrlForL1Provider(provider)
  const models = Array.isArray(provider.models) ? provider.models : []
  const enabledModels = models.filter((model) => model.enabled !== false)
  const visibleModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase()
    return models.filter((model) => {
      if (onlyEnabledModels && model.enabled === false) return false
      if (!q) return true
      return model.id.toLowerCase().includes(q)
    })
  }, [models, modelFilter, onlyEnabledModels])
  const shownModels = visibleModels.slice(0, visibleLimit)
  const hasMoreModels = visibleModels.length > shownModels.length

  const patchProvider = (partial) => {
    const next = (config.l1Providers || []).map((item) =>
      item.id === provider.id ? { ...item, ...partial } : item,
    )
    persistProviders(updateConfig, next)
  }

  const fetchModels = async () => {
    setFetching(true)
    setFetchError('')
    try {
      let ids = []
      if (provider.format === 'ollama') {
        ids = await fetchOllamaTags(provider.baseUrl)
      } else {
        const v1BaseUrl = deriveV1BaseUrlFromEndpoint(provider.baseUrl)
        ids = await fetchV1Models({ v1BaseUrl, apiKey: provider.apiKey })
      }
      patchProvider({ models: mergeFetchedModels(models, ids) })
    } catch {
      setFetchError(t('This endpoint has no standard model list. Type a model id.'))
    } finally {
      setFetching(false)
    }
  }

  const addModel = () => {
    const id = draftModel.trim()
    if (!id) return
    if (models.some((model) => model.id === id)) {
      setDraftModel('')
      return
    }
    patchProvider({
      models: [...models, { id, enabled: true, source: 'manual' }],
    })
    setDraftModel('')
  }

  const removeProvider = () => {
    const next = (config.l1Providers || []).filter((item) => item.id !== provider.id)
    const patch = { l1Providers: normalizeL1Providers(next) }
    const current = getSelectionString(config)
    if (current.startsWith(`${provider.id}/`)) {
      patch.modelName = firstEnabledSelection({ ...config, ...patch })
      patch.apiMode = null
    }
    updateConfig(patch)
  }

  return (
    <div className="rounded-xl border border-border bg-card/60">
      <button
        type="button"
        aria-expanded={expanded}
        className="w-full flex items-center gap-2 px-3 py-2.5 text-left"
        onClick={onToggle}
      >
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
        )}
        <span className="font-medium text-sm text-foreground">{provider.name || provider.id}</span>
        <span className="text-[11px] text-muted-foreground">
          {t(FORMAT_LABELS[provider.format] || provider.format)}
        </span>
        <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
          {enabledModels.length > 0
            ? t('{{count}} models enabled', { count: enabledModels.length })
            : t('No enabled models')}
        </span>
      </button>
      {!expanded && enabledModels.length > 0 && (
        <ul className="px-9 pb-2 flex flex-wrap gap-1.5">
          {enabledModels.slice(0, 3).map((model) => (
            <li
              key={model.id}
              className="text-[11px] text-muted-foreground font-mono rounded bg-secondary/60 px-2 py-0.5"
            >
              {provider.id}/{model.id}
            </li>
          ))}
          {enabledModels.length > 3 && (
            <li className="text-[11px] text-muted-foreground px-1 py-0.5">
              +{enabledModels.length - 3}
            </li>
          )}
        </ul>
      )}
      {expanded && (
        <div className="px-3 pb-3 space-y-3 border-t border-border/60 pt-3">
          <SettingRow label={t('Name')}>
            <input
              className={cn(inputClassName, 'w-full sm:w-[220px] max-w-full')}
              value={provider.name || ''}
              onChange={(event) => patchProvider({ name: event.target.value })}
            />
          </SettingRow>
          <SettingRow label={t('Format')} hint={t('Request shape for this provider')}>
            <select
              className={cn(inputClassName, 'w-full sm:w-[220px] max-w-full')}
              value={provider.format}
              onChange={(event) => patchProvider({ format: event.target.value })}
            >
              {L1_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {t(FORMAT_LABELS[format])}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label={t('Base URL')} hint={baseUrlHintForFormat(provider.format, t)}>
            <input
              className={cn(inputClassName, 'w-full sm:w-[320px] max-w-full')}
              value={provider.baseUrl || ''}
              placeholder={baseUrlPlaceholderForFormat(provider.format)}
              onChange={(event) => patchProvider({ baseUrl: event.target.value })}
            />
          </SettingRow>
          {provider.format !== 'ollama' && (
            <SettingRow label={t('API Key')}>
              <div className="flex flex-wrap items-center gap-2 max-w-full">
                <input
                  type="password"
                  className={cn(inputClassName, 'w-full sm:w-[260px] max-w-full')}
                  value={provider.apiKey || ''}
                  placeholder={t('sk-…')}
                  onChange={(event) => patchProvider({ apiKey: event.target.value })}
                />
                {keysUrl ? (
                  <a
                    href={keysUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary bg-primary/10 rounded-lg hover:bg-primary/20 transition-colors shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {t('Get')}
                  </a>
                ) : null}
              </div>
            </SettingRow>
          )}
          {provider.format === 'ollama' && (
            <SettingRow
              label={t('Ollama Keep Alive')}
              hint={t('How long Ollama keeps the model loaded in memory (e.g. 5m, 30m, -1)')}
            >
              <input
                className={cn(inputClassName, 'w-full sm:w-[140px] max-w-full')}
                value={config.ollamaKeepAliveTime || '5m'}
                placeholder="5m"
                onChange={(event) => updateConfig({ ollamaKeepAliveTime: event.target.value })}
              />
            </SettingRow>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">
                {t('Models')}{' '}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  ({enabledModels.length}/{models.length})
                </span>
              </p>
              <button
                type="button"
                className="text-xs px-2.5 py-1 rounded-md border border-border hover:bg-secondary"
                onClick={() => void fetchModels()}
                disabled={fetching}
              >
                {fetching ? t('Fetching…') : t('Fetch models')}
              </button>
            </div>
            {fetchError ? <p className="text-xs text-destructive">{fetchError}</p> : null}
            {(models.length > 6 || Boolean(modelFilter) || onlyEnabledModels) && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={modelFilter}
                    onInput={(event) => {
                      setModelFilter(event.currentTarget.value)
                      setVisibleLimit(MODEL_PAGE_SIZE)
                    }}
                    placeholder={t('Filter models…')}
                    aria-label={t('Filter models…')}
                    className="w-full h-8 pl-8 pr-3 text-xs bg-input border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
                  />
                </div>
                <button
                  type="button"
                  aria-pressed={onlyEnabledModels}
                  onClick={() => {
                    setOnlyEnabledModels((v) => !v)
                    setVisibleLimit(MODEL_PAGE_SIZE)
                  }}
                  className={`px-2.5 h-8 rounded-lg text-xs border transition-colors shrink-0 ${
                    onlyEnabledModels
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t('Enabled only')}
                </button>
                {(modelFilter.trim() || onlyEnabledModels) && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t('{{matched}} matches of {{total}}', {
                      matched: visibleModels.length,
                      total: models.length,
                    })}
                  </span>
                )}
              </div>
            )}
            {models.length > 0 && visibleModels.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
                <span>{t('No matching models')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setModelFilter('')
                    setOnlyEnabledModels(false)
                    setVisibleLimit(MODEL_PAGE_SIZE)
                  }}
                  className="text-primary hover:underline"
                >
                  {t('Clear filter')}
                </button>
              </div>
            ) : (
              <>
                <ul className="space-y-1 max-h-56 overflow-y-auto pr-1">
                  {shownModels.map((model) => (
                    <li key={model.id} className="flex items-center gap-2 text-sm">
                      <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={model.enabled !== false}
                          onChange={(event) =>
                            patchProvider({
                              models: models.map((item) =>
                                item.id === model.id
                                  ? { ...item, enabled: event.target.checked }
                                  : item,
                              ),
                            })
                          }
                        />
                        <span className="font-mono text-xs truncate">{model.id}</span>
                      </label>
                      <button
                        type="button"
                        className="ml-auto text-xs text-muted-foreground hover:text-destructive shrink-0"
                        onClick={() =>
                          patchProvider({ models: models.filter((item) => item.id !== model.id) })
                        }
                      >
                        {t('Remove')}
                      </button>
                    </li>
                  ))}
                </ul>
                {hasMoreModels && (
                  <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                    <span className="text-muted-foreground tabular-nums">
                      {t('Showing {{shown}} of {{total}}', {
                        shown: shownModels.length,
                        total: visibleModels.length,
                      })}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((prev) => prev + MODEL_PAGE_SIZE)}
                        className="text-primary hover:underline"
                      >
                        {t('Show more')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleLimit(visibleModels.length)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {t('Show all')}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            <div className="flex items-center gap-2">
              <input
                className={cn(inputClassName, 'flex-1')}
                value={draftModel}
                placeholder={t('Type a model id')}
                onChange={(event) => setDraftModel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addModel()
                  }
                }}
              />
              <button
                type="button"
                className="h-9 px-3 text-xs font-medium bg-secondary rounded-lg"
                onClick={addModel}
              >
                {t('Add')}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-destructive"
            onClick={removeProvider}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('Remove provider')}
          </button>
        </div>
      )}
    </div>
  )
}

L1ProviderRow.propTypes = {
  provider: PropTypes.object.isRequired,
  expanded: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  t: PropTypes.func.isRequired,
}

function AddProviderForm({ config, updateConfig, onAdded, onClose, t }) {
  const [presetId, setPresetId] = useState('')
  const [draft, setDraft] = useState(() => createBlankL1Provider())
  const [initialModel, setInitialModel] = useState('')

  const applyPreset = (id) => {
    setPresetId(id)
    if (!id) {
      setDraft(createBlankL1Provider())
      return
    }
    const existingIds = (config.l1Providers || []).map((item) => item.id)
    const created = createL1ProviderFromPreset(id, existingIds)
    setDraft(created)
    if (created.models?.length > 0) setInitialModel('')
  }

  const save = () => {
    const trimmedModel = initialModel.trim()
    const nextModels = [...(draft.models || [])]
    if (trimmedModel && !nextModels.some((m) => m.id === trimmedModel)) {
      nextModels.push({ id: trimmedModel, enabled: true, source: 'manual' })
    }
    const finalProvider = { ...draft, models: nextModels }
    const next = [...(config.l1Providers || []), finalProvider]
    persistProviders(updateConfig, next)
    onAdded?.(finalProvider.id)
    onClose()
  }

  return (
    <div className="rounded-xl border border-dashed border-border p-3 space-y-3 bg-secondary/20">
      <SettingRow label={t('Preset')} hint={t('Prefills endpoint URL and starter models')}>
        <select
          className={cn(inputClassName, 'w-full sm:w-[220px] max-w-full')}
          value={presetId}
          onChange={(event) => applyPreset(event.target.value)}
        >
          <option value="">{t('Blank provider')}</option>
          {L1_PROVIDER_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow label={t('Name')}>
        <input
          className={cn(inputClassName, 'w-full sm:w-[220px] max-w-full')}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </SettingRow>
      <SettingRow label={t('Format')}>
        <select
          className={cn(inputClassName, 'w-full sm:w-[220px] max-w-full')}
          value={draft.format}
          onChange={(event) =>
            setDraft({
              ...createBlankL1Provider(event.target.value),
              name: draft.name,
              apiKey: draft.apiKey,
            })
          }
        >
          {L1_FORMATS.map((format) => (
            <option key={format} value={format}>
              {t(FORMAT_LABELS[format])}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow label={t('Base URL')} hint={baseUrlHintForFormat(draft.format, t)}>
        <input
          className={cn(inputClassName, 'w-full sm:w-[320px] max-w-full')}
          value={draft.baseUrl}
          placeholder={baseUrlPlaceholderForFormat(draft.format)}
          onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
        />
      </SettingRow>
      {draft.format !== 'ollama' && (
        <SettingRow label={t('API Key')} hint={t('Optional now; you can also add it later')}>
          <input
            type="password"
            className={cn(inputClassName, 'w-full sm:w-[260px] max-w-full')}
            value={draft.apiKey || ''}
            placeholder="sk-…"
            onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
          />
        </SettingRow>
      )}
      <SettingRow label={t('Initial model ID')} hint={t('Optional model id to enable immediately')}>
        <input
          className={cn(inputClassName, 'w-full sm:w-[260px] max-w-full font-mono')}
          value={initialModel}
          placeholder={draft.models?.[0]?.id || 'gpt-4o-mini'}
          onChange={(event) => setInitialModel(event.target.value)}
        />
      </SettingRow>
      <div className="flex gap-2">
        <button
          type="button"
          className="h-9 px-3 text-xs font-medium bg-primary text-primary-foreground rounded-lg"
          onClick={save}
        >
          {t('Add provider')}
        </button>
        <button
          type="button"
          className="h-9 px-3 text-xs font-medium bg-secondary rounded-lg"
          onClick={onClose}
        >
          {t('Cancel')}
        </button>
      </div>
    </div>
  )
}

AddProviderForm.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onAdded: PropTypes.func,
  onClose: PropTypes.func.isRequired,
  t: PropTypes.func.isRequired,
}

function WebEngineRow({ title, enabled, onToggle, onOpen, t }) {
  return (
    <div className="rounded-xl border border-border bg-card/60 px-3 py-2.5 flex items-center gap-3">
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${
          enabled ? 'bg-emerald-500' : 'bg-muted-foreground/40'
        }`}
      />
      <span className="font-medium text-sm flex-1">{title}</span>
      <button type="button" className="text-xs text-primary hover:underline" onClick={onOpen}>
        {t('Configure')}
      </button>
      <ToggleSwitch aria-label={title} checked={enabled} onChange={onToggle} />
    </div>
  )
}

WebEngineRow.propTypes = {
  title: PropTypes.string.isRequired,
  enabled: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
  onOpen: PropTypes.func.isRequired,
  t: PropTypes.func.isRequired,
}

export function EnginesTab({
  config,
  updateConfig,
  onOpenEngineTab,
  enablePrompt,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState(false)
  const [expandedId, setExpandedId] = useState(null)
  const engineOptions = useMemo(() => buildEngineOptions(config, t), [config, t])
  const selectedModelName = getSelectionString(config)
  const providers = Array.isArray(config.l1Providers) ? config.l1Providers : []

  const maxResponseTokenLengthValue = parseIntWithClamp(
    config.maxResponseTokenLength,
    DEFAULT_MAX_RESPONSE_TOKEN_LENGTH,
    100,
    MAX_RESPONSE_TOKEN_LENGTH_LIMIT,
  )
  const maxConversationContextLengthValue = parseIntWithClamp(
    config.maxConversationContextLength,
    DEFAULT_MAX_CONVERSATION_CONTEXT_LENGTH,
    0,
    MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT,
  )
  const temperatureValue = parseFloatWithClamp(config.temperature, 1, 0, 2)
  const l1Active = isUsingL1Engine(config, config)

  const setDefaultEngine = (value) => updateConfig(patchEngineSelection(value))

  const toggleWebEngine = (key, enabled) => {
    const patch = { [key]: enabled }
    const merged = { ...config, ...patch }
    const current = getSelectionString(merged)
    const stillEnabled = buildEngineOptions(merged, t).some((option) => option.value === current)
    if (!stillEnabled) {
      patch.modelName = firstEnabledSelection(merged)
      patch.apiMode = null
    }
    updateConfig(patch)
  }

  return (
    <div className="space-y-4">
      {enablePrompt ? (
        <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
          {enablePrompt}
        </p>
      ) : null}
      {config.showLegacyProviderNotice === true ? (
        <p className="text-xs text-muted-foreground bg-secondary/50 border border-border rounded-lg px-3 py-2">
          {t(
            'Old API provider config is not imported. Re-add providers here. Config backup is in Data, History & Diagnostics.',
          )}{' '}
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => updateConfig({ showLegacyProviderNotice: false })}
          >
            {t('Dismiss')}
          </button>
        </p>
      ) : null}

      <SettingSection
        title={t('Default engine')}
        description={t('Answers everything unless a site or task track overrides it')}
      >
        <SettingRow label={t('Default engine')} hint={t('Select provider / model')}>
          <SearchableSelect
            value={selectedModelName}
            onChange={setDefaultEngine}
            options={engineOptions}
            placeholder={t('Select…')}
            searchPlaceholder={t('Search…')}
            minWidth="260px"
          />
        </SettingRow>
        <SettingRow
          label={t('Fast track engine')}
          hint={t('Used for selection explanations, translations, and quick rewrites')}
        >
          <SearchableSelect
            value={config.fastEngineSelection || ''}
            onChange={(value) => updateConfig({ fastEngineSelection: value || '' })}
            options={[
              { value: '', label: t('Follow default engine') },
              ...engineOptions,
            ]}
            placeholder={t('Follow default engine')}
            searchPlaceholder={t('Search…')}
            minWidth="260px"
          />
        </SettingRow>
        <SettingRow
          label={t('Deep track engine')}
          hint={t('Used for full-page summaries, PDF reading, multi-tab synthesis, and Deep Thinking upgrade')}
        >
          <SearchableSelect
            value={config.deepEngineSelection || ''}
            onChange={(value) => updateConfig({ deepEngineSelection: value || '' })}
            options={[
              { value: '', label: t('Follow default engine') },
              ...engineOptions,
            ]}
            placeholder={t('Follow default engine')}
            searchPlaceholder={t('Search…')}
            minWidth="260px"
          />
        </SettingRow>
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('API providers')}
        description={t('Custom providers and enabled models')}
      >
        <div className="space-y-2">
          {providers.map((provider) => (
            <L1ProviderRow
              key={provider.id}
              provider={provider}
              expanded={expandedId === provider.id}
              onToggle={() => setExpandedId((id) => (id === provider.id ? null : provider.id))}
              config={config}
              updateConfig={updateConfig}
              t={t}
            />
          ))}
          {adding ? (
            <AddProviderForm
              config={config}
              updateConfig={updateConfig}
              onAdded={(newId) => setExpandedId(newId)}
              onClose={() => setAdding(false)}
              t={t}
            />
          ) : (
            <button
              type="button"
              className="w-full h-10 rounded-xl border border-dashed border-border text-sm inline-flex items-center justify-center gap-1.5 hover:bg-secondary/60"
              onClick={() => setAdding(true)}
            >
              <Plus className="w-4 h-4" />
              {t('Add Provider')}
            </button>
          )}
        </div>
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('Web & Agent Engines')}
        description={t('Enabled engines also appear under Engines in the left navigation')}
      >
        <div className="space-y-2">
          <WebEngineRow
            title={t('ChatGPT Web')}
            enabled={config.chatgptWebEnabled !== false}
            onToggle={(value) => toggleWebEngine('chatgptWebEnabled', value)}
            onOpen={() => onOpenEngineTab?.('chatgptweb')}
            t={t}
          />
          <WebEngineRow
            title={t('Gemini Web')}
            enabled={config.geminiWebEnabled === true}
            onToggle={(value) => toggleWebEngine('geminiWebEnabled', value)}
            onOpen={() => onOpenEngineTab?.('geminiweb')}
            t={t}
          />
          <WebEngineRow
            title={t('Grok Web')}
            enabled={config.grokWebEnabled === true}
            onToggle={(value) => toggleWebEngine('grokWebEnabled', value)}
            onOpen={() => onOpenEngineTab?.('grokweb')}
            t={t}
          />
          <WebEngineRow
            title={t('DeepSeek Harness')}
            enabled={config.dshModuleEnabled === true}
            onToggle={(value) => toggleWebEngine('dshModuleEnabled', value)}
            onOpen={() => onOpenEngineTab?.('dsh')}
            t={t}
          />
        </div>
      </SettingSection>

      <DisclosureSection
        id="api-generation"
        title={t('API Generation Parameters')}
        summary={`${maxResponseTokenLengthValue.toLocaleString()} ${t('tokens')} · ${t('Context')} ${maxConversationContextLengthValue} · ${t('Temp')} ${temperatureValue}`}
        forceOpen={expandedSection === 'api-generation'}
        openNonce={openNonce}
      >
        {!l1Active && (
          <p className="text-xs text-muted-foreground bg-secondary/50 border border-border rounded-lg px-3 py-2">
            {t(
              'The current default engine is a web or agent engine. Web engines ignore Max Response Tokens, Context Length, and Temperature.',
            )}
          </p>
        )}
        <NumberRow
          label={t('Max Response Tokens')}
          hint={t('Maximum tokens in response (actual model/provider limits still apply)')}
          value={maxResponseTokenLengthValue}
          min={100}
          max={MAX_RESPONSE_TOKEN_LENGTH_LIMIT}
          step={100}
          onChange={(raw) =>
            updateConfig({
              maxResponseTokenLength: parseIntWithClamp(
                raw,
                maxResponseTokenLengthValue,
                100,
                MAX_RESPONSE_TOKEN_LENGTH_LIMIT,
              ),
            })
          }
        />
        <NumberRow
          label={t('Context Length')}
          hint={t('Conversation turns kept in API context')}
          value={maxConversationContextLengthValue}
          min={0}
          max={MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT}
          step={1}
          onChange={(raw) =>
            updateConfig({
              maxConversationContextLength: parseIntWithClamp(
                raw,
                maxConversationContextLengthValue,
                0,
                MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT,
              ),
            })
          }
        />
        <NumberRow
          label={t('Temperature')}
          hint={t('Response randomness (0-2)')}
          value={temperatureValue}
          min={0}
          max={2}
          step={0.1}
          onChange={(raw) =>
            updateConfig({ temperature: parseFloatWithClamp(raw, temperatureValue, 0, 2) })
          }
        />
        <ToggleRow
          label={t("Crop Text to ensure the input tokens do not exceed the model's limit")}
          checked={config.cropText}
          onChange={(value) => updateConfig({ cropText: value })}
        />
        <ToggleRow
          label={t('Regenerate the answer after switching model')}
          checked={config.autoRegenAfterSwitchModel}
          onChange={(value) => updateConfig({ autoRegenAfterSwitchModel: value })}
        />
      </DisclosureSection>
    </div>
  )
}

EnginesTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  onOpenEngineTab: PropTypes.func,
  enablePrompt: PropTypes.string,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
