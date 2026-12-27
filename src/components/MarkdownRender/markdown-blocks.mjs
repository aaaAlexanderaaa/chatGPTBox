// Pure streaming Markdown block splitter & DOM table CSV/Markdown exporters.

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Split Markdown into top-level blocks at blank lines while keeping open code
 * fences, `<think>...</think>` blocks, `$$...$$` math blocks, and HTML blocks
 * intact inside a single block. Completed prefix blocks remain string-identical
 * across streaming chunks so React.memo skips re-parsing them.
 */
export function splitStreamingMarkdownBlocks(source) {
  const text = String(source ?? '')
  if (!text) return []

  const lines = text.split('\n')
  const blocks = []
  let current = []
  let openFenceChar = ''
  let openFenceLen = 0
  let inThink = false
  let inDisplayMath = false
  let genuiDivDepth = 0

  const flush = () => {
    if (current.length > 0) {
      const joined = current.join('\n')
      if (joined.trim()) blocks.push(joined)
      current = []
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    // Track fenced code blocks
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch && !inThink) {
      const marker = fenceMatch[1]
      const rest = line.slice(fenceMatch[0].length)
      if (!openFenceChar) {
        // CommonMark §4.5: backtick fence info strings cannot contain backticks
        // (e.g. a single-line triple-backtick inline code span ```inline``` is not an opener).
        if (marker[0] !== '`' || !rest.includes('`')) {
          openFenceChar = marker[0]
          openFenceLen = marker.length
        }
      } else if (marker[0] === openFenceChar && marker.length >= openFenceLen && trimmed === marker) {
        openFenceChar = ''
        openFenceLen = 0
      }
    }

    if (!openFenceChar) {
      if (/<think\b[^>]*>/i.test(line) && !/<\/think>/i.test(line)) inThink = true
      else if (/<\/think>/i.test(line)) inThink = false

      if (trimmed === '$$') inDisplayMath = !inDisplayMath
      if (genuiDivDepth > 0 || line.includes('<div class="chatgptbox-genui"')) {
        const opens = (line.match(/<div\b/gi) || []).length
        const closes = (line.match(/<\/div>/gi) || []).length
        genuiDivDepth = Math.max(0, genuiDivDepth + opens - closes)
      }
    }

    const canSplitHere =
      trimmed === '' && !openFenceChar && !inThink && !inDisplayMath && genuiDivDepth === 0

    if (canSplitHere) {
      flush()
      continue
    }

    current.push(line)
  }

  flush()
  return blocks
}

function escapeCsvCell(value) {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ').trim()
  if (/[",\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`
  return raw
}

function escapeMdCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractTableMatrix(tableEl) {
  if (!tableEl?.querySelectorAll) return []
  const rows = [...tableEl.querySelectorAll('tr')]
  return rows
    .map((tr) => [...tr.querySelectorAll('th, td')].map((cell) => (cell.textContent || '').trim()))
    .filter((cells) => cells.length > 0)
}

export function extractTableCsv(tableEl) {
  const matrix = extractTableMatrix(tableEl)
  if (!matrix.length) return ''
  return matrix.map((row) => row.map(escapeCsvCell).join(',')).join('\n')
}

export function extractTableMarkdown(tableEl) {
  const matrix = extractTableMatrix(tableEl)
  if (!matrix.length) return ''
  const width = Math.max(...matrix.map((row) => row.length))
  if (width === 0) return ''
  const pad = (row) => Array.from({ length: width }, (_, i) => escapeMdCell(row[i] || ''))
  const header = pad(matrix[0])
  const sep = Array.from({ length: width }, () => '---')
  const body = matrix.slice(1).map(pad)
  return [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...body.map((r) => `| ${r.join(' | ')} |`)].join(
    '\n',
  )
}
