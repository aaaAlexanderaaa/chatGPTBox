import { render } from 'preact'
import { BrowserAssistant } from './Assistant.jsx'
import { applyChatGptBoxAppearance } from '../utils/appearance.mjs'
import { installKeyboardEventFence } from '../content-script/shadow-host.mjs'
import assistantCss from './styles.css?raw'
import genuiCss from '../components/MarkdownRender/genui.css?raw'
import { katexShadowCss } from '../components/MarkdownRender/markdown.jsx'

function unmountHost(host) {
  if (!host) return
  host.__chatgptboxRemoveFence?.()
  const mount = host.shadowRoot?.querySelector('[data-chatgptbox-shadow-mount]') || host
  render(null, mount)
  host.remove()
}

export function openBrowserAssistant({
  context,
  config,
  siteEngine,
  functionId,
  initialPrompt = '',
  autoRun,
}) {
  const doc = context.document
  const previousFocus = doc.activeElement
  const old = doc.querySelector('[data-chatgptbox-assistant]')
  if (old) unmountHost(old)

  const host = doc.createElement('div')
  host.setAttribute('data-chatgptbox-assistant', '')
  const theme =
    config.themeMode === 'auto'
      ? doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)')?.matches
        ? 'dark'
        : 'light'
      : config.themeMode
  host.dataset.theme = theme
  applyChatGptBoxAppearance(host, config, theme)

  let mount = host
  if (typeof host.attachShadow === 'function') {
    const shadow = host.attachShadow({ mode: 'open' })
    const style = doc.createElement('style')
    style.textContent = [katexShadowCss, genuiCss, assistantCss].filter(Boolean).join('\n')
    mount = doc.createElement('div')
    mount.setAttribute('data-chatgptbox-shadow-mount', '')
    mount.dataset.theme = theme
    shadow.append(style, mount)
  }

  doc.body.append(host)
  const close = () => {
    unmountHost(host)
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
  }
  host.__chatgptboxRemoveFence = installKeyboardEventFence(mount, { onEscape: close })
  render(
    <BrowserAssistant
      context={context}
      initialConfig={config}
      siteEngine={siteEngine}
      onClose={close}
      functionId={functionId}
      initialPrompt={initialPrompt}
      autoRun={autoRun}
    />,
    mount,
  )
}
