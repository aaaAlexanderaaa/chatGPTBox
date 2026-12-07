import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '../../utils/cn.mjs'
import { Toggle } from '../../components/ui/Toggle.jsx'
import { Input } from '../../components/ui/Input.jsx'

let nextControlId = 0

/**
 * SettingRow - A row in the settings panel
 * Layout: Label + hint on left, control on right
 */
export function SettingRow({ label, hint, htmlFor, action, children, className }) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2', className)}>
      <div className="flex items-center gap-2 min-w-0 flex-1 basis-52">
        <div className="min-w-0">
          {htmlFor ? (
            <label htmlFor={htmlFor} className="block text-sm font-medium text-foreground">
              {label}
            </label>
          ) : (
            <p className="text-sm font-medium text-foreground">{label}</p>
          )}
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="shrink-0 max-w-full">{children}</div>
    </div>
  )
}

SettingRow.propTypes = {
  label: PropTypes.string.isRequired,
  hint: PropTypes.string,
  htmlFor: PropTypes.string,
  action: PropTypes.node,
  children: PropTypes.node,
  className: PropTypes.string,
}

/**
 * SettingSection - A group of settings with a title and optional description
 */
export function SettingSection({ id, title, description, children, className }) {
  return (
    <div id={id} className={cn('space-y-4', className)}>
      {(title || description) && (
        <div className="mb-3">
          {title && (
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              {title}
            </h3>
          )}
          {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
        </div>
      )}
      <div className="space-y-3">{children}</div>
    </div>
  )
}

SettingSection.propTypes = {
  id: PropTypes.string,
  title: PropTypes.string,
  description: PropTypes.string,
  children: PropTypes.node,
  className: PropTypes.string,
}

/**
 * ToggleRow - A setting row with a toggle switch
 */
export function ToggleRow({ label, hint, checked, defaultChecked, onChange, className }) {
  const id = useMemo(() => `setting-toggle-${++nextControlId}`, [])
  return (
    <div className={cn('flex items-center justify-between gap-4 py-2', className)}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm text-foreground cursor-pointer">
          {label}
        </label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Toggle
        id={id}
        aria-label={label}
        checked={checked}
        defaultChecked={defaultChecked}
        onChange={onChange}
      />
    </div>
  )
}

ToggleRow.propTypes = {
  label: PropTypes.string.isRequired,
  hint: PropTypes.string,
  checked: PropTypes.bool,
  defaultChecked: PropTypes.bool,
  onChange: PropTypes.func,
  className: PropTypes.string,
}

/**
 * NumberRow - A setting row with a clamped numeric input
 */
export function NumberRow({ label, hint, value, min, max, step, onChange, className }) {
  const id = useMemo(() => `setting-number-${++nextControlId}`, [])
  return (
    <SettingRow label={label} hint={hint} htmlFor={id} className={className}>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-24 text-right"
      />
    </SettingRow>
  )
}

NumberRow.propTypes = {
  label: PropTypes.string.isRequired,
  hint: PropTypes.string,
  value: PropTypes.number.isRequired,
  min: PropTypes.number,
  max: PropTypes.number,
  step: PropTypes.number,
  onChange: PropTypes.func.isRequired,
  className: PropTypes.string,
}

/**
 * ToggleSwitch - re-exported kit toggle under the legacy name so existing
 * tab code keeps working.
 */
export { Toggle as ToggleSwitch }

/**
 * Divider - A horizontal line separator
 */
export function Divider({ className }) {
  return <div className={cn('border-t border-border my-4', className)} />
}

Divider.propTypes = {
  className: PropTypes.string,
}

/**
 * DisclosureSection - Progressive-disclosure drawer that stays collapsed by default
 * and surfaces a live value summary on the right so power-user controls stay reachable
 * without bloating the first screen.
 */
export function DisclosureSection({
  id,
  title,
  summary,
  defaultOpen = false,
  forceOpen = false,
  openNonce = 0,
  children,
  className,
}) {
  const [open, setOpen] = useState(defaultOpen || forceOpen)

  useEffect(() => {
    if (forceOpen) setOpen(true)
  }, [forceOpen, openNonce])

  return (
    <div
      id={id}
      className={cn(
        'rounded-xl border border-border bg-card overflow-hidden transition-colors',
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-secondary/50 transition-colors"
      >
        <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
          {open ? (
            <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
          )}
          <span>{title}</span>
        </span>
        {summary && (
          <span className="text-xs text-muted-foreground tabular-nums truncate max-w-full">
            {summary}
          </span>
        )}
      </button>
      {open && <div className="px-4 pb-4 pt-3 border-t border-border/70 space-y-4">{children}</div>}
    </div>
  )
}

DisclosureSection.propTypes = {
  id: PropTypes.string,
  title: PropTypes.string.isRequired,
  summary: PropTypes.string,
  defaultOpen: PropTypes.bool,
  forceOpen: PropTypes.bool,
  openNonce: PropTypes.number,
  children: PropTypes.node,
  className: PropTypes.string,
}
