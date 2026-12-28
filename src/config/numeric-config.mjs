// Table-driven numeric config clamping backed directly by src/config/limits.mjs.
// Pure and browser-free so every read path, UI input, and import shares one bound table.

import { parseIntWithClamp } from '../utils/parse-int-with-clamp.mjs'
import { parseFloatWithClamp } from '../utils/parse-float-with-clamp.mjs'
import {
  MAX_ANSWER_SCROLL_MARGIN,
  MAX_API_SERVER_PORT,
  MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MAX_CHATGPT_WEB_HISTORY_SYNC_RPM,
  MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT,
  MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MAX_GEMINI_WEB_HISTORY_SYNC_RPM,
  MAX_NATIVE_PASTE_SCAN_LIMIT,
  MAX_PAGE_CONTEXT_MAX_CHARS,
  MAX_RESPONSE_TOKEN_LENGTH_LIMIT,
  MIN_ANSWER_SCROLL_MARGIN,
  MIN_API_SERVER_PORT,
  MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MIN_CHATGPT_WEB_HISTORY_SYNC_RPM,
  MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  MIN_GEMINI_WEB_HISTORY_SYNC_RPM,
  MIN_NATIVE_PASTE_SCAN_LIMIT,
  MIN_PAGE_CONTEXT_MAX_CHARS,
} from './limits.mjs'

/**
 * @typedef {'int'|'float'} NumericKind
 */

/**
 * @typedef {object} NumericFieldSpec
 * @property {string} key         The config field name.
 * @property {NumericKind} kind   'int' or 'float' — picks the clamp helper.
 * @property {number} min         Inclusive lower bound.
 * @property {number} max         Inclusive upper bound.
 */

export const NUMERIC_FIELDS = /** @type {NumericFieldSpec[]} */ ([
  { key: 'maxResponseTokenLength', kind: 'int', min: 100, max: MAX_RESPONSE_TOKEN_LENGTH_LIMIT },
  {
    key: 'maxConversationContextLength',
    kind: 'int',
    min: 0,
    max: MAX_CONVERSATION_CONTEXT_LENGTH_LIMIT,
  },
  { key: 'temperature', kind: 'float', min: 0, max: 2 },
  {
    key: 'apiServerRequestTimeoutSeconds',
    kind: 'int',
    min: MIN_API_SERVER_REQUEST_TIMEOUT_SECONDS,
    max: MAX_API_SERVER_REQUEST_TIMEOUT_SECONDS,
  },
  {
    key: 'apiServerThinkingTimeoutSeconds',
    kind: 'int',
    min: MIN_API_SERVER_THINKING_TIMEOUT_SECONDS,
    max: MAX_API_SERVER_THINKING_TIMEOUT_SECONDS,
  },
  { key: 'apiServerPort', kind: 'int', min: MIN_API_SERVER_PORT, max: MAX_API_SERVER_PORT },
  {
    key: 'chatgptWebConversationPollTimeoutSeconds',
    kind: 'int',
    min: MIN_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
    max: MAX_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
  },
  {
    key: 'chatgptWebConversationPollIntervalSeconds',
    kind: 'int',
    min: MIN_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
    max: MAX_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  },
  {
    key: 'chatgptWebHistorySyncRpm',
    kind: 'int',
    min: MIN_CHATGPT_WEB_HISTORY_SYNC_RPM,
    max: MAX_CHATGPT_WEB_HISTORY_SYNC_RPM,
  },
  {
    key: 'chatgptWebHistorySyncIntervalHours',
    kind: 'int',
    min: MIN_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    max: MAX_CHATGPT_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  },
  {
    key: 'chatgptWebHistoryHydrateLimit',
    kind: 'int',
    min: MIN_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
    max: MAX_CHATGPT_WEB_HISTORY_HYDRATE_LIMIT,
  },
  {
    key: 'chatgptWebHistoryHydrateOffset',
    kind: 'int',
    min: MIN_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
    max: MAX_CHATGPT_WEB_HISTORY_HYDRATE_OFFSET,
  },
  {
    key: 'chatgptWebHistoryHydrateRetryCount',
    kind: 'int',
    min: MIN_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    max: MAX_CHATGPT_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  },
  {
    key: 'geminiWebHistorySyncRpm',
    kind: 'int',
    min: MIN_GEMINI_WEB_HISTORY_SYNC_RPM,
    max: MAX_GEMINI_WEB_HISTORY_SYNC_RPM,
  },
  {
    key: 'geminiWebHistorySyncIntervalHours',
    kind: 'int',
    min: MIN_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
    max: MAX_GEMINI_WEB_HISTORY_SYNC_INTERVAL_HOURS,
  },
  {
    key: 'geminiWebHistoryHydrateLimit',
    kind: 'int',
    min: MIN_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
    max: MAX_GEMINI_WEB_HISTORY_HYDRATE_LIMIT,
  },
  {
    key: 'geminiWebHistoryHydrateRetryCount',
    kind: 'int',
    min: MIN_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
    max: MAX_GEMINI_WEB_HISTORY_HYDRATE_RETRY_COUNT,
  },
  {
    key: 'answerScrollMargin',
    kind: 'int',
    min: MIN_ANSWER_SCROLL_MARGIN,
    max: MAX_ANSWER_SCROLL_MARGIN,
  },
  {
    key: 'pageContextMaxChars',
    kind: 'int',
    min: MIN_PAGE_CONTEXT_MAX_CHARS,
    max: MAX_PAGE_CONTEXT_MAX_CHARS,
  },
  {
    key: 'chatgptNativePasteScanLimit',
    kind: 'int',
    min: MIN_NATIVE_PASTE_SCAN_LIMIT,
    max: MAX_NATIVE_PASTE_SCAN_LIMIT,
  },
])

/**
 * Clamp a single field using its spec and the default fallback.
 *
 * @param {unknown} current
 * @param {number} fallback
 * @param {NumericFieldSpec} spec
 * @returns {number}
 */
export function clampNumericField(current, fallback, spec) {
  const args = [current, fallback, spec.min, spec.max]
  return spec.kind === 'float' ? parseFloatWithClamp(...args) : parseIntWithClamp(...args)
}

/**
 * Walk the NUMERIC_FIELDS table and clamp each field on `config` against its
 * default. Returns the clamped values and whether anything changed.
 *
 * @param {object} config
 * @param {object} defaultConfig
 * @returns {{ clampedValues: Record<string, number>, needsFix: boolean }}
 */
export function clampNumericConfig(config, defaultConfig) {
  /** @type {Record<string, number>} */
  const clampedValues = {}
  let needsFix = false
  for (const spec of NUMERIC_FIELDS) {
    if (!Object.hasOwn(defaultConfig, spec.key) && !Object.hasOwn(config, spec.key)) continue
    const fallback = defaultConfig[spec.key]
    if (fallback === undefined) continue
    const clamped = clampNumericField(config[spec.key], fallback, spec)
    clampedValues[spec.key] = clamped
    if (clamped !== config[spec.key]) needsFix = true
  }
  return { clampedValues, needsFix }
}
