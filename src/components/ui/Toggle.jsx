import { useState } from 'preact/hooks'
import PropTypes from 'prop-types'
import { cn } from '../../utils/cn.mjs'

/**
 * Toggle/Switch component
 * Matches the demo design system
 */
function Toggle({
  id,
  checked: controlledChecked,
  defaultChecked = false,
  onChange,
  className,
  'aria-label': ariaLabel,
}) {
  const [internalChecked, setInternalChecked] = useState(defaultChecked)

  // Support both controlled and uncontrolled modes
  const isControlled = controlledChecked !== undefined
  const checked = isControlled ? controlledChecked : internalChecked

  const handleClick = () => {
    if (!isControlled) {
      setInternalChecked(!checked)
    }
    if (onChange) {
      onChange(!checked)
    }
  }

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-label={ariaLabel}
      aria-checked={checked}
      onClick={handleClick}
      className={cn(
        'relative h-6 w-10 shrink-0 rounded-full transition-colors',
        checked ? 'bg-primary' : 'bg-[var(--switch-off,#b7c4d3)]',
        className,
      )}
    >
      <span
        className={cn(
          'absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-all',
          checked ? 'left-5' : 'left-1',
        )}
      />
    </button>
  )
}

Toggle.propTypes = {
  id: PropTypes.string,
  checked: PropTypes.bool,
  defaultChecked: PropTypes.bool,
  onChange: PropTypes.func,
  className: PropTypes.string,
  'aria-label': PropTypes.string,
}

export { Toggle }
