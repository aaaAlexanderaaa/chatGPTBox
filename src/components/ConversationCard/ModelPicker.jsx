import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { Check, ChevronDown, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { engineSelectionLabel, getSelectionString } from '../../config/engine-selection.mjs'

export function ModelPicker({
  apiModes,
  session,
  disabled,
  isReady,
  notClampSize,
  autoRegenAfterSwitchModel,
  onSelectModel,
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (event) => {
      const container = containerRef.current
      if (!container) return
      const path = typeof event.composedPath === 'function' ? event.composedPath() : null
      const isInside =
        (Array.isArray(path) && path.includes(container)) || container.contains(event.target)
      if (!isInside) {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open])

  useEffect(() => {
    if (!open) return
    const id = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(id)
  }, [open])

  const options = useMemo(() => {
    const opts = apiModes
      .map((apiMode, index) => {
        const modelName = apiMode.engineSelection || apiMode.itemName
        const label = apiMode.displayName?.trim() || engineSelectionLabel(modelName, t)
        return label ? { id: `mode-${index}`, modelName, apiMode: null, label } : null
      })
      .filter(Boolean)

    const currentModelName = getSelectionString(session)
    if (currentModelName && !opts.some((o) => o.modelName === currentModelName)) {
      opts.unshift({
        id: 'session-current',
        modelName: currentModelName,
        apiMode: null,
        label: engineSelectionLabel(currentModelName, t),
      })
    }

    return opts
  }, [apiModes, session, t])

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => {
      const label = (opt.label || '').toLowerCase()
      const modelName = (opt.modelName || '').toLowerCase()
      return label.includes(q) || modelName.includes(q)
    })
  }, [options, query])

  const handleSelect = (opt) => {
    onSelectModel(opt)
    setOpen(false)
    setQuery('')
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        ...(notClampSize ? {} : { width: 0, flexGrow: 1 }),
      }}
    >
      <button
        type="button"
        className="normal-button"
        style={{ width: '100%', justifyContent: 'space-between' }}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={!isReady ? t('Stop the current response before changing connection') : ''}
        onClick={() => setOpen((v) => !v)}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {engineSelectionLabel(getSelectionString(session), t)}
        </span>
        <ChevronDown size={16} style={{ flexShrink: 0, opacity: 0.8 }} />
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: '6px',
            zIndex: 1000,
            minWidth: '260px',
            maxWidth: '420px',
            background: 'var(--popover)',
            border: '1px solid var(--border)',
            borderRadius: '0.75rem',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px',
              borderBottom: '1px solid var(--border)',
              background: 'var(--card)',
            }}
          >
            <Search size={16} style={{ opacity: 0.8 }} />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setOpen(false)
                  setQuery('')
                  containerRef.current?.querySelector('button.normal-button')?.focus()
                }
              }}
              aria-label={t('Search models')}
              placeholder={t('Search')}
              style={{
                width: '100%',
                height: '32px',
                border: '1px solid var(--border)',
                background: 'var(--input)',
                color: 'var(--foreground)',
                borderRadius: '0.5rem',
                padding: '0 10px',
                fontSize: '13px',
                outline: 'none',
              }}
            />
          </div>

          <div role="listbox" style={{ maxHeight: '300px', overflow: 'auto' }}>
            {filteredOptions.length === 0 ? (
              <div
                style={{
                  padding: '10px',
                  fontSize: '12px',
                  color: 'var(--muted-foreground)',
                }}
              >
                {t('No results')}
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const selected = getSelectionString(session) === opt.modelName
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    key={opt.id || opt.modelName}
                    onClick={() => handleSelect(opt)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      width: '100%',
                      padding: '10px 12px',
                      border: 'none',
                      background: selected ? 'var(--secondary)' : 'transparent',
                      color: 'var(--foreground)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '13px',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {opt.label}
                    </span>
                    {selected && (
                      <Check size={16} style={{ flexShrink: 0, color: 'var(--primary)' }} />
                    )}
                  </button>
                )
              })
            )}
          </div>
          <p
            className="text-xs"
            style={{
              padding: '8px 10px',
              margin: 0,
              fontSize: '11.5px',
              lineHeight: '1.45',
              color: 'var(--muted-foreground)',
              borderTop: '1px solid var(--border)',
            }}
          >
            {t(
              'Changing provider keeps this local transcript and starts a new remote conversation. API connections resend local history; web and agent connections receive only your next question. Models of the same provider keep their binding.',
            )}
            {autoRegenAfterSwitchModel && (
              <>
                {' '}
                <strong style={{ color: 'var(--foreground)' }}>
                  {t('The last question will be sent immediately after selection.')}
                </strong>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  )
}

ModelPicker.propTypes = {
  apiModes: PropTypes.array.isRequired,
  session: PropTypes.object.isRequired,
  disabled: PropTypes.bool,
  isReady: PropTypes.bool,
  notClampSize: PropTypes.bool,
  autoRegenAfterSwitchModel: PropTypes.bool,
  onSelectModel: PropTypes.func.isRequired,
}
