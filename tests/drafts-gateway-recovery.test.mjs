/* eslint-env node */
import fs from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { OperationLedger, fingerprintOperation } from '../scripts/lib/operation-ledger.mjs'
import { draftsCredential } from './helpers/drafts-credential.mjs'
import { createDraftsFileManager } from './helpers/drafts-file-manager.mjs'

const source = Object.fromEntries(
  ['2-open-checked-conversation', '3-send-waiting-reply'].map((name) => [
    name[0],
    fs.readFileSync(new URL(`../docs/drafts/scripts/action-${name}.js`, import.meta.url), 'utf8'),
  ]),
)
const a = 'http://gateway-a.invalid:18080'
const b = 'http://gateway-b.invalid:18080'
const alias = 'http://same-gateway.invalid:18080'
const ok = (responseData) => ({ success: true, statusCode: 200, responseData })
const metadata = (content) =>
  JSON.parse(content.match(/<!-- chatgptbox-document:(\{[^\n]*\}) -->/)[1])
const followup =
  '# Conversation\nConversation ID: original\n## Waiting Reply\n<!-- chatgptbox-waiting-reply:start {"conversationId":"original"} -->\nOriginal question\n<!-- chatgptbox-waiting-reply:end -->'

function harness() {
  const first = new OperationLedger()
  const ledgers = new Map([
    [a, first],
    [alias, first],
    [b, new OperationLedger()],
  ])
  let dispatches = 0
  function run(action, content, baseUrl, respond) {
    const requests = []
    const draft = {
      content,
      update() {
        return true
      },
    }
    let error
    try {
      vm.runInNewContext(source[action], {
        draft,
        Credential: draftsCredential,
        FileManager: createDraftsFileManager({ baseUrl }),
        app: { displayErrorMessage() {}, displaySuccessMessage() {} },
        HTTP: {
          create: () => ({
            request(request) {
              requests.push(request)
              if (respond) return respond(request)
              const url = new URL(request.url)
              const ledger = ledgers.get(url.origin)
              if (request.method === 'POST') {
                const operation = ledger.begin({
                  key: request.headers['Idempotency-Key'],
                  fingerprint: fingerprintOperation(url.pathname, request.data),
                })
                if (operation.kind === 'new') {
                  dispatches++
                  ledger.complete(operation.record, {
                    conversationId: url.pathname.includes('/messages') ? 'original' : 'created',
                    messageId: 'message-1',
                    query: request.data.query,
                  })
                  return { success: false, statusCode: 0, error: 'Acknowledgement lost' }
                }
                return ok(operation.record.result)
              }
              if (url.pathname.includes('/operations/')) {
                const operation = ledger.find(decodeURIComponent(url.pathname.split('/').at(-1)))
                return operation
                  ? ok(ledger.snapshot(operation))
                  : { success: false, statusCode: 404, error: 'Operation unknown' }
              }
              return ok({
                conversationId: url.pathname.split('/').at(-1),
                pending: false,
                messages: [
                  { role: 'user', messageId: 'message-1', text: 'Original question' },
                  {
                    role: 'assistant',
                    messageId: 'answer-1',
                    text: 'Original answer',
                    isFinal: true,
                    endTurn: true,
                  },
                ],
              })
            },
          }),
        },
      })
    } catch (caught) {
      error = caught
    }
    return { draft, error, requests }
  }
  return { run, dispatches: () => dispatches }
}

