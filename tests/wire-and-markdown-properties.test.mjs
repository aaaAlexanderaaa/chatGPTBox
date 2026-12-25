import { describe, expect, it } from 'vitest'
import {
  cleanGeminiMarkdown,
  extractJsonValuesFromChunkedStream,
  parseBatchexecuteResponse,
  parseGeminiTurnInner,
  parseHistoryListPayload,
  parseHistoryReadPayload,
  parseStreamGenerateChunk,
  parseWebChannelChunk,
  timestampFromProtoPair,
} from '../src/services/clients/gemini-web/wire-parser.mjs'
import { splitStreamingMarkdownBlocks } from '../src/components/MarkdownRender/markdown-blocks.mjs'
import { computeSmartTextDiff } from '../src/browser-assistant/diff-view.mjs'

// Deterministic Mulberry32 PRNG for reproducible property testing.
function createRng(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  const pick = (arr) => arr[int(0, arr.length - 1)]
  const chars = (alphabet, len) =>
    Array.from({ length: len }, () => alphabet[int(0, alphabet.length - 1)]).join('')
  return { next, int, pick, chars }
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

function wrapChunked(values, xssiPrefix = ")]}'\n\n") {
  return (
    xssiPrefix +
    values
      .map((value) => {
        const serialized = JSON.stringify(value)
        return `${serialized.length}\n${serialized}\n`
      })
      .join('')
  )
}

function makeGeminiInner({ cid, rid, rcid, text, thoughts = '', complete = true, modelLabel = '' }) {
  const candidate = []
  candidate[0] = rcid
  candidate[1] = [text]
  if (complete) candidate[8] = [1]
  if (thoughts) candidate[37] = [[thoughts]]
  const inner = [null, [cid, rid], null, null, [candidate]]
  if (modelLabel) inner[10] = [modelLabel]
  inner[12] = [1796500000, 250000000]
  return inner
}

function nonBlankLines(text) {
  return String(text)
    .split('\n')
    .filter((line) => line.trim() !== '')
}

describe('Gemini wire-parser adversarial & property guards', () => {
  it('never throws on 120 seeded adversarial, truncated, escaped, and nested wire payloads', () => {
    const rng = createRng(0x6e310001)
    const xssiVariants = [
      ")]}'\n\n",
      ")]}'\r\n",
      ")]}'",
      "  )]}'\n",
      ")]}'\n)]}'\n",
      '',
    ]
    const weirdPayloads = [
      null,
      undefined,
      0,
      '',
      'not json at all',
      ")]}'\n",
      ")]}'\n999999\n[[[",
      ")]}'\n5\n[[[}]]]\n",
      ")]}'\n" + '['.repeat(300) + ']'.repeat(300),
      ")]}'\n" + '{"a":'.repeat(120) + '1' + '}'.repeat(120),
      ")]}'\n[[[\"wrb.fr\",\"hNvQHb\",null,null,null,[\"not-a-number\"]]]]",
      ")]}'\n[[[\"wrb.fr\",\"hNvQHb\",\"{\\\"broken\\\":\"]]]",
      ")]}'\n[[[1,[\"not_json\"]], [2,{\"__sm\":{\"status\":[[[429,12345]]]}}]]]",
    ]

    for (const raw of weirdPayloads) {
      expect(() => extractJsonValuesFromChunkedStream(raw)).not.toThrow()
      expect(() => parseBatchexecuteResponse(raw, 'hNvQHb')).not.toThrow()
      expect(() => parseStreamGenerateChunk(raw)).not.toThrow()
      expect(() => parseWebChannelChunk(raw)).not.toThrow()
    }

    for (let i = 0; i < 120; i++) {
      const cid = `c_${rng.chars(ALNUM, 12)}`
      const rid = `r_${rng.chars(ALNUM, 10)}`
      const rcid = `rc_${rng.chars(ALNUM, 10)}`
      const text = rng.pick([
        '你好，世界！\u4f60\u597d 😀 [cite: 1, 2]',
        'Nested "quotes" \\\\ escapes \n\t [cite_start]data[cite_end]',
        '```json\n{"key": ["val", 1, 2]}\n```',
        '',
      ])
      const inner = makeGeminiInner({ cid, rid, rcid, text, complete: rng.next() < 0.5 })
      const fullWire = wrapChunked(
        [
          [['wrb.fr', 'hNvQHb', JSON.stringify(inner)]],
          [['wrb.fr', 'MaZiqc', JSON.stringify([null, 'cur_1', [[cid, '标题😀', 1]]])]],
        ],
        rng.pick(xssiVariants),
      )

      // Truncate at arbitrary offsets, inject stray junk, or mutate brackets
      const cutAt = rng.int(0, fullWire.length)
      const mutated =
        rng.next() < 0.7
          ? fullWire.slice(0, cutAt)
          : fullWire.slice(0, cutAt) + rng.pick(['}{][', '\\"', '\n123\n[', '\u0000\uD83D'])

      expect(() => extractJsonValuesFromChunkedStream(mutated), `case ${i}`).not.toThrow()
      expect(() => parseBatchexecuteResponse(mutated, 'hNvQHb'), `case ${i}`).not.toThrow()
      expect(() => parseStreamGenerateChunk(mutated), `case ${i}`).not.toThrow()
      expect(() => parseWebChannelChunk(mutated), `case ${i}`).not.toThrow()

      const envelopes = parseBatchexecuteResponse(mutated)
      for (const env of envelopes) {
        expect(() => parseGeminiTurnInner(env.payload), `case ${i} inner`).not.toThrow()
        expect(() => parseHistoryListPayload(env.payload), `case ${i} list`).not.toThrow()
        expect(() => parseHistoryReadPayload(env.payload), `case ${i} read`).not.toThrow()
      }
    }
  })

  it('preserves exact conversation/turn/response IDs and chronological order across 80 seeded wire frames', () => {
    const rng = createRng(0x6e310002)
    const xssiVariants = [")]}'\n\n", ")]}'\r\n", ")]}'", '']

    for (let i = 0; i < 80; i++) {
      const cid = `c_${rng.chars(ALNUM, 14)}`
      const turnCount = rng.int(1, 6)
      // Chronological turns oldest -> newest
      const expectedTurns = Array.from({ length: turnCount }, (_, idx) => ({
        turnId: `r_${idx}_${rng.chars(ALNUM, 8)}`,
        responseId: `rc_${idx}_${rng.chars(ALNUM, 8)}`,
        question: `问题 ${idx}: ${rng.pick(['解释代码', 'Explain JSON', '😀 emoji test'])}`,
        rawAnswer: `回答 ${idx}: **内容** [cite_start]正文[cite_end] [cite: ${idx + 1}]`,
        cleanAnswer: `回答 ${idx}: **内容** 正文`,
        ts: [1796500000 + idx * 60, idx * 1000000],
      }))

      // Gemini hNvQHb returns turns newest-first
      const newestFirstTurns = [...expectedTurns].reverse().map((turn) => [
        [cid, turn.turnId],
        null,
        [[turn.question]],
        [[[turn.responseId, [turn.rawAnswer]]]],
        turn.ts,
      ])
      const cursor = rng.next() < 0.5 ? `cursor_${i}` : null
      const wire = wrapChunked(
        [[['wrb.fr', 'hNvQHb', JSON.stringify([newestFirstTurns, cursor])]]],
        rng.pick(xssiVariants),
      )

      const envelopes = parseBatchexecuteResponse(wire, 'hNvQHb')
      expect(envelopes, `case ${i} envelope count`).toHaveLength(1)
      expect(envelopes[0].error).toBeNull()

      const parsed = parseHistoryReadPayload(envelopes[0].payload, cid)
      expect(parsed.conversationId).toBe(cid)
      expect(parsed.serverHead).toBe(expectedTurns[turnCount - 1].turnId)
      expect(parsed.responseId).toBe(expectedTurns[turnCount - 1].responseId)
      expect(parsed.nextCursor).toBe(cursor)
      expect(parsed.messages).toHaveLength(turnCount * 2)

      for (let t = 0; t < turnCount; t++) {
        const userMsg = parsed.messages[t * 2]
        const asstMsg = parsed.messages[t * 2 + 1]
        expect(userMsg.nativeTurnId).toBe(expectedTurns[t].turnId)
        expect(userMsg.nativeResponseId).toBe(expectedTurns[t].responseId)
        expect(userMsg.content).toBe(expectedTurns[t].question)
        expect(asstMsg.nativeTurnId).toBe(expectedTurns[t].turnId)
        expect(asstMsg.nativeResponseId).toBe(expectedTurns[t].responseId)
        expect(asstMsg.content).toBe(cleanGeminiMarkdown(expectedTurns[t].rawAnswer))
        expect(asstMsg.content).not.toMatch(/\[cite/)
      }

      // StreamGenerate & WebChannel must also preserve exact turn/response IDs
      const head = expectedTurns[turnCount - 1]
      const inner = makeGeminiInner({
        cid,
        rid: head.turnId,
        rcid: head.responseId,
        text: head.rawAnswer,
        modelLabel: rng.pick(['4 Carbon', '4 Neon', 'Helium']),
      })
      const sgState = parseStreamGenerateChunk(
        wrapChunked([[['wrb.fr', null, JSON.stringify(inner)]]], rng.pick(xssiVariants)),
      )
      expect(sgState.conversationId).toBe(cid)
      expect(sgState.serverTurnId).toBe(head.turnId)
      expect(sgState.responseId).toBe(head.responseId)

      const wcBody = []
      wcBody[6] = [[1, null, null, [null, null, null, JSON.stringify(inner)]]]
      const wcWire = wrapChunked(
        [[[1, ['noop']]], [[2, [JSON.stringify([null, wcBody])]]], [[3, ['close']]]],
        rng.pick(xssiVariants),
      )
      const wcState = parseWebChannelChunk(wcWire)
      expect(wcState.conversationId).toBe(cid)
      expect(wcState.serverTurnId).toBe(head.turnId)
      expect(wcState.responseId).toBe(head.responseId)
      expect(wcState.done).toBe(true)
      expect(wcState.end).toBe(true)
    }

    // Security invariant: mismatched conversationId must fail closed
    const foreignTurns = [[['c_foreign_99999', 'r_1'], null, [['Hi']], [[['rc_1', ['Ok']]]]]]
    expect(() => parseHistoryReadPayload([foreignTurns, null], 'c_expected_11111')).toThrow(
      /another conversation/i,
    )
  })

  // REAL DEFECT COUNTEREXAMPLE #4 (src/services/clients/gemini-web/wire-parser.mjs:31-38):
  // `timestampFromProtoPair` does not bound `nanos` to [0, 1e9) or validate Date range before
  // calling `new Date(ms).toISOString()`, throwing uncaught RangeError on finite out-of-range nanos.
  it.skip('DEFECT REPRO (wire-parser.mjs:31-38): handles out-of-range finite nanos without throwing RangeError', () => {
    expect(() => timestampFromProtoPair([1796500000, 1e23])).not.toThrow()
    expect(timestampFromProtoPair([1796500000, 1e23])).toBeNull()
    const badList = [null, null, [['c_conv_11111111', 'Title', 0, null, null, [1796500000, 1e23]]]]
    expect(() => parseHistoryListPayload(badList)).not.toThrow()
  })
})

describe('streaming Markdown block splitter property guards', () => {
  function genMarkdownBlock(rng, idx) {
    const kind = rng.pick([
      'heading-cjk',
      'backtick-fence',
      'tilde-fence',
      'nested-fence',
      'nested-list',
      'gfm-table',
      'math-block',
      'think-block',
      'genui-block',
    ])
    switch (kind) {
      case 'heading-cjk':
        return `## 第 ${idx + 1} 节：架构设计\n中文说明段落包含 emoji 😀 与行内 \`code_${idx}\` 内容。`
      case 'backtick-fence':
        return [
          '```javascript',
          `function step${idx}(x) {`,
          '  // 空行不应拆断代码块',
          '',
          `  return x + ${idx}`,
          '}',
          '```',
        ].join('\n')
      case 'tilde-fence':
        return [
          '~~~python',
          'def greet(name: str) -> str:',
          '    """含内嵌反引号 ```demo``` 的代码块"""',
          '',
          `    return f"你好 {name} #{idx}"`,
          '~~~',
        ].join('\n')
      case 'nested-fence':
        return [
          '````markdown',
          '```bash',
          'echo "nested fence"',
          '',
          'echo "still inside"',
          '```',
          '````',
        ].join('\n')
      case 'nested-list':
        return [
          `- 列表项 ${idx}.1`,
          '  - 嵌套子项 A',
          '    1. 深层有序项',
          `- 列表项 ${idx}.2 with **bold**`,
        ].join('\n')
      case 'gfm-table':
        return [
          '| 模型 | 延迟 | 备注 |',
          '| --- | ---: | --- |',
          `| Model-${idx} | ${10 + idx}ms | 中文 \\| 注释 |`,
          `| Local | 5ms | OK |`,
        ].join('\n')
      case 'math-block':
        return ['$$', `f_${idx}(x) = \\sum_{i=1}^{n} x_i^2`, '', '+ C', '$$'].join('\n')
      case 'think-block':
        return ['<think>', `推理步骤 ${idx}a`, '', `推理步骤 ${idx}b`, '</think>'].join('\n')
      case 'genui-block':
        return [
          '<div class="chatgptbox-genui">',
          `  <div class="inner">widget-${idx}</div>`,
          '',
          '  <p>footer</p>',
          '</div>',
        ].join('\n')
      default:
        return `Plain block ${idx}`
    }
  }

  it('preserves all non-blank content, prefix stability, and final convergence across 120 seeded streaming schedules', () => {
    const rng = createRng(0x3a4d0001)

    for (let i = 0; i < 120; i++) {
      const blockCount = rng.int(2, 7)
      const sourceBlocks = Array.from({ length: blockCount }, (_, idx) => genMarkdownBlock(rng, idx))
      const separators = Array.from({ length: blockCount - 1 }, () => rng.pick(['\n\n', '\n\n\n', '\n   \n']))
      const fullDoc = sourceBlocks.reduce(
        (acc, block, idx) => (idx === 0 ? block : acc + separators[idx - 1] + block),
        '',
      )

      const fullParsed = splitStreamingMarkdownBlocks(fullDoc)
      expect(fullParsed, `case ${i} full block count`).toHaveLength(blockCount)
      expect(fullParsed, `case ${i} exact blocks`).toEqual(sourceBlocks)

      // Compute offsets right after each completed block boundary (`block + separator`)
      const boundaryEndOffsets = []
      let cursor = 0
      for (let b = 0; b < blockCount - 1; b++) {
        cursor += sourceBlocks[b].length + separators[b].length
        boundaryEndOffsets.push({ completedCount: b + 1, offset: cursor })
      }

      // Generate arbitrary streaming chunk cut points (including mid-fence, mid-CJK, mid-math)
      const cutSet = new Set([0, fullDoc.length])
      const randomCuts = rng.int(6, 14)
      for (let c = 0; c < randomCuts; c++) {
        cutSet.add(rng.int(1, fullDoc.length - 1))
      }
      for (const b of boundaryEndOffsets) cutSet.add(b.offset)
      const cuts = [...cutSet].sort((a, b) => a - b)

      let prevStableBlocks = []
      let lastBlocks = []

      for (const end of cuts) {
        const prefix = fullDoc.slice(0, end)
        const blocks = splitStreamingMarkdownBlocks(prefix)

        // Invariant A: zero non-blank lines or characters dropped at any streaming offset
        expect(nonBlankLines(blocks.join('\n')), `case ${i} offset ${end} dropped lines`).toEqual(
          nonBlankLines(prefix),
        )

        // Invariant B: already-completed prefix blocks are NEVER corrupted by later chunks
        for (let k = 0; k < prevStableBlocks.length; k++) {
          expect(blocks[k], `case ${i} offset ${end} mutated completed block ${k}`).toBe(
            prevStableBlocks[k],
          )
        }

        // Advance completed prefix watermark when crossing a clean top-level block separator
        for (const boundary of boundaryEndOffsets) {
          if (end >= boundary.offset && prevStableBlocks.length < boundary.completedCount) {
            expect(blocks.slice(0, boundary.completedCount)).toEqual(
              sourceBlocks.slice(0, boundary.completedCount),
            )
            prevStableBlocks = blocks.slice(0, boundary.completedCount)
          }
        }
        lastBlocks = blocks
      }

      // Invariant C: final streamed re-parse matches full-text output identically
      expect(lastBlocks, `case ${i} final convergence`).toEqual(fullParsed)
    }
  })

  // REAL DEFECT COUNTEREXAMPLE #5 (src/components/MarkdownRender/markdown-blocks.mjs:37-47):
  // A single-line triple-backtick inline code span at column 0 (` ```inline``` `) matches FENCE_RE
  // without checking CommonMark's rule that a backtick info string cannot contain backticks,
  // leaving `openFenceChar` stuck open for the entire rest of the document.
  it.skip('DEFECT REPRO (markdown-blocks.mjs:37-47): inline triple-backtick code span does not open a dangling fence', () => {
    const md = '```inline```\n\nSecond paragraph.\n\nThird paragraph.'
    expect(splitStreamingMarkdownBlocks(md)).toEqual([
      '```inline```',
      'Second paragraph.',
      'Third paragraph.',
    ])
  })
})

describe('word/CJK-char diff lossless conservation property guards', () => {
  const ATOMS = [
    '你好',
    '世界',
    '模型',
    '架构',
    '验证',
    'hello',
    'world',
    'const',
    'foo_bar',
    '42',
    ' ',
    '  ',
    '\t',
    '\n',
    '\r\n',
    '😀',
    '🚀',
    '👨‍👩‍👧',
    '\u200B',
    '`code`',
    '=>',
    '。',
    '，',
    '()',
    'こんにちは',
    '한국어',
  ]

  function assertLosslessDiff(before, after, label) {
    const result = computeSmartTextDiff(before, after)
    const reconstructedAfter = result.parts
      .filter((p) => !p.removed)
      .map((p) => p.value)
      .join('')
    const reconstructedBefore = result.parts
      .filter((p) => !p.added)
      .map((p) => p.value)
      .join('')

    expect(reconstructedAfter, `${label}: after reconstruction`).toBe(after)
    expect(reconstructedBefore, `${label}: before reconstruction`).toBe(before)

    // Disjoint flags, non-empty parts, and adjacent merge invariant
    for (let i = 0; i < result.parts.length; i++) {
      const part = result.parts[i]
      expect(part.value.length, `${label}: empty part`).toBeGreaterThan(0)
      expect(part.added && part.removed, `${label}: both added and removed`).toBe(false)
      if (i > 0) {
        const prev = result.parts[i - 1]
        expect(
          prev.added === part.added && prev.removed === part.removed,
          `${label}: unmerged adjacent parts`,
        ).toBe(false)
      }
    }

    // Exact character-count conservation
    expect(result.stats.addedChars + result.stats.unchangedChars, `${label}: after length`).toBe(
      after.length,
    )
    expect(result.stats.removedChars + result.stats.unchangedChars, `${label}: before length`).toBe(
      before.length,
    )
    expect(result.stats.hasChanges, `${label}: hasChanges`).toBe(before !== after)
    return result
  }

  it('satisfies exact before/after lossless reconstruction across 160 seeded mixed CJK/ASCII/code/newline edits', () => {
    const rng = createRng(0x0d1ff001)

    for (let i = 0; i < 160; i++) {
      const baseTokens = Array.from({ length: rng.int(1, 22) }, () => rng.pick(ATOMS))
      // Ensure non-whitespace anchor so before.trim() is non-empty (whitespace-only tracked below)
      const before = rng.next() < 0.08 ? '' : `序${baseTokens.join('')}`

      // Derive edited version via random insertions, deletions, substitutions, or full rewrite
      let after
      const branch = rng.next()
      if (branch < 0.1) {
        after = before // identical
      } else if (branch < 0.2) {
        after = '' // complete deletion
      } else {
        const edited = [...baseTokens]
        const ops = rng.int(1, 6)
        for (let op = 0; op < ops; op++) {
          const action = rng.int(0, 2)
          const pos = rng.int(0, Math.max(0, edited.length - 1))
          if (action === 0 && edited.length > 0) edited.splice(pos, 1)
          else if (action === 1) edited.splice(pos, 0, rng.pick(ATOMS))
          else if (edited.length > 0) edited[pos] = rng.pick(ATOMS)
        }
        after = `${rng.next() < 0.85 ? '序' : '改'}${edited.join('')}`
      }

      assertLosslessDiff(before, after, `case ${i}`)
    }
  })

  it('refines single-character CJK edits without striking through the full sentence and handles >4000-char CJK fallback', () => {
    const before = '我们今天下午三点在会议室讨论新架构方案。'
    const after = '我们今天下午四点在会议室讨论新架构方案。'
    const diff = assertLosslessDiff(before, after, 'single CJK char edit')
    expect(diff.stats.unchangedChars).toBe(before.length - 1)
    expect(diff.stats.removedChars).toBe(1)
    expect(diff.stats.addedChars).toBe(1)

    // Exceeding the 4000-char refinement cap must still preserve exact lossless reconstruction
    const longBefore = '甲'.repeat(2200)
    const longAfter = '乙'.repeat(2200)
    assertLosslessDiff(longBefore, longAfter, 'large CJK >4000 fallback')
  })

  // REAL DEFECT COUNTEREXAMPLE #6 (src/browser-assistant/diff-view.mjs:40-51):
  // `if (!before.trim())` treats non-empty whitespace-only `original` (e.g. `'   \n'`) as blank,
  // omitting the removed whitespace from `parts` so reconstructing `before` produces `''`.
  it.skip('DEFECT REPRO (diff-view.mjs:40-51): whitespace-only original preserves lossless before reconstruction', () => {
    assertLosslessDiff('   \n', 'hello', 'whitespace-only original')
  })
})
