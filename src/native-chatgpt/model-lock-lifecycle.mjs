// Lifecycle wrapper for ChatGPT native model lock: storage sync, BFCache, and zero-DOM default-off.
import { isNativeChatgptHostPage } from './editor.mjs'
import { installNativeModelLock } from './model-lock-controller.mjs'

const WATCHED_STORAGE_KEYS = [
  'chatgptNativeModelLockEnabled',
  'chatgptNativeModelLockSource',
  'chatgptNativeModelLockSlug',
  'chatgptNativeModelLockEffort',
  'modelName',
  'chatgptWebThinkingEffort',
  'chatgptWebAccountModels',
  'preferredLanguage',
]

export function installNativeModelLockLifecycle({
  doc = document,
  browser,
  getConfig,
  setConfig,
  t,
  onOpenSettings,
}) {
  if (!isNativeChatgptHostPage(doc)) return () => {}
  const win = doc.defaultView
  let controller = null
  let epoch = 0
  let active = true
  let stopped = false
  let keepMountedAfterLocalOff = false

  const teardownController = () => {
    controller?.dispose()
    controller = null
  }

  const refresh = async () => {
    const revision = ++epoch
    const config = await getConfig()
    if (stopped || !active || revision !== epoch) return
    const enabled = config.chatgptNativeModelLockEnabled === true
    if (enabled) keepMountedAfterLocalOff = false
    const shouldMount = enabled || keepMountedAfterLocalOff || Boolean(controller?.isPopoverOpen())
    if (!shouldMount) {
      teardownController()
      return
    }
    if (!controller) {
      controller = installNativeModelLock({
        doc,
        config,
        t,
        onUpdateConfig: async (patch, meta) => {
          if (stopped || !active) return
          if (meta?.fromPopover && patch.chatgptNativeModelLockEnabled === false) {
            keepMountedAfterLocalOff = true
          }
          await setConfig(patch)
          await refresh()
        },
        onOpenSettings,
      })
    } else {
      controller.configure(config, t)
    }
  }

  const changed = (changes, area) => {
    if (!active || area !== 'local') return
    if (WATCHED_STORAGE_KEYS.some((key) => key in changes)) {
      if (
        'chatgptNativeModelLockEnabled' in changes &&
        changes.chatgptNativeModelLockEnabled.newValue === false &&
        !controller?.isPopoverOpen() &&
        !keepMountedAfterLocalOff
      ) {
        teardownController()
        return
      }
      void refresh().catch(() => {})
    }
  }

  const dispose = () => {
    stopped = true
    active = false
    ++epoch
    teardownController()
    browser.storage.onChanged.removeListener(changed)
    win.removeEventListener('pagehide', hide)
    win.removeEventListener('pageshow', restore)
  }

  const hide = (event) => {
    active = false
    ++epoch
    keepMountedAfterLocalOff = false
    teardownController()
    if (!event.persisted) dispose()
  }

  const restore = (event) => {
    if (event.persisted && !stopped) {
      active = true
      void refresh().catch(() => {})
    }
  }

  browser.storage.onChanged.addListener(changed)
  win.addEventListener('pagehide', hide)
  win.addEventListener('pageshow', restore)
  void refresh().catch(() => {})
  return dispose
}
