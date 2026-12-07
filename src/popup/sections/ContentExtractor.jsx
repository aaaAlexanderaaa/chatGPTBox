import { useTranslation } from 'react-i18next'
import PropTypes from 'prop-types'
import { useMemo, useState } from 'react'
import { Pencil, Trash2, Plus, Search } from 'lucide-react'
import { defaultExtractor } from '../../config/extractors.mjs'
import { CONFIG_LIMITS } from '../../config/limits.mjs'
import { parseIntWithClamp } from '../../utils/index.mjs'
import { NumberRow, SettingSection } from '../components/SettingComponents.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Input } from '../../components/ui/Input.jsx'
import { SelectField } from '../components/SelectField.jsx'
import { Toggle } from '../../components/ui/Toggle.jsx'

ContentExtractor.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}

const extractionMethods = [
  {
    key: 'auto',
    label: 'Smart Auto',
    desc: 'Automatically detect main content using multiple strategies',
  },
  {
    key: 'selectors',
    label: 'CSS Selectors',
    desc: 'Extract content from specific elements you define',
  },
  {
    key: 'readability',
    label: 'Article Mode',
    desc: 'Best for blog posts and news articles',
  },
  {
    key: 'largest',
    label: 'Largest Block',
    desc: 'Find the biggest content area on the page',
  },
]

const fieldLabelClass = 'block text-xs font-medium text-foreground mb-1.5'
const hintClass = 'text-xs text-muted-foreground mb-1.5'
const codeClass =
  'px-1.5 py-0.5 rounded-md bg-secondary/70 border border-border/60 text-foreground font-mono text-[11px]'

