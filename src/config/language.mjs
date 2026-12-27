import { getUserConfig } from './storage.mjs'
import { normalizeLanguageKey, preferredLanguageKey } from './language-preference.mjs'

export const languageList = Object.freeze({
  auto: { name: 'Auto', native: 'Auto' },
  en: { name: 'English', native: 'English' },
  zh: { name: 'Chinese (Simplified)', native: '简体中文' },
  zhHant: { name: 'Chinese (Traditional)', native: '正體中文' },
})

export async function getUserLanguage() {
  return languageList[normalizeLanguageKey((await getUserConfig()).userLanguage)]?.name || 'English'
}

export async function getUserLanguageNative() {
  return (
    languageList[normalizeLanguageKey((await getUserConfig()).userLanguage)]?.native || 'English'
  )
}

export async function getPreferredLanguage() {
  const config = await getUserConfig()
  return languageList[preferredLanguageKey(config)]?.name || 'English'
}

export async function getPreferredLanguageNative() {
  const config = await getUserConfig()
  return languageList[preferredLanguageKey(config)]?.native || 'English'
}
