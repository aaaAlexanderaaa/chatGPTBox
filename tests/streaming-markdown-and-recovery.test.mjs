import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'
import {
  extractTableCsv,
  extractTableMarkdown,
  splitStreamingMarkdownBlocks,
} from '../src/components/MarkdownRender/markdown-blocks.mjs'
import { classifyErrorRecovery } from '../src/components/ErrorRecoveryCard/index.jsx'
import { SETTINGS_SEARCH_ITEMS } from '../src/options/settings-search-index.mjs'

describe('WP-7 incremental streaming Markdown block splitter', () => {
  it('splits completed paragraphs cleanly so prefix blocks remain identical during streaming', () => {
    const chunk1 = '# Overview\n\nFirst paragraph complete.\n\nSecond paragraph start'
    const chunk2 =
      '# Overview\n\nFirst paragraph complete.\n\nSecond paragraph start with more tokens'
    const b1 = splitStreamingMarkdownBlocks(chunk1)
    const b2 = splitStreamingMarkdownBlocks(chunk2)
    expect(b1).toHaveLength(3)
    expect(b2).toHaveLength(3)
    // Prefix blocks are strictly identical so React.memo skips re-parsing them
    expect(b1[0]).toBe(b2[0])
    expect(b1[1]).toBe(b2[1])
    expect(b2[2]).toContain('with more tokens')
  })

  it('keeps blank lines inside open code fences, <think> blocks, and $$ math blocks intact', () => {
    const md = [
      'Intro text.',
      '',
      '```js',
      'const a = 1',
      '',
      'const b = 2',
      '```',
      '',
      '<think>',
      'Step 1',
      '',
      'Step 2',
      '</think>',
      '',
      'Final answer.',
    ].join('\n')

    const blocks = splitStreamingMarkdownBlocks(md)
    expect(blocks).toHaveLength(4)
    expect(blocks[1]).toContain('const a = 1\n\nconst b = 2')
    expect(blocks[2]).toContain('Step 1\n\nStep 2')
    expect(blocks[3]).toBe('Final answer.')
  })

  it('keeps an unclosed trailing fence in the active tail block while streaming', () => {
    const streaming = 'Done paragraph.\n\n```python\ndef foo():\n\n    return 42'
    const blocks = splitStreamingMarkdownBlocks(streaming)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toBe('Done paragraph.')
    expect(blocks[1]).toContain('def foo():\n\n    return 42')
  })
})

describe('WP-7 DOM table CSV & Markdown extraction', () => {
  it('exports RFC-4180 escaped CSV and clean GFM Markdown from a rendered table', () => {
    const dom = new JSDOM(`<table>
      <thead><tr><th>Model</th><th>Notes</th></tr></thead>
      <tbody>
        <tr><td>GPT-4.1</td><td>Fast, "quoted"</td></tr>
        <tr><td>Claude</td><td>A | B</td></tr>
      </tbody>
    </table>`)
    const table = dom.window.document.querySelector('table')
    expect(extractTableCsv(table)).toBe('Model,Notes\nGPT-4.1,"Fast, ""quoted"""\nClaude,A | B')
    expect(extractTableMarkdown(table)).toBe(
      '| Model | Notes |\n| --- | --- |\n| GPT-4.1 | Fast, "quoted" |\n| Claude | A \\| B |',
    )
  })
})

describe('WP-7 inline actionable error recovery classifier', () => {
  it('classifies auth, API key, rate-limit, local Ollama, and uncertain write hold accurately', () => {
    const cgAuth = classifyErrorRecovery('CHATGPT_WEB_TOKEN_EXPIRED: please login')
    expect(cgAuth.kind).toBe('web-auth')
    expect(cgAuth.loginUrl).toBe('https://chatgpt.com')

    const apiKey = classifyErrorRecovery('401 Unauthorized: invalid_api_key')
    expect(apiKey.kind).toBe('api-auth')
    expect(apiKey.settingsTab).toBe('engines')
    expect(apiKey.canAutoRetry).toBe(false)

    const ollama = classifyErrorRecovery(
      'Failed to fetch http://127.0.0.1:11434/v1/chat/completions',
    )
    expect(ollama.kind).toBe('local-offline')
    expect(ollama.command).toBe('ollama serve')

    const hold = classifyErrorRecovery('Uncertain write hold: inspect before continuing')
    expect(hold.kind).toBe('write-hold')
    expect(hold.canAutoRetry).toBe(false)

    const rate = classifyErrorRecovery('HTTP 429 Too Many Requests')
    expect(rate.kind).toBe('transient')
    expect(rate.canAutoRetry).toBe(true)
  })
})

describe('WP-7 Settings Center search index completeness', () => {
  it('indexes all new browser-assistant configuration keys', () => {
    const keys = new Set(SETTINGS_SEARCH_ITEMS.map((item) => item.configKey).filter(Boolean))
    for (const requiredKey of [
      'selectionTriggerMode',
      'inputDraftGuardEnabled',
      'fastEngineSelection',
      'deepEngineSelection',
      'redactionEnabledSites',
      'outboundRedactionMode',
      'localFallbackEngine',
      'mutedSites',
    ]) {
      expect(keys.has(requiredKey)).toBe(true)
    }
  })
})
