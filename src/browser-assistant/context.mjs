import { readingRoots } from './reading-roots.mjs'
import { acquireYouTubeSnapshot, youtubeVideoId } from './youtube.mjs'
import { EDITABLE_SELECTOR } from './input-context.mjs'
import {
  extractStructuredPageMarkdown,
  htmlElementToMarkdown,
  isPdfDocument,
} from './markdown-extract.mjs'
export { selectedInputText, captureInput, captureContext } from './input-context.mjs'
export { inferPhysicalContext } from './preset-metadata.mjs'
export { extractStructuredPageMarkdown, htmlElementToMarkdown, isPdfDocument }

const EXCLUDED = `script, style, noscript, nav, header, footer, aside, button, input, textarea, select, ${EDITABLE_SELECTOR}, [hidden], [aria-hidden="true"], [data-chatgptbox-assistant], [class*="chatgptbox-"], #chatgptbox-container`

export function captureReadingSnapshot(context, scope = 'page', { maxChars = 30000 } = {}) {
  const doc = context.document
  if (doc.location.href !== context.url)
    throw new Error('The page changed. Open the assistant again.')
  const selected = scope === 'selection'
  if (
    selected &&
    (!context.range ||
      context.range.collapsed ||
      !context.selection.trim() ||
      context.range.toString().trim() !== context.selection.trim())
  )
    throw new Error('Select text in the page to annotate it')
  const { roots, source, excluded } = selected
    ? { roots: [context.range.commonAncestorContainer], source: 'Selected text' }
    : readingRoots(doc)
  const groups = new Map()
  const nodes = []
  for (const root of roots) {
    const walker = doc.createTreeWalker(root, 4)
    if (root.nodeType === 3) nodes.push(root)
    while (walker.nextNode()) nodes.push(walker.currentNode)
  }
  for (const node of nodes) {
    const parent = node.parentElement
    if (
      !parent ||
      parent.closest(excluded ? `${EXCLUDED}, ${excluded}` : EXCLUDED) ||
      !node.textContent.trim()
    )
      continue
    let hidden = false
    for (let ancestor = parent; ancestor; ancestor = ancestor.parentElement) {
      const style = doc.defaultView.getComputedStyle(ancestor)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.contentVisibility === 'hidden'
      ) {
        hidden = true
        break
      }
    }
    if (hidden) continue
    if (selected && !context.range.intersectsNode(node)) continue
    const key = parent.closest('p, li, h1, h2, h3, h4, blockquote, pre, td, th') || parent
    if (!groups.has(key)) groups.set(key, [])
    let start = 0,
      end = node.textContent.length
    if (selected && node === context.range.startContainer) start = context.range.startOffset
    if (selected && node === context.range.endContainer) end = context.range.endOffset
    groups.get(key).push({ node, start, end, text: node.textContent.slice(start, end) })
  }
  const blocks = []
  let remaining = maxChars,
    truncated = false
  for (const entries of groups.values()) {
    const raw = entries.map((entry) => entry.text).join('')
    if (!raw.trim()) continue
    if (remaining <= 0) {
      truncated = true
      break
    }
    const text = raw.slice(0, remaining)
    truncated ||= raw.length > remaining
    blocks.push({ ref: `b${blocks.length + 1}`, text, raw, entries })
    remaining -= text.length
  }
  if (!blocks.length) throw new Error('No readable text was found. Select a passage instead.')
  return { url: context.url, document: doc, blocks, truncated, source }
}

export async function acquireReadingSnapshot(context, scope = 'page', options = {}) {
  return scope === 'page' && youtubeVideoId(context.url)
    ? acquireYouTubeSnapshot(context, options)
    : captureReadingSnapshot(context, scope, options)
}

export async function acquireStructuredPageContext(
  context,
  { maxChars = 30000, customExtractors = [] } = {},
) {
  const doc = context.document
  if (doc?.location?.href && context.url && doc.location.href !== context.url) {
    throw new Error('The page changed. Open the assistant again.')
  }
  if (youtubeVideoId(context.url)) {
    const yt = await acquireYouTubeSnapshot(context, { maxChars })
    const markdown = yt.blocks.map((block) => `[${block.ref}] ${block.text}`).join('\n\n')
    return {
      kind: 'video-subtitles',
      url: yt.url,
      title: context.title || doc?.title || '',
      source: yt.source || 'YouTube subtitles',
      markdown,
      truncated: yt.truncated,
      charCount: markdown.length,
      originalCharCount: markdown.length,
      blocks: yt.blocks,
      document: doc,
    }
  }
  const extracted = extractStructuredPageMarkdown(doc, {
    url: context.url,
    title: context.title,
    maxChars,
    customExtractors,
  })
  if (extracted.needsPdfExtraction) {
    return { ...extracted, document: doc, blocks: [] }
  }
  if (!extracted.markdown) {
    const fallback = captureReadingSnapshot(context, 'page', { maxChars })
    const text = fallback.blocks.map((block) => block.text).join('\n\n')
    return {
      kind: 'markdown',
      url: fallback.url,
      title: context.title || doc?.title || '',
      source: fallback.source,
      markdown: text,
      truncated: fallback.truncated,
      charCount: text.length,
      originalCharCount: text.length,
      blocks: fallback.blocks,
      document: doc,
    }
  }
  let blocks = []
  try {
    blocks = captureReadingSnapshot(context, 'page', { maxChars }).blocks
  } catch {
    blocks = []
  }
  return { ...extracted, document: doc, blocks }
}

export function annotationLocation(snapshot, annotation) {
  if (snapshot.kind !== 'video-subtitles')
    return { range: rangeForAnnotation(snapshot, annotation) }
  if (snapshot.document.location.href !== snapshot.url) throw new Error('The page changed')
  const block = snapshot.blocks.find((item) => item.ref === annotation.ref)
  if (!block) throw new Error('Source block was not provided to the AI')
  const start = block.quoteText.indexOf(annotation.quote)
  if (start < 0) throw new Error('Quote does not match the original text')
  if (block.quoteText.indexOf(annotation.quote, start + 1) >= 0)
    throw new Error('Quote matches more than one passage')
  return { startSeconds: block.startSeconds }
}

export function rangeForAnnotation(snapshot, annotation) {
  if (snapshot.document.location.href !== snapshot.url) throw new Error('The page changed')
  const block = snapshot.blocks.find((item) => item.ref === annotation.ref)
  if (!block) throw new Error('Source block was not provided to the AI')
  if (
    block.entries.some(({ node }) => !node.isConnected) ||
    block.entries.map(({ node, start, end }) => node.textContent.slice(start, end)).join('') !==
      block.raw
  )
    throw new Error('The original passage has changed')
  const start = block.text.indexOf(annotation.quote)
  if (start < 0) throw new Error('Quote does not match the original text')
  if (block.text.indexOf(annotation.quote, start + 1) >= 0)
    throw new Error('Quote matches more than one passage')
  const finish = start + annotation.quote.length
  let offset = 0,
    startPoint,
    endPoint
  for (const entry of block.entries) {
    const length = entry.text.length
    if (!startPoint && start >= offset && start < offset + length)
      startPoint = [entry.node, entry.start + start - offset]
    if (finish > offset && finish <= offset + length) {
      endPoint = [entry.node, entry.start + finish - offset]
      break
    }
    offset += length
  }
  if (!startPoint || !endPoint) throw new Error('Cannot locate the original passage')
  const range = snapshot.document.createRange()
  range.setStart(...startPoint)
  range.setEnd(...endPoint)
  return range
}
