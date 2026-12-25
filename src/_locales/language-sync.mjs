import Browser from 'webextension-polyfill'
import { resources } from './resources.mjs'
import { getNavigatorLanguage, getPreferredLanguageKey } from '../config/storage.mjs'
import { htmlLangForKey } from '../config/language-preference.mjs'

const initialized = new WeakMap()

function isExtensionDocument() {
  return (
    typeof location === 'object' &&
    typeof location.protocol === 'string' &&
    location.protocol === 'chrome-extension:'
  )
}

function syncDocumentLang(language) {
  if (isExtensionDocument() && typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = htmlLangForKey(language)
  }
}

export async function changeLanguageSafely(i18n, language) {
  if (!i18n || !language) return
  await i18n.changeLanguage(language)
}

export function initializeLanguage(i18n) {
  if (initialized.has(i18n)) return initialized.get(i18n)
  const ready = (async () => {
    const initialLang = getNavigatorLanguage()
    if (!i18n.isInitialized)
      await i18n.init({
        resources,
        lng: initialLang,
        fallbackLng: 'en',
        interpolation: { escapeValue: false },
      })
    syncDocumentLang(i18n.language)
    i18n.on?.('languageChanged', (lng) => {
      syncDocumentLang(lng)
    })
    let revision = 0
    const synchronize = async () => {
      const current = ++revision
      const language = await getPreferredLanguageKey().catch(() => getNavigatorLanguage())
      if (current === revision) await i18n.changeLanguage(language)
    }
    const changed = (changes) => {
      if (changes.preferredLanguage || changes.userLanguage) void synchronize()
    }
    const events = Browser.storage.local.onChanged || Browser.storage.onChanged
    events?.addListener(changed)
    await synchronize()
    return i18n
  })()
  initialized.set(i18n, ready)
  return ready
}
