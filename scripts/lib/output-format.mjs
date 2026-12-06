/* eslint-env node */
import TurndownService from 'turndown'
import { EngineError } from '../../src/engines/contract.mjs'

export const OUTPUT_FORMATS = Object.freeze(['markdown', 'safe-html'])
export const DEFAULT_OUTPUT_FORMAT = 'markdown'

const GENUI_OPEN_PREFIX = '<div class="chatgptbox-genui'
const BLOCK_ELEMENT_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DETAILS',
  'DIV',
  'DL',
  'FIELDSET',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'UL',
])

export function parseOutputFormat(value, name = 'format') {
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new EngineError(
      'PARAMETER_UNSUPPORTED',
      `${name} must be one of: ${OUTPUT_FORMATS.join(', ')}.`,
    )
  }
  const normalized = value.trim()
  if (!OUTPUT_FORMATS.includes(normalized)) {
    throw new EngineError(
      'PARAMETER_UNSUPPORTED',
      `${name} must be one of: ${OUTPUT_FORMATS.join(', ')}.`,
    )
  }
  return normalized
}

export function resolveOutputFormat({
  query,
  header,
  body,
  fallback = DEFAULT_OUTPUT_FORMAT,
} = {}) {
  const candidates = []
  if (query !== undefined) candidates.push(parseOutputFormat(query, 'format'))
  if (header !== undefined) candidates.push(parseOutputFormat(header, 'X-ChatGPTBox-Output-Format'))
  if (body !== undefined) candidates.push(parseOutputFormat(body, 'format'))
  if (!candidates.length) return fallback
  const unique = new Set(candidates)
  if (unique.size > 1) {
    throw new EngineError('INVALID_REQUEST', 'Conflicting output format parameters.')
  }
  return candidates[0]
}

export function readQueryFormat(searchParams) {
  if (!searchParams?.has('format')) return undefined
  const values = searchParams.getAll('format')
  if (values.length > 1) {
    const parsed = new Set(values.map((item) => parseOutputFormat(item, 'format')))
    if (parsed.size > 1) {
      throw new EngineError('INVALID_REQUEST', 'Conflicting output format parameters.')
    }
    return [...parsed][0]
  }
  return values[0]
}

export function readHeaderFormat(headers) {
  if (!headers || !Object.hasOwn(headers, 'x-chatgptbox-output-format')) return undefined
  const raw = headers['x-chatgptbox-output-format']
  if (Array.isArray(raw)) {
    if (raw.length === 0) return ''
    const parsed = new Set(raw.map((item) => parseOutputFormat(item, 'X-ChatGPTBox-Output-Format')))
    if (parsed.size > 1) {
      throw new EngineError('INVALID_REQUEST', 'Conflicting output format parameters.')
    }
    return [...parsed][0]
  }
  return raw
}

function classListOf(node) {
  const raw = typeof node?.getAttribute === 'function' ? node.getAttribute('class') || '' : ''
  return new Set(raw.split(/\s+/).filter(Boolean))
}

function hasClass(node, name) {
  return classListOf(node).has(name)
}

function elementChildren(node) {
  const items = []
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) items.push(child)
  }
  return items
}

function containsElement(node, predicate) {
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue
    if (predicate(child) || containsElement(child, predicate)) return true
  }
  return false
}

function hasMeaningfulContent(node) {
  if (!node) return false
  if (node.nodeType === 3) return /\S/.test(node.nodeValue || '')
  if (node.nodeType !== 1) return false
  if (node.nodeName === 'HR') return true
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (hasMeaningfulContent(child)) return true
  }
  return false
}

