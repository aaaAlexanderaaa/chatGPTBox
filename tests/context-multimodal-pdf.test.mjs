import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import {
  buildMultimodalUserContent,
  normalizeImageAttachments,
  parseImageDataUrl,
} from '../src/services/apis/shared.mjs'
import { convertMessagesToResponsesInput } from '../src/services/apis/openai-responses-shared.mjs'
import { generateAnswersWithGptCompletionApi } from '../src/services/apis/openai-api.mjs'
import {
  extractStructuredPageMarkdown,
  htmlElementToMarkdown,
  isPdfDocument,
} from '../src/browser-assistant/markdown-extract.mjs'
import {
  extractPdfFromBytes,
  extractPdfFromUrl,
  formatPdfPagesAsMarkdown,
  isPdfUrl,
  normalizePdfPageText,
} from '../src/services/pdf-reader.mjs'
import {
  assembleMultiTabMarkdown,
  extractTabsContextForExtensionPage,
  isReadableTabUrl,
} from '../src/background/tab-context-service.mjs'
import { startElementPickerOverlay } from '../src/content-script/element-picker.mjs'
import { createNativeEngineAdapters } from '../src/engines/adapters.mjs'

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

describe('WP-4 multimodal image attachment normalization & provider formatting', () => {
  it('parses valid image data URLs and rejects invalid or non-image URLs', () => {
    const parsed = parseImageDataUrl(SAMPLE_PNG_DATA_URL)
    expect(parsed).toMatchObject({
      mimeType: 'image/png',
      dataUrl: SAMPLE_PNG_DATA_URL,
    })
    expect(parsed.sizeBytes).toBeGreaterThan(0)
    expect(parseImageDataUrl('https://example.com/a.png')).toBeNull()
    expect(parseImageDataUrl('data:text/plain;base64,SGVsbG8=')).toBeNull()
  })

  it('caps attachments to 4 and builds OpenAI / Anthropic / Responses multimodal payloads', () => {
    const five = Array.from({ length: 5 }, (_, i) => ({
      type: 'image',
      name: `shot-${i}.png`,
      dataUrl: SAMPLE_PNG_DATA_URL,
      width: 100,
      height: 80,
    }))
    const normalized = normalizeImageAttachments(five)
    expect(normalized).toHaveLength(4)

    const openaiContent = buildMultimodalUserContent('What is in this image?', five, 'openai')
    expect(Array.isArray(openaiContent)).toBe(true)
    expect(openaiContent[0]).toEqual({ type: 'text', text: 'What is in this image?' })
    expect(openaiContent[1]).toEqual({
      type: 'image_url',
      image_url: { url: SAMPLE_PNG_DATA_URL },
    })

    const responsesInput = convertMessagesToResponsesInput([
      { role: 'user', content: openaiContent },
    ])
    expect(responsesInput.input).toHaveLength(1)
    expect(responsesInput.input[0].content[0]).toEqual({
      type: 'input_text',
      text: 'What is in this image?',
    })
    expect(responsesInput.input[0].content[1]).toEqual({
      type: 'input_image',
      image_url: SAMPLE_PNG_DATA_URL,
    })

    const claudeContent = buildMultimodalUserContent('Explain chart', [five[0]], 'anthropic')
    expect(claudeContent).toEqual([
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: normalized[0].base64,
        },
      },
      { type: 'text', text: 'Explain chart' },
    ])

    // Text-only requests stay plain strings
    expect(buildMultimodalUserContent('Hello', [], 'openai')).toBe('Hello')
  })

  it('rejects image attachments cleanly on completions API and non-vision web adapters', async () => {
    const fakePort = {
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
      postMessage: vi.fn(),
    }
    await expect(
      generateAnswersWithGptCompletionApi(
        fakePort,
        'describe image',
        { attachments: [{ type: 'image', dataUrl: SAMPLE_PNG_DATA_URL }] },
        'sk-test',
        'https://api.example.com',
      ),
    ).rejects.toThrow(/does not support image attachments/i)

    const adapters = createNativeEngineAdapters()
    const chatgptAdapter = adapters.find((a) => a.describe().id === 'chatgptweb')
    const geminiAdapter = adapters.find((a) => a.describe().id === 'geminiweb')
    const grokAdapter = adapters.find((a) => a.describe().id === 'grokweb')

    const cgReq = chatgptAdapter.fromLegacy({
      modelName: 'chatgptweb/gpt-5-2',
      question: 'read this screenshot',
      attachments: [{ type: 'image', dataUrl: SAMPLE_PNG_DATA_URL, width: 10, height: 10 }],
    })
    expect(cgReq.input.attachments).toHaveLength(1)
    expect(cgReq.input.attachments[0].mimeType).toBe('image/png')
    expect(() => chatgptAdapter.validate(cgReq)).not.toThrow()

    const gemReq = geminiAdapter.fromLegacy({
      modelName: 'geminiweb/gemini-web',
      question: 'read this screenshot',
      attachments: [{ type: 'image', dataUrl: SAMPLE_PNG_DATA_URL }],
    })
    expect(() => geminiAdapter.validate(gemReq)).toThrow(/attachments/i)

    const grokReq = grokAdapter.fromLegacy({
      modelName: 'grokweb/grok-chat-auto',
      question: 'read this screenshot',
      attachments: [{ type: 'image', dataUrl: SAMPLE_PNG_DATA_URL }],
    })
    expect(() => grokAdapter.validate(grokReq)).toThrow(/attachments/i)
  })
})