describe('generated Drafts actions keep uncertain sends at their original destination', () => {
  it('keeps newly attached photos outside Waiting Reply when collecting the first text receipt', () => {
    const f = harness()
    const sent = f.run(3, 'Original question', a)
    const id = metadata(sent.draft.content).id
    const photos = { images: [], pendingPhotos: [{ path: '/future-photo.json' }], projectId: null }
    const content = sent.draft.content.replace(
      '\n<!-- chatgptbox-document:',
      `\n<!-- chatgptbox-${id}-photos:${JSON.stringify(photos)} -->\n\n<!-- chatgptbox-document:`,
    )
    const recovered = f.run(2, content, alias)
    expect(recovered.error).toBeUndefined()
    const waiting = recovered.draft.content.match(
      /-waiting-reply:start \{[^\n]*\} -->([\s\S]*?)<!-- chatgptbox-[a-z0-9]+-waiting-reply:end/,
    )[1]
    expect(waiting.trim()).toBe('')
    expect(recovered.draft.content.match(/-photos:/g)).toHaveLength(1)
    expect(recovered.draft.content).toContain('/future-photo.json')
    expect(f.dispatches()).toBe(1)
  })
  it.each(['Original question', followup])(
    'blocks a different ledger and recovers via an address alias with reads only',
    (content) => {
      const f = harness()
      const sent = f.run(3, content, a)
      expect(sent.error.message).toBe('Acknowledgement lost')
      expect(metadata(sent.draft.content).gatewayUrl).toBe(a)
      const edited = sent.draft.content.replace(/(^|\n)Original question\n/, '$1Future question\n')
      const retry = f.run(3, edited, b)
      expect(retry.requests).toHaveLength(0)
      expect(retry.error.message).toContain('gateway address')
      expect(retry.draft.content).toBe(edited)
      const unknown = f.run(2, edited, b)
      if (content === followup) {
        expect(unknown.error).toBeUndefined()
        expect(unknown.requests.map((request) => request.method)).toEqual(['GET', 'GET'])
        expect(unknown.draft.content).toContain('"operationId"')
        expect(unknown.draft.content).toContain('Future question')
        expect(metadata(unknown.draft.content).gatewayUrl).toBe(a)
        expect(f.run(3, unknown.draft.content, b).requests).toEqual([])
      } else {
        expect(unknown.requests.map((request) => request.method)).toEqual(['GET'])
        expect(unknown.error.message).toBe('Operation unknown')
        expect(unknown.draft.content).toBe(edited)
      }
      const recovered = f.run(2, edited, alias)
      expect(recovered.error).toBeUndefined()
      expect(recovered.requests.map((request) => request.method)).toEqual(['GET', 'GET'])
      expect(recovered.draft.content).toContain('Original answer')
      expect(recovered.draft.content).toContain('Future question')
      expect(recovered.draft.content).not.toMatch(
        /-new-operation:|"operationId"|"pendingMessageId"/,
      )
      expect(f.dispatches()).toBe(1)
      const next = f.run(3, recovered.draft.content, b)
      expect(next.requests).toHaveLength(1)
      expect(metadata(next.draft.content).gatewayUrl).toBe(b)
      expect(f.dispatches()).toBe(2)
    },
  )

  it.each(['Original question', followup])(
    'keeps missing provenance observation-only through Get and Send',
    (content) => {
      const f = harness()
      const sent = f.run(3, content, a)
      const unbound = sent.draft.content.replace(/,"gatewayUrl":"[^"]+"/, '')
      expect(metadata(unbound).gatewayUrl).toBeUndefined()
      const retry = f.run(3, unbound, a)
      expect(retry.requests).toEqual([])
      expect(retry.draft.content).toBe(unbound)
      const pending = f.run(2, unbound, b, (request) =>
        ok(
          request.url.includes('/operations/')
            ? { phase: 'ambiguous' }
            : { conversationId: 'original', messages: [], pending: false },
        ),
      )
      if (content === followup) {
        expect(pending.error).toBeUndefined()
        expect(pending.requests.map((request) => request.method)).toEqual(['GET', 'GET'])
        expect(pending.draft.content).toContain('"operationId"')
        expect(pending.draft.content).toContain('"operationRequest"')
        expect(metadata(pending.draft.content).gatewayUrl).toBeUndefined()
        expect(f.run(3, pending.draft.content, b).requests).toEqual([])
      } else {
        expect(pending.error).toBeDefined()
        expect(pending.draft.content).toBe(unbound)
      }
      const recovered = f.run(2, unbound, alias)
      expect(recovered.error).toBeUndefined()
      expect(recovered.requests.every((request) => request.method === 'GET')).toBe(true)
      expect(recovered.draft.content).toContain('Original answer')
      expect(f.dispatches()).toBe(1)
    },
  )

  it('rejects a receipt for another follow-up conversation without losing the operation', () => {
    const f = harness()
    const sent = f.run(3, followup, a)
    const recovered = f.run(2, sent.draft.content, b, () =>
      ok({
        phase: 'accepted',
        result: { conversationId: 'other', messageId: 'message-1', query: 'Original question' },
      }),
    )
    expect(recovered.error.message).toContain('does not match')
    expect(recovered.draft.content).toBe(sent.draft.content)
    expect(f.dispatches()).toBe(1)
  })
})
