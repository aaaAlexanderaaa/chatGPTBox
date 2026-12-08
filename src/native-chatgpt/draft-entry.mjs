import { captureContext } from '../browser-assistant/input-context.mjs'
import {
  editorText,
  isMutationOnlyOwnExtensionNodes,
  isNativeChatgptHostPage,
  isNativeChatgptPage,
  listenNativeChatgptRouteChanges,
  nativeChatgptEditor,
} from './editor.mjs'
import { getOrCreateNativeEnhancementDock } from './enhancement-dock.mjs'

const MOUNT_RETRY_DELAYS_MS = [300, 800, 1800]

// Receives the existing assistant launcher; it does not own model execution.
export function installNativeDraftEntry({ doc = document, enabled, t, onRewrite }) {
  if (!enabled || !isNativeChatgptHostPage(doc)) return () => {}
  const win = doc.defaultView
  const dock = getOrCreateNativeEnhancementDock(doc)
  const root = doc.createElement('div')
  root.className = 'cgptbox-nd-slot chatgptbox-native-actions'
  root.setAttribute('data-chatgptbox-native-draft', '')
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'cgptbox-nd-pill'
  button.textContent = t('Rewrite draft')
  root.append(button)
  const status = doc.createElement('span')
  status.className = 'cgptbox-nd-hint'
  status.setAttribute('role', 'status')
  root.append(status)
  let editor,
    captured,
    scheduled,
    mountRetryTimer = null,
    mountRetryCount = 0,
    lastHref = doc.location.href,
    unregisterSlot = null,
    stopped = false,
    composing = false,
    rewriting = false,
    capturedText = null
  const clearMountRetry = () => {
    if (mountRetryTimer !== null) {
      win.clearTimeout(mountRetryTimer)
      mountRetryTimer = null
    }
  }
  const scheduleMountRetry = () => {
    if (stopped || mountRetryTimer !== null) return
    const delay = MOUNT_RETRY_DELAYS_MS[mountRetryCount]
    if (typeof delay !== 'number') return
    mountRetryCount += 1
    mountRetryTimer = win.setTimeout(() => {
      mountRetryTimer = null
      if (!stopped) schedule()
    }, delay)
  }
  const capture = () => {
    if (editor?.isConnected && !composing) {
      captured = captureContext({ target: editor, doc })
      capturedText = captured?.input?.text ?? editorText(editor)
    }
  }
  const unmountSlot = () => {
    unregisterSlot?.()
    unregisterSlot = null
    root.remove()
  }
  const refresh = () => {
    scheduled = null
    if (stopped || !enabled) return
    if (doc.location.href !== lastHref) {
      lastHref = doc.location.href
      clearMountRetry()
      mountRetryCount = 0
    }
    const supportedRoute = isNativeChatgptPage(doc)
    const next = supportedRoute ? nativeChatgptEditor(doc) : null
    if (next !== editor) {
      editor = next
      captured = null
      composing = false
      if (status.textContent !== '') status.textContent = ''
    }
    if (!editor) {
      unmountSlot()
      if (supportedRoute) scheduleMountRetry()
      else {
        clearMountRetry()
        mountRetryCount = 0
      }
      return
    }
    clearMountRetry()
    mountRetryCount = 0
    if (!unregisterSlot) {
      unregisterSlot = dock.registerSlot({ id: 'draft-rewrite', order: 20, element: root })
    }
    dock.syncAnchor(editor)
    const label = t('Rewrite draft')
    if (button.textContent !== label) button.textContent = label
    const shouldDisable = rewriting || composing || !editorText(editor).trim()
    if (button.disabled !== shouldDisable) button.disabled = shouldDisable
  }
  const schedule = () => {
    if (!stopped && !scheduled) scheduled = win.requestAnimationFrame(refresh)
  }
  const remember = (event) => {
    if (editor && (editor === event.target || editor.contains(event.target))) capture()
  }
  const selection = () => {
    if (editor && (doc.activeElement === editor || editor.contains(doc.activeElement))) capture()
  }
  const pointerDown = (event) => {
    if (event.button === 0) {
      capture()
      event.preventDefault() // Keep the native editor selection until click.
    }
  }
  const click = async (event) => {
    if (!event.isTrusted || rewriting) return
    status.textContent = ''
    if (composing) {
      status.textContent = t('Finish composing before rewriting.')
      return
    }
    const current = nativeChatgptEditor(doc)
    if (!current || current !== editor) {
      status.textContent = t('The input changed. Open the assistant again.')
      schedule()
      return
    }
    if (!captured || capturedText !== editorText(editor)) capture()
    rewriting = true
    button.disabled = true
    try {
      await onRewrite(captured)
    } catch {
      status.textContent = t('Could not open the assistant. Reload the page and try again.')
    } finally {
      rewriting = false
      schedule()
    }
  }
  const composition = (event) => {
    if (editor && (event.target === editor || editor.contains(event.target))) {
      composing = event.type === 'compositionstart'
      if (!composing) capture()
      else captured = null
      refresh()
    }
  }
  doc.addEventListener('compositionstart', composition, true)
  doc.addEventListener('compositionend', composition, true)
  button.addEventListener('pointerdown', pointerDown)
  button.addEventListener('click', click)
  doc.addEventListener('focusout', remember, true)
  doc.addEventListener('selectionchange', selection)
  doc.addEventListener('select', remember, true)
  doc.addEventListener('input', schedule, true)
  const observer = new win.MutationObserver((records) => {
    if (stopped) return
    if (isMutationOnlyOwnExtensionNodes(records) && !(unregisterSlot && !dock.root.isConnected))
      return
    const routeChanged = doc.location.href !== lastHref
    if (!routeChanged && !isNativeChatgptPage(doc)) return
    const anchor = editor?.isConnected ? editor.closest?.('form') || editor : null
    const anchorIntact = Boolean(
      !routeChanged &&
        anchor &&
        dock.root.isConnected &&
        anchor.nextElementSibling === dock.root,
    )
    const relevant = records.some((record) => {
      if (dock.root.contains(record.target)) return false
      if (record.type === 'characterData') {
        return Boolean(editor?.isConnected && editor.contains(record.target))
      }
      if (anchorIntact) {
        if (anchor.contains(record.target)) return true
        // Ignore streaming DOM churn inside conversation articles outside the composer,
        // unless an added node could be a second/replacement editor candidate.
        if (record.type === 'childList') {
          for (const node of record.addedNodes || []) {
            if (
              node?.nodeType === 1 &&
              (node.matches?.('#prompt-textarea, textarea#mobile-composer-prompt, form, [data-composer-markdown]') ||
                node.querySelector?.('#prompt-textarea, textarea#mobile-composer-prompt, [data-composer-markdown]'))
            ) {
              return true
            }
          }
          return false
        }
        return record.target.contains?.(anchor) || false
      }
      return true
    })
    if (relevant) schedule()
  })
  const observeDocument = () => {
    if (!doc.documentElement) return
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'id',
        'contenteditable',
        'hidden',
        'aria-hidden',
        'inert',
        'disabled',
        'readonly',
        'class',
        'style',
        'role',
        'aria-multiline',
        'data-composer-body',
        'data-composer-input',
        'data-composer-markdown',
      ],
    })
  }
  observeDocument()
  const stopRouteListener = listenNativeChatgptRouteChanges(win, schedule)
  const onLoad = () => schedule()
  if (doc.readyState !== 'complete') win.addEventListener('load', onLoad, { once: true })
  const onPageHide = (event) => {
    if (!event?.persisted) {
      dispose()
      return
    }
    clearMountRetry()
    if (scheduled) {
      win.cancelAnimationFrame(scheduled)
      scheduled = 0
    }
    observer.disconnect()
  }
  const onPageShow = (event) => {
    if (stopped || !event?.persisted) return
    observeDocument()
    schedule()
  }
  const dispose = () => {
    stopped = true
    clearMountRetry()
    if (scheduled) win.cancelAnimationFrame(scheduled)
    observer.disconnect()
    button.removeEventListener('pointerdown', pointerDown)
    button.removeEventListener('click', click)
    doc.removeEventListener('focusout', remember, true)
    doc.removeEventListener('selectionchange', selection)
    doc.removeEventListener('select', remember, true)
    doc.removeEventListener('input', schedule, true)
    doc.removeEventListener('compositionstart', composition, true)
    doc.removeEventListener('compositionend', composition, true)
    stopRouteListener()
    win.removeEventListener('load', onLoad)
    win.removeEventListener('pagehide', onPageHide)
    win.removeEventListener('pageshow', onPageShow)
    unmountSlot()
    captured = editor = null
  }
  win.addEventListener('pagehide', onPageHide)
  win.addEventListener('pageshow', onPageShow)
  if (enabled) refresh()
  return dispose
}