export function ContentExtractor({ config, updateConfig }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [editingExtractor, setEditingExtractor] = useState(() => ({ ...defaultExtractor }))
  const [editingIndex, setEditingIndex] = useState(-1)
  const [filterQuery, setFilterQuery] = useState('')

  const customExtractors = config.customContentExtractors || []
  const namedExtractors = useMemo(
    () =>
      customExtractors
        .map((extractor, index) => ({ extractor, index }))
        .filter(({ extractor }) => Boolean(extractor?.name)),
    [customExtractors],
  )
  const visibleExtractors = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    if (!q) return namedExtractors
    return namedExtractors.filter(({ extractor, index }) => {
      if (editing && editingIndex === index) return true
      return `${extractor.name} ${extractor.urlPattern} ${extractor.selectors || ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [namedExtractors, filterQuery, editing, editingIndex])

  const pageContextMaxChars = parseIntWithClamp(
    config.pageContextMaxChars,
    CONFIG_LIMITS.pageContextMaxChars.default,
    CONFIG_LIMITS.pageContextMaxChars.min,
    CONFIG_LIMITS.pageContextMaxChars.max,
  )

  const methodLabel = (key) => {
    const found = extractionMethods.find((m) => m.key === (key || 'auto'))
    return t(found?.label || 'Smart Auto')
  }

  const editingComponent = (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      {errorMessage && (
        <div
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-foreground"
          role="alert"
        >
          {errorMessage}
        </div>
      )}

      <div>
        <label className={fieldLabelClass}>
          {t('Name')} <span className="text-destructive">*</span>
        </label>
        <Input
          type="text"
          placeholder={t('e.g., My Blog, News Site')}
          value={editingExtractor.name}
          onChange={(e) => setEditingExtractor({ ...editingExtractor, name: e.target.value })}
        />
      </div>

      <div>
        <label className={fieldLabelClass}>
          {t('URL Pattern')} <span className="text-destructive">*</span>
        </label>
        <p className={hintClass}>
          {t(
            'Match websites by URL. Use simple text like "example.com" or regex like "blog\\..*\\.org"',
          )}
        </p>
        <Input
          type="text"
          placeholder="example.com"
          value={editingExtractor.urlPattern}
          onChange={(e) => setEditingExtractor({ ...editingExtractor, urlPattern: e.target.value })}
        />
      </div>

      <div>
        <label className={fieldLabelClass}>{t('Extraction Method')}</label>
        <SelectField
          value={editingExtractor.method || 'auto'}
          onChange={(value) => setEditingExtractor({ ...editingExtractor, method: value })}
          options={extractionMethods.map((method) => ({
            value: method.key,
            label: t(method.label),
          }))}
          className="w-full"
        />
        <p className={hintClass} style={{ marginTop: '6px' }}>
          {t(
            extractionMethods.find((m) => m.key === (editingExtractor.method || 'auto'))?.desc ||
              extractionMethods[0].desc,
          )}
        </p>
      </div>

      {(editingExtractor.method === 'selectors' ||
        editingExtractor.method === 'auto' ||
        !editingExtractor.method) && (
        <div>
          <label className={fieldLabelClass}>
            {t('Content Selectors')}
            {editingExtractor.method === 'selectors' && <span className="text-destructive">*</span>}
          </label>
          <p className={hintClass}>
            {editingExtractor.method === 'selectors'
              ? t(
                  'Target specific content areas (e.g., "main article", ".post-content"). Avoid broad selectors like "p".',
                )
              : t('Optional: target specific areas. Leave empty for best auto-detection.')}
          </p>
          <Input
            type="text"
            placeholder="article, .post-content, #main-content"
            value={editingExtractor.selectors}
            onChange={(e) =>
              setEditingExtractor({ ...editingExtractor, selectors: e.target.value })
            }
          />
        </div>
      )}

      <div>
        <label className={fieldLabelClass}>{t('Exclude Elements')}</label>
        <p className={hintClass}>
          {t('Remove these elements before extraction (ads, sidebars, navigation, etc.)')}
        </p>
        <Input
          type="text"
          placeholder=".sidebar, .comments, .ads, nav, footer"
          value={editingExtractor.excludeSelectors}
          onChange={(e) =>
            setEditingExtractor({ ...editingExtractor, excludeSelectors: e.target.value })
          }
        />
      </div>

      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={(e) => {
            e.preventDefault()
            setEditing(false)
            setErrorMessage('')
          }}
        >
          {t('Cancel')}
        </Button>
        <Button
          size="sm"
          type="submit"
          onClick={async (e) => {
            e.preventDefault()
            if (!editingExtractor.name) {
              setErrorMessage(t('Name is required'))
              return
            }
            if (!editingExtractor.urlPattern) {
              setErrorMessage(t('URL Pattern is required'))
              return
            }
            try {
              new RegExp(editingExtractor.urlPattern)
            } catch (err) {
              setErrorMessage(t('Invalid URL pattern'))
              return
            }
            if (editingExtractor.method === 'selectors' && !editingExtractor.selectors) {
              setErrorMessage(t('Content Selectors are required for CSS Selectors method'))
              return
            }

            const newExtractors = [...customExtractors]
            if (editingIndex === -1) {
              newExtractors.push(editingExtractor)
            } else {
              newExtractors[editingIndex] = editingExtractor
            }
            await updateConfig({ customContentExtractors: newExtractors })
            setEditing(false)
            setErrorMessage('')
          }}
        >
          {t('Save')}
        </Button>
      </div>
    </div>
  )

  return (
    <SettingSection
      description={t('What page content gets sent to the AI for page-aware functions')}
    >
      <div className="space-y-4">
        <NumberRow
          label={t('Max page context characters')}
          hint={t('Upper bound on extracted page text sent to the AI (4,000–200,000)')}
          value={pageContextMaxChars}
          min={CONFIG_LIMITS.pageContextMaxChars.min}
          max={CONFIG_LIMITS.pageContextMaxChars.max}
          step={1000}
          onChange={(raw) =>
            updateConfig({
              pageContextMaxChars: parseIntWithClamp(
                raw,
                pageContextMaxChars,
                CONFIG_LIMITS.pageContextMaxChars.min,
                CONFIG_LIMITS.pageContextMaxChars.max,
              ),
            })
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          {namedExtractors.length > 3 || Boolean(filterQuery) ? (
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={filterQuery}
                onInput={(e) => setFilterQuery(e.currentTarget.value)}
                placeholder={t('Filter extractors…')}
                aria-label={t('Filter extractors…')}
                className="w-full h-8 pl-8 pr-2.5 text-xs bg-input border border-border rounded-lg text-foreground placeholder:text-muted-foreground"
              />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground flex-1 min-w-[200px]">
              {t(
                'Define custom rules for specific websites. Rules are matched by URL pattern and override default extraction.',
              )}
            </p>
          )}
          {!editing && (
            <Button
              size="sm"
              className="shrink-0"
              onClick={(e) => {
                e.preventDefault()
                setEditing(true)
                setEditingExtractor({ ...defaultExtractor })
                setEditingIndex(-1)
                setErrorMessage('')
              }}
            >
              <Plus className="w-4 h-4" />
              {t('New')}
            </Button>
          )}
        </div>

        {editing && editingIndex === -1 && editingComponent}

        {namedExtractors.length === 0 && !editing ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
            {t('No custom extractors defined. Click "New" to create one.')}
          </div>
        ) : visibleExtractors.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-xs text-muted-foreground">
            <span>{t('No results')}</span>
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                className="text-primary hover:underline"
              >
                {t('Clear filter')}
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-border divide-y divide-border/70 bg-card max-h-[320px] overflow-y-auto">
            {visibleExtractors.map(({ extractor, index }) =>
              editing && editingIndex === index ? (
                <div key={index} className="p-3">
                  {editingComponent}
                </div>
              ) : (
                <div
                  key={index}
                  className="px-3 py-2 space-y-1 hover:bg-secondary/30 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-sm font-medium text-foreground truncate">
                        {extractor.name}
                      </span>
                      <code className={codeClass}>{extractor.urlPattern}</code>
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[10.5px] text-muted-foreground">
                        {methodLabel(extractor.method)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                        title={t('Edit')}
                        aria-label={t('Edit')}
                        onClick={(e) => {
                          e.preventDefault()
                          setEditing(true)
                          setEditingExtractor(extractor)
                          setEditingIndex(index)
                          setErrorMessage('')
                        }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={editing}
                        className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 disabled:opacity-40 transition-colors"
                        title={t('Delete')}
                        aria-label={t('Delete')}
                        onClick={async (e) => {
                          e.preventDefault()
                          if (editing) return
                          const newExtractors = [...customExtractors]
                          newExtractors.splice(index, 1)
                          await updateConfig({ customContentExtractors: newExtractors })
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <Toggle
                        checked={extractor.active !== false}
                        aria-label={extractor.name}
                        onChange={async (checked) => {
                          const newExtractors = [...customExtractors]
                          newExtractors[index] = { ...extractor, active: checked }
                          await updateConfig({ customContentExtractors: newExtractors })
                        }}
                      />
                    </div>
                  </div>
                  {(extractor.selectors || extractor.excludeSelectors) && (
                    <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                      {extractor.selectors && (
                        <span>
                          {t('Selectors')}: <code className={codeClass}>{extractor.selectors}</code>
                        </span>
                      )}
                      {extractor.excludeSelectors && (
                        <span>
                          {t('Exclude')}:{' '}
                          <code className={codeClass}>{extractor.excludeSelectors}</code>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ),
            )}
          </div>
        )}
      </div>
    </SettingSection>
  )
}
