// On-demand injector for the heavy page UI bundle (shared.js + content-script-ui.js).
// All injected page surfaces mount inside Shadow DOM with self-contained tokens,
// so ZERO CSS files are injected into the host document's <head>.

import Browser from 'webextension-polyfill'
import { isExtensionSender } from './sender-trust.mjs'

export const CONTENT_UI_CSS_FILES = Object.freeze([])
export const CONTENT_UI_JS_FILES = Object.freeze(['shared.js', 'content-script-ui.js'])

const inflightByTarget = new Map()

async function injectMv3(browser, { tabId, frameId, documentId }) {
  let target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [frameId] }
  if (CONTENT_UI_CSS_FILES.length > 0) {
    try {
      await browser.scripting.insertCSS({ target, files: [...CONTENT_UI_CSS_FILES] })
    } catch (error) {
      if (!documentId || !/documentIds|unexpected property/i.test(error?.message || '')) {
        throw error
      }
      target = { tabId, frameIds: [frameId] }
      await browser.scripting.insertCSS({ target, files: [...CONTENT_UI_CSS_FILES] })
    }
  }
  try {
    await browser.scripting.executeScript({ target, files: [...CONTENT_UI_JS_FILES] })
  } catch (error) {
    if (!documentId || !/documentIds|unexpected property/i.test(error?.message || '')) {
      throw error
    }
    target = { tabId, frameIds: [frameId] }
    await browser.scripting.executeScript({ target, files: [...CONTENT_UI_JS_FILES] })
  }
}

async function injectMv2(browser, { tabId, frameId }) {
  for (const file of CONTENT_UI_CSS_FILES) {
    await browser.tabs.insertCSS(tabId, { file, frameId })
  }
  for (const file of CONTENT_UI_JS_FILES) {
    await browser.tabs.executeScript(tabId, { file, frameId })
  }
}

export async function ensureContentUiForSender(sender, browser = Browser) {
  if (!isExtensionSender(sender, browser) || !Number.isInteger(sender?.tab?.id)) {
    throw new Error('Content UI injection requires an extension tab sender')
  }

  const tabId = sender.tab.id
  const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0
  const documentId =
    typeof sender.documentId === 'string' && sender.documentId ? sender.documentId : ''
  const senderUrl = typeof sender.url === 'string' ? sender.url : ''
  const key = `${tabId}:${documentId || `${frameId}:${senderUrl}`}`
  const existing = inflightByTarget.get(key)
  if (existing) return existing

  const work = (async () => {
    const isMv2 = browser.runtime?.getManifest?.()?.manifest_version === 2
    const hasMv3 = Boolean(browser.scripting?.executeScript && browser.scripting?.insertCSS)
    const hasMv2 = Boolean(browser.tabs?.executeScript && browser.tabs?.insertCSS)

    if (!isMv2 && hasMv3) {
      try {
        await injectMv3(browser, { tabId, frameId, documentId })
        return { ok: true }
      } catch (error) {
        if (!hasMv2 || !/permission|scripting|not available/i.test(error?.message || '')) {
          throw error
        }
      }
    }
    if (hasMv2) {
      await injectMv2(browser, { tabId, frameId })
      return { ok: true }
    }
    throw new Error('Scripting API unavailable for content UI injection')
  })()

  inflightByTarget.set(key, work)
  try {
    return await work
  } finally {
    if (inflightByTarget.get(key) === work) inflightByTarget.delete(key)
  }
}