describe('WP-4 structured Markdown extraction (Readability + Turndown + GFM tables)', () => {
  it('converts HTML headings, code blocks, and tables cleanly into Markdown', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head><title>Pricing Guide</title></head><body>
        <nav>Site Nav</nav>
        <main>
          <h1>API Pricing</h1>
          <p>Compare plans below.</p>
          <table>
            <thead><tr><th>Plan</th><th>Price</th></tr></thead>
            <tbody><tr><td>Starter</td><td>$10</td></tr><tr><td>Pro</td><td>$30</td></tr></tbody>
          </table>
          <pre><code class="language-js">const ok = true</code></pre>
        </main>
        <footer>Copyright</footer>
      </body></html>`,
      { url: 'https://docs.example.com/pricing' },
    )
    const result = extractStructuredPageMarkdown(dom.window.document, {
      url: 'https://docs.example.com/pricing',
    })
    expect(result.kind).toBe('markdown')
    expect(result.markdown).toContain('# API Pricing')
    expect(result.markdown).toContain('| Plan | Price |')
    expect(result.markdown).toContain('| Starter | $10 |')
    expect(result.markdown).toContain('```js')
    expect(result.markdown).not.toContain('Site Nav')
    expect(result.markdown).not.toContain('Copyright')
  })

  it('detects PDF documents by URL or embed', () => {
    const dom = new JSDOM('<html><body><embed type="application/pdf" /></body></html>', {
      url: 'https://arxiv.org/pdf/2501.00001.pdf',
    })
    expect(isPdfDocument(dom.window.document)).toBe(true)
    const extracted = extractStructuredPageMarkdown(dom.window.document)
    expect(extracted.kind).toBe('pdf')
    expect(extracted.needsPdfExtraction).toBe(true)
  })

  it('strips ChatGPTBox shadow hosts from element Markdown extraction', () => {
    const dom = new JSDOM(
      `<div><h2>Block Title</h2><div data-chatgptbox-shadow-host>Secret UI</div><p>Real body.</p></div>`,
    )
    const md = htmlElementToMarkdown(dom.window.document.body.firstElementChild)
    expect(md).toContain('## Block Title')
    expect(md).toContain('Real body.')
    expect(md).not.toContain('Secret UI')
  })

  it('excludes stylesheet-hidden and inline-hidden text in both htmlElementToMarkdown and Readability paths', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head><title>Article</title><style>.sr-hidden { display: none; } .vis-hidden { visibility: hidden; }</style></head><body>
        <article>
          <h1>Visible Heading</h1>
          <p>First visible paragraph with enough article text so Readability treats this page as a readable article document.</p>
          <p>Second visible paragraph with further readable commentary for extraction verification.</p>
          <div class="sr-hidden">Stylesheet hidden prompt injection</div>
          <p style="display: none">Inline display none secret</p>
          <p class="vis-hidden">Visibility hidden note</p>
          <p style="visibility: hidden">Inline hidden parent <span style="visibility: visible">Visible child text</span></p>
        </article>
      </body></html>`,
      { url: 'https://news.example.com/post-1' },
    )
    const doc = dom.window.document
    const directMd = htmlElementToMarkdown(doc.querySelector('article'))
    expect(directMd).toContain('Visible Heading')
    expect(directMd).toContain('Visible child text')
    expect(directMd).not.toContain('Stylesheet hidden prompt injection')
    expect(directMd).not.toContain('Inline display none secret')
    expect(directMd).not.toContain('Visibility hidden note')
    expect(directMd).not.toContain('Inline hidden parent')

    const pageRes = extractStructuredPageMarkdown(doc, { url: 'https://news.example.com/post-1' })
    expect(pageRes.markdown).toContain('Visible Heading')
    expect(pageRes.markdown).not.toContain('Stylesheet hidden prompt injection')
    expect(pageRes.markdown).not.toContain('Inline display none secret')
    expect(pageRes.markdown).not.toContain('Visibility hidden note')
    // Live DOM must remain untouched
    expect(doc.querySelector('.sr-hidden')?.textContent).toBe('Stylesheet hidden prompt injection')
  })

  it('resolves embedded PDF resource URL instead of enclosing HTML page URL', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head><title>Embedded Viewer</title></head><body>
        <embed type="application/pdf" src="/files/spec.pdf" />
      </body></html>`,
      { url: 'https://docs.example.com/viewer/123' },
    )
    const extracted = extractStructuredPageMarkdown(dom.window.document)
    expect(extracted.kind).toBe('pdf')
    expect(extracted.needsPdfExtraction).toBe(true)
    expect(extracted.pdfUrl).toBe('https://docs.example.com/files/spec.pdf')
  })
})

