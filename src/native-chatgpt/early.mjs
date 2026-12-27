import Browser from 'webextension-polyfill'
import { NATIVE_CHATGPT_DEFAULTS, normalizeDomainList } from '../config/native-chatgpt.mjs'
import { installNativePaste } from './paste-controller.mjs'

// This opt-in document-start entry stays independent of shared/provider bundles.
let controller = null,
  configEpoch = 0,
  active = false,
  confirmedOff = false,
  lastRedactionSites = [],
  lastChatgptEnabled = null
const normalizeHost = () => (window.location?.hostname || '').toLowerCase().replace(/\.$/, '')
const read = async () => {
  const epoch = ++configEpoch,
    current = controller
  current?.suspend()
  try {
    const value = await Browser.storage.local.get({
      ...NATIVE_CHATGPT_DEFAULTS,
      preferredLanguage: 'auto',
    })
    if (active && epoch === configEpoch && current === controller) {
      const host = normalizeHost()
      lastRedactionSites = normalizeDomainList(value.redactionEnabledSites)
      lastChatgptEnabled = value.chatgptNativePasteEnabled === true
      const siteListed = Boolean(host && lastRedactionSites.includes(host))
      const isChatgptHost = !host || host === 'chatgpt.com'
      confirmedOff =
        (isChatgptHost ? value.chatgptNativePasteEnabled === false : true) && !siteListed
      current.configure(value)
    }
  } catch {
    /* Remain fail-closed in this opted-in document. */
  }
}
const changed = (changes, area) => {
  if (!active || area !== 'local') return
  const host = normalizeHost()
  const nextSites =
    'redactionEnabledSites' in changes
      ? normalizeDomainList(changes.redactionEnabledSites?.newValue)
      : lastRedactionSites
  lastRedactionSites = nextSites
  if ('chatgptNativePasteEnabled' in changes) {
    lastChatgptEnabled = changes.chatgptNativePasteEnabled?.newValue === true
  }
  const siteListed = Boolean(host && nextSites.includes(host))
  if (
    'chatgptNativePasteEnabled' in changes &&
    changes.chatgptNativePasteEnabled?.newValue !== true
  ) {
    if (!siteListed) {
      ++configEpoch
      confirmedOff = true
      controller?.configure({
        ...NATIVE_CHATGPT_DEFAULTS,
        chatgptNativePasteEnabled: false,
        redactionEnabledSites: nextSites,
      })
      return
    }
  }
  if (
    'redactionEnabledSites' in changes &&
    host &&
    !siteListed &&
    (host !== 'chatgpt.com' || lastChatgptEnabled === false)
  ) {
    ++configEpoch
    confirmedOff = true
    controller?.configure({
      ...NATIVE_CHATGPT_DEFAULTS,
      chatgptNativePasteEnabled: false,
      redactionEnabledSites: nextSites,
    })
    return
  }
  if ([...Object.keys(NATIVE_CHATGPT_DEFAULTS), 'preferredLanguage'].some((key) => key in changes))
    void read()
}
const start = () => {
  if (active) return
  active = true
  controller = installNativePaste({ browser: Browser })
  if (confirmedOff)
    controller.configure({ ...NATIVE_CHATGPT_DEFAULTS, chatgptNativePasteEnabled: false })
  Browser.storage.onChanged.addListener(changed)
  void read()
}
const hide = (event) => {
  active = false
  ++configEpoch
  controller?.dispose()
  controller = null
  Browser.storage.onChanged.removeListener(changed)
  if (!event.persisted) {
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', restore)
  }
}
const restore = (event) => {
  if (event.persisted) start()
}
window.addEventListener('pagehide', hide)
window.addEventListener('pageshow', restore)
start()
