import { isDedicatedChatgptProxyTabUrl } from '../utils/chatgpt-proxy-tab.mjs'
// Site semantics live here; the provider module does not own native page UX.
export {
  readEditableRange as nativeRangeText,
  readEditableText as editorText,
} from '../utils/editable-text.mjs'
export function isNativeChatgptHostUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  const { protocol, hostname } = url
  return (
    protocol === 'https:' &&
    hostname === 'chatgpt.com' &&
    !isDedicatedChatgptProxyTabUrl(value)
  )
}

export function isNativeChatgptHostPage(doc) {
  return isNativeChatgptHostUrl(doc.location.href) && doc.defaultView.top === doc.defaultView
}

export function isNativeChatgptUrl(value) {
  if (!isNativeChatgptHostUrl(value)) return false
  const { pathname } = new URL(value)
  return /^\/(?:c\/[^/]+\/?|g\/g-p-[^/]+(?:\/(?:project|c\/[^/]+))?\/?)?$/.test(pathname)
}

export function isNativeChatgptPage(doc) {
  return isNativeChatgptUrl(doc.location.href) && doc.defaultView.top === doc.defaultView
}

export function listenNativeChatgptRouteChanges(win, onRouteChange) {
  if (!win || typeof onRouteChange !== 'function') return () => {}
  win.addEventListener('popstate', onRouteChange)
  win.addEventListener('hashchange', onRouteChange)
  const nav = win.navigation
  let navBound = false
  if (nav && typeof nav.addEventListener === 'function') {
    try {
      nav.addEventListener('currententrychange', onRouteChange)
      navBound = true
    } catch {
      /* ignore environments restricting Navigation API */
    }
  }
  return () => {
    win.removeEventListener('popstate', onRouteChange)
    win.removeEventListener('hashchange', onRouteChange)
    if (navBound) {
      try {
        nav.removeEventListener('currententrychange', onRouteChange)
      } catch {
        /* ignore */
      }
    }
  }
}

export const NATIVE_OWN_EXTENSION_SELECTOR =
  '[data-chatgptbox-native-dock], [data-chatgptbox-native-paste], [data-chatgptbox-model-lock-popover]'

export function isOwnNativeExtensionNode(node) {
  if (!node || typeof node !== 'object') return false
  if (node.nodeType === 1) {
    return Boolean(
      node.matches?.(NATIVE_OWN_EXTENSION_SELECTOR) ||
        node.closest?.(NATIVE_OWN_EXTENSION_SELECTOR),
    )
  }
  return Boolean(node.parentElement?.closest?.(NATIVE_OWN_EXTENSION_SELECTOR))
}

export function isMutationOnlyOwnExtensionNodes(records) {
  if (!Array.isArray(records) || records.length === 0) return false
  return records.every((record) => {
    if (isOwnNativeExtensionNode(record.target)) return true
    if (record.type === 'childList') {
      const added = record.addedNodes ? [...record.addedNodes] : []
      const removed = record.removedNodes ? [...record.removedNodes] : []
      if (added.length === 0 && removed.length === 0) return false
      return added.every(isOwnNativeExtensionNode) && removed.every(isOwnNativeExtensionNode)
    }
    return false
  })
}

function hasRealViewportLayout(doc) {
  const rootRect = doc?.documentElement?.getBoundingClientRect?.()
  return Boolean(rootRect && rootRect.width > 0 && rootRect.height > 0)
}

function isUsableMainEditor(element, doc, checkViewportBox) {
  if (
    !element ||
    !element.isConnected ||
    element.disabled ||
    element.readOnly ||
    element.closest('[hidden], [aria-hidden="true"], [inert], [role="dialog"]')
  )
    return false
  if (
    element.tagName !== 'TEXTAREA' &&
    !element.matches('[contenteditable="true" i], [contenteditable="plaintext-only" i], [contenteditable=""]')
  )
    return false
  const view = doc.defaultView
  const style = view?.getComputedStyle?.(element)
  if (
    style &&
    (style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.contentVisibility === 'hidden')
  )
    return false
  if (checkViewportBox) {
    if (
      typeof element.checkVisibility === 'function' &&
      !element.checkVisibility({ checkVisibilityCSS: true })
    )
      return false
    const rect = element.getBoundingClientRect?.()
    if (rect && (rect.width <= 1 || rect.height <= 1)) return false
  } else if (view?.getComputedStyle) {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const parentStyle = view.getComputedStyle(node)
      if (
        parentStyle &&
        (parentStyle.display === 'none' || parentStyle.contentVisibility === 'hidden')
      )
        return false
    }
  }
  return true
}

export function nativeChatgptEditor(doc) {
  if (!isNativeChatgptPage(doc)) return null
  // November 13 logged-in composer: the native markdown editor no longer has
  // prompt-textarea. Require its form/composer ancestry and native markers;
  // unrelated ProseMirror editors are not main chat inputs.
  const candidates = doc.querySelectorAll(
    '#prompt-textarea, textarea#mobile-composer-prompt, ' +
      'form [data-composer-body] [data-composer-input] ' +
      'div.ProseMirror[data-composer-markdown][role="textbox"][aria-multiline="true"][contenteditable]',
  )
  if (candidates.length === 0) return null
  const checkViewportBox = hasRealViewportLayout(doc)
  let matched = null
  for (const candidate of candidates) {
    if (!isUsableMainEditor(candidate, doc, checkViewportBox)) continue
    if (matched) return null
    matched = candidate
  }
  return matched
}
