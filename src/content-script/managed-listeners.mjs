// Tracks DOM listeners and timers created by the content script so the
// page can tear them all down on full unload (or on manual teardown).
// Note: `pagehide` does not fire on SPA navigations (pushState/replaceState),
// so listeners survive client-side route changes — which matches how the
// content script expects to keep working as the user moves around an SPA.
// On bfcache entry (`event.persisted === true`) teardown is skipped so the
// page keeps functioning when restored via back/forward.
//
// Shared on globalThis so the lightweight shell bundle (`content-script.js`)
// and the on-demand UI bundle (`content-script-ui.js`, which houses site
// adapters) register into one lifecycle registry with one `pagehide` handler.

const GLOBAL_REGISTRY_KEY = '__chatgptboxManagedListeners'

function getSharedRegistry() {
  let state = globalThis[GLOBAL_REGISTRY_KEY]
  if (!state) {
    state = {
      listeners: new Set(),
      intervals: new Set(),
      installed: false,
    }
    globalThis[GLOBAL_REGISTRY_KEY] = state
  }
  return state
}

export function addManagedListener(target, event, handler, options) {
  target.addEventListener(event, handler, options)
  const entry = { target, event, handler, options }
  getSharedRegistry().listeners.add(entry)
  return () => {
    try {
      target.removeEventListener(event, handler, options)
    } catch {
      /* ignore */
    }
    getSharedRegistry().listeners.delete(entry)
  }
}

export function setManagedInterval(fn, ms) {
  const id = setInterval(fn, ms)
  getSharedRegistry().intervals.add(id)
  return id
}

export function clearManagedInterval(id) {
  clearInterval(id)
  getSharedRegistry().intervals.delete(id)
}

export function teardownChatGptBoxListeners() {
  const registry = getSharedRegistry()
  for (const { target, event, handler, options } of registry.listeners) {
    try {
      target.removeEventListener(event, handler, options)
    } catch {
      /* ignore */
    }
  }
  registry.listeners.clear()
  for (const id of registry.intervals) clearInterval(id)
  registry.intervals.clear()
}

export function installPageLifecycleTeardown() {
  const registry = getSharedRegistry()
  if (registry.installed) return
  registry.installed = true
  window.addEventListener('pagehide', (event) => {
    // bfcache entry: page may return via pageshow — don't tear down.
    if (event.persisted) return
    teardownChatGptBoxListeners()
  })
}
