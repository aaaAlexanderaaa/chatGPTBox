// Reusable on-page Enhancement Dock for ChatGPT website enhancements.
// Multiple native enhancements (model lock, future Complexity-style tools)
// register ordered slots here instead of competing for separate composer anchors.
import { nativeChatgptEditor } from './editor.mjs'

const dockByDocument = new WeakMap()

export function detectChatgptPageTheme(doc) {
  const root = doc.documentElement
  if (root?.classList?.contains('dark')) return 'dark'
  if (root?.classList?.contains('light')) return 'light'
  const dataTheme = (root?.getAttribute?.('data-theme') || '').toLowerCase()
  if (dataTheme === 'dark' || dataTheme === 'light') return dataTheme
  const colorScheme = (
    root?.style?.colorScheme ||
    doc.defaultView?.getComputedStyle?.(root)?.colorScheme ||
    ''
  ).toLowerCase()
  if (colorScheme.includes('dark') && !colorScheme.includes('light')) return 'dark'
  if (doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)')?.matches) return 'dark'
  return 'light'
}

export function getOrCreateNativeEnhancementDock(doc = document) {
  const existing = dockByDocument.get(doc)
  if (existing && !existing.disposed) return existing

  const win = doc.defaultView
  const root = doc.createElement('div')
  root.className = 'cgptbox-nd-dock'
  root.setAttribute('data-chatgptbox-native-dock', '')
  root.setAttribute('role', 'region')
  root.setAttribute('aria-label', 'ChatGPTBox website enhancements')

  const slots = new Map()
  let lastAnchor = null
  let disposed = false

  const syncTheme = () => {
    if (disposed) return
    root.dataset.theme = detectChatgptPageTheme(doc)
  }

  const renderSlots = () => {
    const ordered = [...slots.values()].sort((a, b) => a.order - b.order)
    if (ordered.length === 0) {
      root.remove()
      lastAnchor = null
      return
    }
    const desired = ordered.map((entry) => entry.element)
    let matchesOrder = root.children.length === desired.length
    if (matchesOrder) {
      for (let i = 0; i < desired.length; i++) {
        if (root.children[i] !== desired[i]) {
          matchesOrder = false
          break
        }
      }
    }
    if (!matchesOrder) {
      root.replaceChildren(...desired)
    }
  }

  const syncAnchor = (editorOverride = null) => {
    if (disposed) return false
    syncTheme()
    if (slots.size === 0) {
      root.remove()
      lastAnchor = null
      return false
    }
    renderSlots()
    const editor = editorOverride || nativeChatgptEditor(doc)
    const anchor = editor?.closest?.('form') || editor || null
    if (!anchor || !anchor.isConnected) {
      root.remove()
      lastAnchor = null
      return false
    }
    if (lastAnchor !== anchor || !root.isConnected) {
      lastAnchor = anchor
      anchor.after(root)
    }
    return true
  }

  const themeObserver = new win.MutationObserver(syncTheme)
  if (doc.documentElement) {
    themeObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style'],
    })
  }
  const mediaQuery = win.matchMedia?.('(prefers-color-scheme: dark)') || null
  mediaQuery?.addEventListener?.('change', syncTheme)

  const dock = {
    root,
    get disposed() {
      return disposed
    },
    getTheme() {
      return root.dataset.theme || detectChatgptPageTheme(doc)
    },
    registerSlot({ id, order = 50, element }) {
      if (disposed || !id || !element) return () => {}
      slots.set(id, { id, order, element })
      syncAnchor()
      return () => {
        if (slots.get(id)?.element === element) {
          slots.delete(id)
          if (slots.size === 0) {
            root.remove()
            lastAnchor = null
          } else {
            renderSlots()
          }
        }
      }
    },
    syncAnchor,
    dispose() {
      if (disposed) return
      disposed = true
      themeObserver.disconnect()
      mediaQuery?.removeEventListener?.('change', syncTheme)
      slots.clear()
      root.remove()
      lastAnchor = null
      dockByDocument.delete(doc)
    },
  }

  dockByDocument.set(doc, dock)
  return dock
}
