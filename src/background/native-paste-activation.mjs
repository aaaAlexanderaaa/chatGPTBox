import Browser from 'webextension-polyfill'
import { invalidateUserConfigCache } from '../config/storage.mjs'
import { createDynamicScriptActivator } from './dynamic-script-activator.mjs'
import { isExtensionPageSender } from './sender-trust.mjs'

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
  const activator = createDynamicScriptActivator(browser, {
    script: NATIVE_PASTE_SCRIPT,
    enabledKey: ENABLED,
  })

  const recordFailure = async (patch = {}) => {
    let confirmedOff = false
    try {
      const current = await activator.registered()
      confirmedOff = Array.isArray(current) && current.length === 0
    } catch {
      confirmedOff = false
    }
    await browser.storage.local.set({
      ...(confirmedOff ? { [ENABLED]: false } : {}),
      ...patch,
      [ERROR]: FAILURE,
    })
    invalidateUserConfigCache()
  }

  const sync = () =>
    activator.serial(async () => {
      if (!activator.supported()) return
      try {
        const config = await browser.storage.local.get({ [ENABLED]: false })
        await activator.ensure(config[ENABLED] === true)
        if (config[ENABLED] === true) {
          await browser.storage.local.set({ [ERROR]: '' })
          invalidateUserConfigCache()
        }
      } catch (error) {
        await recordFailure().catch(() => {})
        throw new Error(FAILURE, { cause: error })
      }
    })

  return {
    sync,
    async setEnabled(message, sender) {
      if (
        !isExtensionPageSender(sender, browser) ||
        sender.frameId !== 0 ||
        typeof message.data?.enabled !== 'boolean'
      )
        throw new Error('Local paste settings require an extension settings page.')
      if (!activator.supported()) throw new Error(FAILURE)
      return activator.serial(async () => {
        const enabled = message.data.enabled
        try {
          await activator.ensure(enabled)
          await browser.storage.local.set({ [ENABLED]: enabled, [ERROR]: '' })
          invalidateUserConfigCache()
          return { enabled, reloadRequired: true }
        } catch (error) {
          await recordFailure().catch(() => {})
          throw new Error(FAILURE, { cause: error })
        }
      })
    },
    start() {
      return activator.start(sync)
    },
  }
}
const activation = createNativePasteActivation(Browser)
export const startNativePasteActivation = () => activation.start()
export const setNativePasteEnabled = (message, sender) => activation.setEnabled(message, sender)
