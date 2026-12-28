// Pure wire-protocol parsers for Gemini Web:
// - Classic StreamGenerate (`wrb.fr` chunked JSON lines)
// - Newer WebChannel (`geminiweb-pa.clients6.google.com/v1/processSession`)
// - Stable batchexecute RPCs (`MaZiqc` list, `hNvQHb` read)
// Zero Closure/obfuscated frontend symbol dependency.

const GENERATED_IMAGE_PLACEHOLDER_RE =
  /https?:\/\/googleusercontent\.com\/image_generation_content\/\d+/g

export function cleanGeminiMarkdown(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.replace(/\r\n?/g, '\n')
  // Strip Gemini internal citation markers that sometimes leak into raw text.
  text = text
    .replace(/\[cite_start\]/g, '')
    .replace(/\[cite_end\]/g, '')
    .replace(/\[cite:\s*[\d,\s-]+\]/g, '')
  // Remove unresolved internal placeholder image links.
  text = text
    .replace(
      /!\[[^\]]*\]\(\s*https?:\/\/googleusercontent\.com\/image_generation_content\/\d+\s*(?:["'][^)]*["'])?\s*\)/g,
      '',
    )
    .replace(GENERATED_IMAGE_PLACEHOLDER_RE, '')
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function timestampFromProtoPair(pair) {
  if (!Array.isArray(pair) || pair.length === 0) return null
  const seconds = Number(pair[0])
  const nanos = pair[1] == null || pair[1] === '' ? 0 : Number(pair[1])
  if (!Number.isFinite(seconds) || seconds <= 946684800 || seconds > 4102444800) return null
  if (!Number.isFinite(nanos) || nanos < 0 || nanos >= 1e9) return null
  const ms = seconds * 1000 + Math.floor(nanos / 1e6)
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null
  return new Date(ms).toISOString()
}

// Extract top-level JSON values from Google's length-prefixed chunk stream
// (`)]}'\n<utf16len>\n<json>\n<utf16len>\n<json>...`) without relying on UTF-16 byte offsets.
export function extractJsonValuesFromChunkedStream(raw) {
  if (typeof raw !== 'string' || !raw) return []
  let text = raw.replace(/^\)\]\}'\s*/, '')
  const values = []
  let i = 0
  const len = text.length

  while (i < len) {
    while (i < len && /[\s\r\n]/.test(text[i])) i += 1
    if (i >= len) break
    // Skip length prefix numbers (e.g., "1234\n")
    if (text[i] >= '0' && text[i] <= '9') {
      let j = i
      while (j < len && text[j] >= '0' && text[j] <= '9') j += 1
      if (j < len && /[\s\r\n]/.test(text[j])) {
        i = j
        continue
      }
    }
    const startChar = text[i]
    if (startChar !== '[' && startChar !== '{') {
      const nextNl = text.indexOf('\n', i)
      if (nextNl < 0) break
      i = nextNl + 1
      continue
    }
    const endIdx = findBalancedJsonEnd(text, i)
    if (endIdx < 0) break
    const slice = text.slice(i, endIdx)
    try {
      values.push(JSON.parse(slice))
    } catch {
      /* ignore partial or malformed trailing frame */
    }
    i = endIdx
  }
  return values
}

function findBalancedJsonEnd(text, start) {
  const stack = []
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '[' || ch === '{') {
      stack.push(ch === '[' ? ']' : '}')
    } else if (ch === ']' || ch === '}') {
      if (!stack.length || stack[stack.length - 1] !== ch) return -1
      stack.pop()
      if (stack.length === 0) return i + 1
    }
  }
  return -1
}

function findModelLabelInPayload(node, depth = 0) {
  if (!node || depth > 8) return ''
  if (typeof node === 'string') {
    const trimmed = node.trim()
    if (
      /^(?:4\s+(?:Neon|Carbon|Argon|Hydrogen|Helium)|Helium|Gemini\s+\d(?:\.\d)?\s+\w+|3\.\d\s+\w+)(?:\s+(?:High|Medium|Low|Thinking|Pro|Flash|Lite))?$/i.test(
        trimmed,
      )
    ) {
      return trimmed
    }
    return ''
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length && i < 60; i += 1) {
      const found = findModelLabelInPayload(node[i], depth + 1)
      if (found) return found
    }
  }
  return ''
}

