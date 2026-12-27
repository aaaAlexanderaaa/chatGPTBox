/* eslint-env node */
import crypto from 'node:crypto'

export function parsePositiveInt(value, fallback, min, max) {
  const parsed = parseInt(value, 10)
  if (Number.isNaN(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

export const MAX_REQUEST_BODY_BYTES = 48 * 1024 * 1024

export class InvalidPathEncodingError extends Error {}

export class PayloadTooLargeError extends Error {
  constructor(message = 'Request body exceeds 48 MiB') {
    super(message)
    this.name = 'PayloadTooLargeError'
    this.code = 'PAYLOAD_TOO_LARGE'
    this.statusCode = 413
    this.status = 413
    this.dispatched = false
  }
}

export function decodeRequestId(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new InvalidPathEncodingError('Invalid URL path encoding')
  }
}

export function readBody(req, { maxBytes = MAX_REQUEST_BODY_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers?.['content-length'])
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      if (typeof req.pause === 'function') req.pause()
      reject(new PayloadTooLargeError())
      return
    }
    const chunks = []
    let size = 0
    let settled = false
    function cleanup() {
      req.off?.('data', onData)
      req.off?.('end', onEnd)
      req.off?.('error', onError)
    }
    function fail(error) {
      if (settled) return
      settled = true
      cleanup()
      chunks.length = 0
      reject(error)
    }
    function onData(chunk) {
      if (settled) return
      size += chunk.length
      if (size > maxBytes) {
        if (typeof req.pause === 'function') req.pause()
        fail(new PayloadTooLargeError())
        return
      }
      chunks.push(chunk)
    }
    function onEnd() {
      if (settled) return
      settled = true
      cleanup()
      resolve(Buffer.concat(chunks).toString())
    }
    function onError(err) {
      fail(err)
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

export async function readBodyObject(req, options) {
  const rawBody = await readBody(req, options)
  if (!rawBody) return {}

  try {
    const parsed = JSON.parse(rawBody)
    return parsed && typeof parsed === 'object' ? parsed : { raw: rawBody }
  } catch {
    /* fall through */
  }

  try {
    const params = new URLSearchParams(rawBody)
    const entries = [...params.entries()]
    if (entries.length > 0) {
      return Object.fromEntries(entries)
    }
  } catch {
    /* fall through */
  }

  return { raw: rawBody }
}

export function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...(status === 413 ? { Connection: 'close' } : {}),
    ...extraHeaders,
  })
  res.end(JSON.stringify(data))
}

export function makeCompletionId() {
  return 'chatcmpl-' + crypto.randomUUID().replace(/-/g, '').slice(0, 24)
}

export function makeStreamChunk(id, model, delta, finishReason) {
  return {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason,
      },
    ],
  }
}
