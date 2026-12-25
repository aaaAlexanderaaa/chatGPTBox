// Sandboxed MV3 offline PDF parser entry point.
//
// SECURITY ISOLATION:
// - Runs inside a Manifest V3 sandbox page (`origin: null`, zero `chrome.*` / `webextension-polyfill` APIs).
// - Never statically imports `pdfjs-dist` and never fetches `chrome-extension://` URLs from opaque origin.
// - Instantiates bundled `pdfjs` + worker from parent-supplied UTF-8 sources via same-origin `blob:` URLs.
// - Loads packed `.bcmap` tables via `SandboxBinaryDataFactory` reverse RPC through the trusted parent page.

export const PDF_SANDBOX_CHANNEL = 'chatgptbox-pdf-sandbox'
export const CMAP_FILENAME_RE = /^[A-Za-z0-9._-]+\.bcmap$/

const DEFAULT_MAX_PAGES = 120
const DEFAULT_MAX_CHARS = 45000
const DEFAULT_CMAP_TIMEOUT_MS = 15000
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/

export function isValidSandboxCMapFilename(filename) {
  if (typeof filename !== 'string') return false
  if (!CMAP_FILENAME_RE.test(filename)) return false
  if (filename.includes('..')) return false
  return true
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

function toUint8Array(value) {
  try {
    if (value instanceof Uint8Array) return value
    if (value instanceof ArrayBuffer) return new Uint8Array(value)
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    }
  } catch {
    return null
  }
  return null
}

function defaultImportPdfJs(url) {
  return import(/* webpackIgnore: true */ url)
}

