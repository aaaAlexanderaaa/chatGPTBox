// Shared Shadow DOM host, Direction A visual tokens, viewport-safe collision
// positioning, site mute check, and keyboard/IME event fence for all injected
// page overlays. Zero Preact or heavy runtime dependencies so content-script.js
// stays well under 80 KB.

import { normalizeDomainHost } from '../config/domain-utils.mjs'

const SHADOW_DARK_VARS = `--cb-bg:#181a1f;--cb-bg-subtle:#22252b;--cb-bg-frame:#111315;--cb-fg:#eef2f6;--cb-fg-muted:#9aa3b2;--cb-border:#2c313a;--cb-border-strong:#3d4452;--cb-primary:#3b9eff;--cb-primary-hover:#5cadff;--cb-primary-fg:#09131f;--cb-accent-soft:#172a40;--cb-accent-ink:#8cc4ff;--cb-success:#4cc38a;--cb-success-bg:#132a20;--cb-success-border:#23523b;--cb-warn:#ffb224;--cb-warn-bg:#2b2111;--cb-warn-border:#62471a;--cb-danger:#ff6369;--cb-danger-bg:#2d1619;--cb-danger-border:#63282e;--cb-info:#6db6ff;--cb-info-bg:#14263b;--cb-info-border:#244870;--cb-shadow:0 20px 48px rgba(0,0,0,.56),0 4px 14px rgba(0,0,0,.36);--cb-shadow-sm:0 8px 24px rgba(0,0,0,.48),0 2px 8px rgba(0,0,0,.3);color-scheme:dark`

export const SHADOW_BASE_CSS = `:host{all:initial;--cb-bg:#ffffff;--cb-bg-subtle:#f6f8fb;--cb-bg-frame:#eef3f8;--cb-fg:#1c2024;--cb-fg-muted:#5b6470;--cb-border:#d7e0ea;--cb-border-strong:#c0cddb;--cb-primary:#0071e3;--cb-primary-hover:#0062c4;--cb-primary-fg:#ffffff;--cb-accent-soft:#e6f2ff;--cb-accent-ink:#0058b0;--cb-success:#18794e;--cb-success-bg:#e9f9ee;--cb-success-border:#a6e3bb;--cb-warn:#9a4a00;--cb-warn-bg:#fff4d6;--cb-warn-border:#e5b75a;--cb-danger:#ce2c31;--cb-danger-bg:#feeaec;--cb-danger-border:#f3aeb4;--cb-info:#0058b0;--cb-info-bg:#e6f2ff;--cb-info-border:#b3d4ff;--cb-shadow:0 18px 42px rgba(15,23,42,.16),0 4px 12px rgba(15,23,42,.08);--cb-shadow-sm:0 6px 20px rgba(15,23,42,.14),0 2px 6px rgba(15,23,42,.08);--cb-font:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Hiragino Sans GB','Noto Sans CJK SC',system-ui,sans-serif;--cb-mono:ui-monospace,'SF Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-family:var(--cb-font);font-size:14px;line-height:1.5;color:var(--cb-fg);color-scheme:light;-webkit-font-smoothing:antialiased;box-sizing:border-box;display:block}:host([popover]){margin:0;padding:0;border:0;background:transparent;overflow:visible;inset:auto}:host([data-theme='dark']){${SHADOW_DARK_VARS}}@media (prefers-color-scheme:dark){:host([data-theme='auto']){${SHADOW_DARK_VARS}}}*,*::before,*::after{box-sizing:border-box}button,input,textarea,select{font-family:inherit;color:inherit}:where(button,a,input,textarea,select,[tabindex]):focus-visible{outline:2px solid var(--cb-primary);outline-offset:2px}@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}`

export function isImeComposing(event) {
  if (!event) return false
  return Boolean(event.isComposing || event.keyCode === 229 || event.which === 229)
}

export function isSiteMuted(config, hostname) {
  const host = normalizeDomainHost(hostname)
  if (!host) return false
  if (Array.isArray(config?.mutedSites) && config.mutedSites.includes(host)) return true
  if (config?.sitePreferences?.[host]?.muted === true) return true
  return false
}

export function resolveEffectiveTheme(config, doc = document) {
  const mode = config?.themeMode || 'auto'
  if (mode === 'dark' || mode === 'light') return mode
  try {
    return doc?.defaultView?.matchMedia?.('(prefers-color-scheme: dark)')?.matches
      ? 'dark'
      : 'light'
  } catch {
    return 'light'
  }
}

/**
 * Compute viewport-safe fixed coordinates near an anchor rect without clipping
 * offscreen or covering the selected text line.
 */
export function computeViewportSafePosition(
  anchorRect,
  boxSize,
  win = window,
  { preferAbove = true, gap = 10, margin = 12 } = {},
) {
  const vw = Math.max(320, win?.innerWidth || 1280)
  const vh = Math.max(240, win?.innerHeight || 800)
  const width = Math.min(Math.max(40, boxSize?.width || 240), vw - margin * 2)
  const height = Math.min(Math.max(32, boxSize?.height || 40), vh - margin * 2)

  const rect = anchorRect || {
    left: vw / 2,
    right: vw / 2,
    top: vh / 2,
    bottom: vh / 2,
    width: 0,
    height: 0,
  }
  const centerX = rect.left + (rect.width || 0) / 2
  const left = Math.round(Math.min(Math.max(margin, centerX - width / 2), vw - width - margin))

  const spaceAbove = rect.top - margin
  const spaceBelow = vh - rect.bottom - margin
  let top
  let placement = 'below'
  if (preferAbove && (spaceAbove >= height + gap || spaceAbove >= spaceBelow)) {
    top = Math.round(Math.max(margin, rect.top - height - gap))
    placement = 'above'
  } else {
    top = Math.round(Math.min(vh - height - margin, rect.bottom + gap))
    placement = 'below'
  }
  return { left, top, placement }
}

