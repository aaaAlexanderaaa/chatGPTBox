import Browser from 'webextension-polyfill'
import { getUserConfig } from '../../config/storage.mjs'
import { openUrl } from '../../utils/open-url'
import { RuntimeMessage } from '../../protocol/messages.mjs'

export const config = {
  openCommandBar: {
    label: 'Command Bar',
    genPrompt: async () => {
      return ''
    },
  },
  newChat: {
    label: 'New Chat',
    genPrompt: async () => {
      return ''
    },
  },
  summarizePage: { label: 'Page overview', functionId: 'preset.page-overview' },
  openConversationPage: {
    label: 'Open Conversation Page',
    action: async (fromBackground) => {
      console.debug('action is from background', fromBackground)
      if (fromBackground) {
        openUrl(Browser.runtime.getURL('IndependentPanel.html'))
      } else {
        Browser.runtime.sendMessage({
          type: RuntimeMessage.OpenUrl,
          data: {
            url: Browser.runtime.getURL('IndependentPanel.html'),
          },
        })
      }
    },
  },
  openConversationWindow: {
    label: 'Open Conversation Window',
    action: async (fromBackground) => {
      console.debug('action is from background', fromBackground)
      if (fromBackground) {
        const config = await getUserConfig()
        const url = Browser.runtime.getURL('IndependentPanel.html')
        const tabs = await Browser.tabs.query({ url: url, windowType: 'popup' })
        if (!config.alwaysCreateNewConversationWindow && tabs.length > 0)
          await Browser.windows.update(tabs[0].windowId, { focused: true })
        else
          await Browser.windows.create({
            url: url,
            type: 'popup',
            width: 500,
            height: 650,
          })
      } else {
        Browser.runtime.sendMessage({
          type: RuntimeMessage.OpenChatWindow,
          data: {},
        })
      }
    },
  },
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
        Browser.tabs.sendMessage(tabs[0].id, {
          type: RuntimeMessage.CloseChats,
          data: {},
        })
      })
    },
  },
}