function fenceForCode(code) {
  let longest = 2
  const matches = code.match(/`+/g) || []
  for (const run of matches) {
    if (run.length > longest) longest = run.length
  }
  return '`'.repeat(longest + 1)
}

function formatCodeFence(code, language = '') {
  const normalized = String(code ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
  const fence = fenceForCode(normalized)
  const lang = typeof language === 'string' && /^[a-z0-9_-]{1,32}$/i.test(language) ? language : ''
  return `\n\n${fence}${lang}\n${normalized}\n${fence}\n\n`
}

function directTableRows(table) {
  const headRows = []
  const bodyRows = []
  const footRows = []
  for (const child of elementChildren(table)) {
    if (child.nodeName === 'THEAD') {
      for (const row of elementChildren(child)) {
        if (row.nodeName === 'TR') headRows.push(row)
      }
    } else if (child.nodeName === 'TBODY') {
      for (const row of elementChildren(child)) {
        if (row.nodeName === 'TR') bodyRows.push(row)
      }
    } else if (child.nodeName === 'TFOOT') {
      for (const row of elementChildren(child)) {
        if (row.nodeName === 'TR') footRows.push(row)
      }
    } else if (child.nodeName === 'TR') {
      bodyRows.push(child)
    }
  }
  return { headRows, bodyRows, footRows, allRows: [...headRows, ...bodyRows, ...footRows] }
}

function detectCellAlign(cell) {
  const classes = classListOf(cell)
  if (
    classes.has('chatgptbox-genui-align-right') ||
    classes.has('chatgptbox-genui-textAlign-right')
  )
    return 'right'
  if (
    classes.has('chatgptbox-genui-align-center') ||
    classes.has('chatgptbox-genui-textAlign-center')
  )
    return 'center'
  if (classes.has('chatgptbox-genui-align-left') || classes.has('chatgptbox-genui-textAlign-left'))
    return 'left'
  const alignAttr = String(cell.getAttribute?.('align') || '')
    .trim()
    .toLowerCase()
  if (['left', 'center', 'right'].includes(alignAttr)) return alignAttr
  const style = String(cell.getAttribute?.('style') || '')
  const match = /text-align\s*:\s*(left|center|right)/i.exec(style)
  return match ? match[1].toLowerCase() : null
}

function formatGfmCell(markdown) {
  return String(markdown || '')
    .trim()
    .replace(/\r\n?/g, '\n')
    .replace(/\n{2,}/g, '<br>')
    .replace(/\n/g, '<br>')
    .replace(/\|/g, '\\|')
}

function renderCellMarkdown(cell, convertNode) {
  const parts = []
  for (let child = cell.firstChild; child; child = child.nextSibling) {
    const rendered = convertNode(child)
    if (rendered) parts.push(rendered)
  }
  return parts.join('')
}

function renderComplexTable(table, convertNode) {
  const { headRows, bodyRows, footRows, allRows } = directTableRows(table)
  if (!allRows.length) return ''
  let headers = []
  let dataRows = allRows
  if (headRows.length === 1) {
    headers = elementChildren(headRows[0])
      .filter((el) => el.nodeName === 'TH' || el.nodeName === 'TD')
      .map((cell) => formatGfmCell(renderCellMarkdown(cell, convertNode)))
    dataRows = [...bodyRows, ...footRows]
  } else if (
    allRows.length > 1 &&
    elementChildren(allRows[0]).every(
      (cell) => !containsElement(cell, (el) => el.nodeName === 'TABLE' || el.nodeName === 'PRE'),
    )
  ) {
    headers = elementChildren(allRows[0])
      .filter((el) => el.nodeName === 'TH' || el.nodeName === 'TD')
      .map((cell) => formatGfmCell(renderCellMarkdown(cell, convertNode)))
    dataRows = allRows.slice(1)
  }
  const blocks = []
  for (const row of dataRows) {
    const cells = elementChildren(row).filter((el) => el.nodeName === 'TH' || el.nodeName === 'TD')
    const items = []
    cells.forEach((cell, index) => {
      const value = renderCellMarkdown(cell, convertNode).trim()
      if (!value) return
      const label = headers[index]
      if (label) {
        items.push(value.includes('\n') ? `**${label}**:\n\n${value}` : `- **${label}**: ${value}`)
      } else {
        items.push(value)
      }
    })
    if (items.length) blocks.push(items.join('\n\n'))
  }
  return blocks.length ? `\n\n${blocks.join('\n\n---\n\n')}\n\n` : ''
}

function renderTableMarkdown(table, convertNode) {
  const { headRows, bodyRows, footRows, allRows } = directTableRows(table)
  if (!allRows.length) return ''
  if (containsElement(table, (el) => el.nodeName === 'TABLE' || el.nodeName === 'PRE')) {
    return renderComplexTable(table, convertNode)
  }

  // Build an aligned matrix that accounts for colspan and rowspan.
  const matrix = []
  const alignments = []
  const maxColsLimit = 64
  const maxDataRowsLimit = 512
  const headerAllowance = headRows.length > 0 ? Math.min(headRows.length, 64) : 1
  const footerAllowance = footRows.length > 0 ? Math.min(footRows.length, 64) : 0
  const maxRowsLimit = headerAllowance + maxDataRowsLimit + footerAllowance
  const rowsToProcess = allRows.slice(0, maxRowsLimit)
  const truncatedRows = allRows.length - rowsToProcess.length

  for (let rowIndex = 0; rowIndex < rowsToProcess.length; rowIndex += 1) {
    const row = rowsToProcess[rowIndex]
    const cells = elementChildren(row).filter((el) => el.nodeName === 'TH' || el.nodeName === 'TD')
    if (!matrix[rowIndex]) matrix[rowIndex] = []
    let colIndex = 0
    for (const cell of cells) {
      while (matrix[rowIndex][colIndex] !== undefined) colIndex += 1
      if (colIndex >= maxColsLimit) break
      const colSpan = Math.min(
        maxColsLimit - colIndex,
        Math.max(1, Number.parseInt(cell.getAttribute?.('colspan') || '1', 10) || 1),
      )
      const rowSpan = Math.min(
        maxRowsLimit - rowIndex,
        Math.max(1, Number.parseInt(cell.getAttribute?.('rowspan') || '1', 10) || 1),
      )
      const text = formatGfmCell(renderCellMarkdown(cell, convertNode))
      const align = detectCellAlign(cell)
      if (align && !alignments[colIndex]) alignments[colIndex] = align
      for (let r = 0; r < rowSpan; r += 1) {
        const targetRow = rowIndex + r
        if (!matrix[targetRow]) matrix[targetRow] = []
        for (let c = 0; c < colSpan; c += 1) {
          matrix[targetRow][colIndex + c] = r === 0 && c === 0 ? text : ''
        }
      }
      colIndex += colSpan
    }
  }

  const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  if (!colCount) return ''

  const padRow = (row) => {
    const out = []
    for (let i = 0; i < colCount; i += 1) out.push(row?.[i] ?? '')
    return `| ${out.join(' | ')} |`
  }

  const separator = Array.from({ length: colCount }, (_, i) => {
    if (alignments[i] === 'right') return '---:'
    if (alignments[i] === 'center') return ':---:'
    if (alignments[i] === 'left') return ':---'
    return '---'
  })

  const headerRow = matrix[0]
  const remaining = matrix.slice(1)
  void bodyRows

  const lines = [padRow(headerRow), `| ${separator.join(' | ')} |`, ...remaining.map(padRow)]
  const truncationNote =
    truncatedRows > 0
      ? `\n\n_Table truncated: ${truncatedRows} additional row${
          truncatedRows === 1 ? '' : 's'
        } omitted (request format=safe-html for the full table)._`
      : ''
  return `\n\n${lines.join('\n')}${truncationNote}\n\n`
}

function createSafeHtmlTurndown() {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  })

  // Keep natural text identifiers (e.g. snake_case, model_dil_v2, [1]) clean.
  td.escape = (str) => str

  const convertNode = (node) => {
    if (!node) return ''
    if (node.nodeType === 3) return node.nodeValue || ''
    if (node.nodeType === 1) return td.turndown(node.outerHTML)
    return ''
  }

  // Drop purely decorative / empty chart viewport and spacer containers.
  td.addRule('genuiEmptyDecorative', {
    filter(node) {
      if (node.nodeType !== 1) return false
      if (
        hasClass(node, 'chatgptbox-genui-chart-viewport') ||
        hasClass(node, 'chatgptbox-genui-spacer')
      ) {
        return true
      }
      if (
        node.nodeName === 'DIV' &&
        (hasClass(node, 'chatgptbox-genui-box') || hasClass(node, 'chatgptbox-genui-row')) &&
        !hasMeaningfulContent(node)
      ) {
        return true
      }
      return false
    },
    replacement() {
      return ''
    },
  })

  // Expand GenUI chart data table directly without HTML <details>/<summary>.
  td.addRule('genuiChartData', {
    filter(node) {
      return node.nodeName === 'DETAILS' && hasClass(node, 'chatgptbox-genui-chart-data')
    },
    replacement(_content, node) {
      const parts = []
      for (const child of elementChildren(node)) {
        if (child.nodeName === 'SUMMARY') continue
        const rendered = convertNode(child).trim()
        if (rendered) parts.push(rendered)
      }
      return parts.length ? `\n\n${parts.join('\n\n')}\n\n` : ''
    },
  })

  // Convert <details> (including widget-source) to plain Markdown blocks.
  td.addRule('detailsBlock', {
    filter(node) {
      return node.nodeName === 'DETAILS' && !hasClass(node, 'chatgptbox-genui-chart-data')
    },
    replacement(_content, node) {
      let summary = ''
      const bodyParts = []
      const isWidgetSource = hasClass(node, 'chatgptbox-genui-widget-source')
      for (const child of elementChildren(node)) {
        if (child.nodeName === 'SUMMARY' && !summary) {
          summary = (child.textContent || '').trim()
          continue
        }
        if (isWidgetSource && child.nodeName === 'PRE') {
          const rawCode = child.textContent || ''
          const trimmed = rawCode.trim()
          const lang =
            (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
            (trimmed.startsWith('[') && trimmed.endsWith(']'))
              ? 'json'
              : ''
          bodyParts.push(formatCodeFence(rawCode, lang).trim())
          continue
        }
        const rendered = convertNode(child).trim()
        if (rendered) bodyParts.push(rendered)
      }
      const chunks = []
      if (summary) chunks.push(`**${summary}**`)
      if (bodyParts.length) chunks.push(bodyParts.join('\n\n'))
      return chunks.length ? `\n\n${chunks.join('\n\n')}\n\n` : ''
    },
  })

  // Convert GenUI citations cleanly without double brackets like [[Source]](url).
  td.addRule('genuiCite', {
    filter(node) {
      if (node.nodeName === 'SPAN' && hasClass(node, 'chatgptbox-genui-cite')) return true
      if (
        node.nodeName === 'A' &&
        !hasClass(node, 'chatgptbox-genui-link-card') &&
        node.getAttribute?.('href') &&
        /^\[[^[\]]+\]$/.test((node.textContent || '').trim())
      ) {
        return true
      }
      return false
    },
    replacement(content, node) {
      if (node.nodeName === 'A') {
        const href = node.getAttribute?.('href') || ''
        const label = (node.textContent || '').trim().replace(/^\[(.+)\]$/, '$1') || 'Source'
        const prev = node.previousSibling
        const needsSpace =
          prev &&
          ((prev.nodeType === 3 && /\S$/.test(prev.nodeValue || '')) ||
            (prev.nodeType === 1 && prev.nodeName !== 'BR'))
        return `${needsSpace ? ' ' : ''}[${label}](${href})`
      }
      const links = elementChildren(node).filter((el) => el.nodeName === 'A')
      if (!links.length) return content.trim()
      const rendered = links
        .map((link) => {
          const href = link.getAttribute?.('href') || ''
          const rawLabel = (link.textContent || '').trim()
          const label = rawLabel.replace(/^\[(.+)\]$/, '$1') || 'Source'
          return href ? `[${label}](${href})` : `[${label}]`
        })
        .join(' ')
      return rendered ? ` ${rendered}` : ''
    },
  })

  // Convert GenUI link cards cleanly instead of broken multi-line <a> wrappers.
  td.addRule('genuiLinkCard', {
    filter(node) {
      return (
        (node.nodeName === 'A' || node.nodeName === 'SPAN') &&
        hasClass(node, 'chatgptbox-genui-link-card')
      )
    },
    replacement(_content, node) {
      const href = node.nodeName === 'A' ? node.getAttribute?.('href') || '' : ''
      const children = elementChildren(node)
      const titleEl = children.find((el) => el.nodeName === 'STRONG')
      const subtitleEl = children.find((el) => hasClass(el, 'chatgptbox-genui-caption'))
      const snippetEl = children.find((el) => hasClass(el, 'chatgptbox-genui-text'))
      const title = (titleEl?.textContent || '').trim()
      const subtitle = (subtitleEl?.textContent || '').trim()
      const snippet = (snippetEl?.textContent || '').trim()
      const heading = title
        ? href
          ? `[**${title}**](${href})`
          : `**${title}**`
        : href
        ? `[Source](${href})`
        : (node.textContent || '').trim()
      const firstLine = subtitle ? `${heading} — ${subtitle}` : heading
      const body = snippet ? `${firstLine}\n${snippet}` : firstLine
      return body ? `\n\n${body}\n\n` : ''
    },
  })

  // Convert HTML tables (both ChatGPT GenUI and Gemini Web) to GFM tables.
  td.addRule('gfmTable', {
    filter: 'table',
    replacement(_content, node) {
      return renderTableMarkdown(node, convertNode)
    },
  })

  // Convert Gemini definition lists (<dl><dt><dd>) into structured Markdown.
  td.addRule('definitionList', {
    filter: 'dl',
    replacement(_content, node) {
      const blocks = []
      let currentTerm = null
      for (const child of elementChildren(node)) {
        if (child.nodeName === 'DT') {
          if (currentTerm) blocks.push(currentTerm)
          const term = td.turndown(child).trim()
          currentTerm = term ? `**${term}**` : null
        } else if (child.nodeName === 'DD') {
          const desc = td.turndown(child).trim()
          if (!desc) continue
          if (currentTerm) {
            blocks.push(
              desc.includes('\n') ? `${currentTerm}\n\n${desc}` : `${currentTerm}: ${desc}`,
            )
            currentTerm = null
          } else {
            blocks.push(desc)
          }
        }
      }
      if (currentTerm) blocks.push(currentTerm)
      return blocks.length ? `\n\n${blocks.join('\n\n')}\n\n` : ''
    },
  })

  // Handle fenced code blocks with dynamic backtick fence length.
  td.addRule('fencedCodeBlockSafe', {
    filter(node) {
      return (
        node.nodeName === 'PRE' &&
        !node.getAttribute?.('data-chatgptbox-preserve') &&
        node.firstChild &&
        node.firstChild.nodeName === 'CODE' &&
        node.childNodes.length === 1
      )
    },
    replacement(_content, node) {
      const codeEl = node.firstChild
      const className = codeEl.getAttribute?.('class') || ''
      const langMatch = /(?:^|\s)language-([a-z0-9_-]{1,32})(?:\s|$)/i.exec(className)
      return formatCodeFence(codeEl.textContent || '', langMatch?.[1] || '')
    },
  })

  // Strikethrough and underline tags.
  td.addRule('strikethrough', {
    filter(node) {
      return (
        ['S', 'DEL', 'STRIKE'].includes(node.nodeName) ||
        hasClass(node, 'chatgptbox-genui-strikethrough')
      )
    },
    replacement(content) {
      const trimmed = content.trim()
      return trimmed ? `~~${trimmed}~~` : ''
    },
  })

  td.addRule('underline', {
    filter: 'u',
    replacement(content) {
      return content
    },
  })

  // Keep ordered list start numbers and nested descriptions clean inside <li>.
  td.addRule('listItemClean', {
    filter: 'li',
    replacement(content, node, options) {
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/\n{2,}/g, '\n')
        .replace(/\n/gm, '\n    ')
      let prefix = `${options.bulletListMarker} `
      const parent = node.parentNode
      if (parent && parent.nodeName === 'OL') {
        const start = Number.parseInt(parent.getAttribute?.('start') || '1', 10)
        const siblings = elementChildren(parent).filter((el) => el.nodeName === 'LI')
        const index = siblings.indexOf(node)
        const number = (Number.isInteger(start) ? start : 1) + (index >= 0 ? index : 0)
        prefix = `${number}. `
      }
      return `${prefix}${cleaned}${node.nextSibling && !/\n$/.test(cleaned) ? '\n' : ''}`
    },
  })

  // Preserve intentional line breaks inside GenUI preserve-whitespace containers.
  td.addRule('genuiPreserveWhitespace', {
    filter(node) {
      return (
        node.nodeType === 1 &&
        (node.getAttribute?.('data-chatgptbox-preserve') ||
          hasClass(node, 'chatgptbox-genui-preserve-whitespace'))
      )
    },
    replacement(content, node) {
      const text = String(content || '')
        .replace(/\r\n?/g, '\n')
        .trim()
      if (!text) return ''
      const originalTag =
        node.getAttribute?.('data-chatgptbox-preserve') || node.nodeName.toLowerCase()
      return originalTag === 'span' ? text : `\n\n${text}\n\n`
    },
  })

  // Inline GenUI emphasis classes on <span>.
  td.addRule('genuiInlineSpan', {
    filter(node) {
      return (
        node.nodeName === 'SPAN' &&
        !hasClass(node, 'chatgptbox-genui-cite') &&
        !hasClass(node, 'chatgptbox-genui-link-card')
      )
    },
    replacement(content, node) {
      const trimmed = content.trim()
      if (!trimmed) return ''
      const leading = /^\s/.test(content) ? ' ' : ''
      const trailing = /\s$/.test(content) ? ' ' : ''
      let out = trimmed
      if (
        (hasClass(node, 'chatgptbox-genui-weight-bold') ||
          hasClass(node, 'chatgptbox-genui-weight-semibold')) &&
        !out.startsWith('**')
      ) {
        out = `**${out}**`
      }
      if (hasClass(node, 'chatgptbox-genui-italic') && !out.startsWith('*')) {
        out = `*${out}*`
      }
      return `${leading}${out}${trailing}`
    },
  })

  // Compact single-line GenUI rows when all children are simple inline items.
  td.addRule('genuiRow', {
    filter(node) {
      return (
        node.nodeName === 'DIV' &&
        (hasClass(node, 'chatgptbox-genui-row') || hasClass(node, 'chatgptbox-genui-direction-row'))
      )
    },
    replacement(_content, node) {
      const parts = []
      for (let child = node.firstChild; child; child = child.nextSibling) {
        const rendered = convertNode(child).trim()
        if (rendered) parts.push(rendered)
      }
      if (!parts.length) return ''
      const allSimpleSingleLine = parts.every(
        (part) => !part.includes('\n') && !/^(?:#{1,6}\s|\||[-*+]\s|\d+\.\s|```|>)/.test(part),
      )
      return allSimpleSingleLine ? `\n\n${parts.join(' ')}\n\n` : `\n\n${parts.join('\n\n')}\n\n`
    },
  })

  // Flex-column GenUI containers visually stack every direct child, including inline tags.
  td.addRule('genuiColumn', {
    filter(node) {
      return (
        node.nodeName === 'DIV' &&
        (hasClass(node, 'chatgptbox-genui-direction-column') ||
          hasClass(node, 'chatgptbox-genui-col') ||
          hasClass(node, 'chatgptbox-genui-card') ||
          hasClass(node, 'chatgptbox-genui-grid') ||
          hasClass(node, 'chatgptbox-genui-flow'))
      )
    },
    replacement(_content, node) {
      const parts = []
      for (let child = node.firstChild; child; child = child.nextSibling) {
        const rendered = convertNode(child).trim()
        if (rendered) parts.push(rendered)
      }
      return parts.length ? `\n\n${parts.join('\n\n')}\n\n` : ''
    },
  })

  // Ensure block <div> elements (GenUI text/captions and Gemini containers) separate cleanly.
  td.addRule('blockDiv', {
    filter(node) {
      return (
        node.nodeName === 'DIV' &&
        !hasClass(node, 'chatgptbox-genui-inline') &&
        !hasClass(node, 'chatgptbox-genui-row') &&
        !hasClass(node, 'chatgptbox-genui-direction-row') &&
        !hasClass(node, 'chatgptbox-genui-direction-column') &&
        !hasClass(node, 'chatgptbox-genui-col') &&
        !hasClass(node, 'chatgptbox-genui-card') &&
        !hasClass(node, 'chatgptbox-genui-grid') &&
        !hasClass(node, 'chatgptbox-genui-flow')
      )
    },
    replacement(content, node) {
      const trimmed = content.trim()
      if (!trimmed) return ''
      let out = trimmed
      const hasNestedBlock = containsElement(node, (el) => BLOCK_ELEMENT_TAGS.has(el.nodeName))
      if (!hasNestedBlock && !out.includes('\n')) {
        if (
          (hasClass(node, 'chatgptbox-genui-weight-bold') ||
            hasClass(node, 'chatgptbox-genui-weight-semibold')) &&
          !out.startsWith('**')
        ) {
          out = `**${out}**`
        }
        if (hasClass(node, 'chatgptbox-genui-italic') && !out.startsWith('*')) {
          out = `*${out}*`
        }
      }
      return `\n\n${out}\n\n`
    },
  })

  return td
}

const turndown = createSafeHtmlTurndown()

function matchBalancedTagEnd(source, openStart, tagName) {
  const firstEnd = findTagEnd(source, openStart)
  if (firstEnd < 0) return -1
  const openRe = new RegExp(`^<${tagName}(?:\\s|>|\\/)`, 'i')
  const closeRe = new RegExp(`^<\\/${tagName}(?:\\s|>)`, 'i')
  let depth = 1
  let cursor = firstEnd
  while (cursor < source.length) {
    const nextLt = source.indexOf('<', cursor)
    if (nextLt < 0) return -1
    const tail = source.slice(nextLt)
    if (closeRe.test(tail)) {
      const closeEnd = findTagEnd(source, nextLt)
      if (closeEnd < 0) return -1
      depth -= 1
      cursor = closeEnd
      if (depth === 0) return { openEnd: firstEnd, closeStart: nextLt, closeEnd }
      continue
    }
    if (openRe.test(tail)) {
      const openEnd = findTagEnd(source, nextLt)
      if (openEnd < 0) return -1
      const selfClosing = source.slice(nextLt, openEnd).trimEnd().endsWith('/>')
      if (!selfClosing) depth += 1
      cursor = openEnd
      continue
    }
    cursor = nextLt + 1
  }
  return null
}

// Turndown collapses whitespace everywhere except <pre>. Temporarily lift
// GenUI preserve-whitespace containers to <pre data-chatgptbox-preserve="...">
// so intentional line breaks survive DOM whitespace normalization.
function protectPreserveWhitespace(html) {
  if (!html.includes('chatgptbox-genui-preserve-whitespace')) return html
  let out = ''
  let cursor = 0
  while (cursor < html.length) {
    const nextLt = html.indexOf('<', cursor)
    if (nextLt < 0) {
      out += html.slice(cursor)
      break
    }
    const tail = html.slice(nextLt)
    const match = /^<(div|span)(?=\s)/i.exec(tail)
    if (match) {
      const tagName = match[1].toLowerCase()
      const openEnd = findTagEnd(html, nextLt)
      if (openEnd > nextLt) {
        const openTag = html.slice(nextLt, openEnd)
        const classMatch = /\bclass\s*=\s*"([^"]*)"/i.exec(openTag)
        const classes = classMatch ? classMatch[1].split(/\s+/) : []
        if (classes.includes('chatgptbox-genui-preserve-whitespace')) {
          const balanced = matchBalancedTagEnd(html, nextLt, tagName)
          if (balanced) {
            const inner = html.slice(balanced.openEnd, balanced.closeStart)
            if (!/<(?:div|p|table|ul|ol|pre|details|blockquote|h[1-6])\b/i.test(inner)) {
              const attrs = openTag.slice(1 + tagName.length, -1)
              out +=
                html.slice(cursor, nextLt) +
                `<pre data-chatgptbox-preserve="${tagName}"${attrs}>` +
                inner +
                '</pre>'
              cursor = balanced.closeEnd
              continue
            }
          }
        }
      }
    }
    out += html.slice(cursor, nextLt + 1)
    cursor = nextLt + 1
  }
  return out
}

