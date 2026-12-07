import PropTypes from 'prop-types'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Search } from 'lucide-react'
import { cn } from '../../utils/cn.mjs'

let nextSelectId = 0

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  allowCustomValue = false,
  minWidth = '160px',
}) {
  const { t } = useTranslation()
  const listboxId = useMemo(() => `searchable-select-${++nextSelectId}`, [])
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const inputRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [menuStyle, setMenuStyle] = useState(null)

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const viewportW = window.innerWidth || 1024
    const viewportH = window.innerHeight || 768
    const width = Math.max(rect.width || 220, 200)
    const maxWidth = Math.max(180, viewportW - 16)
    const finalWidth = Math.min(width, maxWidth)
    const left = Math.max(8, Math.min(rect.left, viewportW - finalWidth - 8))
    const spaceBelow = viewportH - rect.bottom - 8
    const spaceAbove = rect.top - 8
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow
    setMenuStyle({
      position: 'fixed',
      left: `${Math.round(left)}px`,
      width: `${Math.round(finalWidth)}px`,
      ...(openUpward
        ? { bottom: `${Math.round(viewportH - rect.top + 6)}px` }
        : { top: `${Math.round(rect.bottom + 6)}px` }),
      zIndex: 1200,
    })
  }, [])

  const selected = useMemo(() => options.find((opt) => opt.value === value), [options, value])

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => {
      const label = (opt.label || '').toLowerCase()
      const val = (opt.value || '').toLowerCase()
      return label.includes(q) || val.includes(q)
    })
  }, [options, query])

  const customValue = useMemo(() => {
    if (!allowCustomValue) return null
    const raw = query.trim()
    if (!raw) return null
    const exists = options.some((opt) => opt.value === raw)
    return exists ? null : raw
  }, [allowCustomValue, options, query])

  const selectableItems = useMemo(() => {
    const items = []
    if (customValue) items.push({ value: customValue, custom: true })
    for (const opt of filteredOptions) items.push({ value: opt.value, opt })
    return items
  }, [customValue, filteredOptions])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  useEffect(() => {
    if (!open) return
    const el = menuRef.current?.querySelector(`#${listboxId}-opt-${activeIndex}`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, listboxId, open])

  useLayoutEffect(() => {
    if (!open) return
    updateMenuPosition()
    window.addEventListener('resize', updateMenuPosition)
    window.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateMenuPosition)
      window.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [open, updateMenuPosition])

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (event) => {
      const target = event.target
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
      setQuery('')
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open])

  useEffect(() => {
    if (!open) return
    const id = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(id)
  }, [open])

  const applyValue = (nextValue) => {
    onChange(nextValue)
    setOpen(false)
    setQuery('')
  }

  const dropdownMenu = open && (
    <div
      ref={menuRef}
      style={menuStyle || undefined}
      className={cn(
        menuStyle ? '' : 'absolute z-[1000] mt-2 w-full',
        'rounded-lg border border-border bg-popover shadow-lg overflow-hidden',
      )}
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-card/50">
        <Search className="w-4 h-4 text-muted-foreground" />
        <input
          ref={inputRef}
          role="combobox"
          aria-label={searchPlaceholder}
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={
            selectableItems[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return
            if (e.key === 'Escape') {
              e.preventDefault()
              setOpen(false)
              setQuery('')
              triggerRef.current?.focus()
            } else if (e.key === 'ArrowDown' && selectableItems.length > 0) {
              e.preventDefault()
              setActiveIndex((index) => (index + 1) % selectableItems.length)
            } else if (e.key === 'ArrowUp' && selectableItems.length > 0) {
              e.preventDefault()
              setActiveIndex(
                (index) => (index - 1 + selectableItems.length) % selectableItems.length,
              )
            } else if (e.key === 'Enter') {
              const chosen = selectableItems[activeIndex]
              if (chosen) {
                e.preventDefault()
                applyValue(chosen.value)
              }
            }
          }}
          placeholder={searchPlaceholder}
          className={cn(
            'w-full bg-transparent outline-none text-sm text-foreground placeholder:text-muted-foreground',
          )}
        />
      </div>

      <div id={listboxId} className="max-h-64 overflow-auto" role="listbox">
        {customValue && (
          <button
            id={`${listboxId}-opt-0`}
            type="button"
            role="option"
            aria-selected={false}
            onClick={() => applyValue(customValue)}
            className={cn(
              'w-full px-3 py-2 text-left text-sm hover:bg-secondary/60 transition-colors',
              activeIndex === 0 ? 'bg-secondary/60' : undefined,
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="truncate">{t('Use "{{value}}"', { value: customValue })}</span>
            </div>
          </button>
        )}

        {filteredOptions.length === 0 ? (
          <div className="px-3 py-3 text-sm text-muted-foreground">{t('No results')}</div>
        ) : (
          filteredOptions.map((opt, idx) => {
            const isSelected = opt.value === value
            const itemIndex = customValue ? idx + 1 : idx
            return (
              <button
                id={`${listboxId}-opt-${itemIndex}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                key={opt.value}
                onClick={() => applyValue(opt.value)}
                className={cn(
                  'w-full px-3 py-2 text-left text-sm hover:bg-secondary/60 transition-colors',
                  isSelected ? 'bg-secondary/40' : undefined,
                  activeIndex === itemIndex ? 'bg-secondary/60' : undefined,
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                </div>
                {opt.value !== opt.label && (
                  <div className="text-xs text-muted-foreground truncate">{opt.value}</div>
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )

  return (
    <div className="relative" ref={containerRef} style={{ minWidth }}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'h-9 w-full pl-3 pr-8 text-sm bg-input border border-border rounded-lg',
          'focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary',
          'cursor-pointer text-foreground transition-all text-left',
        )}
      >
        <span className={cn('block truncate', !selected ? 'text-muted-foreground' : undefined)}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
      </button>

      {dropdownMenu &&
        (typeof document !== 'undefined' && document.body
          ? createPortal(dropdownMenu, document.body)
          : dropdownMenu)}
    </div>
  )
}

SearchableSelect.propTypes = {
  value: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  options: PropTypes.arrayOf(
    PropTypes.shape({
      value: PropTypes.string.isRequired,
      label: PropTypes.string.isRequired,
    }),
  ).isRequired,
  placeholder: PropTypes.string,
  searchPlaceholder: PropTypes.string,
  allowCustomValue: PropTypes.bool,
  minWidth: PropTypes.string,
}
