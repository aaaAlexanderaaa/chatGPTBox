import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { showAnnotations } from '../src/browser-assistant/effects.mjs'
import { captureReadingSnapshot } from '../src/browser-assistant/context.mjs'
import { formatMarkdownWithSource } from '../src/browser-assistant/InlineBubble.jsx'
import { assembleMultiTabMarkdown, isReadableTabUrl } from '../src/services/tab-context.mjs'
import { createEphemeralRestoreMap } from '../src/redaction/ephemeral-restore.mjs'

describe('WP-6 auto-applied hoverable page annotations', () => {
  it('applies CSS.highlights and mounts a Shadow DOM marginalia popover on hover/click', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head></head><body><main><p>Quantum error correction reduces logical error rates exponentially.</p></main></body></html>`,
      { url: 'https://research.example.com/qec' },
    )
    const { document: doc, window: win } = dom.window
    const highlightsMap = new Map()
    win.Highlight = class FakeHighlight {
      constructor(...ranges) {
        this.ranges = ranges
      }
    }
    win.CSS = { highlights: highlightsMap }
    // Give Range a deterministic client rect for hover hit-testing
    win.Range.prototype.getClientRects = () => [
      { left: 40, top: 60, right: 320, bottom: 84, width: 280, height: 24 },
    ]

    const snapshot = captureReadingSnapshot({ document: doc, url: doc.location.href }, 'page')
    const onClear = vi.fn()
    const cleanup = showAnnotations(
      snapshot,
      [
        {
          ref: 'b1',
          quote: 'Quantum error correction',
          reason: 'Core mechanism discussed in the paper.',
        },
      ],
      'ann-test',
      { theme: 'light', lang: 'en', onClear },
    )

    expect(highlightsMap.size).toBe(1)

    // Hover inside the highlighted rect
    doc.dispatchEvent(new win.MouseEvent('mousemove', { clientX: 100, clientY: 70, bubbles: true }))
    const popoverHost = doc.querySelector('[data-chatgptbox-marginalia]')
    expect(popoverHost).not.toBeNull()
    expect(popoverHost.shadowRoot.textContent).toContain('Core mechanism discussed in the paper.')

    // Cleanup removes highlight, style, and popover
    cleanup()
    expect(highlightsMap.size).toBe(0)
    expect(doc.querySelector('[data-chatgptbox-marginalia]')).toBeNull()
  })
})

describe('WP-6 Markdown-with-source export & Side Panel local restore isolation', () => {
  it('formats answer Markdown with clickable source citation header', () => {
    const md = formatMarkdownWithSource('Key point 1\nKey point 2', {
      title: 'Release Notes [v2]',
      url: 'https://example.com/release',
    })
    expect(md).toBe(
      '> Source: [Release Notes v2](https://example.com/release)\n\nKey point 1\nKey point 2',
    )
  })

  it('keeps volatile restore map strictly in memory and clears on session switch', () => {
    const map = createEphemeralRestoreMap()
    map.record('[EMAIL_1]', 'alice@company.com', 'email')
    map.record('[SECRET REMOVED]', 'sk-secret', 'openai_key')
    expect(map.size()).toBe(1)
    expect(map.restoreDisplayText('Contact [EMAIL_1] with [SECRET REMOVED]')).toBe(
      'Contact alice@company.com with [SECRET REMOVED]',
    )
    map.clear()
    expect(map.size()).toBe(0)
    expect(map.restoreDisplayText('Contact [EMAIL_1]')).toBe('Contact [EMAIL_1]')
  })

  it('assembles multi-tab Markdown and records restricted tabs explicitly', () => {
    expect(isReadableTabUrl('https://docs.example.com')).toBe(true)
    expect(isReadableTabUrl('chrome://extensions')).toBe(false)
    const combined = assembleMultiTabMarkdown([
      { ok: true, tabId: 1, title: 'Doc A', url: 'https://a.test', markdown: 'Alpha' },
      { ok: true, tabId: 2, title: 'Doc B', url: 'https://b.test', markdown: 'Beta' },
      { ok: false, tabId: 3, title: 'Internal', url: 'chrome://settings', error: 'Restricted' },
    ])
    expect(combined.includedCount).toBe(2)
    expect(combined.skipped).toHaveLength(1)
    expect(combined.markdown).toContain('## [Tab 1] Doc A')
    expect(combined.markdown).toContain('## [Tab 2] Doc B')
  })
})
