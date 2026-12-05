// Opt-in document_start URL hint for ChatGPT default model lock (Chromium MV3).
// Runs only when model lock is enabled: seeds `/?model=<slug>` in-place via
// history.replaceState before React reads window.location, with zero reload and
// zero window.fetch modification.
import Browser from 'webextension-polyfill'
import {
  NATIVE_CHATGPT_DEFAULTS,
  resolveNativeModelLockSlugFromConfig,
} from '../config/native-chatgpt.mjs'

export function shouldSeedModelParam(href, topWindow = true) {
  if (!topWindow) return false
  let url
  try {
    url = new URL(href)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    url.hostname === 'chatgpt.com' &&
    url.pathname === '/' &&
    !url.searchParams.has('model') &&
    !url.searchParams.has('chatgptbox_proxy')
  )
}

export async function applyEarlyNativeModelHint({ win = window, browser = Browser } = {}) {
  if (!shouldSeedModelParam(win.location.href, win.top === win)) return false
  try {
    const stored = await browser.storage.local.get({
      chatgptNativeModelLockEnabled: NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockEnabled,
      chatgptNativeModelLockSource: NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockSource,
      chatgptNativeModelLockSlug: NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockSlug,
      modelName: '',
    })
    if (stored.chatgptNativeModelLockEnabled !== true) return false
    if (!shouldSeedModelParam(win.location.href, win.top === win)) return false
    const slug = resolveNativeModelLockSlugFromConfig(stored)
    if (!slug) return false
    const next = new URL(win.location.href)
    next.searchParams.set('model', slug)
    win.history.replaceState(win.history.state, '', next.toString())
    return true
  } catch {
    return false
  }
}

if (typeof window !== 'undefined' && typeof Browser?.storage?.local?.get === 'function') {
  void applyEarlyNativeModelHint()
}
