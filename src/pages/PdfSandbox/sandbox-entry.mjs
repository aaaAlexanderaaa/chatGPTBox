// Sandboxed MV3 offline PDF parser entry point.
//
// SECURITY ISOLATION:
// - Runs inside a Manifest V3 sandbox page (`origin: null`, zero `chrome.*` / `webextension-polyfill` APIs).
// - Never statically imports `pdfjs-dist`; loads the packaged local asset dynamically via `webpackIgnore: true`.
// - Validates every runtime asset URL so arbitrary remote scripts can never be imported.

export const PDF_SANDBOX_CHANNEL = 'chatgptbox-pdf-sandbox'

const DEFAULT_MAX_PAGES = 120
const DEFAULT_MAX_CHARS = 45000
const DEFAULT_PDFJS_URL = './pdfjs/pdf.min.mjs'
const DEFAULT_WORKER_URL = './pdfjs/pdf.worker.min.mjs'
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/

export function isAllowedSandboxAssetUrl(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return false
  let decoded = trimmed
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    return false
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)/.test(decoded)) return false
  if (/^chrome-extension:\/\/[a-z0-9_-]+\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return (
        parsed.protocol === 'chrome-extension:' &&
        !/(?:^|\/)\.\.(?:\/|$)/.test(parsed.pathname)
      )
    } catch {
      return false
    }
  }
  // Reject any other URL scheme (http:, https:, data:, javascript:, blob:, file:, etc.)
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false
  return /^(?:\.\/|\/)?[a-z0-9._/-]+$/i.test(trimmed)
}

export function normalizeSandboxPdfPageText(textItems) {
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
      const prevChar = output[output.length - 1]
      const nextChar = str[0]
      if (!CJK_CHAR_RE.test(prevChar) && !CJK_CHAR_RE.test(nextChar)) output += ' '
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

function defaultImportPdfJs(url) {
  return import(/* webpackIgnore: true */ url)
}

export function createPdfSandboxMessageHandler({ importPdfJs = defaultImportPdfJs } = {}) {
  return async function handleSandboxMessage(event) {
    const msg = event?.data
    if (!msg || typeof msg !== 'object') return
    if (msg.channel !== PDF_SANDBOX_CHANNEL || msg.type !== 'extract-pdf') return

    const requestId = typeof msg.requestId === 'string' ? msg.requestId : ''
    const reply = (payload) => {
      try {
        event.source?.postMessage?.({ channel: PDF_SANDBOX_CHANNEL, requestId, ...payload }, '*')
      } catch {
        // Ignore if parent frame closed before reply
      }
    }

    const pdfJsUrl =
      typeof msg.pdfJsUrl === 'string' && msg.pdfJsUrl.trim()
        ? msg.pdfJsUrl.trim()
        : DEFAULT_PDFJS_URL
    const workerSrc =
      typeof msg.workerSrc === 'string' && msg.workerSrc.trim()
        ? msg.workerSrc.trim()
        : DEFAULT_WORKER_URL
    const cMapUrl =
      typeof msg.cMapUrl === 'string' && msg.cMapUrl.trim() ? msg.cMapUrl.trim() : null

    if (
      !isAllowedSandboxAssetUrl(pdfJsUrl) ||
      !isAllowedSandboxAssetUrl(workerSrc) ||
      (cMapUrl && !isAllowedSandboxAssetUrl(cMapUrl))
    ) {
      reply({
        ok: false,
        code: 'PDF_SANDBOX_INVALID_ASSET_URL',
        message: 'Refused to load PDF runtime from an untrusted URL.',
      })
      return
    }

    let bytes
    try {
      bytes =
        msg.data instanceof Uint8Array
          ? msg.data
          : msg.data instanceof ArrayBuffer
          ? new Uint8Array(msg.data)
          : ArrayBuffer.isView(msg.data)
          ? new Uint8Array(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength)
          : null
    } catch {
      bytes = null
    }

    if (!bytes || bytes.byteLength === 0) {
      reply({ ok: false, code: 'PDF_EMPTY', message: 'PDF file is empty.' })
      return
    }

    const maxPages =
      Number.isFinite(msg.maxPages) && msg.maxPages > 0
        ? Math.floor(msg.maxPages)
        : DEFAULT_MAX_PAGES
    const maxChars =
      Number.isFinite(msg.maxChars) && msg.maxChars > 0
        ? Math.floor(msg.maxChars)
        : DEFAULT_MAX_CHARS

    let pdfDoc = null
    try {
      const pdfjs = await importPdfJs(pdfJsUrl)
      if (pdfjs?.GlobalWorkerOptions && workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
      }
      const loadingTask = pdfjs.getDocument({
        data: bytes,
        ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
        useWorkerFetch: false,
        isEvalSupported: false,
      })
      pdfDoc = await loadingTask.promise
      const totalPages = Number(pdfDoc?.numPages) || 0
      const pagesToRead = Math.min(totalPages, maxPages)
      const pages = []
      let approxChars = 0

      for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber++) {
        const page = await pdfDoc.getPage(pageNumber)
        const textContent = await page.getTextContent()
        const text = normalizeSandboxPdfPageText(textContent?.items)
        pages.push({ pageNumber, text })
        approxChars += text.length
        if (approxChars > maxChars + 2000) break
      }

      reply({
        ok: true,
        pages,
        totalPages,
      })
    } catch (error) {
      reply({
        ok: false,
        code: error?.code || 'PDF_PARSE_ERROR',
        message: error?.message || 'Failed to parse PDF document.',
      })
    } finally {
      try {
        await pdfDoc?.destroy?.()
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const onMessage = createPdfSandboxMessageHandler()
  window.addEventListener('message', onMessage)
  if (window.parent && window.parent !== window && typeof window.parent.postMessage === 'function') {
    window.parent.postMessage({ channel: PDF_SANDBOX_CHANNEL, type: 'ready' }, '*')
  }
}
