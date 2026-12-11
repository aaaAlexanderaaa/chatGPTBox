// Background capture & image fetch service.
// Handles CaptureVisibleRegion (chrome.tabs.captureVisibleTab) and CORS-safe image fetching
// for the right-click image context menu.

import Browser from 'webextension-polyfill'
import { isExtensionSender } from './sender-trust.mjs'
import { MAX_IMAGE_ATTACHMENT_BYTES, parseImageDataUrl } from '../services/apis/shared.mjs'

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function captureVisibleRegionForSender(sender, { tabsApi = Browser.tabs } = {}) {
  if (!isExtensionSender(sender)) {
    throw new Error('Region screenshot requires an extension sender')
  }
  let windowId = sender?.tab?.windowId
  if (!Number.isInteger(windowId)) {
    const [activeTab] = await tabsApi.query({ active: true, currentWindow: true })
    windowId = activeTab?.windowId
  }
  if (!Number.isInteger(windowId)) {
    return { ok: false, error: 'No active browser window available for screenshot.' }
  }
  try {
    const dataUrl = await tabsApi.captureVisibleTab(windowId, { format: 'png' })
    return { ok: true, dataUrl }
  } catch (error) {
    return {
      ok: false,
      error:
        error?.message ||
        'Could not capture this tab. Internal browser pages and restricted URLs cannot be captured.',
    }
  }
}

export async function fetchImageAttachmentByUrl(
  imageUrl,
  sender,
  { fetchImpl = fetch } = {},
) {
  if (!isExtensionSender(sender)) {
    throw new Error('Image fetch requires an extension sender')
  }
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    return { ok: false, error: 'Missing image URL.' }
  }
  const trimmed = imageUrl.trim()
  if (trimmed.startsWith('data:')) {
    const parsed = parseImageDataUrl(trimmed)
    if (!parsed) {
      return { ok: false, error: 'Unsupported image format or image exceeds the 8 MB limit.' }
    }
    const ext = parsed.mimeType.split('/')[1] || 'png'
    return {
      ok: true,
      attachment: {
        type: 'image',
        name: `page-image.${ext}`,
        mimeType: parsed.mimeType,
        base64: parsed.base64,
        sizeBytes: parsed.sizeBytes,
        dataUrl: parsed.dataUrl,
      },
    }
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: 'Only http(s) or data URLs can be fetched as images.' }
  }
  try {
    const response = await fetchImpl(trimmed, { credentials: 'include' })
    if (!response.ok) {
      return { ok: false, error: `Could not download image (HTTP ${response.status}).` }
    }
    const contentType = (response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!SUPPORTED_IMAGE_MIMES.has(contentType)) {
      return {
        ok: false,
        error: `This URL did not return a supported image (got ${contentType || 'unknown'}). Use Region Screenshot instead.`,
      }
    }
    const mimeType = contentType
    const buffer = await response.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_ATTACHMENT_BYTES) {
      return { ok: false, error: 'Image is empty or exceeds the 8 MB limit.' }
    }
    const base64 = bytesToBase64(bytes)
    const ext = mimeType.split('/')[1] || 'png'
    return {
      ok: true,
      attachment: {
        type: 'image',
        name: `image.${ext}`,
        mimeType,
        base64,
        sizeBytes: bytes.byteLength,
        dataUrl: `data:${mimeType};base64,${base64}`,
      },
    }
  } catch (error) {
    return { ok: false, error: error?.message || 'Could not fetch image.' }
  }
}
