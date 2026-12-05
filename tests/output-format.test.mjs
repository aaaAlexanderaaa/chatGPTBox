/* eslint-env node */
import fs from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  formatOutputContent,
  parseOutputFormat,
  projectChatgptConversationSnapshot,
  projectChatgptRefreshResult,
  projectChatgptTurnStatus,
  projectEngineConversation,
  projectEngineRun,
  readHeaderFormat,
  readQueryFormat,
  resolveOutputFormat,
  safeHtmlToMarkdown,
} from '../scripts/lib/output-format.mjs'
import { handleEngineHttp } from '../scripts/lib/engine-http.mjs'
import { renderChatgptWebGenuiResult } from '../src/services/clients/chatgpt-web/genui.mjs'
import {
  extractChatgptWebMessagePresentation,
  formatChatgptWebConversationSnapshot,
} from '../src/services/clients/chatgpt-web/conversation-state.mjs'
import { staticComponentsMessage } from './fixtures/genui-components.mjs'
import { mixedNativeWidgetsMessage, nativeWidgetMessage } from './fixtures/genui-client-widgets.mjs'
import { draftsCredential } from './helpers/drafts-credential.mjs'
import { createDraftsFileManager } from './helpers/drafts-file-manager.mjs'

describe('output format parameter resolution', () => {
  it('defaults to markdown and accepts markdown or safe-html', () => {
    expect(resolveOutputFormat()).toBe('markdown')
    expect(resolveOutputFormat({ query: 'markdown' })).toBe('markdown')
    expect(resolveOutputFormat({ query: 'safe-html' })).toBe('safe-html')
    expect(resolveOutputFormat({ header: 'safe-html', body: 'safe-html' })).toBe('safe-html')
    expect(readQueryFormat(new URLSearchParams(''))).toBeUndefined()
    expect(readQueryFormat(new URLSearchParams('format=safe-html'))).toBe('safe-html')
    expect(readHeaderFormat({})).toBeUndefined()
    expect(readHeaderFormat({ 'x-chatgptbox-output-format': 'safe-html' })).toBe('safe-html')
  })

  it('rejects invalid, empty, or conflicting format values', () => {
    expect(() => parseOutputFormat('')).toThrow(/PARAMETER_UNSUPPORTED|must be one of/i)
    expect(() => parseOutputFormat('html')).toThrow(/must be one of/i)
    expect(() => parseOutputFormat(123)).toThrow(/must be one of/i)
    expect(() => resolveOutputFormat({ query: '' })).toThrow(/must be one of/i)
    expect(() => resolveOutputFormat({ query: 'markdown', body: 'safe-html' })).toThrow(
      /Conflicting output format/i,
    )
    expect(() => readQueryFormat(new URLSearchParams('format=markdown&format=safe-html'))).toThrow(
      /Conflicting output format/i,
    )
  })
})

