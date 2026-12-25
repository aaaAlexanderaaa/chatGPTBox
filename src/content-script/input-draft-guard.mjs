// Opt-in all-site long-input draft loss protection (default OFF).
// Stores non-sensitive drafts (>= 30 chars) in Browser.storage.local only (never
// host page localStorage), bounded to 30 entries / 7-day TTL. Strictly excludes
// passwords, payment fields, chatgpt.com, redactionEnabledSites, and obvious secrets.

import Browser from 'webextension-polyfill'
import { EDITABLE_SELECTOR } from '../browser-assistant/input-context.mjs'
import { readEditableText } from '../utils/editable-text.mjs'
import { normalizeDomainHost } from '../config/domain-utils.mjs'
import { RuntimeMessage } from '../protocol/messages.mjs'
import {
  INPUT_DRAFTS_STORAGE_KEY,
  INPUT_DRAFT_MAX_CHARS,
  INPUT_DRAFT_MAX_ENTRIES,
  INPUT_DRAFT_MIN_CHARS,
  INPUT_DRAFT_TTL_MS,
  OBVIOUS_SECRET_RE,
  pruneDraftStore,
} from '../services/input-draft-store.mjs'
import {
  computeViewportSafePosition,
  createShadowOverlay,
  isSiteMuted,
  resolveEffectiveTheme,
} from './shadow-host.mjs'

export {
  INPUT_DRAFTS_STORAGE_KEY,
  INPUT_DRAFT_MIN_CHARS,
  INPUT_DRAFT_MAX_CHARS,
  INPUT_DRAFT_MAX_ENTRIES,
  INPUT_DRAFT_TTL_MS,
  pruneDraftStore,
}

const SENSITIVE_AUTOCOMPLETE_RE = /\b(?:cc-|current-password|new-password|one-time-code|credit-card)\b/i
const SENSITIVE_NAME_RE = /\b(?:password|passwd|pwd|otp|cvv|cvc|card|secret|token)\b/i

const PILL_CSS = `.cb-draft-pill{display:inline-flex;align-items:center;gap:8px;padding:5px 10px;border-radius:999px;background:var(--cb-bg);color:var(--cb-fg);border:1px solid var(--cb-border);box-shadow:var(--cb-shadow-sm);font-size:12px;line-height:1.3;white-space:nowrap}.cb-draft-btn{appearance:none;border:1px solid var(--cb-border);background:var(--cb-bg-subtle);color:var(--cb-fg);border-radius:999px;padding:2px 9px;font:inherit;font-size:12px;cursor:pointer}.cb-draft-btn:hover{background:var(--cb-border)}.cb-draft-btn.is-primary{background:var(--cb-primary);border-color:var(--cb-primary);color:var(--cb-primary-fg)}`

export function isEligibleDraftElement(el) {
  if (!el || el.nodeType !== 1) return false
  if (el.closest?.('[data-chatgptbox-shadow-host], [data-chatgptbox-assistant], [class*="chatgptbox-"]')) {
    return false
  }
  const tag = el.tagName?.toUpperCase()
  const isField = tag === 'TEXTAREA' || tag === 'INPUT'
  const isRich = !isField && Boolean(el.matches?.(EDITABLE_SELECTOR))
  if (!isField && !isRich) return false
  if (isField) {
    if (el.disabled || el.readOnly) return false
    if (tag === 'INPUT') {
      const type = String(el.type || 'text').toLowerCase()
      if (!['text', 'email', 'url', ''].includes(type)) return false
    }
  }
  const ac = el.getAttribute?.('autocomplete') || ''
  if (SENSITIVE_AUTOCOMPLETE_RE.test(ac)) return false
  const identity = `${el.name || ''} ${el.id || ''} ${el.getAttribute?.('aria-label') || ''}`
  if (SENSITIVE_NAME_RE.test(identity)) return false
  return true
}

