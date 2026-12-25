import en from './en/main.json'
import zhHans from './zh-hans/main.json'
import zhHant from './zh-hant/main.json'
import { nativeChatgptMessages } from '../native-chatgpt/strings.mjs'

// All supported locales (English, Simplified Chinese, Traditional Chinese) stay
// inline so every surface renders synchronously with zero flash or network fetch.
export const INLINE_LOCALE_KEYS = Object.freeze(['en', 'zh', 'zhHant'])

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
