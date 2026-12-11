// Resolved content-script CSS string for Shadow DOM roots so host webpages
// never receive injected <link>/<style> rules from shared.css or content-script.css.
import tokensCss from './styles/tokens.css?raw'
import chromeCss from './styles/chrome.css?raw'
import bubblesCss from './styles/bubbles.css?raw'
import controlsCss from './styles/controls.css?raw'
import markdownCss from './styles/markdown.css?raw'
import genuiCss from '../components/MarkdownRender/genui.css?raw'
import { katexShadowCss } from '../components/MarkdownRender/markdown.jsx'

export const CONTENT_SHADOW_CSS = [
  `:host { all: initial; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', system-ui, sans-serif; font-size: 14px; line-height: 1.55; color: var(--foreground, #1c2024); box-sizing: border-box; display: block; }`,
  tokensCss,
  chromeCss,
  bubblesCss,
  controlsCss,
  markdownCss,
  genuiCss,
  katexShadowCss,
]
  .filter(Boolean)
  .join('\n')
