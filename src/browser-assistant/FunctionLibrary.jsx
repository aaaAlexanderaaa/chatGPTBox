import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { SettingSection, ToggleRow } from '../popup/components/SettingComponents.jsx'
import { Button } from '../components/ui/Button.jsx'
import { Input, Textarea } from '../components/ui/Input.jsx'
import { Toggle } from '../components/ui/Toggle.jsx'
import { downloadJsonFile } from '../popup/file-transfer.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { listEnabledEngineSelections } from '../config/engine-selection.mjs'
import { promptTemplateVariables } from '../utils/prompt-template-context.mjs'
import { IconSelect } from '../popup/components/IconSelect.jsx'
import { FUNCTION_ICONS } from './icons.mjs'
import {
  createFunction,
  validateFunction,
  importFunctions,
  exportFunctions,
  INPUT_SCOPES,
  OUTPUT_MODES,
  SCOPE_LABELS,
  OUTPUT_LABELS,
} from './functions.mjs'
import {
  FUNCTION_ENTRIES,
  DEFAULT_ENTRIES,
  listFunctions,
  localizeFunction,
  updateFunctionPatch,
  saveFunctionPatch,
  deleteFunctionPatch,
} from './catalog.mjs'

const SELECT_CLASS =
  'w-full h-10 px-3 text-sm bg-input border border-border rounded-lg text-foreground'

const PRIMARY_TEMPLATE_VARS = ['selection', 'content', 'title', 'url', 'language']
const EXTRA_TEMPLATE_VARS = promptTemplateVariables.filter(
  (key) => !PRIMARY_TEMPLATE_VARS.includes(key) && !['fullHtml', 'bodyHtml'].includes(key),
)

const SCOPE_FILTER_PILLS = [
  { id: 'all', label: 'All' },
  { id: 'selection', label: SCOPE_LABELS.selection },
  { id: 'page', label: SCOPE_LABELS.page },
  { id: 'input', label: SCOPE_LABELS.input },
  { id: 'url', label: SCOPE_LABELS.url },
]

