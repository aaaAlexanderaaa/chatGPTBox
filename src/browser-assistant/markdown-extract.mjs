import { Readability, isProbablyReaderable } from '@mozilla/readability'
import TurndownService from 'turndown'
import { readingRoots } from './reading-roots.mjs'
import { EDITABLE_SELECTOR } from './input-context.mjs'

const NOISE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  '[hidden]',
  '[aria-hidden="true"]',
  '[data-chatgptbox-assistant]',
  '[data-chatgptbox-shadow-host]',
  '[class*="chatgptbox-"]',
  '#chatgptbox-container',
].join(', ')

const PAGE_CHROME_SELECTOR = `nav, header, footer, aside, button, input, textarea, select, ${EDITABLE_SELECTOR}`

function escapeTableCell(text) {
  return String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim()
}

function tableNodeToMarkdown(tableNode) {
  const rows = [...tableNode.querySelectorAll('tr')]
  if (!rows.length) return ''
  const matrix = rows
    .map((tr) => [...tr.querySelectorAll('th, td')].map((cell) => escapeTableCell(cell.textContent)))
    .filter((cells) => cells.some(Boolean))
  if (!matrix.length) return ''
  const width = Math.max(...matrix.map((row) => row.length))
  if (width === 0) return ''
  const pad = (row) => Array.from({ length: width }, (_, i) => row[i] || '')
  const header = pad(matrix[0])
  const separator = Array.from({ length: width }, () => '---')
  const body = matrix.slice(1).map(pad)
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ]
  return `\n\n${lines.join('\n')}\n\n`
}

