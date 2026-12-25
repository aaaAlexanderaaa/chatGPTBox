// Background tab listing & explicit multi-tab context extraction service.
// Only extension pages (Side Panel / Options / Popup) may list open tabs or
// extract context from multiple user-selected tabs.

import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { requireExtensionPageSender } from './sender-trust.mjs'
import { isPdfUrl } from '../services/pdf-reader.mjs'
import {
  DEFAULT_MULTI_TAB_MAX_CHARS,
  MAX_MULTI_TAB_SELECTION,
  assembleMultiTabMarkdown,
  isReadableTabUrl,
} from '../services/tab-context.mjs'

export {
  DEFAULT_MULTI_TAB_MAX_CHARS,
  MAX_MULTI_TAB_SELECTION,
  assembleMultiTabMarkdown,
  isReadableTabUrl,
}

export async function listOpenTabsForExtensionPage(
  sender,
  data = {},
  { tabsApi = Browser.tabs } = {},
) {
  requireExtensionPageSender(sender, 'Listing open tabs requires an extension page')
  const query = Number.isInteger(data?.windowId)
    ? { windowId: data.windowId }
    : { currentWindow: true }
  const tabs = await tabsApi.query(query)
  return (Array.isArray(tabs) ? tabs : []).map((tab) => ({
    id: tab.id,
    title: tab.title || tab.url || '',
    url: tab.url || '',
    active: Boolean(tab.active),
    favIconUrl: tab.favIconUrl || '',
    readable: isReadableTabUrl(tab.url),
    isPdf: isPdfUrl(tab.url),
  }))
}

export const MAX_PDF_PROBE_BYTES = 1024
const PDF_MAGIC_LENGTH = 5

async function readBoundedProbeBytes(response, maxBytes, controller) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const head = new Uint8Array(PDF_MAGIC_LENGTH)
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
        if (chunk.byteLength === 0) continue
        const needed = PDF_MAGIC_LENGTH - total
        const slice = chunk.subarray(0, needed)
        head.set(slice, total)
        total += slice.byteLength
        if (total >= PDF_MAGIC_LENGTH) {
          await reader.cancel().catch(() => {})
          controller?.abort()
          break
        }
      }
    } finally {
      reader.releaseLock?.()
    }
    return total > 0 ? head.subarray(0, total) : null
  }

  const rawLength = response.headers?.get?.('content-length')
  if (rawLength != null && rawLength !== '') {
    const declared = Number(rawLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => {})
      controller?.abort()
      return null
    }
  }

  if (typeof response.arrayBuffer === 'function') {
    const buf = new Uint8Array(await response.arrayBuffer())
    if (buf.byteLength > maxBytes) return null
    return buf
  }
  return null
}

