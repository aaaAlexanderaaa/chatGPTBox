// Dynamic MV3 document_start registration for ChatGPT model-lock URL hint.
// Default-off documents never receive the early script; Firefox MV2 falls back
// cleanly to the regular content-script model-lock controller.
import Browser from 'webextension-polyfill'

export const NATIVE_MODEL_LOCK_SCRIPT = Object.freeze({
  id: 'chatgptbox-native-model-lock',
  matches: ['https://chatgpt.com/*'],
  js: ['native-chatgpt-model-early.js'],
  runAt: 'document_start',
  allFrames: false,
  persistAcrossSessions: true,
})

const ENABLED = 'chatgptNativeModelLockEnabled'

export function createNativeModelLockActivation(browser) {
  let queue = Promise.resolve()
  const supported = () =>
    browser.runtime?.getManifest?.().manifest_version === 3 &&
    typeof browser.scripting?.registerContentScripts === 'function'
  const serial = (task) => {
    const result = queue.then(task, task)
    queue = result.catch(() => {})
    return result
  }
  const registered = () =>
    browser.scripting.getRegisteredContentScripts({ ids: [NATIVE_MODEL_LOCK_SCRIPT.id] })
  const matchesSpec = (item) =>
    item?.id === NATIVE_MODEL_LOCK_SCRIPT.id &&
    item.runAt === NATIVE_MODEL_LOCK_SCRIPT.runAt &&
    item.allFrames === NATIVE_MODEL_LOCK_SCRIPT.allFrames &&
    item.persistAcrossSessions === NATIVE_MODEL_LOCK_SCRIPT.persistAcrossSessions &&
    JSON.stringify(item.matches) === JSON.stringify(NATIVE_MODEL_LOCK_SCRIPT.matches) &&
    JSON.stringify(item.js) === JSON.stringify(NATIVE_MODEL_LOCK_SCRIPT.js)

  const ensure = async (enabled) => {
    const current = await registered()
    if (!enabled) {
      if (current.length) {
        await browser.scripting.unregisterContentScripts({ ids: [NATIVE_MODEL_LOCK_SCRIPT.id] })
      }
    } else if (!current.length) {
      await browser.scripting.registerContentScripts([{ ...NATIVE_MODEL_LOCK_SCRIPT }])
    } else if (!matchesSpec(current[0])) {
      if (typeof browser.scripting.updateContentScripts === 'function') {
        await browser.scripting.updateContentScripts([{ ...NATIVE_MODEL_LOCK_SCRIPT }])
      } else {
        await browser.scripting.unregisterContentScripts({ ids: [NATIVE_MODEL_LOCK_SCRIPT.id] })
        await browser.scripting.registerContentScripts([{ ...NATIVE_MODEL_LOCK_SCRIPT }])
      }
    }
  }

  const sync = () =>
    serial(async () => {
      if (!supported()) return
      const config = await browser.storage.local.get({ [ENABLED]: false })
      await ensure(config[ENABLED] === true)
    })

  return {
    sync,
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

const activation = createNativeModelLockActivation(Browser)
export const startNativeModelLockActivation = () => activation.start()
