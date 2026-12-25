// Offline PDF reader powered by bundled pdfjs-dist static assets.
//
// IMPORTANT ISOLATION RULE:
// Never statically import `pdfjs-dist` here. It is loaded dynamically at runtime
// via `Browser.runtime.getURL('pdfjs/pdf.min.mjs')` using `webpackIgnore: true`
// so `pdfjs-dist` stays strictly out of shared.js, background.js, and content-script.js.

import Browser from 'webextension-polyfill'

export const DEFAULT_PDF_MAX_CHARS = 45000
export const DEFAULT_PDF_MAX_PAGES = 120
export const DEFAULT_PDF_MAX_BYTES = 50 * 1024 * 1024

class PdfTooLargeError extends Error {
  constructor(maxBytes) {
    const mb = Math.max(1, Math.round(maxBytes / (1024 * 1024)))
    super(`PDF exceeds the ${mb} MB size limit.`)
    this.name = 'PdfTooLargeError'
    this.code = 'PDF_TOO_LARGE'
  }
}

async function readPdfBytesWithLimit(response, maxBytes, controller) {
  const rawLength = response.headers?.get?.('content-length')
  if (rawLength != null && rawLength !== '') {
    const declared = Number(rawLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => {})
      controller?.abort()
      throw new PdfTooLargeError(maxBytes)
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks = []
    let total = 0
    try {
      for (let step = await reader.read(); !step.done; step = await reader.read()) {
        const value = step.value
        const chunk =
          value instanceof Uint8Array
            ? value
            : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        total += chunk.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          controller?.abort()
          throw new PdfTooLargeError(maxBytes)
        }
        chunks.push(chunk)
      }
    } finally {
      reader.releaseLock?.()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  }

  const buffer = await response.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > maxBytes) {
    throw new PdfTooLargeError(maxBytes)
  }
  return bytes
}

export function isPdfUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false
  try {
    const parsed = new URL(url)
    return /\.pdf$/i.test(parsed.pathname)
  } catch {
    return /\.pdf(?:[?#]|$)/i.test(url)
  }
}

export function normalizePdfPageText(textItems) {
  if (!Array.isArray(textItems) || textItems.length === 0) return ''
  let output = ''
  let lastY = null
  for (const item of textItems) {
    const str = typeof item?.str === 'string' ? item.str : ''
    if (!str && !item?.hasEOL) continue
    const y = Array.isArray(item?.transform) ? item.transform[5] : null
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
      output += '\n'
    } else if (
      output &&
      !output.endsWith('\n') &&
      !output.endsWith(' ') &&
      str &&
      !str.startsWith(' ')
    ) {
      // Avoid inserting bogus spaces between CJK characters
      const prevChar = output[output.length - 1]
      const nextChar = str[0]
      const isCjk = (ch) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch)
      if (!isCjk(prevChar) && !isCjk(nextChar)) output += ' '
    }
    output += str
    if (item?.hasEOL) output += '\n'
    if (y !== null) lastY = y
  }
  return output
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function formatPdfPagesAsMarkdown(
  pages,
  { title = '', url = '', totalPages = null, maxChars = DEFAULT_PDF_MAX_CHARS } = {},
) {
  const limit =
    Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_PDF_MAX_CHARS
  const headerLines = []
  if (title) headerLines.push(`# ${title}`)
  if (url) headerLines.push(`Source: ${url}`)
  const total = Number.isInteger(totalPages) && totalPages > 0 ? totalPages : pages.length
  const parts = []
  let usedChars = headerLines.join('\n').length
  let truncated = false
  let includedPages = 0

  for (const page of pages) {
    const pageNum = page?.pageNumber || includedPages + 1
    const body = String(page?.text || '').trim()
    if (!body) continue
    const section = `[P${pageNum}]\n${body}`
    if (usedChars + section.length + 2 > limit) {
      const remaining = Math.max(0, limit - usedChars - 16)
      if (remaining > 80) {
        parts.push(section.slice(0, remaining).trimEnd() + '...')
        includedPages += 1
      }
      truncated = true
      break
    }
    parts.push(section)
    usedChars += section.length + 2
    includedPages += 1
  }

  if (total > pages.length) truncated = true

  const contentBody = parts.join('\n\n')
  const notice = truncated
    ? `\n\n> [Truncated: showing ${includedPages} of ${total} pages within ${limit} chars limit]`
    : ''
  const markdown = [...headerLines, contentBody].filter(Boolean).join('\n\n') + notice

  return {
    ok: true,
    kind: 'pdf',
    title,
    url,
    totalPages: total,
    includedPages,
    truncated,
    charCount: markdown.length,
    markdown,
  }
}

async function defaultLoadPdfJs() {
  const moduleUrl = Browser.runtime.getURL('pdfjs/pdf.min.mjs')
  const pdfjs = await import(/* webpackIgnore: true */ moduleUrl)
  if (pdfjs?.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = Browser.runtime.getURL('pdfjs/pdf.worker.min.mjs')
  }
  return pdfjs
}