async function probePdfUrlResource(url, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function' || !/^https?:\/\//i.test(url)) return null
  const isPdfMime = (contentType) =>
    /^application\/(?:x-)?pdf\b/i.test(String(contentType || '').trim())
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), 4000) : null
  try {
    const head = await fetchImpl(url, {
      method: 'HEAD',
      credentials: 'include',
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (head?.ok && isPdfMime(head.headers?.get?.('content-type'))) {
      await head.body?.cancel?.().catch(() => {})
      return { pdfUrl: head.url || url }
    }
    await head?.body?.cancel?.().catch(() => {})
    const headContentType = String(head?.headers?.get?.('content-type') || '').trim()
    const isAmbiguousBinaryMime = /^(?:application|binary)\/octet-stream\b/i.test(headContentType)
    if (
      !head ||
      [403, 405, 501].includes(head.status) ||
      !headContentType ||
      isAmbiguousBinaryMime
    ) {
      const ranged = await fetchImpl(url, {
        method: 'GET',
        credentials: 'include',
        headers: { Range: 'bytes=0-1023' },
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (ranged?.ok) {
        if (isPdfMime(ranged.headers?.get?.('content-type'))) {
          await ranged.body?.cancel?.().catch(() => {})
          controller?.abort()
          return { pdfUrl: ranged.url || url }
        }
        const buf = await readBoundedProbeBytes(ranged, MAX_PDF_PROBE_BYTES, controller)
        if (
          buf &&
          buf.length >= 5 &&
          buf[0] === 0x25 &&
          buf[1] === 0x50 &&
          buf[2] === 0x44 &&
          buf[3] === 0x46 &&
          buf[4] === 0x2d
        ) {
          return { pdfUrl: ranged.url || url }
        }
      } else {
        await ranged?.body?.cancel?.().catch(() => {})
      }
    }
  } catch {
    // Ignore probe errors; caller falls back to standard unreadable error.
  } finally {
    if (timer) clearTimeout(timer)
  }
  return null
}

async function fallbackScriptExtractTab(tabId, maxChars, scriptingApi) {
  if (!scriptingApi?.executeScript) return null
  try {
    const results = await scriptingApi.executeScript({
      target: { tabId },
      args: [maxChars],
      func: (limit) => {
        if (document.contentType === 'application/pdf') {
          return {
            kind: 'pdf',
            url: location.href,
            pdfUrl: location.href,
            title: document.title,
            source: 'PDF document',
            markdown: '',
            needsPdfExtraction: true,
          }
        }
        const embed = document.querySelector(
          'embed[type="application/pdf" i], object[type="application/pdf" i]',
        )
        const rawSrc = embed?.getAttribute?.('src') || embed?.getAttribute?.('data') || ''
        if (rawSrc && !/^about:/i.test(rawSrc.trim())) {
          try {
            const resolved = new URL(rawSrc.trim(), document.baseURI || location.href)
            if (['http:', 'https:', 'file:'].includes(resolved.protocol)) {
              return {
                kind: 'pdf',
                url: location.href,
                pdfUrl: resolved.href,
                title: document.title,
                source: 'PDF document',
                markdown: '',
                needsPdfExtraction: true,
              }
            }
          } catch {
            // Fall through to HTML text extraction when embed src is not a valid URL
          }
        }
        const root =
          document.querySelector('article') ||
          document.querySelector('main, [role="main"]') ||
          document.body
        const raw = (root?.innerText || '').trim().replace(/\n{3,}/g, '\n\n')
        const truncated = raw.length > limit
        return {
          kind: 'markdown',
          url: location.href,
          title: document.title,
          source: 'Page text',
          markdown: truncated ? raw.slice(0, limit).trimEnd() : raw,
          truncated,
          charCount: Math.min(raw.length, limit),
          originalCharCount: raw.length,
        }
      },
    })
    return results?.[0]?.result || null
  } catch {
    return null
  }
}

export async function extractTabsContextForExtensionPage(
  data,
  sender,
  { tabsApi = Browser.tabs, scriptingApi = Browser.scripting, fetchImpl = globalThis.fetch } = {},
) {
  requireExtensionPageSender(sender, 'Extracting tab contexts requires an extension page')
  const requestedIds = Array.isArray(data?.tabIds)
    ? [...new Set(data.tabIds.filter((id) => Number.isInteger(id)))].slice(
        0,
        MAX_MULTI_TAB_SELECTION,
      )
    : []
  if (requestedIds.length === 0) {
    const query = Number.isInteger(data?.windowId)
      ? { active: true, windowId: data.windowId }
      : { active: true, currentWindow: true }
    const [active] = await tabsApi.query(query)
    if (active?.id) requestedIds.push(active.id)
  }
  const maxTotalChars =
    Number.isFinite(data?.maxTotalChars) && data.maxTotalChars > 0
      ? Math.floor(data.maxTotalChars)
      : DEFAULT_MULTI_TAB_MAX_CHARS
  const perTabBudget = Math.max(2000, Math.floor(maxTotalChars / Math.max(1, requestedIds.length)))

  const results = await Promise.all(
    requestedIds.map(async (tabId) => {
      let tab = null
      try {
        tab = await tabsApi.get(tabId)
      } catch {
        return { tabId, ok: false, error: 'Tab is no longer open.' }
      }
      const title = tab?.title || ''
      const url = tab?.url || ''
      if (!isReadableTabUrl(url)) {
        return {
          tabId,
          title,
          url,
          ok: false,
          error: 'Browser internal or restricted pages cannot be read.',
        }
      }
      if (isPdfUrl(url)) {
        return {
          tabId,
          title,
          url,
          pdfUrl: url,
          ok: true,
          kind: 'pdf',
          source: 'PDF document',
          markdown: '',
          needsPdfExtraction: true,
          truncated: false,
          charCount: 0,
        }
      }
      try {
        const resp = await tabsApi.sendMessage(tabId, {
          type: RuntimeMessage.ExtractTabContext,
          data: { maxChars: perTabBudget },
        })
        if (resp?.ok) {
          return { tabId, title: resp.title || title, url: resp.url || url, ...resp }
        }
      } catch {
        // Tab may not have content-script injected yet; try scripting fallback
      }
      const fallback = await fallbackScriptExtractTab(tabId, perTabBudget, scriptingApi)
      if (fallback) {
        return {
          tabId,
          title: fallback.title || title,
          url: fallback.url || url,
          ok: true,
          ...fallback,
        }
      }
      // Chrome's built-in PDF viewer blocks content scripts and executeScript even
      // on suffixless PDF URLs (e.g. arxiv.org/pdf/2401.00001). Probe MIME type.
      const pdfProbe = await probePdfUrlResource(url, fetchImpl)
      if (pdfProbe) {
        return {
          tabId,
          title,
          url,
          pdfUrl: pdfProbe.pdfUrl,
          ok: true,
          kind: 'pdf',
          source: 'PDF document',
          markdown: '',
          needsPdfExtraction: true,
          truncated: false,
          charCount: 0,
        }
      }
      return {
        tabId,
        title,
        url,
        ok: false,
        error: 'Could not access this tab content. Refresh the page and retry.',
      }
    }),
  )

  return {
    tabs: results,
    combined: assembleMultiTabMarkdown(results, { maxTotalChars }),
  }
}
