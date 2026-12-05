import PropTypes from 'prop-types'
import { ChevronDown } from 'lucide-react'
import { cn } from '../../utils/cn.mjs'

/**
 * SelectField - A styled select dropdown
 * Matches the demo design
 */
export function SelectField({
  id,
  value,
  onChange,
  options,
  disabled = false,
  className,
  minWidth = '160px',
}) {
  return (
    <div className="relative">
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'h-9 pl-3 pr-8 text-sm bg-input border border-border rounded-lg appearance-none',
          'focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary',
          'cursor-pointer text-foreground transition-all',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          className,
        )}
        style={{
          minWidth,
          appearance: 'none',
          WebkitAppearance: 'none',
          MozAppearance: 'none',
          backgroundImage: 'none',
        }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
    </div>
  )
}

SelectField.propTypes = {
  id: PropTypes.string,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  options: PropTypes.arrayOf(
    PropTypes.shape({
      value: PropTypes.string.isRequired,
      label: PropTypes.string.isRequired,
    }),
  ).isRequired,
  disabled: PropTypes.bool,
  className: PropTypes.string,
  minWidth: PropTypes.string,
}
