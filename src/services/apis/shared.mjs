export const getChatSystemPromptBase = async () => {
  return `You are a helpful, creative, clever, and very friendly assistant. You are familiar with various languages in the world.`
}

export const getCompletionPromptBase = async () => {
  return (
    `The following is a conversation with an AI assistant.` +
    `The assistant is helpful, creative, clever, and very friendly. The assistant is familiar with various languages in the world.\n\n` +
    `Human: Hello, who are you?\n` +
    `AI: I am an AI assistant. How can I help you today?\n`
  )
}

export const getCustomApiPromptBase = async () => {
  return `I am a helpful, creative, clever, and very friendly assistant. I am familiar with various languages in the world.`
}

export function setAbortController(port, onStop, onDisconnect) {
  const controller = new AbortController()
  const messageListener = (msg) => {
    if (msg.stop) {
      port.onMessage.removeListener(messageListener)
      console.debug('stop generating')
      controller.abort()
      try {
        if (onStop) onStop()
      } finally {
        port.postMessage({ done: true, outcome: 'stopped' })
      }
    }
  }
  port.onMessage.addListener(messageListener)

  const disconnectListener = () => {
    port.onDisconnect.removeListener(disconnectListener)
    console.debug('port disconnected')
    controller.abort()
    if (onDisconnect) onDisconnect()
  }
  port.onDisconnect.addListener(disconnectListener)

  const cleanController = () => {
    try {
      port.onMessage.removeListener(messageListener)
      port.onDisconnect.removeListener(disconnectListener)
    } catch (e) {
      // ignore
    }
  }

  return { controller, cleanController, messageListener, disconnectListener }
}

function retryReplacementIndex(session, question = session.question) {
  const records = session.conversationRecords || []
  const target = session.retryReplacement
  const index = target?.index
  if (
    session.isRetry &&
    session.appendRetryRecord === true &&
    Number.isInteger(index) &&
    index >= 0 &&
    index === records.length - 1 &&
    target.question === question &&
    records[index]?.question === target.question &&
    records[index]?.answer === target.answer
  )
    return index
  return -1
}

// Provider context may omit the answer being regenerated, or carry a per-turn
// redacted history slice for cloud egress. Durable history keeps originals until
// a successful producer calls pushRecord with its replacement.
export function getRequestConversationRecords(session) {
  if (Array.isArray(session?.outboundConversationRecords)) {
    return session.outboundConversationRecords
  }
  const records = session.conversationRecords || []
  return retryReplacementIndex(session) >= 0 ? records.slice(0, -1) : records
}

export function pushRecord(session, question, answer) {
  const storedQuestion =
    typeof session?.displayQuestion === 'string' && session.displayQuestion.trim()
      ? session.displayQuestion
      : question
  const recordLength = session.conversationRecords.length
  let lastRecord
  if (recordLength > 0) lastRecord = session.conversationRecords[recordLength - 1]

  const replacementIndex = retryReplacementIndex(session, storedQuestion)
  if (replacementIndex >= 0) {
    session.conversationRecords[replacementIndex] = { question: storedQuestion, answer }
  } else if (
    session.isRetry &&
    !session.appendRetryRecord &&
    lastRecord &&
    (lastRecord.question === storedQuestion || lastRecord.question === question)
  )
    lastRecord.answer = answer
  else session.conversationRecords.push({ question: storedQuestion, answer: answer })
  delete session.retryReplacement
  delete session.displayQuestion
  delete session.outboundConversationRecords
}

// Transport closure and a usable final answer are separate facts.
export function completionOutcome(reason) {
  return reason === 'stop' || reason === 'end_turn' || reason === 'stop_sequence'
    ? 'completed'
    : 'incomplete'
}

export const MAX_IMAGE_ATTACHMENTS = 4
export const MAX_IMAGE_ATTACHMENT_BYTES = 8 * 1024 * 1024

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i

export function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null
  const match = DATA_URL_IMAGE_RE.exec(dataUrl.trim())
  if (!match) return null
  const mimeType = match[1].toLowerCase()
  const base64 = match[2].replace(/\s+/g, '')
  if (!base64) return null
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  const sizeBytes = Math.floor((base64.length * 3) / 4) - padding
  if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_ATTACHMENT_BYTES) return null
  return {
    mimeType,
    base64,
    sizeBytes,
    dataUrl: `data:${mimeType};base64,${base64}`,
  }
}

export function normalizeImageAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return []
  const normalized = []
  for (let i = 0; i < attachments.length && normalized.length < MAX_IMAGE_ATTACHMENTS; i++) {
    const item = attachments[i]
    if (!item || typeof item !== 'object') continue
    if (item.type && item.type !== 'image') continue
    let parsed = null
    if (typeof item.dataUrl === 'string') {
      parsed = parseImageDataUrl(item.dataUrl)
    } else if (typeof item.base64 === 'string' && typeof item.mimeType === 'string') {
      parsed = parseImageDataUrl(`data:${item.mimeType};base64,${item.base64}`)
    }
    if (!parsed) continue
    const ext = parsed.mimeType.split('/')[1] || 'png'
    normalized.push({
      type: 'image',
      name:
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : `image-${normalized.length + 1}.${ext}`,
      mimeType: parsed.mimeType,
      base64: parsed.base64,
      dataUrl: parsed.dataUrl,
      // Always use the exact byte length decoded from base64 (never trust caller estimates).
      sizeBytes: parsed.sizeBytes,
      width: Number.isInteger(item.width) && item.width > 0 ? item.width : 1,
      height: Number.isInteger(item.height) && item.height > 0 ? item.height : 1,
    })
  }
  return normalized
}

export function buildMultimodalUserContent(question, attachments, format = 'openai') {
  const images = normalizeImageAttachments(attachments)
  if (images.length === 0) return question
  if (format === 'anthropic') {
    const parts = images.map((img) => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: img.mimeType,
        data: img.base64,
      },
    }))
    if (typeof question === 'string' && question.length > 0) {
      parts.push({ type: 'text', text: question })
    }
    return parts
  }
  const parts = []
  if (typeof question === 'string' && question.length > 0) {
    parts.push({ type: 'text', text: question })
  }
  for (const img of images) {
    parts.push({
      type: 'image_url',
      image_url: { url: img.dataUrl },
    })
  }
  return parts
}
