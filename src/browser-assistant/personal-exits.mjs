// Pure downstream zero-dust exits for Chrome Side Panel.
// Zero heavy dependencies (no re2js, pdfjs-dist, echarts, or browser-extension globals).

export const DRAFTS_SAFE_URL_LENGTH = 6000

const EXACT_TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'spm',
  'ref_src',
  'ref_url',
  'si',
])

function isTrackingParam(name) {
  const lower = String(name || '').toLowerCase()
  return lower.startsWith('utm_') || EXACT_TRACKING_PARAMS.has(lower)
}

function toIsoTimestamp(now) {
  if (now instanceof Date) {
    return Number.isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString()
  }
  if (typeof now === 'string' && now.trim()) {
    const parsed = new Date(now)
    return Number.isNaN(parsed.getTime()) ? now.trim() : parsed.toISOString()
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return new Date(now).toISOString()
  }
  return new Date().toISOString()
}

function yamlScalar(value) {
  return JSON.stringify(String(value ?? '').replace(/[\r\n]+/g, ' ').trim())
}

function escapeTomlString(value) {
  return `"${String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    // eslint-disable-next-line no-control-regex
    .replace(/\u0008/g, '\\b')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\f/g, '\\f')
    .replace(/\r/g, '\\r')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0007\u000b\u000c\u000e-\u001f\u007f]/g, (ch) => {
      return `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    })}"`
}

function normalizeTags(tags) {
  const rawList = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
    ? tags.split(',')
    : []
  const seen = new Set()
  const out = []
  for (const item of rawList) {
    const cleaned = String(item ?? '').trim()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
  }
  return out
}

function extractTurns(session) {
  const records = Array.isArray(session?.conversationRecords) ? session.conversationRecords : []
  return records
    .filter((rec) => rec && typeof rec === 'object')
    .map((rec) => ({
      question: typeof rec.question === 'string' ? rec.question.trim() : '',
      answer: typeof rec.answer === 'string' ? rec.answer.trim() : '',
    }))
    .filter((turn) => turn.question || turn.answer)
}

/**
 * Strip common tracking query parameters and return a clean canonical URL.
 * Falls back safely to the trimmed input string on invalid URLs.
 */
export function canonicalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    const keysToDelete = []
    for (const key of parsed.searchParams.keys()) {
      if (isTrackingParam(key)) keysToDelete.push(key)
    }
    for (const key of keysToDelete) {
      parsed.searchParams.delete(key)
    }
    return parsed.toString()
  } catch {
    return trimmed
  }
}

/**
 * Return true when rawUrl is a valid http:// or https:// URL with a hostname.
 */
export function isHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  try {
    const parsed = new URL(rawUrl.trim())
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Validate an optional outbound HTTP(S) endpoint URL.
 * Returns '' when blank, normalized http(s) URL string when valid, or throws.
 */
export function normalizeOptionalHttpUrl(raw) {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') {
    throw new Error('Webhook URL must use http:// or https://.')
  }
  const trimmed = raw.trim()
  if (!trimmed) return ''
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Webhook URL must use http:// or https://.')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new Error('Webhook URL must use http:// or https://.')
  }
  return parsed.toString()
}

/**
 * Non-throwing companion to normalizeOptionalHttpUrl for config sanitization.
 */
export function sanitizeOptionalHttpUrl(raw) {
  try {
    return normalizeOptionalHttpUrl(raw)
  } catch {
    return ''
  }
}

/**
 * Exit 1: Build a portable Research Context Packet in Markdown with YAML frontmatter,
 * attached page/PDF/multi-tab excerpt, and structured Q&A turns.
 */
