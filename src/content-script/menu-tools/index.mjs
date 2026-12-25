import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../../protocol/messages.mjs'

export const config = {
  openCommandBar: {
    label: 'Command Bar',
    genPrompt: async () => {
      return ''
    },
  },
  summarizePage: { label: 'Page overview', functionId: 'preset.page-overview' },
  openSidePanel: {
    label: 'Open Side Panel',
    action: async (fromBackground, tab) => {
      console.debug('action is from background', fromBackground)
      // eslint-disable-next-line no-undef
      if (fromBackground && typeof chrome !== 'undefined' && chrome.sidePanel) {
        // eslint-disable-next-line no-undef
        chrome.sidePanel.open({ windowId: tab.windowId, tabId: tab.id })
      } else {
        Browser.runtime.sendMessage({
          type: RuntimeMessage.OpenSidePanel,
          data: {
            tabId: tab?.id,
            windowId: tab?.windowId,
          },
        })
      }
    },
  },
  closeAllChats: {
    label: 'Close All Chats In This Page',
    action: async (fromBackground) => {
      console.debug('action is from background', fromBackground)
      Browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
        if (!tabs?.[0]?.id) return
        Browser.tabs.sendMessage(tabs[0].id, {
          type: RuntimeMessage.CloseChats,
          data: {},
        })
      })
    },
  },
}