export function computeInputDraftKey(el, href = '') {
  let originPath = ''
  try {
    const u = new URL(href)
    originPath = u.protocol === 'file:' ? `file://${u.pathname}` : `${u.origin}${u.pathname}`
  } catch {
    originPath = String(href || '').split(/[?#]/)[0]
  }
  const tag = (el.tagName || 'input').toLowerCase()
  const stableId =
    el.id ||
    el.name ||
    el.getAttribute?.('data-testid') ||
    el.getAttribute?.('aria-label') ||
    el.getAttribute?.('placeholder') ||
    ''
  if (stableId) return `${originPath}::${tag}::${stableId.slice(0, 64)}`
  const doc = el.ownerDocument
  const sameTag = doc ? [...doc.querySelectorAll(tag)] : []
  const index = Math.max(0, sameTag.indexOf(el))
  return `${originPath}::${tag}::#${index}`
}

export function restoreDraftIntoElement(el, text) {
  if (!el || !el.isConnected || typeof text !== 'string') return false
  const doc = el.ownerDocument
  const win = doc?.defaultView
  const tag = el.tagName?.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'INPUT') {
    const proto =
      tag === 'TEXTAREA' ? win?.HTMLTextAreaElement?.prototype : win?.HTMLInputElement?.prototype
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null
    if (setter) setter.call(el, text)
    else el.value = text
    el.dispatchEvent(new (win?.Event || Event)('input', { bubbles: true }))
    el.dispatchEvent(new (win?.Event || Event)('change', { bubbles: true }))
    return true
  }
  el.focus?.({ preventScroll: true })
  if (typeof doc?.execCommand === 'function') {
    try {
      if (doc.execCommand('insertText', false, text)) return true
    } catch {
      // fallback below
    }
  }
  el.textContent = text
  el.dispatchEvent(new (win?.Event || Event)('input', { bubbles: true }))
  return true
}

export function installInputDraftGuard({
  doc = document,
  win = window,
  browser = Browser,
  readConfig,
  debounceMs = 1200,
} = {}) {
  const timers = new Map()
  let writeQueue = Promise.resolve()
  let activePill = null
  let activePillTarget = null
  let disposed = false

  const closePill = () => {
    activePillTarget = null
    if (activePill) {
      activePill.destroy({ restoreFocus: false })
      activePill = null
    }
  }

  const enqueueStoreOp = (fn) => {
    const task = writeQueue.catch(() => {}).then(fn)
    writeQueue = task.then(
      () => {},
      () => {},
    )
    return task
  }

  const readStore = async () => {
    const raw = await browser.storage.local
      .get({ [INPUT_DRAFTS_STORAGE_KEY]: {} })
      .catch(() => ({ [INPUT_DRAFTS_STORAGE_KEY]: {} }))
    return pruneDraftStore(raw?.[INPUT_DRAFTS_STORAGE_KEY] || {})
  }

  const isProtectedRedactionSite = (cfg, host) => {
    if (!host) return false
    if (host === 'chatgpt.com') return true
    return Array.isArray(cfg?.redactionEnabledSites) && cfg.redactionEnabledSites.includes(host)
  }

  const isEnabled = async () => {
    const cfg = (await readConfig?.().catch(() => null)) || {}
    if (cfg.inputDraftGuardEnabled !== true) return { enabled: false, cfg }
    const host = normalizeDomainHost(win.location?.hostname || '')
    if (host && (isSiteMuted(cfg, host) || isProtectedRedactionSite(cfg, host))) {
      return { enabled: false, cfg }
    }
    return { enabled: true, cfg }
  }

  const writeFallback = async (mutate) => {
    const store = await readStore()
    if (mutate(store)) {
      await browser.storage.local
        .set({ [INPUT_DRAFTS_STORAGE_KEY]: pruneDraftStore(store) })
        .catch(() => {})
    }
  }

  const saveDraftFor = (el) =>
    enqueueStoreOp(async () => {
      if (disposed || !el?.isConnected || !isEligibleDraftElement(el)) return
      const { enabled } = await isEnabled()
      if (!enabled) return
      const text = readEditableText(el)
      const key = computeInputDraftKey(el, win.location?.href || '')
      const drop = text.trim().length < INPUT_DRAFT_MIN_CHARS || OBVIOUS_SECRET_RE.test(text)
      if (typeof browser.runtime?.sendMessage === 'function') {
        await browser.runtime
          .sendMessage(
            drop
              ? { type: RuntimeMessage.InputDraftClear, data: { key } }
              : {
                  type: RuntimeMessage.InputDraftSave,
                  data: {
                    key,
                    text: text.slice(0, INPUT_DRAFT_MAX_CHARS),
                    url: win.location?.href || '',
                  },
                },
          )
          .catch(() => {})
        return
      }
      await writeFallback((store) => {
        if (drop) return key in store ? delete store[key] : false
        store[key] = {
          text: text.slice(0, INPUT_DRAFT_MAX_CHARS),
          updatedAt: Date.now(),
          url: win.location?.href || '',
        }
        return true
      })
    })

  const clearDraftFor = (el) =>
    enqueueStoreOp(async () => {
      if (!el) return
      const key = computeInputDraftKey(el, win.location?.href || '')
      if (typeof browser.runtime?.sendMessage === 'function') {
        await browser.runtime
          .sendMessage({ type: RuntimeMessage.InputDraftClear, data: { key } })
          .catch(() => {})
        return
      }
      await writeFallback((store) => (key in store ? delete store[key] : false))
    })

  const onInput = (event) => {
    const target = event.target?.closest?.(`textarea, input, ${EDITABLE_SELECTOR}`)
    if (!isEligibleDraftElement(target)) return
    closePill()
    const existing = timers.get(target)
    if (existing) win.clearTimeout(existing)
    const id = win.setTimeout(() => {
      timers.delete(target)
      void saveDraftFor(target)
    }, debounceMs)
    timers.set(target, id)
  }

  const onFocusIn = async (event) => {
    const target = event.target?.closest?.(`textarea, input, ${EDITABLE_SELECTOR}`)
    if (!isEligibleDraftElement(target)) return
    if (readEditableText(target).trim().length > 0) return
    const { enabled, cfg } = await isEnabled()
    if (!enabled || disposed) return
    const key = computeInputDraftKey(target, win.location?.href || '')
    const store = await readStore()
    const saved = store[key]
    if (!saved || typeof saved.text !== 'string' || !saved.text.trim()) return
    if (!target.isConnected || readEditableText(target).trim().length > 0) return

    closePill()
    const lang = cfg.preferredLanguage || cfg.userLanguage || win.navigator?.language || 'zh'
    const zh = String(lang).toLowerCase().startsWith('zh')
    const overlay = createShadowOverlay({
      doc,
      attr: 'data-chatgptbox-draft-pill',
      theme: resolveEffectiveTheme(cfg, doc),
      css: PILL_CSS,
      onEscape: closePill,
    })
    const pill = doc.createElement('div')
    pill.className = 'cb-draft-pill'
    const label = doc.createElement('span')
    label.textContent = zh
      ? `发现未发送草稿 (${saved.text.length} 字)`
      : `Unsent draft found (${saved.text.length} chars)`
    const restoreBtn = doc.createElement('button')
    restoreBtn.type = 'button'
    restoreBtn.className = 'cb-draft-btn is-primary'
    restoreBtn.textContent = zh ? '恢复' : 'Restore'
    const dismissBtn = doc.createElement('button')
    dismissBtn.type = 'button'
    dismissBtn.className = 'cb-draft-btn'
    dismissBtn.textContent = zh ? '丢弃' : 'Dismiss'

    const preventBlur = (e) => {
      e.preventDefault()
      e.stopPropagation()
    }
    restoreBtn.addEventListener('mousedown', preventBlur)
    dismissBtn.addEventListener('mousedown', preventBlur)
    restoreBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      restoreDraftIntoElement(target, saved.text)
      closePill()
    })
    dismissBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      void clearDraftFor(target)
      closePill()
    })
    pill.append(label, restoreBtn, dismissBtn)
    overlay.mount.appendChild(pill)

    const rect = target.getBoundingClientRect?.() || { left: 20, top: 60, right: 260, bottom: 100, width: 240, height: 40 }
    const pos = computeViewportSafePosition(rect, { width: 260, height: 34 }, win, {
      preferAbove: true,
      gap: 6,
      margin: 8,
    })
    overlay.setPosition(pos.left, pos.top)
    activePill = overlay
    activePillTarget = target
  }

  const onMouseDown = (event) => {
    if (!activePill) return
    if (activePill.containsTarget(event.target)) return
    if (activePillTarget && (event.target === activePillTarget || activePillTarget.contains?.(event.target))) return
    closePill()
  }

  const onFocusOut = (event) => {
    if (!activePill) return
    const next = event.relatedTarget
    if (next && (activePill.containsTarget(next) || next === activePillTarget)) return
    closePill()
  }

  const onKeyDown = (event) => {
    if (activePill && event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
      closePill()
    }
  }

  const onScroll = () => {
    if (activePill) closePill()
  }

  const onSubmit = (event) => {
    const form = event.target
    if (!form?.querySelectorAll) return
    const fields = form.querySelectorAll(`textarea, input, ${EDITABLE_SELECTOR}`)
    fields.forEach((field) => {
      const t = timers.get(field)
      if (t) {
        win.clearTimeout(t)
        timers.delete(field)
      }
      void clearDraftFor(field)
    })
    closePill()
  }

  let attached = false
  let syncSeq = 0

  const attachListeners = () => {
    if (attached || disposed) return
    attached = true
    doc.addEventListener('input', onInput, true)
    doc.addEventListener('focusin', onFocusIn, true)
    doc.addEventListener('focusout', onFocusOut, true)
    doc.addEventListener('mousedown', onMouseDown, true)
    doc.addEventListener('keydown', onKeyDown, true)
    doc.addEventListener('submit', onSubmit, true)
    win.addEventListener('scroll', onScroll, true)
  }

  const detachListeners = () => {
    if (!attached) return
    attached = false
    closePill()
    for (const id of timers.values()) win.clearTimeout(id)
    timers.clear()
    doc.removeEventListener('input', onInput, true)
    doc.removeEventListener('focusin', onFocusIn, true)
    doc.removeEventListener('focusout', onFocusOut, true)
    doc.removeEventListener('mousedown', onMouseDown, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    doc.removeEventListener('submit', onSubmit, true)
    win.removeEventListener('scroll', onScroll, true)
  }

  const syncEnabled = async () => {
    const seq = ++syncSeq
    const { enabled } = await isEnabled()
    if (disposed || seq !== syncSeq) return false
    if (enabled) attachListeners()
    else detachListeners()
    return attached
  }

  const DRAFT_GUARD_WATCH_KEYS = [
    'inputDraftGuardEnabled',
    'mutedSites',
    'redactionEnabledSites',
    'sitePreferences',
  ]
  const storageChanged = browser.storage?.onChanged || browser.storage?.local?.onChanged
  const onStorageChanged = (changes, area) => {
    if (disposed) return
    if (area && area !== 'local') return
    if (!changes || DRAFT_GUARD_WATCH_KEYS.some((key) => key in changes)) {
      void syncEnabled()
    }
  }
  storageChanged?.addListener?.(onStorageChanged)

  const ready = syncEnabled()

  return {
    ready,
    syncEnabled,
    isAttached: () => attached,
    saveDraftFor,
    clearDraftFor,
    closePill,
    dispose() {
      disposed = true
      syncSeq += 1
      storageChanged?.removeListener?.(onStorageChanged)
      detachListeners()
    },
  }
}