function findTimestampInPayload(node, depth = 0) {
  if (!Array.isArray(node) || depth > 5) return null
  if (
    node.length === 2 &&
    typeof node[0] === 'number' &&
    typeof node[1] === 'number' &&
    Number.isInteger(node[0]) &&
    node[0] > 1600000000 &&
    node[0] < 4102444800 &&
    node[1] >= 0 &&
    node[1] < 1e9
  ) {
    return timestampFromProtoPair(node)
  }
  for (let i = 0; i < node.length && i < 40; i += 1) {
    if (Array.isArray(node[i])) {
      const found = findTimestampInPayload(node[i], depth + 1)
      if (found) return found
    }
  }
  return null
}

// Parse the shared inner response array carried by both StreamGenerate (`wrb.fr`)
// and WebChannel (`processSession`) downlink frames.
export function parseGeminiTurnInner(payload) {
  if (!Array.isArray(payload)) return null
  let conversationId = ''
  let serverTurnId = ''
  if (Array.isArray(payload[1])) {
    if (typeof payload[1][0] === 'string' && payload[1][0].startsWith('c_')) {
      conversationId = payload[1][0]
    }
    if (typeof payload[1][1] === 'string' && payload[1][1].startsWith('r_')) {
      serverTurnId = payload[1][1]
    }
  }

  let responseId = ''
  let text = ''
  let thoughts = ''
  let candidateComplete = false

  const candidates = Array.isArray(payload[4]) ? payload[4] : null
  const firstCandidate = candidates && Array.isArray(candidates[0]) ? candidates[0] : null
  if (firstCandidate) {
    if (typeof firstCandidate[0] === 'string' && firstCandidate[0].startsWith('rc_')) {
      responseId = firstCandidate[0]
    }
    if (Array.isArray(firstCandidate[1]) && typeof firstCandidate[1][0] === 'string') {
      text = cleanGeminiMarkdown(firstCandidate[1][0])
    }
    if (
      Array.isArray(firstCandidate[37]) &&
      Array.isArray(firstCandidate[37][0]) &&
      typeof firstCandidate[37][0][0] === 'string'
    ) {
      thoughts = firstCandidate[37][0][0].trim()
    }
    // Candidate completeness flag appears as a status array/enum once finalized (e.g. [1] or [2]).
    if (
      Array.isArray(firstCandidate[8]) &&
      (firstCandidate[8][0] === 1 || firstCandidate[8][0] === 2)
    ) {
      candidateComplete = true
    }
  }

  if (!conversationId && !serverTurnId && !responseId && !text && !thoughts) return null

  return {
    conversationId,
    serverTurnId,
    responseId,
    text,
    thoughts,
    modelLabel: findModelLabelInPayload(payload),
    responseTimestamp: findTimestampInPayload(payload),
    candidateComplete,
  }
}

function mergeTurnState(acc, update) {
  if (!update) return acc
  if (update.conversationId) acc.conversationId = update.conversationId
  if (update.serverTurnId) acc.serverTurnId = update.serverTurnId
  if (update.responseId) acc.responseId = update.responseId
  if (update.text) acc.text = update.text
  if (update.thoughts) acc.thoughts = update.thoughts
  if (update.modelLabel) acc.modelLabel = update.modelLabel
  if (update.responseTimestamp) acc.responseTimestamp = update.responseTimestamp
  if (update.candidateComplete) acc.candidateComplete = true
  if (update.done) acc.done = true
  if (update.end) acc.end = true
  if (update.error) acc.error = update.error
  if (update.conversationId || update.serverTurnId || update.responseId || update.text) {
    acc.hasFrame = true
  }
  return acc
}