export function createPdfSandboxMessageHandler({
  importPdfJs = defaultImportPdfJs,
  createObjectURL = null,
  revokeObjectURL = null,
  cmapTimeoutMs = DEFAULT_CMAP_TIMEOUT_MS,
} = {}) {
  const pendingCMapRequests = new Map()
  let cmapCounter = 0

  const effectiveCMapTimeoutMs =
    Number.isFinite(cmapTimeoutMs) && cmapTimeoutMs > 0
      ? Math.floor(cmapTimeoutMs)
      : DEFAULT_CMAP_TIMEOUT_MS

  const clearPendingCMapsForRequest = (requestId) => {
    for (const [cmapRequestId, entry] of pendingCMapRequests.entries()) {
      if (entry.requestId !== requestId) continue
      clearTimeout(entry.timer)
      pendingCMapRequests.delete(cmapRequestId)
      entry.reject(new Error('PDF extraction finished before CMap request completed.'))
    }
  }

  return async function handleSandboxMessage(event) {
    const msg = event?.data
    if (!msg || typeof msg !== 'object') return
    if (msg.channel !== PDF_SANDBOX_CHANNEL) return

    if (msg.type === 'fetch-cmap-reply') {
      const cmapRequestId = typeof msg.cmapRequestId === 'string' ? msg.cmapRequestId : ''
      const pending = pendingCMapRequests.get(cmapRequestId)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingCMapRequests.delete(cmapRequestId)
      if (msg.ok === true) {
        const bytes = toUint8Array(msg.data)
        if (bytes) {
          pending.resolve(bytes)
        } else {
          pending.reject(new Error('Invalid CMap binary payload from parent frame.'))
        }
      } else {
        pending.reject(new Error(msg.error || 'Failed to load CMap asset.'))
      }
      return
    }

    if (msg.type !== 'extract-pdf') return

    const requestId = typeof msg.requestId === 'string' ? msg.requestId : ''
    const reply = (payload) => {
      try {
        event.source?.postMessage?.({ channel: PDF_SANDBOX_CHANNEL, requestId, ...payload }, '*')
      } catch {
        // Ignore if parent frame closed before reply
      }
    }

    const pdfJsSource =
      typeof msg.pdfJsSource === 'string' && msg.pdfJsSource.trim() ? msg.pdfJsSource : ''
    const workerSource =
      typeof msg.workerSource === 'string' && msg.workerSource.trim() ? msg.workerSource : ''

    if (!pdfJsSource || !workerSource) {
      reply({
        ok: false,
        code: 'PDF_SANDBOX_BOOTSTRAP_ERROR',
        message: 'Missing bundled PDF runtime source.',
      })
      return
    }

    const bytes = toUint8Array(msg.data)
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

    const createBlobUrl =
      typeof createObjectURL === 'function'
        ? createObjectURL
        : typeof URL?.createObjectURL === 'function'
        ? URL.createObjectURL.bind(URL)
        : null
    const revokeBlobUrl =
      typeof revokeObjectURL === 'function'
        ? revokeObjectURL
        : typeof URL?.revokeObjectURL === 'function'
        ? URL.revokeObjectURL.bind(URL)
        : null

    let pdfJsBlobUrl = null
    let workerBlobUrl = null
    let pdfjs = null

    const releaseBlobUrls = () => {
      if (pdfJsBlobUrl) {
        try {
          revokeBlobUrl?.(pdfJsBlobUrl)
        } catch {
          // ignore revoke errors
        }
        pdfJsBlobUrl = null
      }
      if (workerBlobUrl) {
        try {
          revokeBlobUrl?.(workerBlobUrl)
        } catch {
          // ignore revoke errors
        }
        workerBlobUrl = null
      }
    }

    try {
      if (typeof Blob !== 'function' || typeof createBlobUrl !== 'function') {
        throw new Error('Blob URL APIs are unavailable in PDF sandbox.')
      }
      pdfJsBlobUrl = createBlobUrl(new Blob([pdfJsSource], { type: 'text/javascript' }))
      workerBlobUrl = createBlobUrl(new Blob([workerSource], { type: 'text/javascript' }))
      pdfjs = await importPdfJs(pdfJsBlobUrl, {
        pdfJsSource,
        workerSource,
        workerBlobUrl,
      })
      if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
        throw new Error('Loaded PDF runtime does not expose getDocument().')
      }
      if (pdfjs.GlobalWorkerOptions) {
        pdfjs.GlobalWorkerOptions.workerSrc = workerBlobUrl
      }
    } catch (error) {
      releaseBlobUrls()
      reply({
        ok: false,
        code: 'PDF_SANDBOX_BOOTSTRAP_ERROR',
        message: error?.message || 'Failed to bootstrap PDF runtime inside sandbox.',
      })
      return
    }

    const requestCMapBytes = (filename) =>
      new Promise((resolve, reject) => {
        const cmapRequestId = `${requestId}:cmap:${++cmapCounter}`
        const timer = setTimeout(() => {
          pendingCMapRequests.delete(cmapRequestId)
          reject(new Error(`Timed out loading CMap ${filename}.`))
        }, effectiveCMapTimeoutMs)
        pendingCMapRequests.set(cmapRequestId, { requestId, resolve, reject, timer })
        try {
          if (typeof event.source?.postMessage !== 'function') {
            throw new Error('Parent frame is unavailable for CMap fetch.')
          }
          event.source.postMessage(
            {
              channel: PDF_SANDBOX_CHANNEL,
              type: 'fetch-cmap',
              requestId,
              cmapRequestId,
              filename,
            },
            '*',
          )
        } catch (error) {
          clearTimeout(timer)
          pendingCMapRequests.delete(cmapRequestId)
          reject(error)
        }
      })

    class SandboxBinaryDataFactory {
      constructor({ cMapUrl = null, standardFontDataUrl = null, wasmUrl = null } = {}) {
        this.cMapUrl = cMapUrl
        this.standardFontDataUrl = standardFontDataUrl
        this.wasmUrl = wasmUrl
      }

      async fetch({ kind, filename } = {}) {
        if (kind !== 'cMapUrl') {
          throw new Error(`Unsupported PDF sandbox binary asset kind: ${String(kind || '')}`)
        }
        if (!isValidSandboxCMapFilename(filename)) {
          throw new Error(`Refused to load invalid CMap filename: ${String(filename || '')}`)
        }
        return requestCMapBytes(filename)
      }
    }

    let pdfDoc = null
    try {
      const loadingTask = pdfjs.getDocument({
        data: bytes,
        BinaryDataFactory: SandboxBinaryDataFactory,
        cMapUrl: 'sandbox-cmap://',
        cMapPacked: true,
        useWorkerFetch: false,
        isEvalSupported: false,
        disableFontFace: true,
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
      clearPendingCMapsForRequest(requestId)
      try {
        await pdfDoc?.destroy?.()
      } catch {
        // Ignore cleanup errors
      }
      releaseBlobUrls()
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
