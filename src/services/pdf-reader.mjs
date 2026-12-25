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
export const PDF_SANDBOX_CHANNEL = 'chatgptbox-pdf-sandbox'
export const DEFAULT_PDF_SANDBOX_TIMEOUT_MS = 45000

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

function createPdfNoTextResult() {
  return {
    ok: false,
    code: 'PDF_NO_TEXT',
    message:
      'No selectable text found in this PDF (it may be a scanned image). Use Region Screenshot to ask about specific pages.',
  }
}

const CMAP_FILENAME_RE = /^[A-Za-z0-9._-]+\.bcmap$/
const sandboxSourceCache = new WeakMap()

function isValidCMapFilename(filename) {
  return typeof filename === 'string' && CMAP_FILENAME_RE.test(filename) && !filename.includes('..')
}

function makeSandboxUnavailableError(message, code = 'PDF_SANDBOX_UNAVAILABLE') {
  const err = new Error(message)
  err.code = code
  err.sandboxUnavailable = true
  return err
}

function isSandboxBootstrapFallbackCode(code) {
  return code === 'PDF_SANDBOX_UNAVAILABLE' || code === 'PDF_SANDBOX_BOOTSTRAP_ERROR'
}

export async function loadSandboxPdfJsSources({
  pdfJsUrl = null,
  workerSrc = null,
  fetchAssetImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchAssetImpl !== 'function') {
    throw makeSandboxUnavailableError(
      'Fetch API is unavailable to load bundled PDF runtime sources.',
      'PDF_SANDBOX_BOOTSTRAP_ERROR',
    )
  }

  const resolvedPdfJsUrl =
    pdfJsUrl ||
    (typeof Browser?.runtime?.getURL === 'function'
      ? Browser.runtime.getURL('pdfjs/pdf.min.mjs')
      : '')
  const resolvedWorkerSrc =
    workerSrc ||
    (typeof Browser?.runtime?.getURL === 'function'
      ? Browser.runtime.getURL('pdfjs/pdf.worker.min.mjs')
      : '')

  if (!resolvedPdfJsUrl || !resolvedWorkerSrc) {
    throw makeSandboxUnavailableError(
      'Bundled PDF runtime asset URLs are unavailable.',
      'PDF_SANDBOX_BOOTSTRAP_ERROR',
    )
  }

  let cacheForFetcher = sandboxSourceCache.get(fetchAssetImpl)
  if (!cacheForFetcher) {
    cacheForFetcher = new Map()
    sandboxSourceCache.set(fetchAssetImpl, cacheForFetcher)
  }

  const cacheKey = `${resolvedPdfJsUrl}\0${resolvedWorkerSrc}`
  if (cacheForFetcher.has(cacheKey)) {
    return cacheForFetcher.get(cacheKey)
  }

  const fetchSourceText = async (url, label) => {
    const response = await fetchAssetImpl(url)
    if (!response?.ok) {
      throw makeSandboxUnavailableError(
        `Could not load bundled ${label} asset (HTTP ${response?.status ?? 'error'}).`,
        'PDF_SANDBOX_BOOTSTRAP_ERROR',
      )
    }
    const text = await response.text()
    if (typeof text !== 'string' || !text.trim()) {
      throw makeSandboxUnavailableError(
        `Bundled ${label} asset was empty.`,
        'PDF_SANDBOX_BOOTSTRAP_ERROR',
      )
    }
    return text
  }

  const promise = Promise.all([
    fetchSourceText(resolvedPdfJsUrl, 'pdfjs'),
    fetchSourceText(resolvedWorkerSrc, 'pdfjs worker'),
  ])
    .then(([pdfJsSource, workerSource]) => ({ pdfJsSource, workerSource }))
    .catch((error) => {
      cacheForFetcher.delete(cacheKey)
      if (error?.sandboxUnavailable || isSandboxBootstrapFallbackCode(error?.code)) {
        throw error
      }
      throw makeSandboxUnavailableError(
        error?.message || 'Failed to pre-fetch bundled PDF runtime sources.',
        'PDF_SANDBOX_BOOTSTRAP_ERROR',
      )
    })

  cacheForFetcher.set(cacheKey, promise)
  return promise
}

