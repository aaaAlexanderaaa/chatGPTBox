import { render } from 'preact'
import Popup from './PopupNew'
import '../_locales/i18n-react'
import { getUserConfig } from '../config/storage.mjs'
import { applyDocumentAppearance } from '../utils/appearance.mjs'
import { config as menuConfig } from '../content-script/menu-tools/index.mjs'
import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../protocol/messages.mjs'

document.documentElement.classList.add('chatgptbox-extension-page')

getUserConfig().then(async (config) => {
  const resolvedTheme =
    config.themeMode === 'dark' || config.themeMode === 'light'
      ? config.themeMode
      : window.matchMedia?.('(prefers-color-scheme: dark)')?.matches
      ? 'dark'
      : 'light'
  document.documentElement.dataset.theme = resolvedTheme
  applyDocumentAppearance(document.documentElement, config, resolvedTheme)

  if (config.clickIconAction === 'popup' || (window.innerWidth > 100 && window.innerHeight > 100)) {
    render(<Popup initialConfig={config} />, document.getElementById('app'))
  } else {
    const message = {
      itemId: config.clickIconAction,
      selectionText: '',
      useMenuPosition: false,
    }
    console.debug('custom icon action triggered', message)

    if (config.clickIconAction in menuConfig) {
      const currentTab = (await Browser.tabs.query({ active: true, currentWindow: true }))[0]

      if (menuConfig[config.clickIconAction].action) {
        menuConfig[config.clickIconAction].action(false, currentTab)
      }

      if (
        menuConfig[config.clickIconAction].genPrompt ||
        menuConfig[config.clickIconAction].functionId
      ) {
        Browser.tabs.sendMessage(currentTab.id, {
          type: RuntimeMessage.CreateChat,
          data: message,
        })
      }
    }
    window.close()
  }
})