export async function extractPdfFromBytes(
  data,
  {
    title = '',
    url = '',
    maxChars = DEFAULT_PDF_MAX_CHARS,
    maxPages = DEFAULT_PDF_MAX_PAGES,
    maxBytes = DEFAULT_PDF_MAX_BYTES,
    loadPdfJs = defaultLoadPdfJs,
    cMapUrl = null,
  } = {},
) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (!bytes || bytes.byteLength === 0) {
    return {
      ok: false,
      code: 'PDF_EMPTY',
      message: 'PDF file is empty.',
    }
  }
  if (Number.isFinite(maxBytes) && maxBytes > 0 && bytes.byteLength > maxBytes) {
    return {
      ok: false,
      code: 'PDF_TOO_LARGE',
      message: new PdfTooLargeError(maxBytes).message,
    }
  }
  let pdfDoc = null
  try {
    const pdfjs = await loadPdfJs()
    const resolvedCMapUrl =
      cMapUrl ||
      (typeof Browser?.runtime?.getURL === 'function'
        ? Browser.runtime.getURL('pdfjs/cmaps/')
        : undefined)
    const loadingTask = pdfjs.getDocument({
      data: bytes,
      ...(resolvedCMapUrl ? { cMapUrl: resolvedCMapUrl, cMapPacked: true } : {}),
      useWorkerFetch: false,
      isEvalSupported: false,
    })
    pdfDoc = await loadingTask.promise
    const totalPages = Number(pdfDoc.numPages) || 0
    const pagesToRead = Math.min(totalPages, maxPages)
    const pages = []
    let approxChars = 0

    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber++) {
      const page = await pdfDoc.getPage(pageNumber)
      const textContent = await page.getTextContent()
      const text = normalizePdfPageText(textContent?.items)
      pages.push({ pageNumber, text })
      approxChars += text.length
      if (approxChars > maxChars + 2000) break
    }

    const formatted = formatPdfPagesAsMarkdown(pages, {
      title,
      url,
      totalPages,
      maxChars,
    })
    if (!formatted.includedPages) {
      return {
        ok: false,
        code: 'PDF_NO_TEXT',
        message:
          'No selectable text found in this PDF (it may be a scanned image). Use Region Screenshot to ask about specific pages.',
      }
    }
    return formatted
  } catch (error) {
    return {
      ok: false,
      code: 'PDF_PARSE_ERROR',
      message: error?.message || 'Failed to parse PDF document.',
    }
  } finally {
    try {
      await pdfDoc?.destroy?.()
    } catch {
      // ignore
    }
  }
}

export async function extractPdfFromUrl(
  url,
  {
    title = '',
    maxChars = DEFAULT_PDF_MAX_CHARS,
    maxPages = DEFAULT_PDF_MAX_PAGES,
    maxBytes = DEFAULT_PDF_MAX_BYTES,
    fetchImpl = fetch,
    loadPdfJs = defaultLoadPdfJs,
  } = {},
) {
  if (!url) {
    return { ok: false, code: 'PDF_INVALID_URL', message: 'Missing PDF URL.' }
  }
  const isFileUrl = /^file:\/\//i.test(url)
  const effectiveMaxBytes =
    Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : DEFAULT_PDF_MAX_BYTES
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  try {
    const response = await fetchImpl(url, {
      credentials: 'include',
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {})
      return {
        ok: false,
        code: 'PDF_FETCH_BLOCKED',
        message: `Could not fetch PDF (HTTP ${response.status}). You can download the PDF and drop it into the Side Panel instead.`,
      }
    }
    const bytes = await readPdfBytesWithLimit(response, effectiveMaxBytes, controller)
    const head = bytes.subarray(0, 5)
    const hasPdfMagic =
      head.length >= 5 &&
      head[0] === 0x25 &&
      head[1] === 0x50 &&
      head[2] === 0x44 &&
      head[3] === 0x46 &&
      head[4] === 0x2d
    const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase()
    if (!hasPdfMagic && contentType.includes('text/html')) {
      return {
        ok: false,
        code: 'PDF_PARSE_ERROR',
        message:
          'This URL returned an HTML webpage instead of a PDF file. Download the PDF and drop it into the Side Panel instead.',
      }
    }
    return await extractPdfFromBytes(bytes, {
      title,
      url,
      maxChars,
      maxPages,
      maxBytes: effectiveMaxBytes,
      loadPdfJs,
    })
  } catch (error) {
    if (error?.code === 'PDF_TOO_LARGE' || error instanceof PdfTooLargeError) {
      return {
        ok: false,
        code: 'PDF_TOO_LARGE',
        message: error.message,
      }
    }
    return {
      ok: false,
      code: 'PDF_FETCH_BLOCKED',
      message: isFileUrl
        ? 'Local file:// PDF access is disabled in Chrome. Enable "Allow access to file URLs" in chrome://extensions, or drag-and-drop the PDF file into the Side Panel.'
        : `Could not read this PDF directly (${
            error?.message || 'network/CORS restriction'
          }). You can save and drop the PDF file into the Side Panel.`,
    }
  }
}
