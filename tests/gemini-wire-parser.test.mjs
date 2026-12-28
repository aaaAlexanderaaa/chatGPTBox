import { describe, expect, it } from 'vitest'
import {
  buildBatchexecuteListPayload,
  buildBatchexecuteReadPayload,
  cleanGeminiMarkdown,
  extractJsonValuesFromChunkedStream,
  parseBatchexecuteResponse,
  parseGeminiTurnInner,
  parseHistoryListPayload,
  parseHistoryReadPayload,
  parseStreamGenerateChunk,
  parseWebChannelChunk,
} from '../src/services/clients/gemini-web/wire-parser.mjs'

function makeInnerPayload({
  cid = 'c_abc123456789',
  rid = 'r_turn11111111',
  rcid = 'rc_resp22222222',
  text = 'Hello **Carbon** world!',
  thoughts = 'Thinking step 1',
  complete = true,
  modelLabel = '4 Carbon',
  timestamp = [1796500000, 123000000],
} = {}) {
  const candidate = []
  candidate[0] = rcid
  candidate[1] = [text]
  if (complete) candidate[8] = [1]
  if (thoughts) candidate[37] = [[thoughts]]
  const inner = [null, [cid, rid], null, null, [candidate]]
  if (modelLabel) inner[10] = [modelLabel]
  if (timestamp) inner[12] = timestamp
  return inner
}

function wrapChunked(values) {
  return (
    ")]}'\n\n" +
    values
      .map((val) => {
        const str = JSON.stringify(val)
        return `${str.length}\n${str}\n`
      })
      .join('')
  )
}

