import Browser from 'webextension-polyfill'
import { invalidateUserConfigCache } from '../config/storage.mjs'
import { normalizeDomainList } from '../config/native-chatgpt.mjs'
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
const SITES = 'redactionEnabledSites'
const ERROR = 'chatgptNativePasteActivationError'
const FAILURE =
  'Local paste checking is unconfirmed. Do not rely on it; reload the extension and try again.'

export function buildPasteScriptMatches(chatgptEnabled, extraSites = []) {
  const hosts = new Set()
  if (chatgptEnabled) hosts.add('chatgpt.com')
  for (const host of normalizeDomainList(extraSites)) {
    hosts.add(host)
  }
  return [...hosts].map((host) =>
    host === 'localhost' ? 'http://localhost/*' : `https://${host}/*`,
  )
}

// Register before persisting opt-in. Default-off documents never get the early entry.
export function createNativePasteActivation(browser) {
  const activator = createDynamicScriptActivator(browser, {
    script: NATIVE_PASTE_SCRIPT,
    enabledKey: ENABLED,
  })

  const ensureMatches = async (matches) => {
    const scripts = browser.scripting
    if (!scripts?.registerContentScripts || !scripts?.unregisterContentScripts) {
      throw new Error(FAILURE)
    }
    if (!matches.length) {
      await activator.ensure(false)
      return
    }
    const existing = await activator.registered()
    const desired = { ...NATIVE_PASTE_SCRIPT, matches }
    if (existing.length > 0) {
      const current = existing[0]
      const same =
        existing.length === 1 &&
        JSON.stringify([...(current.matches || [])].sort()) ===
          JSON.stringify([...matches].sort()) &&
        JSON.stringify(current.js || []) === JSON.stringify(desired.js) &&
        current.runAt === desired.runAt &&
        Boolean(current.allFrames) === Boolean(desired.allFrames) &&
        Boolean(current.persistAcrossSessions) === Boolean(desired.persistAcrossSessions)
      if (same) return
      if (typeof scripts.updateContentScripts === 'function') {
        await scripts.updateContentScripts([desired])
        return
      }
      await scripts.unregisterContentScripts({ ids: [NATIVE_PASTE_SCRIPT.id] })
    }
    await scripts.registerContentScripts([desired])
  }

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
        const config = await browser.storage.local.get({
          [ENABLED]: false,
          [SITES]: [],
          [ERROR]: '',
        })
        const matches = buildPasteScriptMatches(config[ENABLED] === true, config[SITES])
        await ensureMatches(matches)
        if (config[ERROR] || matches.length > 0) {
          if (config[ERROR]) {
            await browser.storage.local.set({ [ERROR]: '' })
            invalidateUserConfigCache()
          }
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
          const current = await browser.storage.local.get({ [SITES]: [] })
          const sites = normalizeDomainList(
            'sites' in (message.data || {}) ? message.data.sites : current[SITES],
          )
          const matches = buildPasteScriptMatches(enabled, sites)
          await ensureMatches(matches)
          await browser.storage.local.set({ [ENABLED]: enabled, [SITES]: sites, [ERROR]: '' })
          invalidateUserConfigCache()
          return { enabled, sites, reloadRequired: true }
        } catch (error) {
          await recordFailure().catch(() => {})
          throw new Error(FAILURE, { cause: error })
        }
      })
    },
    async setSites(message, sender) {
      if (
        !isExtensionPageSender(sender, browser) ||
        sender.frameId !== 0 ||
        !Array.isArray(message.data?.sites)
      )
        throw new Error('Site redaction settings require an extension settings page.')
      if (!activator.supported()) throw new Error(FAILURE)
      return activator.serial(async () => {
        const sites = normalizeDomainList(message.data.sites)
        try {
          const current = await browser.storage.local.get({ [ENABLED]: false })
          const enabled =
            typeof message.data?.enabled === 'boolean'
              ? message.data.enabled
              : current[ENABLED] === true
          const matches = buildPasteScriptMatches(enabled, sites)
          await ensureMatches(matches)
          await browser.storage.local.set({ [ENABLED]: enabled, [SITES]: sites, [ERROR]: '' })
          invalidateUserConfigCache()
          return { enabled, sites, reloadRequired: true }
        } catch (error) {
          await recordFailure().catch(() => {})
          throw new Error(FAILURE, { cause: error })
        }
      })
    },
    start() {
      if (!activator.supported()) return () => {}
      const trigger = () => {
        void sync().catch(() => {})
      }
      const changed = (changes, area) => {
        if (area === 'local' && (ENABLED in changes || SITES in changes)) {
          trigger()
        }
      }
      browser.storage.onChanged.addListener(changed)
      trigger()
      return () => browser.storage.onChanged.removeListener(changed)
    },
  }
}
const activation = createNativePasteActivation(Browser)
export const startNativePasteActivation = () => activation.start()
export const setNativePasteEnabled = (message, sender) => activation.setEnabled(message, sender)
export const setRedactionEnabledSites = (message, sender) => activation.setSites(message, sender)