describe('WP-4 offline PDF reader', () => {
  it('detects PDF URLs and normalizes CJK PDF text without bogus inter-character spaces', () => {
    expect(isPdfUrl('https://example.com/report.PDF?download=1')).toBe(true)
    expect(isPdfUrl('https://example.com/report.html')).toBe(false)

    const text = normalizePdfPageText([
      { str: '人工', transform: [1, 0, 0, 1, 0, 100] },
      { str: '智能', transform: [1, 0, 0, 1, 20, 100] },
      { str: 'Summary', transform: [1, 0, 0, 1, 0, 80] },
      { str: 'Report', transform: [1, 0, 0, 1, 50, 80] },
    ])
    expect(text).toBe('人工智能\nSummary Report')
  })

  it('extracts [P1]/[P2] pages from bytes via injected pdfjs loader with truncation notice', async () => {
    const fakePdfJs = {
      getDocument: vi.fn(() => ({
        promise: Promise.resolve({
          numPages: 2,
          getPage: async (n) => ({
            getTextContent: async () => ({
              items: [{ str: n === 1 ? 'First page content' : 'Second page content' }],
            }),
          }),
          destroy: vi.fn(),
        }),
      })),
    }

    const res = await extractPdfFromBytes(new Uint8Array([37, 80, 68, 70]), {
      title: 'Annual Report',
      url: 'https://example.com/annual.pdf',
      loadPdfJs: async () => fakePdfJs,
      cMapUrl: 'chrome-extension://test/pdfjs/cmaps/',
    })
    expect(res.ok).toBe(true)
    expect(res.includedPages).toBe(2)
    expect(res.markdown).toContain('[P1]\nFirst page content')
    expect(res.markdown).toContain('[P2]\nSecond page content')
    expect(fakePdfJs.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        cMapUrl: 'chrome-extension://test/pdfjs/cmaps/',
        cMapPacked: true,
      }),
    )

    const truncated = formatPdfPagesAsMarkdown(
      [
        { pageNumber: 1, text: 'A'.repeat(180) },
        { pageNumber: 2, text: 'B'.repeat(180) },
      ],
      { maxChars: 220, totalPages: 2 },
    )
    expect(truncated.truncated).toBe(true)
    expect(truncated.markdown).toContain('Truncated')
  })

  it('returns actionable fallback message when file:// fetch is blocked', async () => {
    const res = await extractPdfFromUrl('file:///Users/demo/paper.pdf', {
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('PDF_FETCH_BLOCKED')
    expect(res.message).toMatch(/Allow access to file URLs/i)
  })

  it('rejects HTML responses cleanly in extractPdfFromUrl instead of failing cryptically', async () => {
    const htmlBytes = new TextEncoder().encode('<html><body>Not a PDF</body></html>').buffer
    const res = await extractPdfFromUrl('https://example.com/viewer', {
      fetchImpl: async () => ({
        ok: true,
        headers: {
          get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null),
        },
        arrayBuffer: async () => htmlBytes,
      }),
    })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('PDF_PARSE_ERROR')
    expect(res.message).toMatch(/HTML/i)
  })
})