describe('safe-html to Markdown conversion', () => {
  it('converts full ChatGPT GenUI static components into clean GFM Markdown', () => {
    const rendered = renderChatgptWebGenuiResult(staticComponentsMessage())
    expect(rendered.format).toBe('html')

    const projected = formatOutputContent(rendered.text, { sourceFormat: 'safe-html' })
    expect(projected.converted).toBe(true)
    expect(projected.format).toBe('markdown')

    const md = projected.content
    expect(md).not.toContain('<div class="chatgptbox-genui')
    expect(md).not.toContain('<table')
    expect(md).toContain('### Metric card')
    expect(md).toContain('Inline **emphasis**')
    expect(md).toContain('> Quoted observation')
    expect(md).toContain('First line\nSecond line')
    expect(md).toContain('Underlined\n\n~~Previous value~~')
    expect(md).toContain('| Category | Value |\n| --- | ---: |\n| Alpha | 12 |\n| Beta | 18 |')
    expect(md).toContain('| Grouped header |  |\n| --- | ---: |\n| Group | 12 |\n|  | 18 |')
    expect(md).toContain('3. First conclusion\n    Supporting detail\n4. Second conclusion')
    expect(md).toContain('```js\nconst value = "<safe>";\nconsole.log(value);\n```')
    expect(md).toContain('**Sample subject**\n\nOpening line\nClosing line')
    expect(md).toContain(
      '[**Sample report**](https://example.com/report) — Example\nA resolved source summary.',
    )
  })

  it('converts ChatGPT charts, citations, rows, and mixed widgets without HTML wrappers', () => {
    const rendered = renderChatgptWebGenuiResult(mixedNativeWidgetsMessage())
    const { content: md } = formatOutputContent(rendered.text, { sourceFormat: 'safe-html' })

    expect(md).not.toContain('data-chatgptbox-chart')
    expect(md).not.toContain('<details')
    expect(md).not.toContain('<div class="chatgptbox-genui')
    expect(md).toContain('### Synthetic chart')
    expect(md).toContain('| category | amount |\n| --- | --- |\n| Alpha | 20 |\n| Beta | 60 |')
    expect(md).toContain('Unit: sample')
    expect(md).toContain('**Synthetic subject**')
    expect(md).toContain('收件人：reader@example.com')
    expect(md).toContain('| 地点 | 地址 | 纬度 | 经度 | 说明 |')
    expect(md).toContain('Walk to Place A')
    expect(md).toContain('你好')

    const citedMsg = {
      metadata: {
        model_dil_v2: {
          code: 'DIL.render(__dil.jsx(__dil.Fragment,null,__dil.jsx("row",{gap:2},__dil.jsx("badge",{label:"OK"}),__dil.jsx("text",{inline:true,strong:true},"Status")),__dil.jsx("text",null,"Source",__dil.jsx(Cite,{__resolutionId:"s1"}))));',
          constants: {},
          appData: {
            opGenui: {
              componentResults: {
                s1: {
                  safe_urls: ['https://example.com/news'],
                  state: {
                    items: [{ url: 'https://example.com/news', source_label: 'Example' }],
                  },
                },
              },
            },
          },
        },
      },
    }
    const cited = formatOutputContent(renderChatgptWebGenuiResult(citedMsg).text, {
      sourceFormat: 'safe-html',
    })
    expect(cited.content).toBe('OK **Status**\n\nSource [Example](https://example.com/news)')
  })

  it('replaces embedded GenUI widgets while preserving surrounding Markdown and literal code fences', () => {
    const message = nativeWidgetMessage()
    delete message.metadata.model_dil_v2
    message.content.parts[0] = [
      '😀',
      '',
      '# Heading with `model_dil_v2`',
      '',
      'Math guard: if x < y and a > b',
      '',
      message.content.parts[0],
      '',
      'Inline literal: `<div class="chatgptbox-genui">inline</div>`',
      '',
      '```html',
      '<div class="chatgptbox-genui">literal code fence</div>',
      '```',
    ].join('\n')

    const presentation = extractChatgptWebMessagePresentation(message)
    const { content: md, converted } = formatOutputContent(presentation.text, {
      sourceFormat: 'safe-html',
    })

    expect(converted).toBe(true)
    expect(md).toContain('😀')
    expect(md).toContain('# Heading with `model_dil_v2`')
    expect(md).toContain('Math guard: if x < y and a > b')
    expect(md).toContain('| category | amount |\n| --- | --- |\n| Alpha | 20 |\n| Beta | 60 |')
    expect(md).toContain('Inline literal: `<div class="chatgptbox-genui">inline</div>`')
    expect(md).toContain('```html\n<div class="chatgptbox-genui">literal code fence</div>\n```')
    expect(md).not.toContain('data-chatgptbox-chart')
  })

  it('leaves plain Markdown untouched even when it discusses GenUI tags in code', () => {
    const plain =
      'Use `<div class="chatgptbox-genui">demo</div>` only for preview.\n\n```html\n<div class="chatgptbox-genui">box</div>\n```'
    const result = formatOutputContent(plain, { sourceFormat: 'markdown' })
    expect(result.converted).toBe(false)
    expect(result.content).toBe(plain)
  })

  it('converts Gemini Web safe-html (tables, nested tables, dl, code, callouts) cleanly', () => {
    const geminiHtml = [
      '<p>Compare <strong>snake_case_name</strong><br>with <code>x_1 + y_2</code></p>',
      '<div><strong>Note</strong><p>Callout body</p></div>',
      '<ul><li>First</li><li>Second</li></ul>',
      '<table><tr><td>Model</td><td>Score</td></tr><tr><td>Gemini</td><td>98</td></tr></table>',
      '<table><tr><td>Feature</td><td>Details</td></tr><tr><td>Matrix</td><td><table><tr><td>K</td><td>V</td></tr><tr><td>a</td><td>1</td></tr></table></td></tr></table>',
      '<dl><dt>Term A</dt><dd>Definition A</dd><dt>Term B</dt><dd><p>Para 1</p><p>Para 2</p></dd></dl>',
      '<pre><code>const fence = "```";\nconsole.log(fence);</code></pre>',
    ].join('')

    const md = safeHtmlToMarkdown(geminiHtml)
    expect(md).toContain('Compare **snake_case_name**\nwith `x_1 + y_2`')
    expect(md).not.toContain('snake\\_case\\_name')
    expect(md).toContain('**Note**\n\nCallout body')
    expect(md).toContain('- First\n- Second')
    expect(md).toContain('| Model | Score |\n| --- | --- |\n| Gemini | 98 |')
    expect(md).toContain('- **Feature**: Matrix')
    expect(md).toContain('| K | V |\n| --- | --- |\n| a | 1 |')
    expect(md).toContain('**Term A**: Definition A')
    expect(md).toContain('**Term B**\n\nPara 1\n\nPara 2')
    expect(md).toContain('````\nconst fence = "```";\nconsole.log(fence);\n````')
  })
})

