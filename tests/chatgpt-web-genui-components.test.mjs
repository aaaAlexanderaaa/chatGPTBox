/* eslint-env node */
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import remarkMath from 'remark-math'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import { renderChatgptWebGenuiResult } from '../src/services/clients/chatgpt-web/genui.mjs'
import {
  extractChatgptWebMessagePresentation,
  formatChatgptWebConversationSnapshot,
} from '../src/services/clients/chatgpt-web/conversation-state.mjs'
import { createChatgptWebResumeDeltaAccumulator } from '../src/services/clients/chatgpt-web/resume-delta.mjs'
import { sanitizeMarkdownTree } from '../src/components/MarkdownRender/sanitize-markdown-tree.mjs'
import { clientWidgetMessage, staticComponentsMessage } from './fixtures/genui-components.mjs'

function resultFor(code) {
  const message = staticComponentsMessage()
  message.metadata.model_dil_v2.code = code
  return renderChatgptWebGenuiResult(message)
}

function sanitizedTree(html, allowKatexStyles) {
  const processor = unified().use(remarkParse)
  if (allowKatexStyles) processor.use(remarkMath)
  processor.use(remarkGfm).use(remarkBreaks).use(remarkRehype, { allowDangerousHtml: true })
  if (allowKatexStyles) processor.use(rehypeKatex)
  processor
    .use(rehypeRaw)
    .use(rehypeHighlight, { detect: true, ignoreMissing: true })
    .use(sanitizeMarkdownTree, { allowKatexStyles })
  return processor.runSync(processor.parse(html))
}

function elements(tree, tag) {
  const found = []
  function visit(node) {
    if (node.tagName === tag) found.push(node)
    node.children?.forEach(visit)
  }
  visit(tree)
  return found
}