export function createMarkdownConverter() {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  })

  service.addRule('gfmTables', {
    filter: 'table',
    replacement: (_content, node) => tableNodeToMarkdown(node),
  })

  service.addRule('fencedCodeWithLang', {
    filter: (node) =>
      node.nodeName === 'PRE' &&
      node.firstChild &&
      node.firstChild.nodeName === 'CODE',
    replacement: (_content, node) => {
      const code = node.firstChild
      const className = code.getAttribute?.('class') || ''
      const langMatch = /(?:language|lang)-([a-z0-9_+#.-]+)/i.exec(className)
      const lang = langMatch ? langMatch[1] : ''
      const text = (code.textContent || '').replace(/\n$/, '')
      return `\n\n\`\`\`${lang}\n${text}\n\`\`\`\n\n`
    },
  })

  return service
}

const sharedConverter = createMarkdownConverter()

export function postProcessMarkdown(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function resolveEmbeddedPdfUrl(doc, baseUrl) {
  if (!doc?.querySelector) return ''
  const embed = doc.querySelector(
    'embed[type="application/pdf" i], object[type="application/pdf" i]',
  )
  const rawSrc = embed?.getAttribute?.('src') || embed?.getAttribute?.('data') || ''
  if (!rawSrc || /^about:/i.test(rawSrc.trim())) return ''
  try {
    const resolved = new URL(rawSrc.trim(), doc.baseURI || baseUrl || undefined)
    if (['http:', 'https:', 'file:'].includes(resolved.protocol)) return resolved.href
  } catch {
    // ignore invalid embed URL
  }
  return ''
}

export function resolvePdfDocumentInfo(doc, url = '') {
  const href = String(url || doc?.location?.href || '')
  if (doc?.contentType === 'application/pdf') {
    return { isPdf: true, pdfUrl: href }
  }
  try {
    const parsed = new URL(href)
    if (/\.pdf$/i.test(parsed.pathname)) return { isPdf: true, pdfUrl: href }
  } catch {
    if (/\.pdf(?:[?#]|$)/i.test(href)) return { isPdf: true, pdfUrl: href }
  }
  const embeddedUrl = resolveEmbeddedPdfUrl(doc, href)
  if (embeddedUrl) {
    return { isPdf: true, pdfUrl: embeddedUrl }
  }
  return { isPdf: false, pdfUrl: '' }
}

export function isPdfDocument(doc, url = '') {
  return resolvePdfDocumentInfo(doc, url).isPdf
}

function getElementComputedStyleSafe(el, view) {
  try {
    return view?.getComputedStyle?.(el) || null
  } catch {
    return null
  }
}

function isDisplayHidden(el, view) {
  if (!el || el.nodeType !== 1) return false
  if (el.hasAttribute?.('hidden') || el.getAttribute?.('aria-hidden') === 'true') return true
  const inlineDisplay = el.style?.display?.toLowerCase?.() || ''
  const inlineCv = el.style?.contentVisibility?.toLowerCase?.() || ''
  if (inlineDisplay === 'none' || inlineCv === 'hidden') return true
  const style = getElementComputedStyleSafe(el, view)
  if (!style) return false
  return style.display === 'none' || style.contentVisibility === 'hidden'
}

function isVisibilityHidden(el, view) {
  if (!el || el.nodeType !== 1) return false
  const style = getElementComputedStyleSafe(el, view)
  if (style && style.visibility) {
    return style.visibility === 'hidden' || style.visibility === 'collapse'
  }
  const inlineVis = el.style?.visibility?.toLowerCase?.() || ''
  return inlineVis === 'hidden' || inlineVis === 'collapse'
}

function hasHiddenAncestor(el, view) {
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (isDisplayHidden(cur, view)) return true
  }
  return false
}

function pruneHiddenNodesInClone(origNode, cloneNode, view) {
  if (!origNode || !cloneNode) return
  const origChildren = origNode.childNodes
  const cloneChildren = cloneNode.childNodes
  if (!origChildren || !cloneChildren || origChildren.length !== cloneChildren.length) return

  const selfVisHidden = origNode.nodeType === 1 && isVisibilityHidden(origNode, view)

  for (let i = origChildren.length - 1; i >= 0; i--) {
    const origChild = origChildren[i]
    const cloneChild = cloneChildren[i]
    if (!origChild || !cloneChild) continue
    if (origChild.nodeType === 1) {
      if (isDisplayHidden(origChild, view)) {
        cloneChild.remove()
        continue
      }
      pruneHiddenNodesInClone(origChild, cloneChild, view)
      if (isVisibilityHidden(origChild, view) && cloneChild.childNodes.length === 0) {
        cloneChild.remove()
      }
    } else if (origChild.nodeType === 3 && selfVisHidden) {
      cloneChild.remove()
    }
  }
}

export function htmlElementToMarkdown(element, { excludeSelectors = '', stripChrome = false } = {}) {
  if (!element) return ''
  const view = element.ownerDocument?.defaultView || null
  if (hasHiddenAncestor(element, view)) return ''
  const clone = element.cloneNode(true)
  pruneHiddenNodesInClone(element, clone, view)
  const selectors = [NOISE_SELECTOR]
  if (stripChrome) selectors.push(PAGE_CHROME_SELECTOR)
  if (excludeSelectors) selectors.push(excludeSelectors)
  for (const selector of selectors) {
    try {
      clone.querySelectorAll?.(selector)?.forEach((node) => node.remove())
    } catch {
      // Ignore invalid user selector
    }
  }
  const html = clone.innerHTML || ''
  if (!html.trim()) return postProcessMarkdown(clone.textContent || '')
  try {
    return postProcessMarkdown(sharedConverter.turndown(clone))
  } catch {
    return postProcessMarkdown(clone.textContent || '')
  }
}

function matchCustomExtractor(customExtractors, url) {
  if (!Array.isArray(customExtractors) || !url) return null
  for (const extractor of customExtractors) {
    if (!extractor?.name || !extractor?.urlPattern || extractor.active === false) continue
    try {
      if (new RegExp(extractor.urlPattern, 'i').test(url)) return extractor
    } catch {
      // ignore invalid regex
    }
  }
  return null
}

function truncateMarkdown(markdown, maxChars) {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 30000
  const originalCharCount = markdown.length
  if (originalCharCount <= limit) {
    return {
      markdown,
      truncated: false,
      charCount: originalCharCount,
      originalCharCount,
    }
  }
  return {
    markdown: markdown.slice(0, limit).trimEnd(),
    truncated: true,
    charCount: limit,
    originalCharCount,
  }
}

export function extractStructuredPageMarkdown(
  doc,
  { url = '', title = '', maxChars = 30000, customExtractors = [] } = {},
) {
  const pageUrl = url || doc?.location?.href || ''
  const pageTitle = title || doc?.title || ''

  const pdfInfo = resolvePdfDocumentInfo(doc, pageUrl)
  if (pdfInfo.isPdf) {
    return {
      kind: 'pdf',
      url: pageUrl,
      pdfUrl: pdfInfo.pdfUrl || pageUrl,
      title: pageTitle,
      source: 'PDF document',
      markdown: '',
      truncated: false,
      charCount: 0,
      originalCharCount: 0,
      needsPdfExtraction: true,
    }
  }

  // 1. User custom extractor rule if matched
  const matchedRule = matchCustomExtractor(customExtractors, pageUrl)
  if (matchedRule?.selectors) {
    const selectors = matchedRule.selectors
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const selector of selectors) {
      try {
        const nodes = [...doc.querySelectorAll(selector)]
        if (nodes.length > 0) {
          const md = postProcessMarkdown(
            nodes
              .map((el) =>
                htmlElementToMarkdown(el, {
                  excludeSelectors: matchedRule.excludeSelectors || '',
                }),
              )
              .filter(Boolean)
              .join('\n\n'),
          )
          if (md) {
            return {
              kind: 'markdown',
              url: pageUrl,
              title: pageTitle,
              source: matchedRule.name,
              ...truncateMarkdown(md, maxChars),
            }
          }
        }
      } catch {
        // fallback below
      }
    }
  }

  // 2. GitHub Issues / PR discussion bodies via shared readingRoots
  let rootsInfo = null
  try {
    rootsInfo = readingRoots(doc)
  } catch {
    rootsInfo = null
  }

  if (rootsInfo?.source === 'GitHub loaded discussion' && rootsInfo.roots.length > 0) {
    const md = postProcessMarkdown(
      rootsInfo.roots
        .map((root, idx) => {
          const part = htmlElementToMarkdown(root, { excludeSelectors: rootsInfo.excluded || '' })
          return part ? `### Comment ${idx + 1}\n\n${part}` : ''
        })
        .filter(Boolean)
        .join('\n\n---\n\n'),
    )
    if (md) {
      return {
        kind: 'github-discussion',
        url: pageUrl,
        title: pageTitle,
        source: rootsInfo.source,
        ...truncateMarkdown(md, maxChars),
      }
    }
  }

  // 3. Mozilla Readability + Turndown for article/documentation pages
  try {
    if (doc?.body && isProbablyReaderable(doc)) {
      const docClone = doc.cloneNode(true)
      if (docClone.body) {
        pruneHiddenNodesInClone(doc.body, docClone.body, doc.defaultView || null)
      }
      docClone.querySelectorAll?.(NOISE_SELECTOR)?.forEach((node) => node.remove())
      if (matchedRule?.excludeSelectors) {
        try {
          docClone.querySelectorAll?.(matchedRule.excludeSelectors)?.forEach((n) => n.remove())
        } catch {
          // ignore
        }
      }
      const parsed = new Readability(docClone, { keepClasses: true }).parse()
      if (parsed?.content) {
        const wrapper = doc.createElement('div')
        wrapper.innerHTML = parsed.content
        const md = postProcessMarkdown(sharedConverter.turndown(wrapper))
        if (md.length >= 80) {
          return {
            kind: 'markdown',
            url: pageUrl,
            title: parsed.title || pageTitle,
            source: 'Readability Markdown',
            ...truncateMarkdown(md, maxChars),
          }
        }
      }
    }
  } catch {
    // Fallback to readingRoots below
  }

  // 4. Fallback to semantic readingRoots (main/article/body) converted to Markdown
  const fallbackRoots = rootsInfo?.roots?.length ? rootsInfo.roots : doc?.body ? [doc.body] : []
  const fallbackMd = postProcessMarkdown(
    fallbackRoots
      .map((root) =>
        htmlElementToMarkdown(root, {
          excludeSelectors: [rootsInfo?.excluded, matchedRule?.excludeSelectors]
            .filter(Boolean)
            .join(', '),
          stripChrome: true,
        }),
      )
      .filter(Boolean)
      .join('\n\n'),
  )

  return {
    kind: 'markdown',
    url: pageUrl,
    title: pageTitle,
    source: rootsInfo?.source || 'Page Markdown',
    ...truncateMarkdown(fallbackMd, maxChars),
  }
}
