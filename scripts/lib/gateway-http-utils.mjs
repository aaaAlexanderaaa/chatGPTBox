/* eslint-env node */
import crypto from 'node:crypto'

export function parsePositiveInt(value, fallback, min, max) {
  const parsed = parseInt(value, 10)
  if (Number.isNaN(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

export class InvalidPathEncodingError extends Error {}

export function decodeRequestId(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new InvalidPathEncodingError('Invalid URL path encoding')
  }
}

export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 48 * 1024 * 1024) {
        chunks.length = 0
        reject(new Error('Request body exceeds 48 MiB'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString()))
    req.on('error', reject)
  })
}

export async function readBodyObject(req) {
  const rawBody = await readBody(req)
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

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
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
