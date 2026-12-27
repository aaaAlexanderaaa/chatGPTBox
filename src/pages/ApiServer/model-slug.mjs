import {
  CHATGPT_WEB_DEFAULT_MODEL_KEY,
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
} from '../../config/limits.mjs'
import { formatEngineSelection, L2_CHATGPT_WEB } from '../../config/engine-selection.mjs'
import { GEMINI_WEB_SELECTION, isGeminiWebModel } from '../../config/gemini-web.mjs'

export function isGeminiEngineKey(key) {
  return typeof key === 'string' && key.startsWith('geminiweb/')
}

export function slugToModelKey(slug) {
  const normalized = (slug || '').trim()
  if (isGeminiWebModel(normalized))
    return normalized.startsWith('geminiweb/') ? normalized : `geminiweb/${normalized}`
  if (normalized.startsWith(`${L2_CHATGPT_WEB}/`)) {
    return normalized
  }
  if (normalized) return formatEngineSelection(L2_CHATGPT_WEB, normalized)
  return CHATGPT_WEB_DEFAULT_MODEL_KEY
}

export { CHATGPT_WEB_DEFAULT_MODEL_SLUG, GEMINI_WEB_SELECTION }