export function buildResearchContextPacket({
  session = null,
  attachedContext = null,
  activeTab = null,
  now = undefined,
} = {}) {
  const sourceUrl = canonicalizeUrl(
    attachedContext?.sourceUrl || session?.sourceUrl || activeTab?.url || '',
  )
  const sourceTitle = String(
    attachedContext?.sourceTitle ||
      session?.sourceTitle ||
      activeTab?.title ||
      session?.sessionName ||
      '',
  ).trim()
  const capturedAt = toIsoTimestamp(now)
  const contextMarkdown =
    typeof attachedContext?.markdown === 'string' ? attachedContext.markdown.trim() : ''
  const turns = extractTurns(session)
  const contextKind = String(
    attachedContext?.kind || (turns.length > 0 ? 'conversation' : 'page'),
  ).trim()
  const charCount = Number.isFinite(attachedContext?.charCount)
    ? attachedContext.charCount
    : contextMarkdown.length
  const truncated = Boolean(attachedContext?.truncated)

  const lines = [
    '---',
    `source_url: ${yamlScalar(sourceUrl)}`,
    `source_title: ${yamlScalar(sourceTitle)}`,
    `captured_at: ${yamlScalar(capturedAt)}`,
    `context_kind: ${yamlScalar(contextKind)}`,
    `char_count: ${charCount}`,
    `truncated: ${truncated ? 'true' : 'false'}`,
    '---',
    '',
    `# ${sourceTitle || 'Research Context Packet'}`,
  ]

  if (contextMarkdown) {
    lines.push('', '## Attached Context', '', contextMarkdown)
  }

  if (turns.length > 0) {
    lines.push('', '## Conversation')
    turns.forEach((turn, idx) => {
      lines.push('', `### Turn ${idx + 1}`)
      if (turn.question) {
        lines.push('', '**User**', '', turn.question)
      }
      if (turn.answer) {
        lines.push('', '**Assistant**', '', turn.answer)
      }
    })
  }

  return `${lines.join('\n').trim()}\n`
}

/**
 * Exit 2a: Build a clean reading card Markdown note suitable for Drafts or webhook sinks.
 */
export function buildDraftsReadingCard({
  session = null,
  attachedContext = null,
  activeTab = null,
  now = undefined,
} = {}) {
  const sourceUrl = canonicalizeUrl(
    attachedContext?.sourceUrl || session?.sourceUrl || activeTab?.url || '',
  )
  const title = String(
    attachedContext?.sourceTitle ||
      session?.sourceTitle ||
      activeTab?.title ||
      session?.sessionName ||
      'Reading Card',
  ).trim()
  const capturedAt = toIsoTimestamp(now)
  const turns = extractTurns(session)
  const latestWithAnswer = [...turns].reverse().find((turn) => turn.answer) || null
  const contextExcerpt =
    typeof attachedContext?.markdown === 'string' ? attachedContext.markdown.trim() : ''

  const lines = [`# ${title}`, '']
  if (sourceUrl) lines.push(`- Source: ${sourceUrl}`)
  lines.push(`- Captured: ${capturedAt}`)

  if (latestWithAnswer) {
    lines.push('', '## Key Takeaways', '', latestWithAnswer.answer)
    const earlierTurns = turns.filter((turn) => turn !== latestWithAnswer)
    if (earlierTurns.length > 0) {
      lines.push('', '## Discussion')
      earlierTurns.forEach((turn) => {
        if (turn.question) lines.push('', `**Q:** ${turn.question}`)
        if (turn.answer) lines.push('', turn.answer)
      })
    } else if (latestWithAnswer.question) {
      lines.push('', '## Prompt', '', latestWithAnswer.question)
    }
  } else if (turns.length > 0) {
    lines.push('', '## Notes')
    turns.forEach((turn) => {
      if (turn.question) lines.push('', `- ${turn.question}`)
    })
  } else if (contextExcerpt) {
    const snippet =
      contextExcerpt.length > 2000 ? `${contextExcerpt.slice(0, 2000).trim()}…` : contextExcerpt
    lines.push('', '## Excerpt', '', snippet)
  }

  return `${lines.join('\n').trim()}\n`
}

/**
 * Exit 2b: Build a drafts://x-callback-url/create URL with safe length guard so long cards
 * fall back to clipboard copy instead of being silently truncated by OS URL handlers.
 */
