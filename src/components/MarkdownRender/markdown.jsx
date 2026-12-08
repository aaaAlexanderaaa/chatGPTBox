import './mykatex.min.css'
import katexRawCss from './mykatex.min.css?raw'
import './genui.css'

// Host documents already receive @font-face declarations with inlined woff2
// fonts through shared.css. Strip raw /node_modules font URLs before injecting
// KaTeX layout rules into Shadow DOM roots.
export const katexShadowCss = katexRawCss.replace(/@font-face\s*\{[^}]*\}\s*/g, '')

import rehypeRaw from 'rehype-raw'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { sanitizeMarkdownTree } from './sanitize-markdown-tree.mjs'
import { createMarkdownRender } from './markdown-shared.jsx'

const REMARK_PLUGINS = [remarkMath, remarkGfm, remarkBreaks]

// Runs sanitizeMarkdownTree last; this pipeline is allowed to keep KaTeX's
// inline layout styles because it actually renders math.
const REHYPE_PLUGINS_FINAL = [
  rehypeKatex,
  rehypeRaw,
  [
    rehypeHighlight,
    {
      detect: true,
      ignoreMissing: true,
    },
  ],
  [sanitizeMarkdownTree, { allowKatexStyles: true }],
]

// During token-by-token streaming, skip highlight.js full-grammar language
// auto-detection (`detect: false`) for unlabeled fences; explicit language
// fences still highlight, and final render switches back to REHYPE_PLUGINS_FINAL.
const REHYPE_PLUGINS_STREAMING = [
  rehypeKatex,
  rehypeRaw,
  [
    rehypeHighlight,
    {
      detect: false,
      ignoreMissing: true,
    },
  ],
  [sanitizeMarkdownTree, { allowKatexStyles: true }],
]

const { MarkdownRender, MemoMarkdownRender } = createMarkdownRender({
  remarkPlugins: REMARK_PLUGINS,
  rehypeFinal: REHYPE_PLUGINS_FINAL,
  rehypeStreaming: REHYPE_PLUGINS_STREAMING,
})

export { MarkdownRender }
export default MemoMarkdownRender