describe('response payload projections', () => {
  it('projects engine runs, conversations, snapshots, refreshes, and turn status by format', () => {
    const genuiHtml = renderChatgptWebGenuiResult(staticComponentsMessage()).text
    const run = {
      contractVersion: 1,
      runId: 'run-1',
      engineId: 'geminiweb',
      phase: 'settled',
      outcome: 'completed',
      result: { version: 1, format: 'safe-html', content: '<p>Hello <strong>Gemini</strong></p>' },
      preview: { version: 1, format: 'safe-html', content: '<p>Partial</p>' },
    }
    const mdRun = projectEngineRun(run, 'markdown')
    expect(mdRun.result).toEqual({ version: 1, format: 'markdown', content: 'Hello **Gemini**' })
    expect(mdRun.preview).toEqual({ version: 1, format: 'markdown', content: 'Partial' })
    expect(projectEngineRun(run, 'safe-html')).toBe(run)

    const geminiConversation = {
      conversationId: 'c_12345678',
      messages: [
        { role: 'user', content: '<p>keep literal user html</p>' },
        { role: 'assistant', content: '<p>Answer <strong>one</strong></p>', completed: true },
        { role: 'assistant', content: '<p>Unsupported</p>', supported: false },
      ],
    }
    const mdGeminiConv = projectEngineConversation(geminiConversation, {
      engineId: 'geminiweb',
      targetFormat: 'markdown',
    })
    expect(mdGeminiConv.messages[0].content).toBe('<p>keep literal user html</p>')
    expect(mdGeminiConv.messages[1].content).toBe('Answer **one**')
    expect(mdGeminiConv.messages[2].content).toBe('<p>Unsupported</p>')
    expect(
      projectEngineConversation(geminiConversation, {
        engineId: 'geminiweb',
        targetFormat: 'safe-html',
      }),
    ).toBe(geminiConversation)

    const snapshot = formatChatgptWebConversationSnapshot({
      conversation_id: 'conv-1',
      current_node: 'demo-answer',
      mapping: {
        user: {
          id: 'user',
          parent: null,
          children: ['demo-answer'],
          message: {
            id: 'user',
            author: { role: 'user' },
            content: {
              content_type: 'text',
              parts: ['<div class="chatgptbox-genui">user literal</div>'],
            },
          },
        },
        'demo-answer': {
          id: 'demo-answer',
          parent: 'user',
          children: [],
          message: staticComponentsMessage(),
        },
      },
    })
    const mdSnapshot = projectChatgptConversationSnapshot(snapshot, 'markdown')
    expect(mdSnapshot.messages[0].text).toBe('<div class="chatgptbox-genui">user literal</div>')
    expect(mdSnapshot.messages[1].text).not.toContain('<div class="chatgptbox-genui')
    expect(mdSnapshot.messages[1].text).toContain('### Metric card')
    expect(mdSnapshot.messages[1].rendering.format).toBe('markdown')
    expect(mdSnapshot.message.text).toBe(mdSnapshot.messages[1].text)
    expect(projectChatgptConversationSnapshot(snapshot, 'safe-html')).toBe(snapshot)

    const refresh = {
      conversationId: 'conv-1',
      text: genuiHtml,
      conversation: snapshot,
      resume: { message: { text: genuiHtml, rendering: { format: 'html' } } },
    }
    const mdRefresh = projectChatgptRefreshResult(refresh, 'markdown')
    expect(mdRefresh.text).not.toContain('<div class="chatgptbox-genui')
    expect(mdRefresh.text).toContain('### Metric card')
    expect(mdRefresh.resume.message.text).toContain('### Metric card')

    const turn = { status: 'completed', text: genuiHtml }
    expect(projectChatgptTurnStatus(turn, 'markdown').text).not.toContain(
      '<div class="chatgptbox-genui',
    )
    expect(projectChatgptTurnStatus(turn, 'safe-html').text).toBe(genuiHtml)
  })
})

