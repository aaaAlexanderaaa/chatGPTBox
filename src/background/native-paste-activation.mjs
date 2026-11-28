import Browser from 'webextension-polyfill'

export const NATIVE_PASTE_SCRIPT = Object.freeze({
  id: 'chatgptbox-native-paste',
  matches: ['https://chatgpt.com/*'],
  js: ['native-chatgpt-early.js'],
  runAt: 'document_start',
  allFrames: false,
  persistAcrossSessions: true,
})
const ENABLED = 'chatgptNativePasteEnabled'
const ERROR = 'chatgptNativePasteActivationError'
const FAILURE =
  'Local paste checking is unconfirmed. Do not rely on it; reload the extension and try again.'

// Register before persisting opt-in. Default-off documents never get the early entry.
export function createNativePasteActivation(browser) {
  let queue = Promise.resolve()
  const supported = () =>
    browser.runtime.getManifest?.().manifest_version === 3 &&
    typeof browser.scripting?.registerContentScripts === 'function'
  const serial = (task) => {
    const result = queue.then(task, task)
    queue = result.catch(() => {})
    return result
  }
  const registered = () =>
    browser.scripting.getRegisteredContentScripts({ ids: [NATIVE_PASTE_SCRIPT.id] })
  const matchesSpec = (item) =>
    item?.id === NATIVE_PASTE_SCRIPT.id &&
    item.runAt === NATIVE_PASTE_SCRIPT.runAt &&
    item.allFrames === NATIVE_PASTE_SCRIPT.allFrames &&
    item.persistAcrossSessions === NATIVE_PASTE_SCRIPT.persistAcrossSessions &&
    JSON.stringify(item.matches) === JSON.stringify(NATIVE_PASTE_SCRIPT.matches) &&
    JSON.stringify(item.js) === JSON.stringify(NATIVE_PASTE_SCRIPT.js)
  const ensure = async (enabled) => {
    const current = await registered()
    if (!enabled) {
      if (current.length)
        await browser.scripting.unregisterContentScripts({ ids: [NATIVE_PASTE_SCRIPT.id] })
    } else if (!current.length) {
      await browser.scripting.registerContentScripts([{ ...NATIVE_PASTE_SCRIPT }])
    } else if (!matchesSpec(current[0])) {
      if (typeof browser.scripting.updateContentScripts === 'function') {
        await browser.scripting.updateContentScripts([{ ...NATIVE_PASTE_SCRIPT }])
      } else {
        await browser.scripting.unregisterContentScripts({ ids: [NATIVE_PASTE_SCRIPT.id] })
        await browser.scripting.registerContentScripts([{ ...NATIVE_PASTE_SCRIPT }])
      }
    }
  }
  const recordFailure = async (patch = {}) => {
    let confirmedOff = false
    try {
      const current = await registered()
      confirmedOff = Array.isArray(current) && current.length === 0
    } catch {
      confirmedOff = false
    }
    await browser.storage.local.set({
      ...(confirmedOff ? { [ENABLED]: false } : {}),
      ...patch,
      [ERROR]: FAILURE,
    })
  }
  const sync = () =>
    serial(async () => {
      if (!supported()) return
      try {
        const config = await browser.storage.local.get({ [ENABLED]: false })
        await ensure(config[ENABLED] === true)
        if (config[ENABLED] === true) await browser.storage.local.set({ [ERROR]: '' })
      } catch (error) {
        await recordFailure().catch(() => {})
        throw new Error(FAILURE, { cause: error })
      }
    })
  return {
    sync,
    async setEnabled(message, sender) {
      if (
        sender?.id !== browser.runtime.id ||
        sender.frameId !== 0 ||
        !sender.url?.startsWith(browser.runtime.getURL('')) ||
        typeof message.data?.enabled !== 'boolean'
      )
        throw new Error('Local paste settings require an extension settings page.')
      if (!supported()) throw new Error(FAILURE)
      return serial(async () => {
        const enabled = message.data.enabled
        try {
          await ensure(enabled)
          await browser.storage.local.set({ [ENABLED]: enabled, [ERROR]: '' })
          return { enabled, reloadRequired: true }
        } catch (error) {
          await recordFailure().catch(() => {})
          throw new Error(FAILURE, { cause: error })
        }
      })
    },
    start() {
      if (!supported()) return () => {}
      const reconcile = () => {
        void sync().catch(() => {})
      }
      const changed = (changes, area) => {
        if (area === 'local' && ENABLED in changes) reconcile()
      }
      browser.storage.onChanged.addListener(changed)
      reconcile()
      return () => browser.storage.onChanged.removeListener(changed)
    },
  }
}
const activation = createNativePasteActivation(Browser)
export const startNativePasteActivation = () => activation.start()
export const setNativePasteEnabled = (message, sender) => activation.setEnabled(message, sender)
