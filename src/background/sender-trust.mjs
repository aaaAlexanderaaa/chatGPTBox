// Single source of truth for extension-page sender verification.
//
// Admin/privileged background messages (diagnostics, bridge WebSocket proxy,
// history sync controls, engine controls, settings toggles) require an
// extension-origin page rather than an arbitrary web content script.

import Browser from 'webextension-polyfill'

export function isExtensionSender(sender, browser = Browser) {
  return Boolean(sender && sender.id === browser.runtime.id)
}

export function isExtensionPageSender(sender, browser = Browser) {
  if (!isExtensionSender(sender, browser)) return false
  const url = sender.url
  if (typeof url !== 'string' || !url) return false
  try {
    const extensionOrigin = new URL(browser.runtime.getURL('/')).origin
    return new URL(url).origin === extensionOrigin && url.startsWith(browser.runtime.getURL(''))
  } catch {
    return false
  }
}

export function requireExtensionPageSender(sender, message, browser = Browser) {
  if (!isExtensionPageSender(sender, browser)) throw new Error(message)
}
