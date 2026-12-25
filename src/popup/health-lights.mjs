// Pure state computation for the Toolbar Popup's Ambient Health Lights Strip:
// 1. Bridge / Drafts Relay (apiServerEnabled + ApiServer.html tab presence)
// 2. Engines (Fast / Deep track labels + auth/account pause or missing API key alerts)
// 3. Privacy Guard (outboundRedactionMode + current-site paste redaction status)

import { getSelectionString, resolveEngine } from '../config/engine-selection.mjs'
import { resolveDualTrackEngine } from '../services/assistant-tasks.mjs'
import { isChatgptWebHealthStale } from '../services/clients/chatgpt-web/degradation-telemetry.mjs'

export const OUTBOUND_MODE_LABELS = Object.freeze({
  off: 'Off',
  warn: 'Warn',
  redact: 'Auto-redact',
  local_only: 'Local Ollama',
})

export function formatCompactEngineLabel(selection = '') {
  if (!selection || typeof selection !== 'string') return ''
  const slash = selection.indexOf('/')
  return slash > 0 ? selection.slice(slash + 1) : selection
}

function hasMissingL1ApiKey(selection, config) {
  if (!selection) return false
  const resolved = resolveEngine({ modelName: selection }, config)
  if (resolved.kind !== 'l1' || !resolved.provider) return false
  if (resolved.format === 'ollama') return false
  return !String(resolved.provider.apiKey || '').trim()
}

export function computePopupHealthLights({
  config = {},
  bridgeTabOpen = false,
  geminiRuntimePaused = false,
  chatgptWebHealth = null,
  isRedactionSite = false,
  host = '',
} = {}) {
  // 1. Bridge / Drafts Relay
  const bridgeEnabled = config?.apiServerEnabled === true
  let bridge
  if (!bridgeEnabled) {
    bridge = {
      id: 'bridge',
      title: 'Bridge / Drafts',
      status: 'off',
      badge: 'Off',
      detail: 'Off',
      action: 'settings',
      targetPage: 'gateway',
    }
  } else if (bridgeTabOpen) {
    bridge = {
      id: 'bridge',
      title: 'Bridge / Drafts',
      status: 'ok',
      badge: 'Bridge open',
      detail: 'Bridge open',
      action: 'open-bridge',
      targetPage: 'gateway',
    }
  } else {
    bridge = {
      id: 'bridge',
      title: 'Bridge / Drafts',
      status: 'warn',
      badge: 'Bridge tab closed',
      detail: 'Bridge tab closed',
      action: 'open-bridge',
      targetPage: 'gateway',
    }
  }

  // 2. Engines (Fast / Deep)
  const resolvedTracks = resolveDualTrackEngine({
    config,
    scope: 'selection',
    hostname: host,
  })
  const fastSelection = resolvedTracks.fastEngine || getSelectionString(config) || ''
  const deepSelection = resolvedTracks.deepEngine || getSelectionString(config) || ''
  const fastShort = formatCompactEngineLabel(fastSelection)
  const deepShort = formatCompactEngineLabel(deepSelection)
  const trackSummary =
    fastShort && deepShort
      ? fastShort === deepShort
        ? fastShort
        : `${fastShort} / ${deepShort}`
      : fastShort || deepShort || 'Unconfigured'

  const chatgptPaused =
    config?.chatgptWebEnabled !== false && config?.chatgptWebAccountPaused === true
  const geminiPaused =
    config?.geminiWebEnabled === true &&
    (config?.geminiWebAccountPaused === true || Boolean(geminiRuntimePaused))
  const activeSelections = [...new Set([fastSelection, deepSelection].filter(Boolean))]
  const missingKeySelection = activeSelections.find((sel) => hasMissingL1ApiKey(sel, config)) || ''
  const geminiSelectedNotReady =
    config?.geminiWebEnabled === true &&
    config?.geminiWebReady !== true &&
    activeSelections.some((sel) => sel.startsWith('geminiweb/'))
  const freshChatgptWebHealth =
    config?.chatgptWebEnabled !== false &&
    chatgptWebHealth &&
    !isChatgptWebHealthStale(chatgptWebHealth)
      ? chatgptWebHealth
      : null
  const chatgptPowDegraded =
    freshChatgptWebHealth?.powSeverity === 'severe' ||
    freshChatgptWebHealth?.powSeverity === 'elevated'

  let engines
  if (chatgptPaused) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'danger',
      badge: 'ChatGPT paused',
      detail: trackSummary,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'chatgptweb',
    }
  } else if (geminiPaused) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'danger',
      badge: 'Gemini paused',
      detail: trackSummary,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'geminiweb',
    }
  } else if (activeSelections.length === 0) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'danger',
      badge: 'No engine',
      detail: 'Configure engine',
      fastSelection: '',
      deepSelection: '',
      action: 'settings',
      targetPage: 'engines',
    }
  } else if (missingKeySelection) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'warn',
      badge: 'API key missing',
      detail: trackSummary,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'engines',
    }
  } else if (geminiSelectedNotReady) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'warn',
      badge: 'Check Gemini',
      detail: trackSummary,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'geminiweb',
    }
  } else if (freshChatgptWebHealth?.modelMismatch) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'warn',
      badge: 'Model downgraded',
      detail: trackSummary,
      degradationDetail: `Requested ${freshChatgptWebHealth.requestedModel || 'model'}, got ${
        freshChatgptWebHealth.actualModel || 'unknown'
      }`,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'chatgptweb',
    }
  } else if (chatgptPowDegraded) {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'warn',
      badge: 'High PoW friction',
      detail: trackSummary,
      degradationDetail: freshChatgptWebHealth.powDifficulty
        ? `Sentinel PoW difficulty ${freshChatgptWebHealth.powDifficulty} (${freshChatgptWebHealth.powSeverity})`
        : `Sentinel PoW friction (${freshChatgptWebHealth.powSeverity})`,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'chatgptweb',
    }
  } else {
    engines = {
      id: 'engines',
      title: 'Engines',
      status: 'ok',
      badge: trackSummary,
      detail: trackSummary,
      fastSelection,
      deepSelection,
      action: 'settings',
      targetPage: 'engines',
    }
  }

  // 3. Privacy Guard
  const rawMode = config?.outboundRedactionMode || 'off'
  const modeLabel = OUTBOUND_MODE_LABELS[rawMode] || OUTBOUND_MODE_LABELS.off
  const localMissing = rawMode === 'local_only' && !String(config?.localFallbackEngine || '').trim()

  let privacy
  if (localMissing) {
    privacy = {
      id: 'privacy',
      title: 'Privacy Guard',
      status: 'warn',
      badge: 'Local model unset',
      detail: modeLabel,
      action: 'settings',
      targetPage: 'privacy',
    }
  } else if (rawMode !== 'off' || isRedactionSite) {
    const label =
      rawMode !== 'off' && isRedactionSite
        ? `${modeLabel} · Paste`
        : rawMode !== 'off'
        ? modeLabel
        : 'Site paste on'
    privacy = {
      id: 'privacy',
      title: 'Privacy Guard',
      status: 'ok',
      badge: label,
      detail: label,
      action: 'settings',
      targetPage: 'privacy',
    }
  } else {
    privacy = {
      id: 'privacy',
      title: 'Privacy Guard',
      status: 'off',
      badge: modeLabel,
      detail: modeLabel,
      action: 'settings',
      targetPage: 'privacy',
    }
  }

  return [bridge, engines, privacy]
}
