import { describe, expect, it } from 'vitest'
import { classifyErrorRecovery } from '../src/components/ErrorRecoveryCard/index.jsx'

describe('ErrorRecoveryCard classifyErrorRecovery web-auth routing', () => {
  it('routes Grok login errors to https://grok.com instead of ChatGPT', () => {
    expect(classifyErrorRecovery('Please login at https://grok.com first')).toMatchObject({
      kind: 'web-auth',
      canAutoRetry: true,
      loginUrl: 'https://grok.com',
      loginLabel: 'Open Grok login',
    })

    expect(classifyErrorRecovery('Grok Web request failed (401): unauthorized')).toMatchObject({
      kind: 'web-auth',
      loginUrl: 'https://grok.com',
      loginLabel: 'Open Grok login',
    })

    expect(classifyErrorRecovery('Cloudflare challenge on https://grok.com')).toMatchObject({
      kind: 'web-auth',
      loginUrl: 'https://grok.com',
      loginLabel: 'Open Grok login',
    })
  })

  it('routes Gemini login and page-check errors to https://gemini.google.com', () => {
    expect(classifyErrorRecovery('Please login to Gemini first')).toMatchObject({
      kind: 'web-auth',
      canAutoRetry: false,
      loginUrl: 'https://gemini.google.com',
      loginLabel: 'Open Gemini',
      settingsTab: 'geminiweb',
    })

    expect(classifyErrorRecovery('Gemini Web page-check required')).toMatchObject({
      kind: 'web-auth',
      canAutoRetry: false,
      loginUrl: 'https://gemini.google.com',
      settingsTab: 'geminiweb',
    })
  })

  it('keeps ChatGPT login and Cloudflare fallback routing to https://chatgpt.com', () => {
    for (const msg of [
      'CHATGPT_WEB_TOKEN_EXPIRED: please login',
      'Please login at https://chatgpt.com first',
      'Not logged in',
      'CLOUDFLARE',
    ]) {
      expect(classifyErrorRecovery(msg), msg).toMatchObject({
        kind: 'web-auth',
        canAutoRetry: true,
        loginUrl: 'https://chatgpt.com',
        loginLabel: 'Open ChatGPT login',
      })
    }
  })

  it('preserves write-hold non-retryable classification above web-auth', () => {
    expect(
      classifyErrorRecovery('BINDING_CHANGED: Please login at https://grok.com first'),
    ).toMatchObject({
      kind: 'write-hold',
      canAutoRetry: false,
    })
  })
})