function emptyTurnState(transport) {
  return {
    transport,
    hasFrame: false,
    conversationId: '',
    serverTurnId: '',
    responseId: '',
    text: '',
    thoughts: '',
    modelLabel: '',
    responseTimestamp: null,
    candidateComplete: false,
    done: false,
    end: false,
    error: null,
  }
}

function parseWrbErrorCode(row, { blockAccountOnRateLimit = true } = {}) {
  const errSlot = row?.[5]
  if (!Array.isArray(errSlot) || !errSlot.length) return null
  const code = Number(errSlot[0])
  if (!Number.isFinite(code)) return null
  if (code === 8 || code === 1037) {
    return {
      code: 'GEMINI_RATE_LIMITED',
      status: 429,
      accountBlocked: blockAccountOnRateLimit === true,
      message: 'Gemini reported a quota or rate limit. Check its website before sending again.',
    }
  }
  if (code === 7 || code === 16 || code === 1052) {
    return {
      code: 'GEMINI_SIGN_IN_REQUIRED',
      accountBlocked: true,
      message: 'Gemini rejected the session credentials. Sign in on the website and check again.',
    }
  }
  return {
    code: 'GEMINI_UPSTREAM_ERROR',
    accountBlocked: false,
    message: `Gemini returned upstream error code ${code}. Inspect the website before retrying.`,
  }
}

export function parseStreamGenerateChunk(raw, initialState = null) {
  const state = initialState ? { ...initialState } : emptyTurnState('stream-generate')
  const roots = extractJsonValuesFromChunkedStream(raw)
  for (const root of roots) {
    if (!Array.isArray(root)) continue
    for (const row of root) {
      if (!Array.isArray(row) || row[0] !== 'wrb.fr') continue
      const rowError = parseWrbErrorCode(row)
      if (rowError) {
        state.error = rowError
        continue
      }
      if (typeof row[2] !== 'string') continue
      let inner
      try {
        inner = JSON.parse(row[2])
      } catch {
        continue
      }
      mergeTurnState(state, parseGeminiTurnInner(inner))
    }
  }
  return state
}

function parseWebChannelStatusError(payload) {
  const status = payload?.__sm__?.status
  if (!Array.isArray(status) || !Array.isArray(status[0]) || !status[0].length) return null
  const first = status[0][0]
  let code = 2
  let detail = ''
  if (Array.isArray(first)) {
    code = Number(first[0]) || 2
    detail = typeof first[1] === 'string' ? first[1] : ''
  } else if (first && typeof first === 'object' && first.error) {
    code = Number(first.error.code) || 2
    detail = typeof first.error.message === 'string' ? first.error.message : ''
  }
  const accountBlocked = code === 7 || code === 8 || code === 16 || code === 401 || code === 429
  return {
    code:
      code === 8 || code === 429
        ? 'GEMINI_RATE_LIMITED'
        : code === 16 || code === 401
        ? 'GEMINI_SIGN_IN_REQUIRED'
        : 'GEMINI_UPSTREAM_ERROR',
    accountBlocked,
    message:
      detail ||
      `Gemini WebChannel reported status ${code}. Inspect its website before sending again.`,
  }
}

