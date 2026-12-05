import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'

CopyButton.propTypes = {
  contentFn: PropTypes.func.isRequired,
  size: PropTypes.number.isRequired,
  className: PropTypes.string,
}

function CopyButton({ className, contentFn, size }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const onClick = () => {
    navigator.clipboard
      .writeText(contentFn())
      .then(() => setCopied(true))
      .then(() =>
        setTimeout(() => {
          setCopied(false)
        }, 600),
      )
  }

  return (
    <button
      type="button"
      title={t(copied ? 'Copied' : 'Copy')}
      aria-label={t(copied ? 'Copied' : 'Copy')}
      className={`gpt-util-icon ${className ? className : ''}`}
      style={{ background: 'none', border: 'none' }}
      onClick={onClick}
    >
      {copied ? <Check size={size} /> : <Copy size={size} />}
    </button>
  )
}

export default CopyButton
