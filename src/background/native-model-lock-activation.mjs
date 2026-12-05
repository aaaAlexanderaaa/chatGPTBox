// Dynamic MV3 document_start registration for ChatGPT model-lock URL hint.
// Default-off documents never receive the early script; Firefox MV2 falls back
// cleanly to the regular content-script model-lock controller.
import Browser from 'webextension-polyfill'
import { createDynamicScriptActivator } from './dynamic-script-activator.mjs'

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
  const activator = createDynamicScriptActivator(browser, {
    script: NATIVE_MODEL_LOCK_SCRIPT,
    enabledKey: ENABLED,
  })
  return {
    sync: activator.sync,
    start: () => activator.start(activator.sync),
  }
}

const activation = createNativeModelLockActivation(Browser)
export const startNativeModelLockActivation = () => activation.start()