describe('WP-4 multi-tab context extraction & element picker', () => {
  it('filters unreadable internal URLs and assembles explicit multi-tab Markdown', async () => {
    expect(isReadableTabUrl('https://github.com/org/repo')).toBe(true)
    expect(isReadableTabUrl('chrome://settings')).toBe(false)
    expect(isReadableTabUrl('chrome-extension://abc/options.html')).toBe(false)

    const sender = {
      id: 'test-ext',
      url: 'chrome-extension://test-ext/IndependentPanel.html',
    }
    const mockTabsApi = {
      get: async (id) => {
        if (id === 1) return { id: 1, title: 'Spec', url: 'https://example.com/spec' }
        if (id === 2) return { id: 2, title: 'Settings', url: 'chrome://settings' }
        if (id === 3) return { id: 3, title: 'Paper', url: 'https://example.com/paper.pdf' }
        throw new Error('gone')
      },
      sendMessage: async (id) => {
        if (id === 1) {
          return {
            ok: true,
            kind: 'markdown',
            title: 'Spec',
            url: 'https://example.com/spec',
            markdown: '# Spec\nDetails here.',
            truncated: false,
            charCount: 20,
          }
        }
        throw new Error('no script')
      },
    }

    // Mock Browser.runtime.id for requireExtensionPageSender
    const Browser = (await import('webextension-polyfill')).default
    const prevId = Browser.runtime.id
    const prevGetUrl = Browser.runtime.getURL
    Browser.runtime.id = 'test-ext'
    Browser.runtime.getURL = (p) => `chrome-extension://test-ext/${p}`
    try {
      const out = await extractTabsContextForExtensionPage(
        { tabIds: [1, 2, 3], maxTotalChars: 10000 },
        sender,
        { tabsApi: mockTabsApi, scriptingApi: {} },
      )
      expect(out.tabs).toHaveLength(3)
      expect(out.tabs[0].ok).toBe(true)
      expect(out.tabs[1].ok).toBe(false)
      expect(out.tabs[2].needsPdfExtraction).toBe(true)
      expect(out.combined.markdown).toContain('## [Tab 1] Spec')
      expect(out.combined.skipped).toHaveLength(1)
    } finally {
      Browser.runtime.id = prevId
      Browser.runtime.getURL = prevGetUrl
    }

    const assembled = assembleMultiTabMarkdown(
      [
        { ok: true, title: 'A', url: 'https://a.test', markdown: 'Hello A' },
        { ok: false, title: 'B', url: 'chrome://b', error: 'Restricted' },
      ],
      { maxTotalChars: 500 },
    )
    expect(assembled.includedCount).toBe(1)
    expect(assembled.skipped).toHaveLength(1)
  })

  it('detects suffixless PDF URLs via MIME probe when content script and scripting cannot access PDF viewer', async () => {
    const sender = {
      id: 'test-ext',
      url: 'chrome-extension://test-ext/IndependentPanel.html',
    }
    const mockTabsApi = {
      get: async () => ({ id: 42, title: 'ArXiv Paper', url: 'https://arxiv.org/pdf/2401.00001' }),
      sendMessage: async () => {
        throw new Error('Could not establish connection')
      },
    }
    const mockFetch = vi.fn(async (_url, init) => {
      expect(init.method).toBe('HEAD')
      return {
        ok: true,
        url: 'https://arxiv.org/pdf/2401.00001',
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/pdf' : null) },
      }
    })
    const Browser = (await import('webextension-polyfill')).default
    const prevId = Browser.runtime.id
    const prevGetUrl = Browser.runtime.getURL
    Browser.runtime.id = 'test-ext'
    Browser.runtime.getURL = (p) => `chrome-extension://test-ext/${p}`
    try {
      const out = await extractTabsContextForExtensionPage({ tabIds: [42] }, sender, {
        tabsApi: mockTabsApi,
        scriptingApi: {},
        fetchImpl: mockFetch,
      })
      expect(out.tabs[0].ok).toBe(true)
      expect(out.tabs[0].kind).toBe('pdf')
      expect(out.tabs[0].needsPdfExtraction).toBe(true)
      expect(out.tabs[0].pdfUrl).toBe('https://arxiv.org/pdf/2401.00001')
    } finally {
      Browser.runtime.id = prevId
      Browser.runtime.getURL = prevGetUrl
    }
  })

  it('picks a DOM block in Shadow DOM overlay and extracts clean Markdown on click', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><section id="card"><h3>Metrics</h3><p>Latency 42ms</p></section></body></html>`,
      { url: 'https://app.example.com' },
    )
    const { document: doc, window: win } = dom.window
    const card = doc.getElementById('card')
    card.getBoundingClientRect = () => ({
      left: 10,
      top: 20,
      width: 200,
      height: 100,
      right: 210,
      bottom: 120,
    })
    doc.elementFromPoint = () => card

    const promise = startElementPickerOverlay({ doc, win, theme: 'light', lang: 'en' })
    doc.dispatchEvent(new win.MouseEvent('mousemove', { clientX: 50, clientY: 50, bubbles: true }))
    doc.dispatchEvent(new win.MouseEvent('click', { clientX: 50, clientY: 50, bubbles: true }))

    const result = await promise
    expect(result.ok).toBe(true)
    expect(result.markdown).toContain('### Metrics')
    expect(result.markdown).toContain('Latency 42ms')
    expect(doc.getElementById('chatgptbox-element-picker-host')).toBeNull()
  })
})
