// Pure multi-tab context helpers shared by background tab-context-service and Side Panel UI.

import { wrapUntrustedWebContext } from './untrusted-context.mjs'

export const MAX_MULTI_TAB_SELECTION = 5
export const DEFAULT_MULTI_TAB_MAX_CHARS = 36000

const RESTRICTED_URL_RE = /^(?:chrome|edge|brave|about|chrome-extension|moz-extension|devtools|view-source):/i

export function isReadableTabUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false
  if (RESTRICTED_URL_RE.test(url)) return false
  return /^https?:\/\//i.test(url) || /^file:\/\//i.test(url)
}

export function assembleMultiTabMarkdown(
  tabResults,
  { maxTotalChars = DEFAULT_MULTI_TAB_MAX_CHARS } = {},
) {
  const sections = []
  const skipped = []
  let totalChars = 0

  for (let i = 0; i < tabResults.length; i++) {
    const item = tabResults[i]
    if (!item?.ok) {
      skipped.push({
        tabId: item?.tabId,
        title: item?.title || '',
        url: item?.url || '',
        reason: item?.error || 'Could not read tab',
      })
      continue
    }
    if (item.needsPdfExtraction && !item.markdown) {
      sections.push(
        `## [Tab ${i + 1}] ${item.title || item.url}\nSource: ${item.url}\nType: PDF (pending extraction)`,
      )
      continue
    }
    const header = `## [Tab ${i + 1}] ${item.title || item.url}\nSource: ${item.url}${
      item.truncated ? ' (truncated)' : ''
    }\n\n`
    const remaining = Math.max(0, maxTotalChars - totalChars - header.length)
    if (remaining <= 0) {
      skipped.push({
        tabId: item.tabId,
        title: item.title,
        url: item.url,
        reason: 'Total character budget reached',
      })
      continue
    }
    const body =
      item.markdown.length > remaining
        ? item.markdown.slice(0, remaining).trimEnd() + '\n\n> [Truncated to fit multi-tab budget]'
        : item.markdown
    const block = header + body
    sections.push(block)
    totalChars += block.length + 2
  }

  return {
    markdown: sections.join('\n\n---\n\n'),
    includedCount: sections.length,
    skipped,
    totalChars,
  }
}

export function formatMultiTabContextForPrompt(combined, { label = '' } = {}) {
  const markdown = typeof combined === 'string' ? combined : combined?.markdown || ''
  if (!String(markdown).trim()) return ''
  const includedCount =
    combined && typeof combined === 'object' && Number.isInteger(combined.includedCount)
      ? combined.includedCount
      : null
  const resolvedLabel = label || (includedCount ? `${includedCount} tabs` : 'Multi-tab context')
  return wrapUntrustedWebContext(markdown, {
    kind: 'multi-tab',
    label: resolvedLabel,
  })
}
