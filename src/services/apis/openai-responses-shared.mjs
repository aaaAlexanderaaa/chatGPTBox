function extractContentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (typeof part?.text === 'string') return part.text
      if (typeof part?.output_text === 'string') return part.output_text
      return ''
    })
    .join('')
}

function extractContentPartsForResponses(content, role) {
  const textType = role === 'assistant' ? 'output_text' : 'input_text'
  if (typeof content === 'string') {
    const trimmed = content.trim()
    return trimmed ? [{ type: textType, text: trimmed }] : []
  }
  if (!Array.isArray(content)) return []
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.trim()) parts.push({ type: textType, text: part })
      continue
    }
    if (!part || typeof part !== 'object') continue
    if (role !== 'assistant' && part.type === 'image_url') {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url
      if (typeof url === 'string' && url.trim()) {
        parts.push({ type: 'input_image', image_url: url.trim() })
      }
      continue
    }
    if (role !== 'assistant' && part.type === 'input_image' && typeof part.image_url === 'string') {
      parts.push({ type: 'input_image', image_url: part.image_url })
      continue
    }
    const text =
      typeof part.text === 'string'
        ? part.text
        : typeof part.output_text === 'string'
        ? part.output_text
        : ''
    if (text.trim()) parts.push({ type: textType, text })
  }
  return parts
}

export function convertMessagesToResponsesInput(messages) {
  const input = []
  let instructions = ''

  for (const message of Array.isArray(messages) ? messages : []) {
    const role = String(message?.role || '')
    if (role === 'system') {
      const text = extractContentText(message?.content).trim()
      if (text) instructions = instructions ? `${instructions}\n\n${text}` : text
      continue
    }

    if (role === 'user' || role === 'assistant') {
      // The Responses API only accepts `output_text` parts on assistant turns;
      // sending `input_text` there fails every follow-up request with a 400.
      const content = extractContentPartsForResponses(message?.content, role)
      if (!content.length) continue
      input.push({ role, content })
    }
  }

  return { input, instructions }
}

export function extractResponsesOutputText(payload) {
  const outputText = typeof payload?.output_text === 'string' ? payload.output_text.trim() : ''
  if (outputText) return outputText

  const output = Array.isArray(payload?.output) ? payload.output : []
  const parts = []

  for (const item of output) {
    if (item?.type !== 'message') continue
    const content = Array.isArray(item.content) ? item.content : []
    for (const part of content) {
      if (typeof part?.text === 'string' && part.text.trim()) parts.push(part.text)
      if (typeof part?.output_text === 'string' && part.output_text.trim())
        parts.push(part.output_text)
    }
  }

  return parts.join('\n').trim()
}

export function resolveResponsesEndpoint(baseUrlOrEndpoint) {
  const input = String(baseUrlOrEndpoint || '')
    .trim()
    .replace(/\/+$/, '')
  if (!input) return ''
  if (input.endsWith('/responses')) return input
  return `${input}/responses`
}

export async function postOpenAiResponses(baseUrlOrEndpoint, apiKey, body, signal) {
  const endpoint = resolveResponsesEndpoint(baseUrlOrEndpoint)
  if (!endpoint) throw new Error('Responses endpoint is required')

  const headers = {
    'Content-Type': 'application/json',
  }
  const token = typeof apiKey === 'string' ? apiKey.trim() : ''
  if (token) headers.Authorization = `Bearer ${token}`

  const response = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers,
    body: JSON.stringify({ ...body, stream: false }),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(
      `Responses API request failed: ${response.status} ${response.statusText}\n${text}`,
    )
  }
  const payload = await response.json()
  if (payload?.error || (payload?.status && payload.status !== 'completed')) {
    const detail = payload.error?.message || payload.incomplete_details?.reason || payload.status
    const error = new Error(`Responses API did not complete: ${detail}`)
    error.partialAnswer = extractResponsesOutputText(payload)
    throw error
  }
  return payload
}
