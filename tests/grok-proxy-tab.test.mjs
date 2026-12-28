import { describe, expect, it } from 'vitest'
import {
  isDedicatedGrokProxyTabUrl,
  isGrokProxyPageHost,
  isLikelyGrokTabUrl,
} from '../src/utils/grok-proxy-tab.mjs'
import { GrokProxyControlAction, RuntimeMessage } from '../src/protocol/messages.mjs'

describe('grok proxy tab url', () => {
  it('accepts only https://grok.com and rejects http or subdomains', () => {
    expect(isLikelyGrokTabUrl('https://grok.com/')).toBe(true)
    expect(isLikelyGrokTabUrl('https://grok.com/chat')).toBe(true)
    expect(isLikelyGrokTabUrl('http://grok.com/')).toBe(false)
    expect(isLikelyGrokTabUrl('https://docs.grok.com/')).toBe(false)
    expect(isLikelyGrokTabUrl('https://sub.grok.com/chat')).toBe(false)
    expect(isLikelyGrokTabUrl('https://chatgpt.com/')).toBe(false)
    expect(isGrokProxyPageHost('grok.com')).toBe(true)
    expect(isGrokProxyPageHost('sub.grok.com')).toBe(false)
    expect(isGrokProxyPageHost('example.com')).toBe(false)
  })

  it('requires https://grok.com, the proxy query, and rejects login pages', () => {
    expect(isDedicatedGrokProxyTabUrl('https://grok.com/?chatgptbox_proxy=1')).toBe(true)
    expect(isDedicatedGrokProxyTabUrl('http://grok.com/?chatgptbox_proxy=1')).toBe(false)
    expect(isDedicatedGrokProxyTabUrl('https://sub.grok.com/?chatgptbox_proxy=1')).toBe(false)
    expect(isDedicatedGrokProxyTabUrl('https://grok.com/')).toBe(false)
    expect(isDedicatedGrokProxyTabUrl('https://grok.com/login?chatgptbox_proxy=1')).toBe(false)
    expect(isDedicatedGrokProxyTabUrl('https://grok.com/sign-in?chatgptbox_proxy=1')).toBe(false)
  })
})

describe('grok proxy messages', () => {
  it('defines request types and lowercase control actions', () => {
    expect(RuntimeMessage.GrokProxyRequest).toBe('GROK_PROXY_REQUEST')
    expect(GrokProxyControlAction.ListConversations).toBe('grok_web_list_conversations')
  })
})
