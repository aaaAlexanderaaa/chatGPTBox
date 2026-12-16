import { describe, expect, it } from 'vitest'
import {
  NATIVE_CHATGPT_DEFAULTS,
  nativeChatgptConfig,
  normalizeNativeModelLockEffort,
  normalizeNativeModelLockSlug,
  normalizeNativeModelLockSource,
  resolveNativeModelLockSlugFromConfig,
} from '../src/config/native-chatgpt.mjs'
import { sanitizeImportedConfig } from '../src/config/import-export.mjs'
import {
  extractModelLabelFromTrigger,
  isExistingChatgptConversationUrl,
  isNewChatgptChatUrl,
  listSelectableChatgptModels,
  matchesEffort,
  matchesModelFamilyLabel,
  matchesModelLabel,
  parseObservedEffort,
  parseReasoningEffortAttribute,
  resolveEffectiveModelLock,
} from '../src/native-chatgpt/model-lock-policy.mjs'
import { classifyUnifiedPickerLabel } from '../src/native-chatgpt/unified-model-picker.mjs'

describe('native ChatGPT model-lock config and policy', () => {
  it('defaults off and normalizes malformed values safely', () => {
    expect(NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockEnabled).toBe(false)
    expect(NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockSource).toBe('follow')
    expect(NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockSlug).toBe('')
    expect(NATIVE_CHATGPT_DEFAULTS.chatgptNativeModelLockEffort).toBe('')

    expect(
      nativeChatgptConfig({ chatgptNativeModelLockEnabled: 'yes' }).chatgptNativeModelLockEnabled,
    ).toBe(false)
    expect(normalizeNativeModelLockSource('weird')).toBe('follow')
    expect(normalizeNativeModelLockSlug(' GPT-6-Thinking ')).toBe('gpt-6-thinking')
    expect(normalizeNativeModelLockSlug('bad slug with spaces')).toBe('')
    expect(normalizeNativeModelLockEffort('XHIGH')).toBe('xhigh')
    expect(normalizeNativeModelLockEffort('turbo')).toBe('')
  })

  it('resolves follow mode from ChatGPTBox defaults and clamps Chat xhigh to max', () => {
    const resolved = resolveEffectiveModelLock({
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'follow',
      modelName: 'chatgptweb/gpt-6-thinking',
      chatgptWebThinkingEffort: 'xhigh',
    })
    expect(resolved.enabled).toBe(true)
    expect(resolved.modelSlug).toBe('gpt-6-thinking')
    expect(resolved.configuredEffort).toBe('xhigh')
    expect(resolved.effectiveEffort).toBe('max')
    expect(resolved.effortClamped).toBe(true)
    expect(resolved.supportsThinkingEffort).toBe(true)

    // When ChatGPTBox global engine is an API/other provider, follow falls back to ChatGPT default.
    expect(
      resolveNativeModelLockSlugFromConfig({
        chatgptNativeModelLockSource: 'follow',
        modelName: 'openai/gpt-5.4',
      }),
    ).toBe('gpt-6-thinking')
  })

  it('keeps xhigh on Work models and omits thinking effort on non-thinking models', () => {
    const work = resolveEffectiveModelLock({
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'custom',
      chatgptNativeModelLockSlug: 'gpt-6.2-astra-wm',
      chatgptNativeModelLockEffort: 'xhigh',
    })
    expect(work.effectiveEffort).toBe('xhigh')
    expect(work.effortClamped).toBe(false)
    expect(work.isWorkModel).toBe(true)

    const instant = resolveEffectiveModelLock({
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'custom',
      chatgptNativeModelLockSlug: 'gpt-6-2-instant',
      chatgptNativeModelLockEffort: 'max',
    })
    expect(instant.supportsThinkingEffort).toBe(false)
    expect(instant.effectiveEffort).toBeNull()
  })

  it('strictly distinguishes GPT-6 Thinking from GPT-6.2 and other lanes', () => {
    expect(matchesModelLabel('ChatGPT 6 Thinking', 'gpt-6-thinking')).toBe('exact')
    expect(matchesModelLabel('GPT-6 Thinking', 'gpt-6-thinking')).toBe('exact')
    expect(matchesModelLabel('ChatGPT 6.2', 'gpt-6-thinking')).toBe('none')
    expect(matchesModelLabel('GPT-6.2 Thinking', 'gpt-6-thinking')).toBe('none')
    expect(matchesModelLabel('GPT-6 Instant', 'gpt-6-thinking')).toBe('none')
    expect(matchesModelLabel('GPT-6 Pro', 'gpt-6-thinking')).toBe('none')
    expect(matchesModelLabel('GPT-6 Thinking Mini', 'gpt-6-thinking')).toBe('none')
    expect(matchesModelLabel('ChatGPT 6', 'gpt-6-thinking')).toBe('ambiguous')
    expect(matchesModelLabel('ChatGPT 6.2', 'gpt-6-2')).toBe('exact')
    expect(matchesModelLabel('GPT-6.2 Thinking', 'gpt-6-2-thinking')).toBe('exact')

    expect(
      extractModelLabelFromTrigger('Model selector, current model is ChatGPT 6.2', '6.2'),
    ).toBe('ChatGPT 6.2')
    expect(extractModelLabelFromTrigger('模型选择器，当前模型是 GPT-6 Thinking', '')).toBe(
      'GPT-6 Thinking',
    )
  })

  it('parses EN and ZH thinking efforts accurately and flags generic Thinking as ambiguous', () => {
    expect(parseObservedEffort('Medium')).toEqual({ effort: 'standard', ambiguous: false })
    expect(parseObservedEffort('Standard')).toEqual({ effort: 'standard', ambiguous: false })
    expect(parseObservedEffort('标准')).toEqual({ effort: 'standard', ambiguous: false })
    expect(parseObservedEffort('Light')).toEqual({ effort: 'min', ambiguous: false })
    expect(parseObservedEffort('轻度')).toEqual({ effort: 'min', ambiguous: false })
    expect(parseObservedEffort('Extended')).toEqual({ effort: 'extended', ambiguous: false })
    expect(parseObservedEffort('High')).toEqual({ effort: 'extended', ambiguous: false })
    expect(parseObservedEffort('深度')).toEqual({ effort: 'extended', ambiguous: false })
    expect(parseObservedEffort('Extra High')).toEqual({ effort: 'xhigh', ambiguous: false })
    expect(parseObservedEffort('Heavy thinking')).toEqual({ effort: 'max', ambiguous: false })
    expect(parseObservedEffort('深度思考')).toEqual({ effort: 'max', ambiguous: false })
    expect(parseObservedEffort('深入')).toEqual({ effort: 'max', ambiguous: false })
    expect(parseObservedEffort('Thinking')).toEqual({ effort: 'standard', ambiguous: true })
    expect(parseObservedEffort('思考中')).toEqual({ effort: 'standard', ambiguous: true })

    expect(matchesEffort('xhigh', 'max', 'gpt-6-thinking')).toBe(true)
    expect(matchesEffort('max', 'xhigh', 'gpt-6-thinking')).toBe(true)
    expect(matchesEffort('standard', 'max', 'gpt-6-thinking')).toBe(false)
    expect(matchesEffort('xhigh', 'max', 'gpt-6.2-astra-wm')).toBe(false)
  })

  it('guards URL scope against existing conversations and proxy pages', () => {
    expect(isNewChatgptChatUrl('https://chatgpt.com/')).toBe(true)
    expect(isNewChatgptChatUrl('https://chatgpt.com/?temporary-chat=true')).toBe(true)
    expect(isNewChatgptChatUrl('https://chatgpt.com/?chatgptbox_proxy=1')).toBe(false)
    expect(isNewChatgptChatUrl('https://chatgpt.com/c/abc')).toBe(false)
    expect(isExistingChatgptConversationUrl('https://chatgpt.com/c/abc')).toBe(true)
  })

  it('lists account models ahead of fallback models and sanitizes imported config', () => {
    const list = listSelectableChatgptModels({
      chatgptWebAccountModels: ['gpt-6-2', 'gpt-6-thinking', 'gpt-6.2-astra-wm'],
    })
    expect(list.map((item) => item.slug)).toEqual(['gpt-6-2', 'gpt-6-thinking', 'gpt-6.2-astra-wm'])

    const sanitized = sanitizeImportedConfig({
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'invalid',
      chatgptNativeModelLockSlug: 'GPT-6-Thinking',
      chatgptNativeModelLockEffort: 'bad-effort',
    })
    expect('chatgptNativeModelLockEnabled' in sanitized).toBe(false)
    expect(sanitized.chatgptNativeModelLockSource).toBe('follow')
    expect(sanitized.chatgptNativeModelLockSlug).toBe('gpt-6-thinking')
    expect(sanitized.chatgptNativeModelLockEffort).toBe('')
  })

  it('matches 2026 unified picker base families and reasoning-effort attributes strictly', () => {
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-thinking')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-instant')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-pro')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-2-thinking')).toBe(false)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-mini')).toBe(false)
    expect(matchesModelFamilyLabel('GPT-6', 'gpt-6-astra-wm')).toBe(false)
    expect(matchesModelFamilyLabel('GPT-6.2', 'gpt-6-2-thinking')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6.2', 'gpt-6-thinking')).toBe(false)
    expect(matchesModelFamilyLabel('Latest', 'auto')).toBe(true)
    expect(matchesModelLabel('Latest', 'auto')).toBe('exact')
    expect(matchesModelLabel('Latest', 'gpt-6-thinking')).toBe('none')

    expect(parseReasoningEffortAttribute('none')).toEqual({ effort: null, isInstant: true })
    expect(parseReasoningEffortAttribute('medium')).toEqual({
      effort: 'standard',
      isInstant: false,
    })
    expect(parseReasoningEffortAttribute('high')).toEqual({ effort: 'extended', isInstant: false })
    expect(parseReasoningEffortAttribute('max')).toEqual({ effort: 'max', isInstant: false })
  })

  it('supports merged 2026 named models (GPT-6.3 Astra Light, Sol, Terra, Luna) and fallback catalog', () => {
    const astraLight = resolveEffectiveModelLock({
      chatgptNativeModelLockEnabled: true,
      chatgptNativeModelLockSource: 'custom',
      chatgptNativeModelLockSlug: 'gpt-6.3-astra-wm',
      chatgptNativeModelLockEffort: 'min',
    })
    expect(astraLight.modelSlug).toBe('gpt-6.3-astra-wm')
    expect(astraLight.isWorkModel).toBe(true)
    expect(astraLight.supportsThinkingEffort).toBe(true)
    expect(astraLight.effectiveEffort).toBe('min')
    expect(astraLight.effortClamped).toBe(false)

    const fallbackList = listSelectableChatgptModels({})
    expect(fallbackList.map((item) => item.slug)).toContain('gpt-6.3-astra-wm')

    expect(matchesModelLabel('GPT-6.3 Astra', 'gpt-6.3-astra-wm')).toBe('exact')
    expect(matchesModelLabel('6.3 Astra', 'gpt-6.3-astra-wm')).toBe('exact')
    expect(matchesModelLabel('GPT-6.3 Thinking', 'gpt-6.3-astra-wm')).toBe('none')
    expect(matchesModelLabel('GPT-6.2 Astra', 'gpt-6.3-astra-wm')).toBe('none')
    expect(matchesModelLabel('GPT-6.2 Sol', 'gpt-6.2-sol-wm')).toBe('exact')
    expect(matchesModelLabel('GPT-6.2 Sol', 'gpt-6.2-astra-wm')).toBe('none')
    expect(matchesModelLabel('Default', 'auto')).toBe('exact')

    expect(matchesModelFamilyLabel('GPT-6.3 Astra', 'gpt-6.3-astra-wm')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6.2 Sol', 'gpt-6.2-sol-wm')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6.1 Terra', 'gpt-6.1-terra-wm')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6 Luna', 'gpt-6-luna-wm')).toBe(true)
    expect(matchesModelFamilyLabel('GPT-6.2 Sol', 'gpt-6.2-astra-wm')).toBe(false)
    expect(matchesModelFamilyLabel('Default', 'auto')).toBe(true)

    expect(
      classifyUnifiedPickerLabel({ displayText: '6.3 Astra Light', attrEffort: 'low' }),
    ).toEqual({
      modelLabel: 'GPT-6.3 Astra',
      effortLabel: 'Light',
      observedEffort: 'min',
      effortAmbiguous: false,
      lane: 'thinking',
    })
    expect(
      classifyUnifiedPickerLabel({
        displayText: '6.3 Astra Max',
        statusText: 'Max, 5 of 5.',
        preferLiveText: true,
      }),
    ).toEqual({
      modelLabel: 'GPT-6.3 Astra',
      effortLabel: 'Max',
      observedEffort: 'max',
      effortAmbiguous: false,
      lane: 'thinking',
    })
    expect(classifyUnifiedPickerLabel({ displayText: '6.3 Astra Pro' })).toEqual({
      modelLabel: 'GPT-6.3 Astra',
      effortLabel: 'Pro',
      observedEffort: 'pro',
      effortAmbiguous: false,
      lane: 'pro',
    })
    expect(classifyUnifiedPickerLabel({ displayText: '6.2 Sol Instant' })).toEqual({
      modelLabel: 'GPT-6.2 Sol Instant',
      effortLabel: '',
      observedEffort: null,
      effortAmbiguous: false,
      lane: 'instant',
    })
    expect(
      classifyUnifiedPickerLabel({
        displayText: 'Select effort',
        checkedFamilyLabel: 'Default',
        attrEffort: 'none',
      }),
    ).toMatchObject({
      modelLabel: 'Latest Instant',
      lane: 'instant',
    })
  })
})
