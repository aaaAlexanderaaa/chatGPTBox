import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  CHATGPT_WEB_CHAT_SLUGS,
  CHATGPT_WEB_MODEL_LABELS,
  CHATGPT_WEB_WORK_SLUGS,
  LEGACY_CHATGPT_WEB_KEY_TO_SLUG,
} from '../src/config/chatgpt-web-models.mjs'
import { CHATGPT_WEB_DEFAULT_MODEL_SLUG } from '../src/config/limits.mjs'
import { getSelectionString } from '../src/config/engine-selection.mjs'
import { resolveGrokChatSlug } from '../src/config/grok-web.mjs'
import { getModelValue, modelNameToValue } from '../src/utils/model-name-convert.mjs'

describe('config model module boundaries', () => {
  it('lists the configured default in the ChatGPT Web model picker', () => {
    expect(CHATGPT_WEB_CHAT_SLUGS).toContain(CHATGPT_WEB_DEFAULT_MODEL_SLUG)
  })

  it('initializes ChatGPT Web models and converters without a barrel-import cycle', () => {
    expect(CHATGPT_WEB_CHAT_SLUGS).toContain('gpt-6-pro')
    expect(CHATGPT_WEB_WORK_SLUGS).toContain('gpt-6-astra-wm')
    expect(CHATGPT_WEB_MODEL_LABELS.get('gpt-6-pro')).toBe('GPT-6 Pro')
    expect(LEGACY_CHATGPT_WEB_KEY_TO_SLUG.chatgptWeb6Pro).toBe('gpt-6-pro')
    expect(getSelectionString({ modelName: 'chatgptWeb6Pro' })).toBe('chatgptweb/gpt-6-pro')
    expect(modelNameToValue('chatgptweb/gpt-6-pro')).toBe('gpt-6-pro')
    expect(getModelValue({ modelName: 'chatgptWeb6Pro' })).toBe('gpt-6-pro')
    expect(resolveGrokChatSlug('grokweb/grok-chat-heavy')).toBe('grok-chat-heavy')
    expect(resolveGrokChatSlug('grokWebExpert')).toBe('grok-chat-expert')
    const grokSrc = readFileSync(new URL('../src/config/grok-web.mjs', import.meta.url), 'utf8')
    expect(grokSrc).not.toMatch(/model-name-convert|engine-selection/)
  })

  it('does not retain removed web-scraper provider keys', () => {
    expect(LEGACY_CHATGPT_WEB_KEY_TO_SLUG.bingFree4).toBeUndefined()
    expect(LEGACY_CHATGPT_WEB_KEY_TO_SLUG.bardWebFree).toBeUndefined()
    expect(LEGACY_CHATGPT_WEB_KEY_TO_SLUG.claude2WebFree).toBeUndefined()
    expect(
      Object.keys(LEGACY_CHATGPT_WEB_KEY_TO_SLUG).some((key) => key.startsWith('poeAiWeb')),
    ).toBe(false)
  })
})