function classifyWebChannelPayload(payload) {
  if (Array.isArray(payload)) {
    if (payload.length === 1 && payload[0] === 'noop') return null
    if (payload.length === 1 && payload[0] === 'close') return { end: true }
    const first = payload[0]
    let top = first
    if (typeof first === 'string') {
      const trimmed = first.trim()
      if (trimmed === '[[]]') return null
      if (trimmed === '[null,null,null,[]]') return { end: true }
      try {
        top = JSON.parse(trimmed)
      } catch {
        return null
      }
    }
    if (Array.isArray(top)) {
      if (top.length === 1 && Array.isArray(top[0]) && top[0].length === 0) return null
      if (
        top.length === 4 &&
        top[0] === null &&
        top[1] === null &&
        top[2] === null &&
        Array.isArray(top[3]) &&
        top[3].length === 0
      ) {
        return { end: true }
      }
      const body = Array.isArray(top[1]) ? top[1] : null
      const cands = body && Array.isArray(body[6]) ? body[6] : null
      const firstCand = cands && Array.isArray(cands[0]) ? cands[0] : null
      if (!firstCand) return null
      const done = firstCand[0] === 1 || String(firstCand[0]) === '1'
      const wrap = Array.isArray(firstCand[3]) ? firstCand[3] : null
      const rawInner = wrap ? wrap[3] : null
      let inner = rawInner
      if (typeof rawInner === 'string') {
        try {
          inner = JSON.parse(rawInner)
        } catch {
          inner = null
        }
      }
      const parsed = inner ? parseGeminiTurnInner(inner) : null
      return {
        ...(parsed || {}),
        ...(done ? { done: true } : {}),
      }
    }
  } else if (payload && typeof payload === 'object' && payload.__sm__) {
    const err = parseWebChannelStatusError(payload)
    if (err) return { error: err }
  }
  return null
}

export function parseWebChannelChunk(raw, initialState = null) {
  const state = initialState ? { ...initialState } : emptyTurnState('webchannel')
  const frames = extractJsonValuesFromChunkedStream(raw)
  for (const frame of frames) {
    if (!Array.isArray(frame)) continue
    for (const pair of frame) {
      if (!Array.isArray(pair) || pair.length < 2) continue
      mergeTurnState(state, classifyWebChannelPayload(pair[1]))
    }
  }
  return state
}

// Parse a Google `batchexecute` response and return all decoded payloads matching rpcId.
export function parseBatchexecuteResponse(raw, expectedRpcId = '') {
  const results = []
  const roots = extractJsonValuesFromChunkedStream(raw)
  for (const root of roots) {
    if (!Array.isArray(root)) continue
    for (const row of root) {
      if (!Array.isArray(row) || row[0] !== 'wrb.fr') continue
      const rpcId = typeof row[1] === 'string' ? row[1] : ''
      if (expectedRpcId && rpcId !== expectedRpcId) continue
      const rowError = parseWrbErrorCode(row, { blockAccountOnRateLimit: false })
      if (rowError) {
        results.push({ rpcId, error: rowError, payload: null })
        continue
      }
      if (typeof row[2] !== 'string') continue
      try {
        results.push({ rpcId, error: null, payload: JSON.parse(row[2]) })
      } catch {
        /* ignore unparseable inner payload */
      }
    }
  }
  return results
}

// Build `MaZiqc` (/BardFrontendService.ListConversations) request payload.
export function buildBatchexecuteListPayload({
  limit = 50,
  cursor = null,
  pinned = false,
  conversationId = '',
} = {}) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)))
  const filter = []
  if (conversationId) {
    filter[2] = true
    filter[5] = conversationId
    filter[9] = true
  } else {
    filter[0] = pinned ? 1 : 0
    filter[2] = true
  }
  return [safeLimit, cursor || null, filter]
}

// Build `hNvQHb` (/BardFrontendService.ListConversationTurns) request payload.
export function buildBatchexecuteReadPayload({ conversationId, limit = 50, cursor = null } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)))
  return [conversationId, safeLimit, cursor || null, 1, [1], [4]]
}

