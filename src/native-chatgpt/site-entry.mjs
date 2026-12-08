import './native-dock.css'
import Browser from 'webextension-polyfill'
import {
  CHATGPT_WEB_DEFAULT_MODEL_KEY,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../config/limits.mjs'
import { preferredLanguageKey } from '../config/language-preference.mjs'
import { NATIVE_CHATGPT_DEFAULTS, nativeChatgptConfig } from '../config/native-chatgpt.mjs'
import { isChatgptWebThinkingEffort } from '../services/clients/chatgpt-web/thinking.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { installNativeDraftLifecycle } from './draft-lifecycle.mjs'
import { installNativeModelLockLifecycle } from './model-lock-lifecycle.mjs'
import { isNativeChatgptHostPage } from './editor.mjs'
import { nativeText } from './strings.mjs'

// Read only the native-UI and model-lock keys so this bundle never pulls in
// full config/storage.mjs, lodash-es, or engine-selection machinery.
const NATIVE_UI_DEFAULTS = Object.freeze({
  ...NATIVE_CHATGPT_DEFAULTS,
  preferredLanguage: 'auto',
  userLanguage: '',
  modelName: CHATGPT_WEB_DEFAULT_MODEL_KEY,
  chatgptWebThinkingEffort: CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
  chatgptWebAccountModels: [],
})

async function readNativeUiConfig() {
  const raw = await Browser.storage.local.get(NATIVE_UI_DEFAULTS)
  const merged = {
    ...NATIVE_UI_DEFAULTS,
    ...raw,
    ...nativeChatgptConfig(raw),
  }
  merged.chatgptWebThinkingEffort = isChatgptWebThinkingEffort(merged.chatgptWebThinkingEffort)
    ? merged.chatgptWebThinkingEffort
    : CHATGPT_WEB_DEFAULT_THINKING_EFFORT
  if (!Array.isArray(merged.chatgptWebAccountModels)) {
    merged.chatgptWebAccountModels = []
  }
  if (typeof merged.modelName !== 'string' || !merged.modelName) {
    merged.modelName = CHATGPT_WEB_DEFAULT_MODEL_KEY
  }
  return merged
}

async function writeNativeUiConfig(patch) {
  await Browser.storage.local.set(patch)
}

async function run() {
  if (window.__chatgptbox_native_chatgpt_ui_loaded) return
  window.__chatgptbox_native_chatgpt_ui_loaded = true
  if (!isNativeChatgptHostPage(document)) return

  const initialConfig = await readNativeUiConfig().catch(() => NATIVE_UI_DEFAULTS)
  let t = nativeText(preferredLanguageKey(initialConfig, navigator.language))
  const readConfigAndSyncLang = async () => {
    const config = await readNativeUiConfig()
    t = nativeText(preferredLanguageKey(config, navigator.language))
    return config
  }
  const translate = (key, params) => {
    let text = t(key)
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{{${k}}}`, String(v))
      }
    }
    return text
  }

  Browser.runtime.onMessage.addListener((message) => {
    if (message?.type === RuntimeMessage.ChangeLang && message.data?.lang) {
      t = nativeText(message.data.lang)
    }
  })

  installNativeDraftLifecycle({
    doc: document,
    browser: Browser,
    getConfig: readConfigAndSyncLang,
    t: translate,
    onRewrite: async (context) => {
      if (typeof globalThis.__chatgptboxOpenNativeRewrite !== 'function') {
        throw new Error('Content UI bridge unavailable')
      }
      await globalThis.__chatgptboxOpenNativeRewrite(context)
    },
  })

  installNativeModelLockLifecycle({
    doc: document,
    browser: Browser,
    getConfig: readConfigAndSyncLang,
    setConfig: writeNativeUiConfig,
    t: translate,
    onOpenSettings: () =>
      Browser.runtime
        .sendMessage({
          type: RuntimeMessage.OpenUrl,
          data: { url: Browser.runtime.getURL('options.html?tab=sites') },
        })
        .catch(() => {}),
  })
}

void run()
