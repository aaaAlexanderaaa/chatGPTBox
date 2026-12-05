import { describe, expect, it } from 'vitest'
import {
  CHATGPT_WEB_MODEL_LABELS,
  LEGACY_CHATGPT_WEB_KEY_TO_SLUG,
} from '../src/config/chatgpt-web-models.mjs'
import {
  CHATGPT_WEB_REALTIME_PREFIX,
  CHATGPT_WEB_VOICE_MODE_WINGMAN,
  CHATGPT_WEB_WINGMAN_DISPLAY_FALLBACK,
  chatgptWebRealtimePath,
  chatgptWebVoiceTelemetryName,
} from '../src/services/clients/chatgpt-web/voice.mjs'

describe('chatgpt-web voice fragments', () => {
  it('does not invent a gpt-live-1 conversation slug', () => {
    expect(LEGACY_CHATGPT_WEB_KEY_TO_SLUG.chatgptWebLive1).toBeUndefined()
    expect(CHATGPT_WEB_MODEL_LABELS.has('gpt-live-1')).toBe(false)
    expect(Object.values(LEGACY_CHATGPT_WEB_KEY_TO_SLUG).includes('gpt-live-1')).toBe(false)
  })

  it('matches the concatenated realtime paths in the current bundles', () => {
    expect(CHATGPT_WEB_WINGMAN_DISPLAY_FALLBACK).toBe('GPT Live 1')
    expect(chatgptWebVoiceTelemetryName(CHATGPT_WEB_VOICE_MODE_WINGMAN)).toBe('bidi')
    expect(chatgptWebRealtimePath(CHATGPT_WEB_VOICE_MODE_WINGMAN, 'wm')).toBe(
      `${CHATGPT_WEB_REALTIME_PREFIX}/wm`,
    )
    expect(chatgptWebRealtimePath('advanced', 'vp')).toBe(`${CHATGPT_WEB_REALTIME_PREFIX}/vp`)
    expect(chatgptWebRealtimePath('standard', 'vp')).toBe(`${CHATGPT_WEB_REALTIME_PREFIX}/vps`)
  })
})