function countQuoteDepth(prefix) {
  let depth = 0
  for (let i = 0; i < prefix.length; i += 1) {
    if (prefix[i] === '>') depth += 1
  }
  return depth
}

function parseFenceOpen(line) {
  const match = /^((?: {0,3}> ?)*) *(`{3,}|~{3,})(.*)$/.exec(line)
  if (!match) return null
  const [, quotePrefix, fence, info] = match
  const char = fence[0]
  if (char === '`' && info.includes('`')) return null
  return { quoteDepth: countQuoteDepth(quotePrefix), char, len: fence.length }
}

function isFenceClose(line, fence) {
  const match = /^((?: {0,3}> ?)*) *(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (!match) return false
  return (
    countQuoteDepth(match[1]) === fence.quoteDepth &&
    match[2][0] === fence.char &&
    match[2].length >= fence.len
  )
}

function normalizeMarkdownWhitespace(markdown) {
  const lines = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const entries = []
  let activeFence = null
  let blankRun = 0

  for (const line of lines) {
    if (activeFence) {
      entries.push({ fenced: true, line })
      if (isFenceClose(line, activeFence)) {
        activeFence = null
        blankRun = 0
      }
      continue
    }

    const opened = parseFenceOpen(line)
    if (opened) {
      activeFence = opened
      blankRun = 0
      entries.push({ fenced: true, line })
      continue
    }

    const cleaned = line.replace(/[ \t]+$/, '')
    if (cleaned === '') {
      blankRun += 1
      if (blankRun <= 1) entries.push({ fenced: false, line: '' })
    } else {
      blankRun = 0
      entries.push({ fenced: false, line: cleaned })
    }
  }

  while (entries.length > 0 && !entries[0].fenced && entries[0].line === '') entries.shift()
  while (
    entries.length > 0 &&
    !entries[entries.length - 1].fenced &&
    entries[entries.length - 1].line === ''
  ) {
    entries.pop()
  }
  if (entries.length > 0 && !entries[0].fenced) {
    entries[0] = { fenced: false, line: entries[0].line.replace(/^[ \t]+/, '') }
  }
  return entries.map((entry) => entry.line).join('\n')
}

export function safeHtmlToMarkdown(html) {
  if (typeof html !== 'string' || !html.trim()) return ''
  return normalizeMarkdownWhitespace(turndown.turndown(protectPreserveWhitespace(html)))
}

function findTagEnd(source, start) {
  let quote = ''
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i + 1
    }
  }
  return -1
}

function matchBalancedDivEnd(source, openStart) {
  const firstEnd = findTagEnd(source, openStart)
  if (firstEnd < 0) return -1
  let depth = 1
  let cursor = firstEnd
  while (cursor < source.length) {
    const nextLt = source.indexOf('<', cursor)
    if (nextLt < 0) return -1
    const tail = source.slice(nextLt)
    if (/^<\/div(?:\s|>)/i.test(tail)) {
      const closeEnd = findTagEnd(source, nextLt)
      if (closeEnd < 0) return -1
      depth -= 1
      cursor = closeEnd
      if (depth === 0) return closeEnd
      continue
    }
    if (/^<div(?:\s|>|\/)/i.test(tail)) {
      const openEnd = findTagEnd(source, nextLt)
      if (openEnd < 0) return -1
      const selfClosing = source.slice(nextLt, openEnd).trimEnd().endsWith('/>')
      if (!selfClosing) depth += 1
      cursor = openEnd
      continue
    }
    cursor = nextLt + 1
  }
  return -1
}

// Finds top-level balanced <div class="chatgptbox-genui...">...</div> ranges
// outside Markdown fenced code blocks and inline code spans.
export function findGenuiDivRanges(source) {
  if (typeof source !== 'string' || !source.includes(GENUI_OPEN_PREFIX)) return []
  const ranges = []
  let i = 0
  let atLineStart = true
  let fenceChar = ''
  let fenceLen = 0

  while (i < source.length) {
    if (atLineStart) {
      let ws = i
      while (ws < source.length && ws - i < 3 && source[ws] === ' ') ws += 1
      const ch = source[ws]
      if (fenceChar) {
        if (ch === fenceChar) {
          let end = ws
          while (end < source.length && source[end] === fenceChar) end += 1
          if (end - ws >= fenceLen) {
            let tail = end
            while (tail < source.length && (source[tail] === ' ' || source[tail] === '\t'))
              tail += 1
            if (tail === source.length || source[tail] === '\n' || source[tail] === '\r') {
              fenceChar = ''
              fenceLen = 0
            }
          }
        }
        const nl = source.indexOf('\n', i)
        if (nl < 0) break
        i = nl + 1
        atLineStart = true
        continue
      }
      if (ch === '`' || ch === '~') {
        let end = ws
        while (end < source.length && source[end] === ch) end += 1
        if (end - ws >= 3) {
          const nl = source.indexOf('\n', end)
          const info = nl < 0 ? source.slice(end) : source.slice(end, nl)
          if (ch !== '`' || !info.includes('`')) {
            fenceChar = ch
            fenceLen = end - ws
            if (nl < 0) break
            i = nl + 1
            atLineStart = true
            continue
          }
        }
      }
      atLineStart = false
    }

    const ch = source[i]
    if (ch === '\n') {
      i += 1
      atLineStart = true
      continue
    }
    if (ch === '`') {
      let tickEnd = i
      while (tickEnd < source.length && source[tickEnd] === '`') tickEnd += 1
      const ticks = tickEnd - i
      const paraEnd = source.indexOf('\n\n', tickEnd)
      const limit = paraEnd < 0 ? source.length : paraEnd
      let search = tickEnd
      let closed = -1
      while (search < limit) {
        const idx = source.indexOf('`', search)
        if (idx < 0 || idx >= limit) break
        let runEnd = idx
        while (runEnd < limit && source[runEnd] === '`') runEnd += 1
        if (runEnd - idx === ticks) {
          closed = runEnd
          break
        }
        search = runEnd
      }
      if (closed >= 0) {
        i = closed
        continue
      }
      i = tickEnd
      continue
    }
    if (ch === '<' && source.startsWith(GENUI_OPEN_PREFIX, i)) {
      const openEnd = findTagEnd(source, i)
      if (openEnd > i) {
        const openTag = source.slice(i, openEnd)
        const classMatch = /\bclass\s*=\s*"([^"]*)"/i.exec(openTag)
        const classes = classMatch ? classMatch[1].split(/\s+/) : []
        if (classes.includes('chatgptbox-genui')) {
          const closeEnd = matchBalancedDivEnd(source, i)
          if (closeEnd > openEnd) {
            ranges.push([i, closeEnd])
            i = closeEnd
            continue
          }
        }
      }
    }
    i += 1
  }
  return ranges
}