describe('static GenUI component adapters', () => {
  it.each([false, true])(
    'resolves native client code widgets without losing neighboring components (math=%s)',
    (math) => {
      const message = clientWidgetMessage()
      const result = renderChatgptWebGenuiResult(message)
      expect(result).toMatchObject({ format: 'html', status: 'rendered' })
      const tree = sanitizedTree(result.text, math)
      const codes = elements(tree, 'code')
      expect(codes).toHaveLength(1)
      const textContent = (node) => node.value ?? (node.children || []).map(textContent).join('')
      expect(textContent(codes[0])).toBe(message.metadata.model_dil_v2.constants.code)
      expect(elements(tree, 'table')).toHaveLength(2)
      expect(result.text).toContain('Sample subject')
      expect(result.text).toContain('End of component demonstration')
    },
  )

  it.each(['original Markdown', 'unsupported widget', 'unsupported expression'])(
    'preserves client widget source text in %s',
    (mode) => {
      const message = clientWidgetMessage()
      const dil = message.metadata.model_dil_v2
      if (mode === 'original Markdown') delete message.metadata.model_dil_v2
      else if (mode === 'unsupported widget') {
        message.metadata.content_references[1].data.widget_type = 'future_widget'
      } else dil.code = 'DIL.render(__dil.jsx("text",null,unknownCall()));'
      const result = extractChatgptWebMessagePresentation(message)
      if (mode === 'unsupported widget') {
        expect(result.rendering).toMatchObject({ status: 'partial', localFallbacks: 1 })
        const codes = elements(sanitizedTree(result.text, false), 'code')
        const textContent = (node) => node.value ?? (node.children || []).map(textContent).join('')
        expect(textContent(codes[0])).toBe(dil.constants.code)
        expect(result.text).toContain('End of component demonstration')
      } else expect(result.text).toBe(dil.fallbackMarkdown)
    },
  )

  it.each(['unresolved', 'missing widget', 'wrong reference', 'invalid index', 'invalid content'])(
    'retains fallback code when native widget data is %s',
    (mode) => {
      const message = clientWidgetMessage()
      const dil = message.metadata.model_dil_v2
      const widget = dil.clientDefinedWidgets['demo-widget']
      if (mode === 'unresolved') widget.status = 'pending'
      if (mode === 'missing widget') delete dil.clientDefinedWidgets['demo-widget']
      if (mode === 'wrong reference') widget.refIndex = 0
      if (mode === 'invalid index') widget.refIndex = 1.5
      if (mode === 'invalid content') message.metadata.content_references[1].data.content = {}
      expect(renderChatgptWebGenuiResult(message)).toMatchObject({
        format: 'markdown',
        status: 'fallback',
        text: dil.fallbackMarkdown,
      })
    },
  )

  it('selects the static text alternative without reading an unused client widget', () => {
    const message = clientWidgetMessage()
    message.metadata.model_dil_v2.constants.widget = { type: 'text', value: 'Static alternative' }
    delete message.metadata.model_dil_v2.clientDefinedWidgets
    const result = renderChatgptWebGenuiResult(message)
    expect(result.status).toBe('rendered')
    expect(result.text).toContain('Static alternative')
    expect(result.text).not.toContain('<pre ')
  })

  it.each(['==', '!=', '<', '+'])(
    'rejects binary %s coercion without invoking constant objects',
    (operator) => {
      const message = clientWidgetMessage()
      let coerced = 0
      message.metadata.model_dil_v2.constants.widget = {
        valueOf() {
          coerced += 1
          return 1
        },
      }
      message.metadata.model_dil_v2.code = `DIL.render(__dil.jsx("text",null,__dilConstants["widget"] ${operator} 1));`
      expect(renderChatgptWebGenuiResult(message).fallbackReason).toBe('unsupported-expression')
      expect(coerced).toBe(0)
    },
  )

  it.each([
    [false, '\n'],
    [true, '\n'],
    [false, '\r\n'],
    [true, '\r\n'],
  ])('preserves code text through Markdown parsing (math=%s, newline=%j)', (math, newline) => {
    const content = [
      '',
      'const a = 1;',
      '',
      'const b = "**bold**";',
      '// <tag> & &#10; `backticks` $math$',
      '',
      '',
    ].join(newline)
    const message = staticComponentsMessage()
    message.metadata.model_dil_v2.constants.code = content
    const tree = sanitizedTree(renderChatgptWebGenuiResult(message).text, math)
    const codes = elements(tree, 'code')
    expect(codes).toHaveLength(1)
    // Pre's copy action reads this code element's textContent, including spans
    // added by syntax highlighting.
    const textContent = (node) => node.value ?? (node.children || []).map(textContent).join('')
    expect(textContent(codes[0])).toBe(content)
  })

  it('keeps data tables, inline text, writing/code blocks and resolved cards in the same answer', () => {
    const result = renderChatgptWebGenuiResult(staticComponentsMessage())
    expect(result).toMatchObject({
      format: 'html',
      status: 'rendered',
      unsupportedComponents: [],
      unsupportedProperties: [],
    })
    expect(result.text).toContain('Alpha')
    expect(result.text).toContain('Beta')
    expect(result.text).toContain('>12</td>')
    expect(result.text).toContain('chatgptbox-genui-align-right')
    expect(result.text).toContain('chatgptbox-genui-inline')
    expect(result.text).toContain('chatgptbox-genui-textAlign-right')
    expect(result.text).toContain('chatgptbox-genui-preserve-whitespace')
    expect(result.text).toContain('<pre ')
    expect(result.text).toContain('&lt;safe&gt;')
    expect(result.text).toContain('Sample subject')
    expect(result.text).toContain('A resolved source summary.')
    expect(result.text).toContain('href="https://example.com/report"')
    expect(result.text).toContain('End of component demonstration')
  })

  it.each(['Cite', 'Citation'])(
    'keeps code and table content when %s uses a single reference',
    (component) => {
      const message = staticComponentsMessage()
      const dil = message.metadata.model_dil_v2
      dil.code = dil.code.replace(
        '__dil.jsx(LinkCard,{__resolutionId:"demo-source"})',
        `__dil.jsx(${component},{ref:"turn1search0",__resolutionId:"demo-source"})`,
      )
      dil.appData.opGenui.componentResults['demo-source'].state.items = [
        { ref_id: 'turn1search0', url: 'https://example.com/report', source_label: 'Example' },
        { ref_id: 'turn1search0', url: 'https://unapproved.example', source_label: 'Unapproved' },
      ]
      const result = renderChatgptWebGenuiResult(message)
      expect(result).toMatchObject({ format: 'html', status: 'rendered' })
      expect(result.text).toContain('href="https://example.com/report"')
      expect(result.text).not.toContain('https://unapproved.example')
      const tree = sanitizedTree(result.text, false)
      expect(elements(tree, 'code')).toHaveLength(1)
      expect(elements(tree, 'table')).toHaveLength(2)
      expect(result.text).toContain('End of component demonstration')
    },
  )

  it.each([false, true])(
    'preserves sections, inherited headers, cell spans, list starts and flow geometry through both pipelines (%s)',
    (allowKatexStyles) => {
      const tree = sanitizedTree(
        renderChatgptWebGenuiResult(staticComponentsMessage()).text,
        allowKatexStyles,
      )
      const headers = elements(tree, 'th')
      expect(headers).toHaveLength(3)
      expect(headers[2].properties).toMatchObject({ colSpan: '2', scope: 'col' })
      expect(elements(tree, 'td').some((node) => String(node.properties.rowSpan) === '2')).toBe(
        true,
      )
      expect(String(elements(tree, 'ol')[0].properties.start)).toBe('3')
      expect(elements(tree, 'li')).toHaveLength(2)
      expect(
        elements(tree, 'span').some((node) =>
          node.properties.className?.includes('chatgptbox-genui-inline'),
        ),
      ).toBe(true)
      expect(
        elements(tree, 'div').some((node) => node.properties.style?.includes('grid-column:span 2')),
      ).toBe(true)
    },
  )

  it('uses an empty label only for a genuinely empty table', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx("table",{columns:[{key:"value",label:"Value"}],rows:[],emptyLabel:"No observations"}));',
    )
    expect(result.status).toBe('rendered')
    expect(result.text).toContain('No observations')
    expect(result.text).toContain('Value')
  })

  it.each([
    ['missing columns', 'rows:[{value:1}]'],
    ['nonarray rows', 'columns:[{key:"value"}],rows:{value:1}'],
    ['invalid key', 'columns:[{key:1}],rows:[]'],
    ['invalid row', 'columns:[{key:"value"}],rows:[null]'],
    ['object cell', 'columns:[{key:"value"}],rows:[{value:{hidden:"content"}}]'],
  ])(
    'falls back instead of silently emitting an empty or incomplete table (%s)',
    (_, properties) => {
      const result = resultFor(`DIL.render(__dil.jsx("table",{${properties}}));`)
      expect(result).toMatchObject({
        status: 'fallback',
        format: 'markdown',
        text: 'Readable component demonstration',
      })
    },
  )

  it('ignores unknown decorative properties while still rendering the component', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx("text",{elevation:"high",ariaHint:"ok"},"Visible text"));',
    )
    expect(result).toMatchObject({
      status: 'rendered',
      format: 'html',
    })
    expect(result.text).toContain('Visible text')
    expect(result.text).not.toContain('elevation')
  })

  it('distinguishes overall fallback, explicit local fallback and successful HTML', () => {
    expect(resultFor('DIL.render(__dil.jsx("map",null));')).toMatchObject({
      status: 'fallback',
      format: 'markdown',
      unsupportedComponents: ['map'],
    })
    const result = resultFor(
      'DIL.render(__dil.jsx(__dil.Fragment,null,__dil.jsx("text",null,"Before"),__dil.jsx("map",{fallback:__dil.jsx("text",null,"Chart data summary")}),__dil.jsx("text",null,"After")));',
    )
    expect(result).toMatchObject({
      status: 'partial',
      format: 'html',
      localFallbacks: 1,
      unsupportedComponents: ['map'],
    })
    expect(result.text).toContain('Before')
    expect(result.text).toContain('Chart data summary')
    expect(result.text).toContain('After')
  })

  it('interprets literal locals, conditional content and template labels without calling generated code', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx(()=>{const items=[{label:"Alpha"}];return __dil.jsx("list",null,items.map(item=>__dil.jsx("list-item",null,item.label ? `Label: ${item.label}` : "Missing")));}));',
    )
    expect(result.status).toBe('rendered')
    expect(result.text).toContain('Label: Alpha')
  })

  it('ignores the unused native data-binding wrapper hook and rejects a view that actually depends on it', () => {
    const wrapper =
      'const __dilConstants=DIL.useConstants();const __dilModelDataBindings=DIL.useAppData(data=>data.opGenui?.modelDataBindings??{});'
    expect(
      resultFor(
        `DIL.render(__dil.jsx(()=>{${wrapper}return __dil.jsx("text",null,"Static body");}));`,
      ).status,
    ).toBe('rendered')
    expect(
      resultFor(
        `DIL.render(__dil.jsx(()=>{${wrapper}return __dil.jsx("text",null,__dilModelDataBindings.value);}));`,
      ).status,
    ).toBe('fallback')
  })

  it('keeps data properties when React-style children contain only null or false', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx("table",{columns:[{key:"name"}],rows:[{name:"Visible row"}]},null,false));',
    )
    expect(result.status).toBe('rendered')
    expect(result.text).toContain('Visible row')
  })

  it('ignores benign unknown properties on a known component while falling back on invalid props', () => {
    const benign = resultFor(
      'DIL.render(__dil.jsx("text",{futureHint:"ignored"},"Still visible"));',
    )
    expect(benign).toMatchObject({ status: 'rendered', localFallbacks: 0 })
    expect(benign.text).toContain('Still visible')

    const fallback = resultFor(
      'DIL.render(__dil.jsx("table",{columns:"invalid",fallback:__dil.jsx("text",null,"Readable replacement")}));',
    )
    expect(fallback).toMatchObject({
      status: 'partial',
      localFallbacks: 1,
    })
    expect(fallback.text).toContain('Readable replacement')
  })

  it('exports only the static view when a supported component contains an event handler', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx("card",{onVisible:()=>{globalThis.genuiExecuted=true;fetch("https://example.com");}},"Visible content"));',
    )
    expect(result.status).toBe('rendered')
    expect(result.text).toContain('Visible content')
    expect(result.text).not.toContain('fetch')
    expect(globalThis.genuiExecuted).toBeUndefined()
  })

  it('does not activate unresolved/unapproved source cards', () => {
    const result = resultFor(
      'DIL.render(__dil.jsx(LinkCard,{url:"https://unapproved.example",title:"<script>"}));',
    )
    expect(result.text).toContain('&lt;script&gt;')
    expect(result.text).not.toContain('href=')
    expect(result.omittedLinks).toBe(1)
  })

  it.each([
    'DIL.render(__dil.jsx("flow-item",{aspectMode:"fixed",aspectRatio:"1 / 1;position:fixed"},"Body"));',
    'DIL.render(__dil.jsx("table-cell",{colSpan:99999},"Body"));',
    'DIL.render(__dil.jsx("grid-item",{span:"1;position:fixed"},"Body"));',
    'DIL.render(__dil.jsx("spacer",{minSize:"100vw"}));',
    'DIL.render(__dil.jsx("table",{columns:[{key:"constructor"}],rows:[{}]}));',
  ])('rejects invalid geometry, attribute values and prototype access', (code) => {
    expect(resultFor(code).status).toBe('fallback')
  })

  it('keeps array expansion bounded and gives a reason for unavailable HTML', () => {
    const message = staticComponentsMessage()
    message.metadata.model_dil_v2.constants.rows = Array(513).fill({ name: 'Alpha', value: 1 })
    expect(renderChatgptWebGenuiResult(message).status).toBe('fallback')
    delete message.metadata.model_dil_v2.fallbackMarkdown
    expect(renderChatgptWebGenuiResult(message)).toMatchObject({
      text: null,
      status: 'unavailable',
      fallbackReason: 'invalid-props',
    })
  })

  it.each([
    ['registered components', staticComponentsMessage],
    ['client widget', clientWidgetMessage],
  ])(
    'carries the same rendering facts through history and resume extraction (%s)',
    (_, fixture) => {
      const message = fixture()
      const presentation = extractChatgptWebMessagePresentation(message)
      const conversation = {
        conversation_id: 'demo',
        current_node: message.id,
        mapping: {
          'demo-user': {
            id: 'demo-user',
            parent: null,
            children: [message.id],
            message: {
              id: 'demo-user',
              author: { role: 'user' },
              content: { content_type: 'text', parts: ['Component demonstration'] },
            },
          },
          [message.id]: { id: message.id, parent: 'demo-user', children: [], message },
        },
      }
      const snapshot = formatChatgptWebConversationSnapshot(conversation)
      const accumulator = createChatgptWebResumeDeltaAccumulator()
      accumulator.feedEvent('delta', { p: '', o: 'add', v: { message } })
      expect(snapshot.message.rendering).toEqual(presentation.rendering)
      expect(snapshot.messages[1].rendering).toEqual(presentation.rendering)
      expect(accumulator.getResult().bestMessage.rendering).toEqual(presentation.rendering)
      expect(snapshot.message.text).toBe(presentation.text)
    },
  )

  it('falls back with unsupported-property when unknown props carry content or structured values', () => {
    expect(
      resultFor('DIL.render(__dil.jsx("card",{title:"Visible",data:"Important hidden content"}));'),
    ).toMatchObject({
      format: 'markdown',
      status: 'fallback',
      fallbackReason: 'unsupported-property',
    })
    expect(
      resultFor('DIL.render(__dil.jsx("card",{title:"Visible",extra:{nested:"Hidden"}}));'),
    ).toMatchObject({
      format: 'markdown',
      status: 'fallback',
      fallbackReason: 'unsupported-property',
    })
    expect(
      resultFor('DIL.render(__dil.jsx("card",{title:"Visible",density:"compact"},"Body"));'),
    ).toMatchObject({
      format: 'html',
      status: 'rendered',
    })
  })

  // Packaged offline preview freshness is verified via `npm run drafts:check`.
  it('ships the shared stylesheet and packaged runtime inside the standalone Drafts template', () => {
    const template = fs.readFileSync(
      new URL('../docs/drafts/templates/chatgptbox-preview.html', import.meta.url),
      'utf8',
    )
    expect(template).toContain('%%[[draft]]%%')
    expect(template).not.toMatch(/<script[^>]+src=|<link/i)
    expect(template).toContain("script-src 'sha256-")
    expect(template).toContain("default-src 'none'")
  })
})