export async function extractPdfViaSandbox(
  bytes,
  {
    maxPages = DEFAULT_PDF_MAX_PAGES,
    maxChars = DEFAULT_PDF_MAX_CHARS,
    timeoutMs = DEFAULT_PDF_SANDBOX_TIMEOUT_MS,
    cMapUrl = null,
    pdfJsUrl = null,
    workerSrc = null,
    sandboxUrl = null,
    fetchAssetImpl = globalThis.fetch,
    doc = globalThis.document,
    win = globalThis.window,
  } = {},
) {
  const targetDoc = doc
  const targetWin = win || targetDoc?.defaultView || globalThis.window
  const mountTarget = targetDoc?.body || targetDoc?.documentElement
  const resolvedSandboxUrl =
    sandboxUrl ||
    (typeof Browser?.runtime?.getURL === 'function'
      ? Browser.runtime.getURL('PdfSandbox.html')
      : '')

  if (
    !targetDoc ||
    typeof targetDoc.createElement !== 'function' ||
    !mountTarget ||
    typeof mountTarget.appendChild !== 'function' ||
    !targetWin ||
    typeof targetWin.addEventListener !== 'function' ||
    typeof targetWin.removeEventListener !== 'function' ||
    !resolvedSandboxUrl
  ) {
    throw makeSandboxUnavailableError('PDF sandbox iframe environment is unavailable.')
  }

  const { pdfJsSource, workerSource } = await loadSandboxPdfJsSources({
    pdfJsUrl,
    workerSrc,
    fetchAssetImpl,
  })

  const requestId =
    typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : `pdf-${Date.now()}-${Math.random().toString(36).slice(2)}`

  const rawCMapBaseUrl =
    cMapUrl ||
    (typeof Browser?.runtime?.getURL === 'function'
      ? Browser.runtime.getURL('pdfjs/cmaps/')
      : '')
  const resolvedCMapBaseUrl = rawCMapBaseUrl
    ? rawCMapBaseUrl.endsWith('/')
      ? rawCMapBaseUrl
      : `${rawCMapBaseUrl}/`
    : ''

  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.floor(timeoutMs)
      : DEFAULT_PDF_SANDBOX_TIMEOUT_MS

  let iframe
  try {
    iframe = targetDoc.createElement('iframe')
    iframe.src = resolvedSandboxUrl
    if (iframe.style) iframe.style.display = 'none'
    iframe.setAttribute?.('aria-hidden', 'true')
  } catch (error) {
    throw makeSandboxUnavailableError(error?.message || 'Could not create PDF sandbox iframe.')
  }

  return await new Promise((resolve, reject) => {
    let settled = false
    let requestSent = false
    let timer = null

    const cleanup = () => {
      if (timer != null) {
        clearTimeout(timer)
        timer = null
      }
      targetWin.removeEventListener('message', onMessage)
      iframe.removeEventListener?.('load', onLoad)
      iframe.removeEventListener?.('error', onError)
      try {
        iframe.remove?.()
      } catch {
        // ignore DOM teardown errors
      }
    }

    const finishResolve = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }

    const finishReject = (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }

    const postToSandbox = (payload, transferables = null) => {
      const contentWin = iframe.contentWindow
      if (!contentWin || typeof contentWin.postMessage !== 'function') return false
      if (Array.isArray(transferables) && transferables.length > 0) {
        try {
          contentWin.postMessage(payload, '*', transferables)
          return true
        } catch {
          // Fall back to structured clone if transfer list is unsupported by test harness
        }
      }
      contentWin.postMessage(payload, '*')
      return true
    }

    const handleCMapRequest = async (data) => {
      const cmapRequestId = typeof data.cmapRequestId === 'string' ? data.cmapRequestId : ''
      const filename = typeof data.filename === 'string' ? data.filename : ''
      const postCMapReply = (payload, transferables = null) => {
        if (settled) return
        try {
          postToSandbox(
            {
              channel: PDF_SANDBOX_CHANNEL,
              type: 'fetch-cmap-reply',
              requestId,
              cmapRequestId,
              ...payload,
            },
            transferables,
          )
        } catch {
          // Ignore if sandbox iframe closed while fetching CMap
        }
      }

      if (!isValidCMapFilename(filename)) {
        postCMapReply({ ok: false, error: 'Invalid CMap filename.' })
        return
      }
      if (!resolvedCMapBaseUrl || typeof fetchAssetImpl !== 'function') {
        postCMapReply({ ok: false, error: 'CMap asset fetcher is unavailable.' })
        return
      }
      try {
        const assetUrl = `${resolvedCMapBaseUrl}${filename}`
        const response = await fetchAssetImpl(assetUrl)
        if (!response?.ok) {
          postCMapReply({
            ok: false,
            error: `Could not fetch CMap ${filename} (HTTP ${response?.status ?? 'error'}).`,
          })
          return
        }
        const buffer = await response.arrayBuffer()
        postCMapReply({ ok: true, data: buffer }, buffer instanceof ArrayBuffer ? [buffer] : null)
      } catch (error) {
        postCMapReply({ ok: false, error: error?.message || `Failed to load CMap ${filename}.` })
      }
    }

    const sendRequest = () => {
      if (requestSent || settled) return
      const contentWin = iframe.contentWindow
      if (!contentWin || typeof contentWin.postMessage !== 'function') return
      requestSent = true
      const copy = new Uint8Array(bytes.byteLength)
      copy.set(bytes)
      const transferBuffer = copy.buffer
      const payload = {
        channel: PDF_SANDBOX_CHANNEL,
        type: 'extract-pdf',
        requestId,
        data: transferBuffer,
        maxPages,
        maxChars,
        pdfJsSource,
        workerSource,
      }
      try {
        postToSandbox(payload, [transferBuffer])
      } catch (error) {
        finishReject(
          makeSandboxUnavailableError(error?.message || 'Could not post PDF data to sandbox.'),
        )
      }
    }

    const onMessage = (event) => {
      if (settled) return
      if (iframe.contentWindow && event.source !== iframe.contentWindow) return
      const data = event?.data
      if (!data || typeof data !== 'object' || data.channel !== PDF_SANDBOX_CHANNEL) return
      if (data.type === 'ready') {
        sendRequest()
        return
      }
      if (data.requestId !== requestId) return
      if (data.type === 'fetch-cmap') {
        void handleCMapRequest(data)
        return
      }
      if (data.ok === true) {
        finishResolve({
          ok: true,
          pages: Array.isArray(data.pages) ? data.pages : [],
          totalPages: Number(data.totalPages) || 0,
        })
      } else {
        finishResolve({
          ok: false,
          code: data.code || 'PDF_PARSE_ERROR',
          message: data.message || 'Failed to parse PDF document.',
        })
      }
    }

    const onLoad = () => {
      sendRequest()
    }

    const onError = () => {
      if (!requestSent) {
        finishReject(makeSandboxUnavailableError('Failed to load PDF sandbox iframe.'))
      } else {
        finishResolve({
          ok: false,
          code: 'PDF_PARSE_ERROR',
          message: 'PDF sandbox encountered an unexpected error.',
        })
      }
    }

    targetWin.addEventListener('message', onMessage)
    iframe.addEventListener?.('load', onLoad, { once: true })
    iframe.addEventListener?.('error', onError, { once: true })

    timer = setTimeout(() => {
      finishResolve({
        ok: false,
        code: 'PDF_SANDBOX_TIMEOUT',
        message: 'Sandboxed PDF extraction timed out.',
      })
    }, effectiveTimeoutMs)

    try {
      mountTarget.appendChild(iframe)
    } catch (error) {
      finishReject(
        makeSandboxUnavailableError(error?.message || 'Could not mount PDF sandbox iframe.'),
      )
    }
  })
}

