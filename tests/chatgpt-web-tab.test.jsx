// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import Browser from 'webextension-polyfill'
import { EngineMethod } from '../src/engines/contract.mjs'
import { RuntimeMessage } from '../src/protocol/messages.mjs'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (value) => value }) }))

import { ChatgptWebTab } from '../src/popup/components/ChatgptWebTab.jsx'

describe('ChatgptWebTab refreshCatalog', () => {
  let host

  afterEach(() => {
    if (host) {
      render(null, host)
      host.remove()
      host = null
    }
    vi.restoreAllMocks()
  })

  it('sends EngineMethod.Models even when accessToken is empty and updates models on non-empty reply', async () => {
    const sendSpy = vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({
      ok: true,
      value: { items: [{ id: 'gpt-6-thinking' }, { id: 'gpt-6-chat' }] },
    })
    const updateConfig = vi.fn()
    host = document.createElement('div')
    document.body.appendChild(host)

    await act(async () => {
      render(
        <ChatgptWebTab
          config={{
            accessToken: '',
            chatgptWebAccountModels: ['gpt-6-thinking'],
            chatgptWebEnabledModels: ['gpt-6-thinking', 'removed-model'],
          }}
          updateConfig={updateConfig}
        />,
        host,
      )
    })

    const btn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Refresh models'),
    )
    expect(btn).toBeTruthy()
    expect(btn.disabled).toBe(false)

    await act(async () => {
      btn.click()
      await Promise.resolve()
    })

    expect(sendSpy).toHaveBeenCalledWith({
      type: RuntimeMessage.EngineRequest,
      data: {
        method: EngineMethod.Models,
        payload: { engineId: 'chatgptweb', query: { refresh: true } },
      },
    })
    expect(updateConfig).toHaveBeenCalledWith({
      chatgptWebAccountModels: ['gpt-6-thinking', 'gpt-6-chat'],
      chatgptWebEnabledModels: ['gpt-6-thinking'],
    })
  })

  it('preserves existing saved account models when refresh returns an empty list', async () => {
    vi.spyOn(Browser.runtime, 'sendMessage').mockResolvedValue({
      ok: true,
      value: { items: [] },
    })
    const updateConfig = vi.fn()
    host = document.createElement('div')
    document.body.appendChild(host)

    await act(async () => {
      render(
        <ChatgptWebTab
          config={{
            accessToken: 'tok',
            chatgptWebAccountModels: ['gpt-6-thinking'],
            chatgptWebEnabledModels: ['gpt-6-thinking'],
          }}
          updateConfig={updateConfig}
        />,
        host,
      )
    })

    const btn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Refresh models'),
    )
    await act(async () => {
      btn.click()
      await Promise.resolve()
    })

    expect(updateConfig).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Could not fetch ChatGPT Web models')
  })
})