describe('engine HTTP handler format defaults and opt-in', () => {
  async function invokeEngineHttp(method, rawUrl, { headers = {}, body = '', callResult } = {}) {
    const url = new URL(rawUrl, 'http://127.0.0.1:18080')
    let statusCode, responseHeaders, responseBody
    const res = {
      setHeader() {},
      writeHead(code, hdrs) {
        statusCode = code
        responseHeaders = hdrs
      },
      end(chunk) {
        responseBody = chunk
      },
    }
    const calls = []
    await handleEngineHttp({ method, headers, engineCallerRole: 'api' }, res, url, {
      readBody: async () => body,
      begin: () => ({ kind: 'new', record: { operationId: 'op-1' } }),
      ledger: { complete() {}, abort() {}, ambiguous() {} },
      replay: () => {},
      call: async (command) => {
        calls.push(command)
        return callResult
      },
    })
    return { statusCode, headers: responseHeaders, body: JSON.parse(responseBody), calls }
  }

  it('defaults /runs/:id, /runs/:id/recover, and /engines/:id/conversations/:ref to markdown and supports safe-html opt-in', async () => {
    const runValue = {
      contractVersion: 1,
      runId: 'run-g1',
      engineId: 'geminiweb',
      phase: 'settled',
      outcome: 'completed',
      result: { version: 1, format: 'safe-html', content: '<p>Hello <strong>world</strong></p>' },
    }
    const defaultRun = await invokeEngineHttp('GET', '/runs/run-g1', { callResult: runValue })
    expect(defaultRun.statusCode).toBe(200)
    expect(defaultRun.headers['X-ChatGPTBox-Output-Format']).toBe('markdown')
    expect(defaultRun.body.result).toEqual({
      version: 1,
      format: 'markdown',
      content: 'Hello **world**',
    })

    const htmlRun = await invokeEngineHttp('GET', '/runs/run-g1?format=safe-html', {
      callResult: runValue,
    })
    expect(htmlRun.statusCode).toBe(200)
    expect(htmlRun.headers['X-ChatGPTBox-Output-Format']).toBe('safe-html')
    expect(htmlRun.body.result.format).toBe('safe-html')
    expect(htmlRun.body.result.content).toBe('<p>Hello <strong>world</strong></p>')

    const recoveredDefault = await invokeEngineHttp('POST', '/runs/run-g1/recover', {
      body: '{}',
      callResult: runValue,
    })
    expect(recoveredDefault.body.result.format).toBe('markdown')
    expect(recoveredDefault.body.result.content).toBe('Hello **world**')

    const recoveredHtml = await invokeEngineHttp('POST', '/runs/run-g1/recover', {
      body: JSON.stringify({ format: 'safe-html' }),
      callResult: runValue,
    })
    expect(recoveredHtml.body.result.format).toBe('safe-html')

    const convValue = {
      conversationId: 'c_12345678',
      messages: [
        { role: 'user', content: 'Question' },
        { role: 'assistant', content: '<p>Gemini <code>answer</code></p>', completed: true },
      ],
    }
    const defaultConv = await invokeEngineHttp(
      'GET',
      '/engines/geminiweb/conversations/conv-ref?limit=10',
      { callResult: convValue },
    )
    expect(defaultConv.body.messages[1].content).toBe('Gemini `answer`')

    const htmlConv = await invokeEngineHttp(
      'GET',
      '/engines/geminiweb/conversations/conv-ref?limit=10&format=safe-html',
      { callResult: convValue },
    )
    expect(htmlConv.body.messages[1].content).toBe('<p>Gemini <code>answer</code></p>')
    expect(htmlConv.calls[0].payload.query).not.toHaveProperty('format')

    const invalid = await invokeEngineHttp('GET', '/runs/run-g1?format=xml', {
      callResult: runValue,
    })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.calls).toHaveLength(0)

    const conflicting = await invokeEngineHttp('POST', '/runs/run-g1/recover?format=markdown', {
      body: JSON.stringify({ format: 'safe-html' }),
      callResult: runValue,
    })
    expect(conflicting.statusCode).toBe(400)
    expect(conflicting.calls).toHaveLength(0)
  })
})