async function defaultLoadPdfJs() {
  const moduleUrl = Browser.runtime.getURL('pdfjs/pdf.min.mjs')
  const pdfjs = await import(/* webpackIgnore: true */ moduleUrl)
  if (pdfjs?.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = Browser.runtime.getURL('pdfjs/pdf.worker.min.mjs')
  }
  return pdfjs
}

function finalizeExtractedPages(pages, { title, url, totalPages, maxChars }) {
  const formatted = formatPdfPagesAsMarkdown(pages, {
    title,
    url,
    totalPages,
    maxChars,
  })
  if (!formatted.includedPages) {
    return createPdfNoTextResult()
  }
  return formatted
}

export async function extractPdfFromBytes(
  data,
  {
    title = '',
    url = '',
    maxChars = DEFAULT_PDF_MAX_CHARS,
    maxPages = DEFAULT_PDF_MAX_PAGES,
    maxBytes = DEFAULT_PDF_MAX_BYTES,
    loadPdfJs,
    cMapUrl = null,
    sandboxRunner = null,
    useSandbox = true,
    sandboxTimeoutMs = DEFAULT_PDF_SANDBOX_TIMEOUT_MS,
    fetchAssetImpl = globalThis.fetch,
    doc = globalThis.document,
    win = globalThis.window,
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

  // 1. Explicit injected sandbox runner (tests or custom harness)
  if (typeof sandboxRunner === 'function') {
    try {
      const sandboxResult = await sandboxRunner(bytes, {
        maxPages,
        maxChars,
        cMapUrl,
        timeoutMs: sandboxTimeoutMs,
      })
      if (!sandboxResult?.ok) {
        return {
          ok: false,
          code: sandboxResult?.code || 'PDF_PARSE_ERROR',
          message: sandboxResult?.message || 'Failed to parse PDF document.',
        }
      }
      return finalizeExtractedPages(sandboxResult.pages || [], {
        title,
        url,
        totalPages: sandboxResult.totalPages,
        maxChars,
      })
    } catch (error) {
      return {
        ok: false,
        code: error?.code || 'PDF_PARSE_ERROR',
        message: error?.message || 'Failed to parse PDF document.',
      }
    }
  }

  // 2. Browser extension DOM -> run via isolated MV3 sandbox iframe unless caller injected loadPdfJs or disabled sandbox
  const hasExplicitLoader = typeof loadPdfJs === 'function'
  const canUseSandbox =
    !hasExplicitLoader &&
    useSandbox !== false &&
    typeof doc !== 'undefined' &&
    typeof doc?.createElement === 'function' &&
    typeof Browser?.runtime?.getURL === 'function'

  if (canUseSandbox) {
    try {
      const sandboxResult = await extractPdfViaSandbox(bytes, {
        maxPages,
        maxChars,
        timeoutMs: sandboxTimeoutMs,
        cMapUrl,
        fetchAssetImpl,
        doc,
        win,
      })
      if (!sandboxResult?.ok) {
        if (!isSandboxBootstrapFallbackCode(sandboxResult?.code)) {
          return {
            ok: false,
            code: sandboxResult?.code || 'PDF_PARSE_ERROR',
            message: sandboxResult?.message || 'Failed to parse PDF document.',
          }
        }
      } else {
        return finalizeExtractedPages(sandboxResult.pages || [], {
          title,
          url,
          totalPages: sandboxResult.totalPages,
          maxChars,
        })
      }
    } catch (error) {
      // Only fall back to direct pdfjs loading when sandbox iframe/bootstrap itself is unavailable
      if (!error?.sandboxUnavailable && !isSandboxBootstrapFallbackCode(error?.code)) {
        return {
          ok: false,
          code: error?.code || 'PDF_PARSE_ERROR',
          message: error?.message || 'Failed to parse PDF document.',
        }
      }
    }
  }

  // 3. Direct pdfjs loader (explicitly injected loader, non-DOM context, or restricted fallback)
  const loader = hasExplicitLoader ? loadPdfJs : defaultLoadPdfJs
  let pdfDoc = null
  try {
    const pdfjs = await loader()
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

    return finalizeExtractedPages(pages, {
      title,
      url,
      totalPages,
      maxChars,
    })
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
    fetchAssetImpl = globalThis.fetch,
    loadPdfJs,
    sandboxRunner = null,
    useSandbox = true,
    sandboxTimeoutMs = DEFAULT_PDF_SANDBOX_TIMEOUT_MS,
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
      fetchAssetImpl,
      loadPdfJs,
      sandboxRunner,
      useSandbox,
      sandboxTimeoutMs,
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