export function formatOutputContent(
  text,
  { sourceFormat, targetFormat = DEFAULT_OUTPUT_FORMAT } = {},
) {
  if (typeof text !== 'string' || !text) {
    return { content: text, format: sourceFormat || targetFormat, converted: false }
  }
  if (targetFormat === 'safe-html') {
    return { content: text, format: sourceFormat || 'markdown', converted: false }
  }

  const ranges = findGenuiDivRanges(text)
  if (ranges.length > 0) {
    const trimmed = text.trim()
    if (
      ranges.length === 1 &&
      text.slice(0, ranges[0][0]).trim() === '' &&
      text.slice(ranges[0][1]).trim() === ''
    ) {
      return { content: safeHtmlToMarkdown(trimmed), format: 'markdown', converted: true }
    }
    let out = ''
    let cursor = 0
    for (const [start, end] of ranges) {
      let before = text.slice(cursor, start)
      const converted = safeHtmlToMarkdown(text.slice(start, end))
      if (out && /^\n{3,}/.test(before)) before = before.replace(/^\n{3,}/, '\n\n')
      if (converted && /\n{3,}$/.test(before)) before = before.replace(/\n{3,}$/, '\n\n')
      out += before + converted
      cursor = end
    }
    let tail = text.slice(cursor)
    if (out && /^\n{3,}/.test(tail)) tail = tail.replace(/^\n{3,}/, '\n\n')
    out += tail
    return { content: out.trim(), format: 'markdown', converted: true }
  }

  if (sourceFormat === 'safe-html') {
    return { content: safeHtmlToMarkdown(text), format: 'markdown', converted: true }
  }

  return { content: text, format: sourceFormat || 'markdown', converted: false }
}

