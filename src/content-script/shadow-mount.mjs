// Shared Shadow DOM mount helper for content-script heavy Preact surfaces
// (FloatingToolbar, DecisionCard, CardHeader "Float the Window").

import { CONTENT_SHADOW_CSS } from './shadow-styles.mjs'

export function attachContentShadowMount(host, theme = 'light') {
  host.setAttribute('data-chatgptbox-shadow-host', '')
  host.dataset.theme = theme
  if (typeof host.attachShadow !== 'function') return host
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  if (!shadow.querySelector('style[data-chatgptbox-shadow-css]')) {
    const style = host.ownerDocument.createElement('style')
    style.setAttribute('data-chatgptbox-shadow-css', '')
    style.textContent = CONTENT_SHADOW_CSS
    shadow.append(style)
  }
  let mount = shadow.querySelector('[data-chatgptbox-shadow-mount]')
  if (!mount) {
    mount = host.ownerDocument.createElement('div')
    mount.setAttribute('data-chatgptbox-shadow-mount', '')
    mount.className = 'chatgptbox-container'
    mount.dataset.theme = theme
    shadow.append(mount)
  } else {
    mount.dataset.theme = theme
  }
  return mount
}

export function getShadowMountNode(container) {
  if (!container) return null
  return container.shadowRoot?.querySelector('[data-chatgptbox-shadow-mount]') || container
}