/**
 * Prevent keyboard events inside an extension overlay from bubbling up to
 * host-page hotkey listeners (YouTube Space, GitHub /, Gmail j/k, Notion, etc.).
 */
export function installKeyboardEventFence(rootEl, { onEscape } = {}) {
  const stopBubble = (event) => {
    event.stopPropagation()
  }
  const onKeyDown = (event) => {
    event.stopPropagation()
    if (event.key === 'Escape' && !isImeComposing(event) && typeof onEscape === 'function') {
      event.preventDefault()
      onEscape(event)
    }
  }
  rootEl.addEventListener('keydown', onKeyDown)
  rootEl.addEventListener('keyup', stopBubble)
  rootEl.addEventListener('keypress', stopBubble)
  return () => {
    rootEl.removeEventListener('keydown', onKeyDown)
    rootEl.removeEventListener('keyup', stopBubble)
    rootEl.removeEventListener('keypress', stopBubble)
  }
}

export function findActiveModalDialog(doc = document) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null
  try {
    const modals = doc.querySelectorAll('dialog:modal')
    if (modals.length) return modals[modals.length - 1]
    const DialogCtor = doc.defaultView && doc.defaultView.HTMLDialogElement
    if (DialogCtor && DialogCtor.prototype && typeof DialogCtor.prototype.showModal === 'function') {
      return null
    }
  } catch {
    // :modal selector unsupported (e.g. older DOM implementations)
  }
  try {
    const open = doc.querySelectorAll('dialog[open]')
    return open.length ? open[open.length - 1] : null
  } catch {
    return null
  }
}

export function createShadowOverlay({
  doc = document,
  attr = 'data-chatgptbox-overlay',
  css = '',
  theme = 'light',
  zIndex = 2147483646,
  topLayer = true,
  onEscape,
} = {}) {
  const previousFocus = doc.activeElement
  const host = doc.createElement('div')
  host.setAttribute('data-chatgptbox-shadow-host', '')
  if (attr) host.setAttribute(attr, '')
  host.dataset.theme = theme
  const s = host.style
  s.position = 'fixed'
  s.zIndex = String(zIndex)
  s.top = '0'
  s.left = '0'
  s.pointerEvents = 'none'

  let mount = host
  let shadow = null
  if (typeof host.attachShadow === 'function') {
    shadow = host.attachShadow({ mode: 'open' })
    const style = doc.createElement('style')
    style.textContent = `${SHADOW_BASE_CSS}\n${css}`
    mount = doc.createElement('div')
    mount.setAttribute('data-chatgptbox-shadow-mount', '')
    mount.dataset.theme = theme
    mount.style.pointerEvents = 'auto'
    shadow.append(style, mount)
  }

  const removeFence = installKeyboardEventFence(mount, { onEscape })
  ;(findActiveModalDialog(doc) || doc.body || doc.documentElement).append(host)

  // Promote into the browser top layer via popover="manual" when supported so
  // overlays render above host stacking contexts and modal <dialog> backdrops;
  // strip popover on failure so UA [popover]:not(:popover-open) never hides it.
  let topLayerPromoted = false
  if (topLayer && typeof host.showPopover === 'function') {
    try {
      host.setAttribute('popover', 'manual')
      s.margin = s.padding = s.border = '0'
      s.background = 'transparent'
      s.overflow = 'visible'
      s.inset = 'auto'
      s.top = s.left = '0'
      host.showPopover()
      topLayerPromoted = true
    } catch {
      host.removeAttribute('popover')
      s.margin = s.padding = s.border = s.background = s.overflow = s.inset = ''
      s.top = s.left = '0'
    }
  }

  let destroyed = false
  return {
    host,
    shadow,
    mount,
    topLayer: topLayerPromoted,
    setTheme(nextTheme) {
      host.dataset.theme = nextTheme
      if (mount !== host) mount.dataset.theme = nextTheme
    },
    setPosition(left, top) {
      s.left = `${Math.round(left)}px`
      s.top = `${Math.round(top)}px`
    },
    containsTarget(target) {
      if (!target) return false
      if (target === host || host.contains(target)) return true
      return Boolean(shadow && typeof target.getRootNode === 'function' && target.getRootNode() === shadow)
    },
    destroy({ restoreFocus = false } = {}) {
      if (destroyed) return
      destroyed = true
      removeFence()
      if (topLayerPromoted && typeof host.hidePopover === 'function') {
        try {
          host.hidePopover()
        } catch {
          // ignore if already hidden or detached
        }
      }
      host.remove()
      if (restoreFocus && previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
        try {
          previousFocus.focus({ preventScroll: true })
        } catch {
          // ignore unfocusable element
        }
      }
    },
  }
}