function projectRunPayload(payload, targetFormat) {
  if (!payload || typeof payload !== 'object' || typeof payload.content !== 'string') return payload
  const formatted = formatOutputContent(payload.content, {
    sourceFormat: payload.format,
    targetFormat,
  })
  if (!formatted.converted && formatted.format === payload.format) return payload
  return {
    ...payload,
    format: payload.format === 'text' && !formatted.converted ? 'text' : formatted.format,
    content: formatted.content,
  }
}

export function projectEngineRun(run, targetFormat = DEFAULT_OUTPUT_FORMAT) {
  if (!run || typeof run !== 'object' || targetFormat === 'safe-html') return run
  const nextResult = run.result ? projectRunPayload(run.result, targetFormat) : run.result
  const nextPreview = run.preview ? projectRunPayload(run.preview, targetFormat) : run.preview
  if (nextResult === run.result && nextPreview === run.preview) return run
  return {
    ...run,
    ...(nextResult !== undefined ? { result: nextResult } : {}),
    ...(nextPreview !== undefined ? { preview: nextPreview } : {}),
  }
}

function projectChatgptMessage(message, targetFormat) {
  if (!message || typeof message !== 'object' || typeof message.text !== 'string') return message
  if (message.role && String(message.role).toLowerCase() !== 'assistant') return message
  const sourceFormat = message.rendering?.format === 'html' ? 'safe-html' : undefined
  const formatted = formatOutputContent(message.text, { sourceFormat, targetFormat })
  const shouldUpdateRendering =
    message.rendering &&
    typeof message.rendering === 'object' &&
    (message.rendering.format === 'html' || formatted.converted)
  if (!formatted.converted && !shouldUpdateRendering) return message
  return {
    ...message,
    text: formatted.content,
    ...(shouldUpdateRendering ? { rendering: { ...message.rendering, format: 'markdown' } } : {}),
  }
}

