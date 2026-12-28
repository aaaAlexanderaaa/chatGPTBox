import { LEGACY_CHATGPT_WEB_KEY_TO_SLUG } from '../config/chatgpt-web-models.mjs'
import { GROK_WEB_SLUGS } from '../config/grok-web.mjs'
import { getSelectionString, parseEngineSelection } from '../config/engine-selection.mjs'

const ALWAYS_CUSTOM_GROUPS = new Set([
  'ollamaApiModelKeys',
  'customApiModelKeys',
  'azureOpenAiApiModelKeys',
])

export function modelNameToDesc(modelName, t, extraCustomModelName = '') {
  if (!t) t = (x) => x
  const parsed = parseEngineSelection(modelName)
  if (parsed) return modelName
  if (modelName === 'customModel' && extraCustomModelName) {
    return `${t('Custom Model')} (${extraCustomModelName})`
  }
  return modelName || ''
}

export function modelNameToPresetPart(modelName) {
  if (isCustomModelName(modelName)) {
    return modelName.split('-')[0]
  }
  return modelName
}

export function modelNameToCustomPart(modelName) {
  if (isCustomModelName(modelName)) {
    return modelName.substring(modelName.indexOf('-') + 1)
  }
  return modelName
}

export function modelNameToValue(modelName) {
  const parsed = parseEngineSelection(modelName)
  if (parsed) return parsed.modelId
  if (LEGACY_CHATGPT_WEB_KEY_TO_SLUG[modelName]) return LEGACY_CHATGPT_WEB_KEY_TO_SLUG[modelName]
  if (GROK_WEB_SLUGS[modelName]) return GROK_WEB_SLUGS[modelName]
  return modelNameToCustomPart(modelName)
}

export function getModelValue(configOrSession) {
  return modelNameToValue(getSelectionString(configOrSession))
}

export function isCustomModelName(modelName) {
  return modelName ? modelName.includes('-') : false
}

export function apiModeToModelName(apiMode) {
  if (!apiMode || typeof apiMode !== 'object') return ''
  if (typeof apiMode.engineSelection === 'string' && apiMode.engineSelection) {
    return apiMode.engineSelection
  }
  if (ALWAYS_CUSTOM_GROUPS.has(apiMode.groupName)) {
    return `${apiMode.groupName}-${apiMode.customName}`
  }
  if (apiMode.isCustom) {
    if (apiMode.itemName === 'custom') return `${apiMode.groupName}-${apiMode.customName}`
    return `${apiMode.itemName}-${apiMode.customName}`
  }
  return apiMode.itemName || ''
}

export function isReasoningModelId(modelId) {
  if (!modelId || typeof modelId !== 'string') return false

  const normalizedModelValue = modelId.trim().toLowerCase()

  if (/^o[134](?:$|-)/.test(normalizedModelValue)) {
    return true
  }

  if (normalizedModelValue.startsWith('gpt-5') && !normalizedModelValue.startsWith('gpt-5-chat')) {
    return true
  }

  if (normalizedModelValue.startsWith('gpt-6')) {
    return true
  }

  return false
}

export function isUsingReasoningModel(configOrSession) {
  const selection = getSelectionString(configOrSession)
  if (isReasoningModelId(selection)) return true
  return isReasoningModelId(getModelValue(configOrSession))
}
