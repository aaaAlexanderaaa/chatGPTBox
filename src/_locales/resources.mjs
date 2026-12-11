import en from './en/main.json'
import zhHans from './zh-hans/main.json'
import zhHant from './zh-hant/main.json'
import { nativeChatgptMessages } from '../native-chatgpt/strings.mjs'

// Core locales stay inline so English and Chinese surfaces render synchronously
// with zero flash. Secondary locales are copied as static `locales/<key>.json`
// assets by build.mjs and loaded on demand by language-sync.mjs.
export const INLINE_LOCALE_KEYS = Object.freeze(['en', 'zh', 'zhHant'])

export const LAZY_LOCALE_PATHS = Object.freeze({
  de: 'locales/de.json',
  es: 'locales/es.json',
  fr: 'locales/fr.json',
  in: 'locales/in.json',
  it: 'locales/it.json',
  ja: 'locales/ja.json',
  ko: 'locales/ko.json',
  pt: 'locales/pt.json',
  ru: 'locales/ru.json',
  tr: 'locales/tr.json',
})

export const resources = {
  en: {
    translation: { ...nativeChatgptMessages.en, ...en },
  },
  zh: {
    translation: { ...nativeChatgptMessages.zh, ...zhHans },
  },
  zhHant: {
    translation: { ...nativeChatgptMessages.zhHant, ...zhHant },
  },
}