export function buildDraftsCallbackUrl(
  markdown,
  { tags = ['reading-card'], maxEncodedLength = DRAFTS_SAFE_URL_LENGTH } = {},
) {
  const text = typeof markdown === 'string' ? markdown : String(markdown ?? '')
  const cleanTags = normalizeTags(tags)
  const queryParts = [`text=${encodeURIComponent(text)}`]
  for (const tag of cleanTags) {
    queryParts.push(`tag=${encodeURIComponent(tag)}`)
  }
  const url = `drafts://x-callback-url/create?${queryParts.join('&')}`
  const limit = Number.isFinite(maxEncodedLength) && maxEncodedLength > 0
    ? maxEncodedLength
    : DRAFTS_SAFE_URL_LENGTH
  return {
    url,
    exceedsSafeUrlLength: url.length > limit,
  }
}

/**
 * Exit 3: Build a canonical Source Candidate entry (TOML + Markdown + JSON)
 * compatible with cross-project source inbox catalogs.
 */
export function buildSourceCandidateEntry({
  url = '',
  title = '',
  note = '',
  tags = [],
  now = undefined,
} = {}) {
  const canonicalUrl = canonicalizeUrl(url)
  const cleanTitle = String(title || canonicalUrl || 'Untitled Source').trim()
  const capturedAt = toIsoTimestamp(now)
  const rationale = String(note || '').trim()
  const cleanTags = normalizeTags(tags)

  const tomlLines = [
    '[[candidates]]',
    `url = ${escapeTomlString(canonicalUrl)}`,
    `title = ${escapeTomlString(cleanTitle)}`,
    `captured_at = ${escapeTomlString(capturedAt)}`,
    `rationale = ${escapeTomlString(rationale)}`,
    `tags = [${cleanTags.map(escapeTomlString).join(', ')}]`,
  ]
  const toml = `${tomlLines.join('\n')}\n`

  const mdLines = [
    canonicalUrl
      ? `- [${cleanTitle}](${canonicalUrl}) (${capturedAt})`
      : `- ${cleanTitle} (${capturedAt})`,
  ]
  if (rationale) mdLines.push(`  - Rationale: ${rationale}`)
  if (cleanTags.length > 0) mdLines.push(`  - Tags: ${cleanTags.join(', ')}`)
  const markdown = `${mdLines.join('\n')}\n`

  const json = {
    url: canonicalUrl,
    title: cleanTitle,
    captured_at: capturedAt,
    rationale,
    tags: cleanTags,
  }

  return {
    canonicalUrl,
    title: cleanTitle,
    capturedAt,
    rationale,
    tags: cleanTags,
    toml,
    markdown,
    json,
  }
}

/**
 * Strictly validate an opt-in http(s) endpoint and POST a JSON payload.
 * Never throws on network/validation failure; returns `{ ok, status, error }`.
 */
export async function postJsonToConfiguredEndpoint(
  url,
  payload,
  { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {},
) {
  let targetUrl
  try {
    targetUrl = normalizeOptionalHttpUrl(url)
  } catch (error) {
    return { ok: false, status: 0, error: error?.message || 'Webhook URL must use http:// or https://.' }
  }
  if (!targetUrl) {
    return { ok: false, status: 0, error: 'Webhook URL must use http:// or https://.' }
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 0, error: 'Webhook request failed.' }
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer =
    controller && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null

  try {
    const response = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload ?? {}),
      ...(controller ? { signal: controller.signal } : {}),
    })
    const status = Number(response?.status) || 0
    if (response?.ok) {
      return { ok: true, status, error: '' }
    }
    let detail = ''
    try {
      const text = typeof response?.text === 'function' ? await response.text() : ''
      detail = String(text || '').trim().slice(0, 200)
    } catch {
      detail = ''
    }
    return {
      ok: false,
      status,
      error: detail || 'Webhook request failed.',
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { ok: false, status: 0, error: 'Request timed out.' }
    }
    return {
      ok: false,
      status: 0,
      error: error?.message || 'Webhook request failed.',
    }
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