export function parseHistoryListPayload(payload) {
  if (!Array.isArray(payload)) return { items: [], nextCursor: null }
  const nextCursor = typeof payload[1] === 'string' && payload[1] ? payload[1] : null
  const rawList = Array.isArray(payload[2])
    ? payload[2]
    : Array.isArray(payload[0])
    ? payload[0]
    : []
  const items = []
  const seen = new Set()
  for (const row of rawList) {
    if (!Array.isArray(row)) continue
    const id = typeof row[0] === 'string' ? row[0] : ''
    if (!/^c_[a-zA-Z0-9_-]{8,100}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    const title = typeof row[1] === 'string' ? row[1] : ''
    const pinned = row[2] === true || row[2] === 1
    const updatedAt = timestampFromProtoPair(row[5]) || findTimestampInPayload(row)
    items.push({ id, title, pinned, updatedAt })
  }
  return { items, nextCursor }
}

function extractTurnUserText(turn) {
  const userSlot = turn?.[2]
  if (Array.isArray(userSlot)) {
    if (Array.isArray(userSlot[0]) && typeof userSlot[0][0] === 'string') return userSlot[0][0]
    if (typeof userSlot[0] === 'string') return userSlot[0]
  }
  return ''
}

function extractTurnAssistant(turn) {
  const respSlot = turn?.[3]
  if (!Array.isArray(respSlot)) {
    return { responseId: null, content: '', completed: false, supported: true }
  }
  const candidates = Array.isArray(respSlot[0]) ? respSlot[0] : null
  const firstCand = candidates && Array.isArray(candidates[0]) ? candidates[0] : null
  let responseId = null
  let content = ''
  if (firstCand) {
    if (typeof firstCand[0] === 'string' && firstCand[0].startsWith('rc_')) {
      responseId = firstCand[0]
    }
    if (Array.isArray(firstCand[1]) && typeof firstCand[1][0] === 'string') {
      content = cleanGeminiMarkdown(firstCand[1][0])
    }
  }
  if (!content && Array.isArray(respSlot[1]) && typeof respSlot[1][0] === 'string') {
    content = cleanGeminiMarkdown(respSlot[1][0])
  }
  const completed = Boolean(content)
  return { responseId, content, completed, supported: true }
}

export function parseHistoryReadPayload(payload, expectedConversationId = '') {
  if (!Array.isArray(payload)) {
    return {
      conversationId: expectedConversationId,
      messages: [],
      serverHead: null,
      responseId: null,
      headCompleted: false,
      nextCursor: null,
    }
  }
  const rawTurns = Array.isArray(payload[0]) ? payload[0] : []
  const nextCursor = typeof payload[1] === 'string' && payload[1] ? payload[1] : null

  // Turns arrive newest-first in `hNvQHb`.
  const parsedTurns = []
  for (const turn of rawTurns) {
    if (!Array.isArray(turn)) continue
    const ids = Array.isArray(turn[0]) ? turn[0] : []
    const convId = typeof ids[0] === 'string' ? ids[0] : expectedConversationId
    const turnId = typeof ids[1] === 'string' ? ids[1] : ''
    if (expectedConversationId && convId && convId !== expectedConversationId) {
      throw new Error('Gemini returned another conversation.')
    }
    if (!turnId) continue
    const question = extractTurnUserText(turn)
    const assistant = extractTurnAssistant(turn)
    const responseTimestamp = timestampFromProtoPair(turn[4]) || findTimestampInPayload(turn)
    parsedTurns.push({
      conversationId: convId,
      turnId,
      question,
      responseId: assistant.responseId,
      content: assistant.content,
      completed: assistant.completed,
      supported: assistant.supported,
      responseTimestamp,
    })
  }

  const head = parsedTurns[0] || null
  const messages = []
  let totalSize = 0
  for (const turn of [...parsedTurns].reverse()) {
    totalSize += turn.question.length + turn.content.length
    if (totalSize > 1000000) throw new Error('Native history exceeded the supported output limit.')
    const identity = {
      nativeTurnId: turn.turnId,
      nativeResponseId: turn.responseId || null,
    }
    messages.push({
      id: `${turn.turnId}/user`,
      role: 'user',
      content: turn.question,
      ...identity,
    })
    messages.push({
      id: `${turn.turnId}/assistant`,
      role: 'assistant',
      content: turn.content,
      format: 'markdown',
      completed: turn.completed && turn.supported && Boolean(turn.content),
      nativeCompleted: turn.completed,
      supported: turn.supported,
      responseTimestamp: turn.responseTimestamp,
      ...identity,
    })
  }

  return {
    conversationId: expectedConversationId || head?.conversationId || '',
    messages,
    serverHead: head?.turnId || null,
    responseId: head?.responseId || null,
    headCompleted: Boolean(head?.completed && head?.content),
    nextCursor,
  }
}