describe('Gemini wire-parser', () => {
  it('cleans Gemini internal citation markers and placeholder image links from Markdown', () => {
    const raw =
      'Alpha [cite_start]beta[cite_end] [cite: 1, 2-3].\n\n![img](https://googleusercontent.com/image_generation_content/0)\n\nhttps://googleusercontent.com/image_generation_content/1\n\n\nGamma  \nDelta'
    expect(cleanGeminiMarkdown(raw)).toBe('Alpha beta .\n\nGamma\nDelta')
  })

  it('extracts multiple JSON values from length-prefixed Google streams and ignores truncated tails', () => {
    const valid = wrapChunked([[['wrb.fr', null, '{"a":1}']], [['wrb.fr', null, '{"b":2}']]])
    const withTail = `${valid}999\n[["wrb.fr",null,"unterminated`
    const parsed = extractJsonValuesFromChunkedStream(withTail)
    expect(parsed).toHaveLength(2)
    expect(parsed[0][0][0]).toBe('wrb.fr')
    expect(parsed[1][0][2]).toBe('{"b":2}')
  })

  it('parses classic StreamGenerate chunked wrb.fr responses across incremental updates', () => {
    const chunk1 = wrapChunked([
      [
        [
          'wrb.fr',
          null,
          JSON.stringify(
            makeInnerPayload({
              text: 'Partial [cite: 1]',
              complete: false,
              modelLabel: '',
              timestamp: null,
            }),
          ),
        ],
      ],
    ])
    const chunk2 = wrapChunked([
      [
        [
          'wrb.fr',
          null,
          JSON.stringify(
            makeInnerPayload({
              text: 'Final **Markdown** answer [cite: 2]',
              complete: true,
              modelLabel: '4 Carbon',
            }),
          ),
        ],
      ],
    ])
    const first = parseStreamGenerateChunk(chunk1)
    expect(first).toMatchObject({
      transport: 'stream-generate',
      hasFrame: true,
      conversationId: 'c_abc123456789',
      serverTurnId: 'r_turn11111111',
      responseId: 'rc_resp22222222',
      text: 'Partial',
      thoughts: 'Thinking step 1',
      candidateComplete: false,
    })
    const second = parseStreamGenerateChunk(chunk2, first)
    expect(second).toMatchObject({
      conversationId: 'c_abc123456789',
      serverTurnId: 'r_turn11111111',
      responseId: 'rc_resp22222222',
      text: 'Final **Markdown** answer',
      modelLabel: '4 Carbon',
      candidateComplete: true,
      responseTimestamp: new Date(1796500000 * 1000 + 123).toISOString(),
    })
  })

  it('classifies StreamGenerate wrb.fr rate-limit and auth errors', () => {
    const rateLimited = parseStreamGenerateChunk(
      wrapChunked([[['wrb.fr', null, null, null, null, [8]]]]),
    )
    expect(rateLimited.error).toMatchObject({
      code: 'GEMINI_RATE_LIMITED',
      accountBlocked: true,
    })
    const signedOut = parseStreamGenerateChunk(
      wrapChunked([[['wrb.fr', null, null, null, null, [16]]]]),
    )
    expect(signedOut.error).toMatchObject({
      code: 'GEMINI_SIGN_IN_REQUIRED',
      accountBlocked: true,
    })
  })

  it('parses newer WebChannel processSession downlink frames including noop, inner payload, done, and close', () => {
    const inner = makeInnerPayload({
      cid: 'c_webchan99999',
      rid: 'r_wc_turn_001',
      rcid: 'rc_wc_resp_01',
      text: 'Hello from **processSession**!',
      modelLabel: '4 Neon',
    })
    const body = []
    body[6] = [[1, null, null, [null, null, null, JSON.stringify(inner)]]]
    const topStr = JSON.stringify([null, body])
    const wire = wrapChunked([[[1, ['noop']]], [[2, ['[[]]']]], [[3, [topStr]]], [[4, ['close']]]])
    const state = parseWebChannelChunk(wire)
    expect(state).toMatchObject({
      transport: 'webchannel',
      hasFrame: true,
      conversationId: 'c_webchan99999',
      serverTurnId: 'r_wc_turn_001',
      responseId: 'rc_wc_resp_01',
      text: 'Hello from **processSession**!',
      modelLabel: '4 Neon',
      done: true,
      end: true,
      error: null,
    })
  })

  it('extracts WebChannel __sm__ status errors and flags 429/401 as accountBlocked', () => {
    const wire = wrapChunked([[[5, { __sm__: { status: [[[429, 'Quota exhausted']]] } }]]])
    const state = parseWebChannelChunk(wire)
    expect(state.error).toMatchObject({
      code: 'GEMINI_RATE_LIMITED',
      accountBlocked: true,
      message: 'Quota exhausted',
    })
  })

  it('builds and parses batchexecute MaZiqc history list responses', () => {
    const req = buildBatchexecuteListPayload({ limit: 20, pinned: false })
    expect(req).toEqual([20, null, [0, undefined, true]])
    const targeted = buildBatchexecuteListPayload({ conversationId: 'c_target123456' })
    expect(targeted[2][5]).toBe('c_target123456')

    const payload = [
      null,
      'next-page-token',
      [
        ['c_conv_11111111', 'Architecture notes', 1, null, null, [1796500000, 0]],
        ['c_conv_22222222', 'Follow up', 0, null, null, [1796400000, 0]],
        ['invalid_id', 'Ignored'],
      ],
    ]
    const raw = wrapChunked([[['wrb.fr', 'MaZiqc', JSON.stringify(payload)]]])
    const envelopes = parseBatchexecuteResponse(raw, 'MaZiqc')
    expect(envelopes).toHaveLength(1)
    const parsed = parseHistoryListPayload(envelopes[0].payload)
    expect(parsed.nextCursor).toBe('next-page-token')
    expect(parsed.items).toEqual([
      {
        id: 'c_conv_11111111',
        title: 'Architecture notes',
        pinned: true,
        updatedAt: new Date(1796500000 * 1000).toISOString(),
      },
      {
        id: 'c_conv_22222222',
        title: 'Follow up',
        pinned: false,
        updatedAt: new Date(1796400000 * 1000).toISOString(),
      },
    ])
  })

  it('builds and parses batchexecute hNvQHb turn history in chronological order', () => {
    const req = buildBatchexecuteReadPayload({ conversationId: 'c_conv_11111111', limit: 10 })
    expect(req).toEqual(['c_conv_11111111', 10, null, 1, [1], [4]])

    // Turns arrive newest-first from Gemini.
    const rawTurns = [
      [
        ['c_conv_11111111', 'r_turn_2'],
        null,
        [['Second prompt']],
        [[['rc_resp_2', ['Second **answer** [cite: 1]']]]],
        [1796500100, 500000000],
      ],
      [
        ['c_conv_11111111', 'r_turn_1'],
        null,
        [['First prompt']],
        [[['rc_resp_1', ['First answer']]]],
        [1796500000, 0],
      ],
    ]
    const parsed = parseHistoryReadPayload([rawTurns, 'older-cursor'], 'c_conv_11111111')
    expect(parsed.conversationId).toBe('c_conv_11111111')
    expect(parsed.serverHead).toBe('r_turn_2')
    expect(parsed.responseId).toBe('rc_resp_2')
    expect(parsed.headCompleted).toBe(true)
    expect(parsed.nextCursor).toBe('older-cursor')
    expect(parsed.messages).toEqual([
      {
        id: 'r_turn_1/user',
        role: 'user',
        content: 'First prompt',
        nativeTurnId: 'r_turn_1',
        nativeResponseId: 'rc_resp_1',
      },
      {
        id: 'r_turn_1/assistant',
        role: 'assistant',
        content: 'First answer',
        format: 'markdown',
        completed: true,
        nativeCompleted: true,
        supported: true,
        responseTimestamp: new Date(1796500000 * 1000).toISOString(),
        nativeTurnId: 'r_turn_1',
        nativeResponseId: 'rc_resp_1',
      },
      {
        id: 'r_turn_2/user',
        role: 'user',
        content: 'Second prompt',
        nativeTurnId: 'r_turn_2',
        nativeResponseId: 'rc_resp_2',
      },
      {
        id: 'r_turn_2/assistant',
        role: 'assistant',
        content: 'Second **answer**',
        format: 'markdown',
        completed: true,
        nativeCompleted: true,
        supported: true,
        responseTimestamp: new Date(1796500100 * 1000 + 500).toISOString(),
        nativeTurnId: 'r_turn_2',
        nativeResponseId: 'rc_resp_2',
      },
    ])
  })

  it('rejects mismatched conversation IDs in parseHistoryReadPayload', () => {
    const rawTurns = [[['c_other_9999999', 'r_turn_1'], null, [['Prompt']], [[['rc_1', ['Hi']]]]]]
    expect(() => parseHistoryReadPayload([rawTurns, null], 'c_expected_1234')).toThrow(
      /another conversation/i,
    )
  })

  it('returns null from parseGeminiTurnInner for empty or non-array payloads', () => {
    expect(parseGeminiTurnInner(null)).toBeNull()
    expect(parseGeminiTurnInner([])).toBeNull()
  })

  it('marks batchexecute wrb rate-limit errors (8 / 1037) with status 429 and accountBlocked:false while preserving auth accountBlocked:true', () => {
    for (const errCode of [8, 1037]) {
      const wire = wrapChunked([[['wrb.fr', 'MaZiqc', null, null, null, [errCode]]]])
      const envelopes = parseBatchexecuteResponse(wire, 'MaZiqc')
      expect(envelopes).toHaveLength(1)
      expect(envelopes[0].error).toMatchObject({
        code: 'GEMINI_RATE_LIMITED',
        status: 429,
        accountBlocked: false,
      })
    }

    const authWire = wrapChunked([[['wrb.fr', 'hNvQHb', null, null, null, [16]]]])
    const authEnvelopes = parseBatchexecuteResponse(authWire, 'hNvQHb')
    expect(authEnvelopes).toHaveLength(1)
    expect(authEnvelopes[0].error).toMatchObject({
      code: 'GEMINI_SIGN_IN_REQUIRED',
      accountBlocked: true,
    })
  })

  it('recognizes Helium and 4 Helium model labels in parseGeminiTurnInner', () => {
    expect(parseGeminiTurnInner(makeInnerPayload({ modelLabel: 'Helium' }))).toMatchObject({
      modelLabel: 'Helium',
    })
    expect(parseGeminiTurnInner(makeInnerPayload({ modelLabel: '4 Helium Medium' }))).toMatchObject(
      {
        modelLabel: '4 Helium Medium',
      },
    )
  })
})
