import './genui.css'

export const katexShadowCss = ''
export function ensureKatexHostFonts() {}

import rehypeRaw from 'rehype-raw'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { sanitizeMarkdownTree } from './sanitize-markdown-tree.mjs'
import { createMarkdownRender } from './markdown-shared.jsx'

const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

const REHYPE_PLUGINS_FINAL = [
  rehypeRaw,
  [
    rehypeHighlight,
    {
      detect: true,
      ignoreMissing: true,
    },
  ],
  sanitizeMarkdownTree,
]

const REHYPE_PLUGINS_STREAMING = [
  rehypeRaw,
  [
    rehypeHighlight,
    {
      detect: false,
      ignoreMissing: true,
    },
  ],
  sanitizeMarkdownTree,
]

const { MarkdownRender, MemoMarkdownRender } = createMarkdownRender({
  remarkPlugins: REMARK_PLUGINS,
  rehypeFinal: REHYPE_PLUGINS_FINAL,
  rehypeStreaming: REHYPE_PLUGINS_STREAMING,
})

export { MarkdownRender }
export default MemoMarkdownRender