describe('Drafts actions explicitly request safe-html', () => {
  function runDraftsScript(scriptName, content, respond) {
    const source = fs.readFileSync(
      new URL(`../docs/drafts/scripts/${scriptName}`, import.meta.url),
      'utf8',
    )
    const requests = []
    const draft = { content, update: vi.fn() }
    vm.runInNewContext(source, {
      draft,
      app: { displayErrorMessage: vi.fn(), displaySuccessMessage: vi.fn() },
      Credential: draftsCredential,
      FileManager: createDraftsFileManager(),
      HTTP: {
        create: () => ({
          request(req) {
            requests.push(JSON.parse(JSON.stringify(req)))
            return respond(req)
          },
        }),
      },
    })
    return { draft, requests }
  }

  it('sends format=safe-html from ChatGPT Get, ChatGPT Send refresh, and Gemini Get/history', () => {
    const chatgptNote = [
      '# Thread',
      'Conversation ID: conv-1',
      '## Waiting Reply',
      '<!-- chatgptbox-waiting-reply:start {"conversationId":"conv-1"} -->',
      '<!-- chatgptbox-waiting-reply:end -->',
    ].join('\n')
    const snapshot = {
      conversationId: 'conv-1',
      title: 'Thread',
      pending: false,
      messages: [
        { role: 'user', messageId: 'u1', text: 'Hi' },
        { role: 'assistant', messageId: 'a1', text: '<div class="chatgptbox-genui">Card</div>' },
      ],
      message: { text: '<div class="chatgptbox-genui">Card</div>', isFinal: true },
    }

    const chatgptGet = runDraftsScript(
      'action-2-open-checked-conversation.js',
      chatgptNote,
      () => ({
        success: true,
        statusCode: 200,
        responseData: snapshot,
      }),
    )
    expect(new URL(chatgptGet.requests[0].url).searchParams.get('format')).toBe('safe-html')

    const chatgptRefresh = runDraftsScript('action-3-send-waiting-reply.js', chatgptNote, () => ({
      success: true,
      statusCode: 200,
      responseData: { conversation: snapshot, pending: false },
    }))
    expect(chatgptRefresh.requests[0].url).toContain('/chatgpt/conversations/conv-1/refresh')
    expect(chatgptRefresh.requests[0].data.format).toBe('safe-html')

    const geminiMeta = {
      version: 3,
      engineId: 'geminiweb',
      id: 'abcdefghijklmnop',
      kind: 'conversation',
      title: 'Gemini',
      conversationRef: 'conversation-1',
      pending: {
        key: 'drafts-1-abcdefghijklmnop',
        query: 'Question',
        request: {
          contractVersion: 1,
          operation: 'generation.start',
          input: { prompt: 'Question' },
        },
        runId: 'run-g1',
      },
    }
    const geminiPendingNote = [
      '# Gemini',
      `<!-- chatgptbox-${geminiMeta.id}-history:start -->`,
      `<!-- chatgptbox-${geminiMeta.id}-pending:start -->`,
      '## USER\n\nQuestion\n\n## ASSISTANT (pending)\n\nWaiting',
      `<!-- chatgptbox-${geminiMeta.id}-pending:end -->`,
      `<!-- chatgptbox-${geminiMeta.id}-history:end -->`,
      '## Waiting Reply',
      `<!-- chatgptbox-${geminiMeta.id}-waiting:start -->`,
      `<!-- chatgptbox-${geminiMeta.id}-waiting:end -->`,
      `<!-- chatgptbox-document:${JSON.stringify(geminiMeta)} -->`,
    ].join('\n')

    const geminiRecover = runDraftsScript(
      'action-2-open-checked-conversation.js',
      geminiPendingNote,
      (req) => ({
        success: true,
        statusCode: 200,
        responseData: req.url.includes('/recover')
          ? {
              engineId: 'geminiweb',
              runId: 'run-g1',
              phase: 'settled',
              outcome: 'completed',
              submission: 'accepted',
              resultAvailability: 'available',
              result: { version: 1, format: 'safe-html', content: '<p>Recovered</p>' },
            }
          : {
              engineId: 'geminiweb',
              runId: 'run-g1',
              phase: 'settled',
              outcome: 'completed',
              submission: 'accepted',
              resultAvailability: 'recoverable',
            },
      }),
    )
    expect(new URL(geminiRecover.requests[0].url).searchParams.get('format')).toBe('safe-html')
    expect(new URL(geminiRecover.requests[1].url).searchParams.get('format')).toBe('safe-html')

    const geminiHistoryMeta = {
      version: 3,
      engineId: 'geminiweb',
      id: 'abcdefghijklmnop',
      kind: 'conversation',
      title: 'Gemini',
      conversationRef: 'conversation-1',
    }
    const geminiHistoryNote = [
      '# Gemini',
      `<!-- chatgptbox-${geminiHistoryMeta.id}-history:start -->`,
      `<!-- chatgptbox-${geminiHistoryMeta.id}-history:end -->`,
      '## Waiting Reply',
      `<!-- chatgptbox-${geminiHistoryMeta.id}-waiting:start -->`,
      `<!-- chatgptbox-${geminiHistoryMeta.id}-waiting:end -->`,
      `<!-- chatgptbox-document:${JSON.stringify(geminiHistoryMeta)} -->`,
    ].join('\n')

    const geminiHistory = runDraftsScript(
      'action-2-open-checked-conversation.js',
      geminiHistoryNote,
      () => ({
        success: true,
        statusCode: 200,
        responseData: {
          conversationId: 'c_12345678',
          conversationRef: 'conversation-1',
          conversationRevision: 1,
          serverHead: 'turn-1',
          messages: [
            { role: 'user', content: 'Q' },
            { role: 'assistant', content: '<p>HTML answer</p>', completed: true, supported: true },
          ],
        },
      }),
    )
    expect(new URL(geminiHistory.requests[0].url).searchParams.get('format')).toBe('safe-html')
  })
})