export function projectChatgptConversationSnapshot(snapshot, targetFormat = DEFAULT_OUTPUT_FORMAT) {
  if (!snapshot || typeof snapshot !== 'object' || targetFormat === 'safe-html') return snapshot
  const nextMessage = snapshot.message
    ? projectChatgptMessage(snapshot.message, targetFormat)
    : snapshot.message
  const nextMessages = Array.isArray(snapshot.messages)
    ? snapshot.messages.map((item) => projectChatgptMessage(item, targetFormat))
    : snapshot.messages
  return {
    ...snapshot,
    ...(nextMessage !== undefined ? { message: nextMessage } : {}),
    ...(nextMessages !== undefined ? { messages: nextMessages } : {}),
  }
}

export function projectChatgptRefreshResult(result, targetFormat = DEFAULT_OUTPUT_FORMAT) {
  if (!result || typeof result !== 'object' || targetFormat === 'safe-html') return result
  const nextConversation = result.conversation
    ? projectChatgptConversationSnapshot(result.conversation, targetFormat)
    : result.conversation
  let nextResume = result.resume
  if (result.resume && typeof result.resume === 'object') {
    const nextResumeMessage = result.resume.message
      ? projectChatgptMessage(result.resume.message, targetFormat)
      : result.resume.message
    const nextAssistantMessages = Array.isArray(result.resume.assistantMessages)
      ? result.resume.assistantMessages.map((item) => {
          if (!item || typeof item !== 'object') return item
          const nextText =
            typeof item.text === 'string'
              ? formatOutputContent(item.text, { targetFormat }).content
              : item.text
          const nextPreview =
            typeof item.textPreview === 'string'
              ? formatOutputContent(item.textPreview, { targetFormat }).content
              : item.textPreview
          if (nextText === item.text && nextPreview === item.textPreview) return item
          return {
            ...item,
            ...(nextText !== undefined ? { text: nextText } : {}),
            ...(nextPreview !== undefined ? { textPreview: nextPreview } : {}),
          }
        })
      : result.resume.assistantMessages
    nextResume = {
      ...result.resume,
      ...(nextResumeMessage !== undefined ? { message: nextResumeMessage } : {}),
      ...(nextAssistantMessages !== undefined ? { assistantMessages: nextAssistantMessages } : {}),
    }
  }
  let nextText = result.text
  if (typeof result.text === 'string') {
    if (
      typeof result.conversation?.message?.text === 'string' &&
      result.text === result.conversation.message.text &&
      typeof nextConversation?.message?.text === 'string'
    ) {
      nextText = nextConversation.message.text
    } else if (
      typeof result.resume?.message?.text === 'string' &&
      result.text === result.resume.message.text &&
      typeof nextResume?.message?.text === 'string'
    ) {
      nextText = nextResume.message.text
    } else {
      const sourceFormat =
        result.conversation?.message?.rendering?.format === 'html' ||
        result.resume?.message?.rendering?.format === 'html'
          ? 'safe-html'
          : undefined
      nextText = formatOutputContent(result.text, { sourceFormat, targetFormat }).content
    }
  }
  return {
    ...result,
    ...(nextConversation !== undefined ? { conversation: nextConversation } : {}),
    ...(nextResume !== undefined ? { resume: nextResume } : {}),
    ...(nextText !== undefined ? { text: nextText } : {}),
  }
}

