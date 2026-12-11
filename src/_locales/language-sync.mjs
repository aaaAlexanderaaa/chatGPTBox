import Browser from 'webextension-polyfill'
import { LAZY_LOCALE_PATHS, resources } from './resources.mjs'
import { getNavigatorLanguage, getPreferredLanguageKey } from '../config/storage.mjs'
import { htmlLangForKey } from '../config/language-preference.mjs'

const initialized = new WeakMap()
const loadedLazyLocales = new Set()
const failedLazyLocales = new Set()
const inflightLazyLocales = new Map()

function isExtensionDocument() {
  return (
    typeof location === 'object' &&
    typeof location.protocol === 'string' &&
    /^(?:chrome|moz)-extension:$/.test(location.protocol)
  )
}

function syncDocumentLang(language) {
  if (isExtensionDocument() && typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = htmlLangForKey(language)
  }
}

export async function ensureLocaleLoaded(i18n, language) {
  if (!language || !Object.hasOwn(LAZY_LOCALE_PATHS, language)) return false
  if (loadedLazyLocales.has(language) || i18n.hasResourceBundle?.(language, 'translation')) {
    loadedLazyLocales.add(language)
    return true
  }
  if (failedLazyLocales.has(language)) return false
  if (inflightLazyLocales.has(language)) return inflightLazyLocales.get(language)
  const assetPath = LAZY_LOCALE_PATHS[language]
  const task = (async () => {
    try {
      const url = Browser.runtime?.getURL?.(assetPath)
      if (url && typeof fetch === 'function') {
        const resp = await fetch(url)
        if (resp.ok) {
          const bundle = await resp.json()
          i18n.addResourceBundle?.(language, 'translation', bundle, true, true)
          loadedLazyLocales.add(language)
          return true
        }
      }
    } catch {
      // Fallback to English handled automatically by i18next fallbackLng
    }
    failedLazyLocales.add(language)
    return false
  })().finally(() => {
    inflightLazyLocales.delete(language)
  })
  inflightLazyLocales.set(language, task)
  return task
}

export async function changeLanguageSafely(i18n, language) {
  if (!i18n || !language) return
  await ensureLocaleLoaded(i18n, language)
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
    await ensureLocaleLoaded(i18n, initialLang)
    syncDocumentLang(i18n.language)
    i18n.on?.('languageChanged', (lng) => {
      syncDocumentLang(lng)
      if (
        lng &&
        Object.hasOwn(LAZY_LOCALE_PATHS, lng) &&
        !loadedLazyLocales.has(lng) &&
        !failedLazyLocales.has(lng) &&
        !inflightLazyLocales.has(lng)
      ) {
        void ensureLocaleLoaded(i18n, lng).then((loaded) => {
          if (loaded && i18n.language === lng) void i18n.changeLanguage(lng)
        })
      }
    })
    let revision = 0
    const synchronize = async () => {
      const current = ++revision
      const language = await getPreferredLanguageKey().catch(() => getNavigatorLanguage())
      await ensureLocaleLoaded(i18n, language)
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