describe('Markdown projection fidelity regressions', () => {
  it('preserves trailing whitespace and consecutive blank lines inside fenced code blocks', () => {
    const pythonCode = 's = """line1   \n\n\nline2\t\n"""\n'
    const message = {
      metadata: {
        model_dil_v2: {
          code: 'DIL.render(__dil.jsx(()=>{const __dilConstants=DIL.useConstants();return __dil.jsx(CodeBlock,{language:"python",content:__dilConstants["code"]});}));',
          constants: { code: pythonCode },
        },
      },
    }
    const rendered = renderChatgptWebGenuiResult(message)
    const projected = formatOutputContent(rendered.text, { sourceFormat: 'safe-html' })
    expect(projected.converted).toBe(true)
    expect(projected.content).toBe('```python\ns = """line1   \n\n\nline2\t\n"""\n```')

    const geminiHtml = [
      '<p>Intro   </p>',
      '<div></div>',
      '<p>Next</p>',
      '<pre><code class="language-diff"> context\n \n\n\n+added  \n</code></pre>',
      '<blockquote><pre><code class="language-text">a  \n\n\nb\n</code></pre></blockquote>',
      '<p>Outro   </p>',
    ].join('\n\n\n\n')
    const geminiMd = safeHtmlToMarkdown(geminiHtml)
    expect(geminiMd).toContain('Intro\n\nNext')
    expect(geminiMd).not.toContain('Intro   ')
    expect(geminiMd).not.toContain('Outro   ')
    expect(geminiMd).toContain('```diff\n context\n \n\n\n+added  \n```')
    expect(geminiMd).toContain('> ```text\n> a  \n> \n> \n> b\n> ```')
  })

  it('preserves all 512 supported GenUI table data rows plus header and flags oversized tables', () => {
    const rows = Array.from({ length: 512 }, (_, idx) => ({
      id: `record-${idx + 1}`,
      value: String(idx + 1),
    }))
    const message = {
      metadata: {
        model_dil_v2: {
          code: 'DIL.render(__dil.jsx(()=>{const __dilConstants=DIL.useConstants();return __dil.jsx("table",{columns:__dilConstants["columns"],rows:__dilConstants["rows"]});}));',
          constants: {
            columns: [
              { key: 'id', label: 'ID' },
              { key: 'value', label: 'Value' },
            ],
            rows,
          },
        },
      },
    }
    const rendered = renderChatgptWebGenuiResult(message)
    expect(rendered.text).toContain('record-512')

    const projected = formatOutputContent(rendered.text, { sourceFormat: 'safe-html' })
    expect(projected.content).toContain('| ID | Value |')
    expect(projected.content).toContain('| record-1 | 1 |')
    expect(projected.content).toContain('| record-512 | 512 |')
    expect(projected.content).not.toContain('Table truncated')

    const bodyHtml = Array.from(
      { length: 514 },
      (_, idx) => `<tr><td>row-${idx + 1}</td></tr>`,
    ).join('')
    const oversizedHtml = `<table><thead><tr><th>Name</th></tr></thead><tbody>${bodyHtml}</tbody></table>`
    const oversizedMd = safeHtmlToMarkdown(oversizedHtml)
    expect(oversizedMd).toContain('| row-512 |')
    expect(oversizedMd).not.toContain('| row-513 |')
    expect(oversizedMd).toContain('Table truncated: 2 additional rows omitted')
  })
})
