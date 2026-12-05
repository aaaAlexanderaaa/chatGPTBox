import './native-dock.css'
import Browser from 'webextension-polyfill'
import { getPreferredLanguageKey, getUserConfig, setUserConfig } from '../config/storage.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { installNativeDraftLifecycle } from './draft-lifecycle.mjs'
import { installNativeModelLockLifecycle } from './model-lock-lifecycle.mjs'
import { isNativeChatgptPage } from './editor.mjs'
import { nativeText } from './strings.mjs'

async function run() {
  if (window.__chatgptbox_native_chatgpt_ui_loaded) return
  window.__chatgptbox_native_chatgpt_ui_loaded = true
  if (!isNativeChatgptPage(document)) return

  let t = nativeText(await getPreferredLanguageKey())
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
    getConfig: getUserConfig,
    t: translate,
    onRewrite: (context, config) => {
      if (typeof globalThis.__chatgptboxOpenNativeRewrite === 'function') {
        globalThis.__chatgptboxOpenNativeRewrite(context, config)
      }
    },
  })

  installNativeModelLockLifecycle({
    doc: document,
    browser: Browser,
    getConfig: getUserConfig,
    setConfig: setUserConfig,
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