export function FunctionLibrary({ config, updateConfig, configReadState = 'ready' }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [scopeFilter, setScopeFilter] = useState('all')
  const [editingAt, setEditingAt] = useState(null)
  const [pending, setPending] = useState(false)
  const persisting = useRef(false)
  const [editingTitle, setEditingTitle] = useState('Edit function')
  const formRef = useRef(null)
  const promptRef = useRef(null)
  const returnFocus = useRef(null)
  const searchRef = useRef(null)
  useEffect(() => {
    if (editing) formRef.current?.querySelector('input')?.focus()
    else if (returnFocus.current) {
      const target = returnFocus.current.isConnected ? returnFocus.current : searchRef.current
      target?.focus()
    }
  }, [editing?.id])
  const closeEditor = () => {
    setEditing(null)
    setEditingAt(null)
    setError('')
  }
  const insertVariable = (key) => {
    const input = promptRef.current
    const start = input?.selectionStart ?? editing.prompt.length
    const end = input?.selectionEnd ?? start
    const variable = `{{${key}}}`
    field({ prompt: editing.prompt.slice(0, start) + variable + editing.prompt.slice(end) })
    requestAnimationFrame(() => {
      input?.focus({ preventScroll: true })
      input?.setSelectionRange(start + variable.length, start + variable.length)
    })
  }
  const functions = listFunctions(config, { includeDisabled: true })
  const engines = listEnabledEngineSelections(config)
  const canReorder = !query.trim() && scopeFilter === 'all'
  const visibleFunctions = functions.filter((item) => {
    if (item.id === editingAt) return true
    if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false
    const value = localizeFunction(item, t)
    return `${value.name} ${value.prompt} ${t(SCOPE_LABELS[item.scope])}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase())
  })
  const persist = async (patch) => {
    // Reserve file reads too, and guard submissions before the disabled state renders.
    if (persisting.current || configReadState !== 'ready') return false
    persisting.current = true
    setPending(true)
    try {
      await updateConfig(typeof patch === 'function' ? await patch() : patch)
      await Browser.runtime.sendMessage({ type: RuntimeMessage.RefreshMenu }).catch(() => {})
      setError('')
      return true
    } catch (error) {
      setError(error instanceof SyntaxError ? 'Unsupported function file' : error.message)
      return false
    } finally {
      persisting.current = false
      setPending(false)
    }
  }
  const moveFunction = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= functions.length) return
    const order = functions.map((fn) => fn.id)
    const [moved] = order.splice(index, 1)
    order.splice(target, 0, moved)
    void persist({ browserFunctionOrder: order })
  }
  const field = (patch) => setEditing((previous) => ({ ...previous, ...patch }))
  const edit = (item, copy = false) => {
    returnFocus.current = document.activeElement
    setEditingAt(item.id)
    setEditingTitle(
      copy
        ? 'Duplicate function'
        : item.source === 'builtin'
        ? 'Customize function'
        : 'Edit function',
    )
    const value = localizeFunction(item, t)
    setEditing(
      copy || item.source === 'builtin'
        ? { ...createFunction({ ...value, id: undefined }), source: 'custom' }
        : value,
    )
    setError('')
  }
  const editor = editing && (
    <form
      ref={formRef}
      aria-label={t('Edit function')}
      className="space-y-4 rounded-xl border border-primary/30 bg-secondary/20 p-4"
      onSubmit={async (event) => {
        event.preventDefault()
        try {
          validateFunction(editing)
          const { patch } = saveFunctionPatch(config, editing)
          if (await persist(patch)) closeEditor()
        } catch (error) {
          setError(error.message)
        }
      }}
    >
      <h4 className="text-sm font-semibold text-foreground">{t(editingTitle)}</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-sm">
          {t('Function name')}
          <Input value={editing.name} onChange={(event) => field({ name: event.target.value })} />
        </label>
        <label className="block text-sm">
          {t('Icon')}
          <IconSelect
            triggerClassName="min-w-0 w-full"
            value={editing.iconKey || 'ask'}
            onChange={(iconKey) => field({ iconKey })}
            options={Object.entries(FUNCTION_ICONS).map(([value, item]) => ({
              value,
              Icon: item.Icon,
              label: t(item.label),
            }))}
          />
        </label>
      </div>
      <label className="block text-sm">
        {t('Instruction')}
        <Textarea
          ref={promptRef}
          rows={5}
          value={editing.prompt}
          onChange={(event) => field({ prompt: event.target.value })}
        />
      </label>
      <ToggleRow
        label={t('Use prompt template')}
        checked={editing.template === true}
        onChange={(template) => field({ template })}
      />
      {editing.template && (
        <div className="space-y-2 rounded-lg border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">
            {t(
              'Insert a variable at the cursor. Without a material variable, the selected material is appended automatically.',
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {PRIMARY_TEMPLATE_VARS.map((key) => (
              <Button
                key={key}
                size="sm"
                variant="outline"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertVariable(key)}
              >
                {`{{${key}}}`}
              </Button>
            ))}
          </div>
          {EXTRA_TEMPLATE_VARS.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">{t('More variables')}</summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {EXTRA_TEMPLATE_VARS.map((key) => (
                  <Button
                    key={key}
                    size="sm"
                    variant="outline"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insertVariable(key)}
                  >
                    {`{{${key}}}`}
                  </Button>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-sm">
          {t('Material to send')}
          <select
            className={SELECT_CLASS}
            value={editing.scope}
            onChange={(event) =>
              field({ scope: event.target.value, output: 'chat', selectionOrPage: false })
            }
          >
            {INPUT_SCOPES.map((scope) => (
              <option key={scope} value={scope}>
                {t(SCOPE_LABELS[scope])}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          {t('Result')}
          <select
            className={SELECT_CLASS}
            value={editing.output}
            onChange={(event) => field({ output: event.target.value })}
          >
            {OUTPUT_MODES.map((mode) => (
              <option
                key={mode}
                value={mode}
                disabled={
                  (mode === 'replacement' && editing.scope !== 'input') ||
                  (mode === 'annotations' && !['page', 'selection'].includes(editing.scope))
                }
              >
                {t(OUTPUT_LABELS[mode])}
              </option>
            ))}
          </select>
        </label>
      </div>
      {editing.scope === 'selection' && (
        <ToggleRow
          label={t('Use page text when nothing is selected')}
          checked={editing.selectionOrPage === true}
          onChange={(selectionOrPage) => field({ selectionOrPage })}
        />
      )}
      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          {t('Connection and entries')}
        </summary>
        <label className="block text-sm mt-3">
          {t('AI connection')}
          <select
            className={SELECT_CLASS}
            value={editing.engine || ''}
            onChange={(event) => field({ engine: event.target.value })}
          >
            <option value="">{t('Follow page default')}</option>
            {editing.engine && !engines.some((item) => item.value === editing.engine) && (
              <option value={editing.engine}>
                {editing.engine} ({t('Unavailable')})
              </option>
            )}
            {engines.map((engine) => (
              <option key={engine.value} value={engine.value}>
                {engine.value}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="space-y-2 mt-3">
          <legend className="text-xs font-medium text-muted-foreground">{t('Available in')}</legend>
          {FUNCTION_ENTRIES.map((entry) => (
            <label key={entry.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={(editing.entries || DEFAULT_ENTRIES).includes(entry.id)}
                onChange={(event) => {
                  const entries = (editing.entries || DEFAULT_ENTRIES).filter(
                    (id) => id !== entry.id,
                  )
                  if (event.target.checked) entries.push(entry.id)
                  field({ entries })
                }}
              />
              {t(entry.label)}
            </label>
          ))}
        </fieldset>
      </details>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {t(error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={pending}>
          {t(pending ? 'Saving...' : 'Save')}
        </Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={closeEditor}>
          {t('Cancel')}
        </Button>
      </div>
    </form>
  )
  return (
    <SettingSection
      title={t('Functions')}
      description={t(
        'Choose what AI does, what material it uses, and where the function appears. All entries use the same functions.',
      )}
    >
      {configReadState !== 'ready' && (
        <p role={configReadState === 'error' ? 'alert' : 'status'}>
          {t(
            configReadState === 'error'
              ? 'Saved functions could not be loaded. Reload settings before editing.'
              : 'Loading saved functions...',
          )}
          {configReadState === 'error' && (
            <Button onClick={() => window.location.reload()}>{t('Reload settings')}</Button>
          )}
        </p>
      )}
      <fieldset
        disabled={pending || configReadState !== 'ready'}
        aria-busy={pending}
        aria-label={t('Functions')}
        className="min-w-0 space-y-3 disabled:opacity-60"
      >
        <ToggleRow
          label={t('Show function picker')}
          checked={config.browserAssistantEnabled !== false}
          onChange={(enabled) => persist({ browserAssistantEnabled: enabled })}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={pending}
            onClick={() => {
              returnFocus.current = document.activeElement
              setEditingAt(null)
              setEditingTitle('New function')
              setEditing(
                createFunction({
                  name: t('My function'),
                  prompt: t('Explain the important points.'),
                }),
              )
              setError('')
            }}
          >
            {t('New function')}
          </Button>
          <label className="inline-flex cursor-pointer items-center rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-secondary/60">
            {t('Import functions')}
            <input
              className="sr-only"
              type="file"
              accept="application/json,.json"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                await persist(async () => {
                  if (file.size > 2_000_000) throw new Error('Function file is too large')
                  return {
                    browserAssistantFunctions: importFunctions(
                      await file.text(),
                      config.browserAssistantFunctions || [],
                    ),
                  }
                })
              }}
            />
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={!functions.some((item) => item.source !== 'builtin')}
            onClick={() =>
              downloadJsonFile(
                JSON.parse(exportFunctions(functions.filter((item) => item.source !== 'builtin'))),
                'chatgptbox-functions.json',
              )
            }
          >
            {t('Export functions')}
          </Button>
        </div>
        {editing && !editingAt && editor}

        {/* Search + Scope Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[200px]">
            <Input
              ref={searchRef}
              type="search"
              aria-label={t('Search functions')}
              placeholder={t('Search functions')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('Filter by material')}>
            {SCOPE_FILTER_PILLS.map((pill) => {
              const active = scopeFilter === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setScopeFilter(pill.id)}
                  className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                    active
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(pill.label)}
                </button>
              )
            })}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums" role="status">
            {visibleFunctions.length} / {functions.length}
          </span>
        </div>

        {!visibleFunctions.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground">
            <span>{t('No matching functions. Try another search or create a function.')}</span>
            {(query.trim() || scopeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setScopeFilter('all')
                }}
                className="text-xs text-primary hover:underline"
              >
                {t('Clear filter')}
              </button>
            )}
          </div>
        )}

        <div
          className={`rounded-xl border border-border divide-y divide-border/70 bg-card ${
            editingAt ? '' : 'max-h-[520px] overflow-y-auto'
          }`}
        >
          {visibleFunctions.map((item, idx) => {
            const value = localizeFunction(item, t)
            const Icon = (FUNCTION_ICONS[item.iconKey] || FUNCTION_ICONS.ask).Icon
            return (
              <div
                key={item.id}
                data-function-id={item.id}
                className="px-3 py-2 hover:bg-secondary/30 transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <Icon size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-foreground truncate">
                        {value.name}
                      </span>
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[10.5px] text-muted-foreground">
                        {t(
                          item.selectionOrPage ? 'Selection or page text' : SCOPE_LABELS[item.scope],
                        )}
                      </span>
                      <span className="rounded-full bg-secondary/60 px-2 py-0.5 text-[10.5px] text-muted-foreground">
                        {t(OUTPUT_LABELS[item.output])}
                      </span>
                      {item.source !== 'builtin' && (
                        <span className="rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[10.5px] text-primary">
                          {t('Custom')}
                        </span>
                      )}
                    </div>
                    <details className="mt-0.5 text-[11px] text-muted-foreground">
                      <summary className="cursor-pointer hover:text-foreground">
                        {t('Available in')}:{' '}
                        {item.entries.length
                          ? item.entries
                              .map((id) =>
                                t(FUNCTION_ENTRIES.find((entry) => entry.id === id)?.label || id),
                              )
                              .join(' · ')
                          : t('No entries selected')}
                      </summary>
                      <div className="mt-1.5 flex flex-wrap gap-3">
                        {FUNCTION_ENTRIES.map((entry) => (
                          <label key={entry.id} className="flex items-center gap-1 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={item.entries.includes(entry.id)}
                              onChange={(event) => {
                                const entries = item.entries.filter((id) => id !== entry.id)
                                if (event.target.checked) entries.push(entry.id)
                                void persist(updateFunctionPatch(config, item, { entries }))
                              }}
                            />
                            {t(entry.label)}
                          </label>
                        ))}
                      </div>
                    </details>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {canReorder && (
                      <>
                        <button
                          type="button"
                          aria-label={t('Move up')}
                          title={t('Move up')}
                          disabled={idx === 0}
                          onClick={() => moveFunction(idx, -1)}
                          className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('Move down')}
                          title={t('Move down')}
                          disabled={idx === functions.length - 1}
                          onClick={() => moveFunction(idx, 1)}
                          className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => edit(item)}
                      className="px-2 py-1 text-xs rounded-md border border-border text-foreground hover:bg-secondary"
                    >
                      {t(item.source === 'builtin' ? 'Customize' : 'Edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => edit(item, true)}
                      className="px-2 py-1 text-xs rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                    >
                      {t('Duplicate')}
                    </button>
                    {item.source !== 'builtin' && (
                      <button
                        type="button"
                        onClick={() => persist(deleteFunctionPatch(config, item))}
                        className="px-2 py-1 text-xs rounded-md border border-border text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      >
                        {t('Delete')}
                      </button>
                    )}
                    <Toggle
                      aria-label={value.name}
                      checked={item.enabled !== false}
                      onChange={(enabled) => persist(updateFunctionPatch(config, item, { enabled }))}
                    />
                  </div>
                </div>
                {editingAt === item.id && <div className="mt-3">{editor}</div>}
              </div>
            )
          })}
        </div>
        {error && !editing && (
          <p className="text-sm text-destructive" role="alert">
            {t(error)}
          </p>
        )}
      </fieldset>
    </SettingSection>
  )
}
FunctionLibrary.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  configReadState: PropTypes.string,
}
