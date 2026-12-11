import ReactMarkdown from 'react-markdown'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import PropTypes from 'prop-types'
import { ChevronDown, ChevronRight, Check, Copy } from 'lucide-react'
import { Pre } from './Pre'
import { Hyperlink } from './Hyperlink'
import { GenuiChart } from './GenuiChart'
import { copyTextWhenReady } from '../../utils/clipboard.mjs'
import {
  extractTableCsv,
  extractTableMarkdown,
  splitStreamingMarkdownBlocks,
} from './markdown-blocks.mjs'

// eslint-disable-next-line
export const ThinkComponent = ({ node, children, streaming = false, ...props }) => {
  const { t } = useTranslation()
  // Default collapsed so thinking chains never bury the final answer.
  const [isExpanded, setIsExpanded] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const startedAtRef = useRef(Date.now())

  const isEmpty =
    !children ||
    (Array.isArray(children) &&
      (children.length === 0 ||
        (children.length === 1 && typeof children[0] === 'string' && children[0].trim() === '')))

  useEffect(() => {
    if (!streaming || isEmpty) return undefined
    const timer = setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000)))
    }, 1000)
    return () => clearInterval(timer)
  }, [streaming, isEmpty])

  if (isEmpty) return <></>

  return (
    <div
      className="chatgptbox-think-block"
      style={{
        marginBottom: '12px',
        borderRadius: '10px',
        border: '1px solid var(--border, #d7e0ea)',
        background: 'var(--secondary, #f6f8fb)',
        color: 'var(--foreground, #1c2024)',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((prev) => !prev)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: '8px 12px',
          border: 'none',
          background: 'transparent',
          color: 'var(--muted-foreground, #5b6470)',
          fontSize: '12px',
          fontWeight: 500,
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>{t('Thinking')}</span>
          {elapsedSec > 0 && (
            <span style={{ opacity: 0.8 }}>
              · {streaming ? `${elapsedSec}s` : t('{{count}}s', { count: elapsedSec })}
            </span>
          )}
        </span>
        <span style={{ fontSize: '11px', opacity: 0.75 }}>
          {t(isExpanded ? 'Hide' : 'Show')}
        </span>
      </button>
      {isExpanded && (
        <div
          style={{
            borderTop: '1px solid var(--border, #d7e0ea)',
            padding: '10px 14px',
            maxHeight: '420px',
            overflowY: 'auto',
            whiteSpace: 'pre-wrap',
            fontSize: '12.5px',
            lineHeight: 1.6,
            color: 'var(--foreground, #1c2024)',
            fontFamily:
              'var(--font-mono, ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, monospace)',
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}

ThinkComponent.propTypes = {
  node: PropTypes.any,
  children: PropTypes.node,
  streaming: PropTypes.bool,
}

export function MarkdownTable({ children, ...props }) {
  const { t } = useTranslation()
  const tableRef = useRef(null)
  const [copied, setCopied] = useState('')

  const copyAs = (kind) => {
    const tableEl = tableRef.current
    if (!tableEl) return
    const text = kind === 'csv' ? extractTableCsv(tableEl) : extractTableMarkdown(tableEl)
    if (!text) return
    void copyTextWhenReady(() => text)
      .then(() => {
        setCopied(kind)
        setTimeout(() => setCopied(''), 1800)
      })
      .catch(() => {})
  }

  return (
    <div
      className="chatgptbox-table-wrap"
      style={{
        position: 'relative',
        margin: '10px 0',
        border: '1px solid var(--border, #d7e0ea)',
        borderRadius: '8px',
        overflow: 'hidden',
      }}
    >
      <div
        className="chatgptbox-table-toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: '4px',
          padding: '2px 6px',
          borderBottom: '1px solid var(--border, #d7e0ea)',
          background: 'var(--secondary, #f6f8fb)',
          fontSize: '11px',
        }}
      >
        <button
          type="button"
          onClick={() => copyAs('csv')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            border: '1px solid var(--border, #d7e0ea)',
            background: 'var(--card, #ffffff)',
            color: 'var(--foreground, #1c2024)',
            borderRadius: '6px',
            padding: '1px 6px',
            fontSize: '11px',
            cursor: 'pointer',
          }}
        >
          {copied === 'csv' ? <Check size={11} /> : <Copy size={11} />}
          {t(copied === 'csv' ? 'Copied CSV' : 'Copy CSV')}
        </button>
        <button
          type="button"
          onClick={() => copyAs('md')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            border: '1px solid var(--border, #d7e0ea)',
            background: 'var(--card, #ffffff)',
            color: 'var(--foreground, #1c2024)',
            borderRadius: '6px',
            padding: '1px 6px',
            fontSize: '11px',
            cursor: 'pointer',
          }}
        >
          {copied === 'md' ? <Check size={11} /> : <Copy size={11} />}
          {t(copied === 'md' ? 'Copied MD' : 'Copy Markdown')}
        </button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table ref={tableRef} style={{ margin: 0 }} {...props}>
          {children}
        </table>
      </div>
    </div>
  )
}

MarkdownTable.propTypes = {
  children: PropTypes.node,
}

export const ALLOWED_ELEMENTS = [
  'div',
  'p',
  'span',

  'video',
  'img',

  'abbr',
  'acronym',
  'b',
  'blockquote',
  'code',
  'em',
  'i',
  'li',
  'ol',
  'ul',
  'strong',
  'table',
  'tr',
  'td',
  'th',

  'details',
  'summary',
  'kbd',
  'samp',
  'sub',
  'sup',
  'ins',
  'del',
  'var',
  'q',
  'dl',
  'dt',
  'dd',
  'ruby',
  'rt',
  'rp',

  'br',
  'hr',

  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',

  'thead',
  'tbody',
  'tfoot',
  'u',
  's',
  'a',
  'pre',
  'cite',

  'think',
]

const StreamingThinkComponent = (props) => <ThinkComponent {...props} streaming={true} />

export const MARKDOWN_COMPONENTS = {
  div: GenuiChart,
  a: Hyperlink,
  pre: Pre,
  table: MarkdownTable,
  think: ThinkComponent,
}

const STREAMING_MARKDOWN_COMPONENTS = {
  ...MARKDOWN_COMPONENTS,
  think: StreamingThinkComponent,
}

export function createMarkdownRender({ remarkPlugins, rehypeFinal, rehypeStreaming }) {
  const StaticBlock = memo(function StaticBlock({ text, className }) {
    return (
      <ReactMarkdown
        className={className}
        allowedElements={ALLOWED_ELEMENTS}
        unwrapDisallowed={true}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypeStreaming}
        components={MARKDOWN_COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    )
  })

  StaticBlock.propTypes = {
    text: PropTypes.string.isRequired,
    className: PropTypes.string,
  }

  function MarkdownRender(props) {
    const { streaming = false, children, ...rest } = props
    const normalized = String(children ?? '').replace('</think>', '\n\n</think>\n\n')
    const blocks = useMemo(
      () => (streaming ? splitStreamingMarkdownBlocks(normalized) : null),
      [streaming, normalized],
    )

    if (streaming && blocks && blocks.length > 1) {
      const completed = blocks.slice(0, -1)
      const tail = blocks[blocks.length - 1]
      return (
        <div dir="auto">
          {completed.map((block, index) => (
            <StaticBlock key={index} text={block} className={rest.className} />
          ))}
          <ReactMarkdown
            {...rest}
            allowedElements={ALLOWED_ELEMENTS}
            unwrapDisallowed={true}
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypeStreaming}
            components={STREAMING_MARKDOWN_COMPONENTS}
          >
            {tail}
          </ReactMarkdown>
        </div>
      )
    }

    return (
      <div dir="auto">
        <ReactMarkdown
          {...rest}
          allowedElements={ALLOWED_ELEMENTS}
          unwrapDisallowed={true}
          remarkPlugins={remarkPlugins}
          rehypePlugins={streaming ? rehypeStreaming : rehypeFinal}
          components={streaming ? STREAMING_MARKDOWN_COMPONENTS : MARKDOWN_COMPONENTS}
        >
          {normalized}
        </ReactMarkdown>
      </div>
    )
  }

  MarkdownRender.propTypes = {
    children: PropTypes.node,
    streaming: PropTypes.bool,
  }

  return {
    MarkdownRender,
    MemoMarkdownRender: memo(MarkdownRender),
  }
}
