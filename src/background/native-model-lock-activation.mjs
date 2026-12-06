// Cleanup hook for the retired MV3 document_start `?model=` hint script.
// ChatGPT's 2026 unified picker treats `/?model=<slug>` as a sticky URL override
// that freezes the page to Medium and ignores subsequent model/effort changes.
// Model lock now drives ChatGPT's visible native picker directly; this module
// actively unregisters any previously persisted legacy script on startup.
import Browser from 'webextension-polyfill'

export const LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID = 'chatgptbox-native-model-lock'

export function createNativeModelLockActivation(browser) {
  const supported = () =>
    browser.runtime?.getManifest?.().manifest_version === 3 &&
    typeof browser.scripting?.getRegisteredContentScripts === 'function' &&
    typeof browser.scripting?.unregisterContentScripts === 'function'

  const sync = async () => {
    if (!supported()) return false
    const current = await browser.scripting.getRegisteredContentScripts({
      ids: [LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID],
    })
    if (current.length > 0) {
      await browser.scripting.unregisterContentScripts({
        ids: [LEGACY_NATIVE_MODEL_LOCK_SCRIPT_ID],
      })
      return true
    }
    return false
  }

  const start = () => {
    if (supported()) {
      void sync().catch(() => {})
    }
    return () => {}
  }

  return { sync, start }
}

const activation = createNativeModelLockActivation(Browser)
export const startNativeModelLockActivation = () => activation.start()
