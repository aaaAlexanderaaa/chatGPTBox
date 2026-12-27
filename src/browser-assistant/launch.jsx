import { render } from 'preact'
import { BrowserAssistant } from './Assistant.jsx'
import { applyChatGptBoxAppearance } from '../utils/appearance.mjs'
import { createShadowOverlay, resolveEffectiveTheme } from '../content-script/shadow-host.mjs'
import assistantCss from './styles.css?raw'
import genuiCss from '../components/MarkdownRender/genui.css?raw'
import { katexShadowCss } from '../components/MarkdownRender/markdown.jsx'

const ASSISTANT_TOP_LAYER_HOST_CSS = `:host([data-chatgptbox-assistant][popover]){inset:auto;left:auto;top:24px;right:24px;margin:0;padding:0;border:1px solid var(--border);background:var(--card);overflow:hidden}`

function unmountHost(host) {
  if (!host) return
  if (typeof host.__chatgptboxUnmount === 'function') {
    host.__chatgptboxUnmount({ restoreFocus: false })
    return
  }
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
  const old = doc.querySelector('[data-chatgptbox-assistant]')
  if (old) unmountHost(old)

  const theme = resolveEffectiveTheme(config, doc)
  let overlay = null
  let closed = false

  const close = ({ restoreFocus = true } = {}) => {
    if (closed) return
    closed = true
    const current = overlay
    overlay = null
    if (!current) return
    try {
      render(null, current.mount)
    } catch {
      // ignore unmount errors
    }
    current.destroy({ restoreFocus })
  }

  overlay = createShadowOverlay({
    doc,
    attr: 'data-chatgptbox-assistant',
    theme,
    css: [katexShadowCss, genuiCss, assistantCss, ASSISTANT_TOP_LAYER_HOST_CSS]
      .filter(Boolean)
      .join('\n'),
    onEscape: () => close({ restoreFocus: true }),
  })

  const { host, mount } = overlay
  host.style.inset = 'auto'
  host.style.left = 'auto'
  host.style.top = '24px'
  host.style.right = '24px'
  host.style.margin = '0'
  host.style.padding = '0'
  host.style.border = ''
  host.style.background = ''
  host.style.overflow = ''
  host.style.pointerEvents = 'auto'
  applyChatGptBoxAppearance(host, config, theme)
  host.__chatgptboxUnmount = (options) => close(options)

  render(
    <BrowserAssistant
      context={context}
      initialConfig={config}
      siteEngine={siteEngine}
      onClose={() => close({ restoreFocus: true })}
      functionId={functionId}
      initialPrompt={initialPrompt}
      autoRun={autoRun}
    />,
    mount,
  )
}