export function projectChatgptTurnStatus(status, targetFormat = DEFAULT_OUTPUT_FORMAT) {
  if (!status || typeof status !== 'object' || targetFormat === 'safe-html') return status
  if (typeof status.text !== 'string') return status
  const formatted = formatOutputContent(status.text, { targetFormat })
  if (!formatted.converted) return status
  return { ...status, text: formatted.content }
}

export function projectEngineConversation(
  conversation,
  { engineId, targetFormat = DEFAULT_OUTPUT_FORMAT } = {},
) {
  if (!conversation || typeof conversation !== 'object' || targetFormat === 'safe-html') {
    return conversation
  }
  if (
    engineId === 'chatgptweb' ||
    conversation.message ||
    conversation.messages?.[0]?.text !== undefined
  ) {
    return projectChatgptConversationSnapshot(conversation, targetFormat)
  }
  if (!Array.isArray(conversation.messages)) return conversation
  const messages = conversation.messages.map((message) => {
    if (!message || typeof message !== 'object') return message
    if (String(message.role || '').toLowerCase() !== 'assistant') return message
    if (message.supported === false || typeof message.content !== 'string' || !message.content) {
      return message
    }
    const sourceFormat =
      message.format ||
      (engineId === 'geminiweb' &&
      /^\s*<(?:p|div|ul|ol|pre|blockquote|h[1-6]|table|span|strong|em|a|code)\b/i.test(
        message.content,
      )
        ? 'safe-html'
        : undefined)
    const formatted = formatOutputContent(message.content, { sourceFormat, targetFormat })
    if (!formatted.converted && (!message.format || message.format === formatted.format)) {
      return message
    }
    return {
      ...message,
      content: formatted.content,
      ...(message.format ? { format: formatted.format } : {}),
    }
  })
  return { ...conversation, messages }
}
