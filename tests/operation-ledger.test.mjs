/* eslint-env node */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  fingerprintOperation,
  normalizeIdempotencyKey,
  OperationLedger,
} from '../scripts/lib/operation-ledger.mjs'

describe('gateway operation ledger', () => {
  const tempDirs = []

  function createLedger() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-operation-ledger-'))
    tempDirs.push(dir)
    return new OperationLedger({ file: path.join(dir, 'operations.json') })
  }

  afterEach(() => {
    while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true })
  })

  it('returns the same operation without creating another dispatch', () => {
    const ledger = createLedger()
    const fingerprint = fingerprintOperation('/write', { query: 'hello' })
    const first = ledger.begin({ key: 'request-1', fingerprint })
    const second = ledger.begin({ key: 'request-1', fingerprint })

    expect(first.kind).toBe('new')
    expect(second.kind).toBe('existing')
    expect(second.record.operationId).toBe(first.record.operationId)
    expect(second.record.state).toBe('dispatching')
  })

  it('reports a live ordinary write as pending and a restarted in-flight write as ambiguous', () => {
    const ledger = createLedger()
    const record = ledger.begin({ key: 'live', fingerprint: 'request' }).record
    expect(ledger.snapshot(record)).toMatchObject({ phase: 'sending', pending: true })
    const restarted = new OperationLedger({ file: ledger.file })
    expect(restarted.snapshot(restarted.records.get('live'))).toMatchObject({
      phase: 'ambiguous',
      pending: false,
      retryable: false,
    })
    ledger.complete(record, { conversationId: 'confirmed' })
    expect(ledger.snapshot(record)).toMatchObject({
      phase: 'accepted',
      pending: false,
      result: { conversationId: 'confirmed' },
    })
  })

  it('accepts unkeyed standard-client writes without persisting or deduplicating them', () => {
    const ledger = createLedger()
    const first = ledger.begin({ fingerprint: 'same-request' })
    const second = ledger.begin({ fingerprint: 'same-request' })

    expect(first.kind).toBe('new')
    expect(second.kind).toBe('new')
    expect(second.record.operationId).not.toBe(first.record.operationId)
    expect(fs.existsSync(ledger.file)).toBe(false)

    ledger.complete(first.record, 'done')
    expect(first.record).toMatchObject({ state: 'completed', result: 'done' })
    expect(fs.existsSync(ledger.file)).toBe(false)
  })

  it('persists completed and ambiguous operations across restarts', async () => {
    const ledger = createLedger()
    const file = ledger.file
    const completed = ledger.begin({ key: 'completed', fingerprint: 'a' }).record
    const ambiguous = ledger.begin({ key: 'ambiguous', fingerprint: 'b' }).record
    ledger.complete(completed, { conversationId: 'conv-1' })
    ledger.ambiguous(ambiguous, new Error('connection lost'))
    await ledger.flush()

    const reloaded = new OperationLedger({ file })
    expect(reloaded.begin({ key: 'completed', fingerprint: 'a' })).toMatchObject({
      kind: 'existing',
      record: { state: 'completed', result: { conversationId: 'conv-1' } },
    })
    expect(reloaded.begin({ key: 'ambiguous', fingerprint: 'b' })).toMatchObject({
      kind: 'existing',
      record: { state: 'ambiguous', error: 'connection lost' },
    })
  })

  it('aborts a dispatching record so the same key can be reused', () => {
    const ledger = createLedger()
    const fingerprint = fingerprintOperation('/grok/conversations', { query: 'hi' })
    const first = ledger.begin({ key: 'request-1', fingerprint })
    expect(first.kind).toBe('new')
    ledger.abort(first.record)
    const second = ledger.begin({ key: 'request-1', fingerprint })
    expect(second.kind).toBe('new')
    expect(second.record.operationId).not.toBe(first.record.operationId)
  })

  it('rejects reuse of a key for a different request', () => {
    const ledger = createLedger()
    ledger.begin({ key: 'request-1', fingerprint: 'a' })
    expect(ledger.begin({ key: 'request-1', fingerprint: 'b' }).kind).toBe('conflict')
  })

  it('normalizes safe keys and rejects control characters or oversized keys', () => {
    expect(normalizeIdempotencyKey(' request-1 ')).toBe('request-1')
    expect(normalizeIdempotencyKey('bad\nkey')).toBe('')
    expect(normalizeIdempotencyKey('x'.repeat(201))).toBe('')
  })
  it.each(['', 'bad\nkey', 'x'.repeat(201), 42, null, ['valid', 'discarded']])(
    'rejects an explicitly invalid key before creating unprotected work: %j',
    (key) => {
      const ledger = createLedger()
      expect(() => ledger.begin({ key, fingerprint: 'request' })).toThrowError(
        expect.objectContaining({ code: 'INVALID_IDEMPOTENCY_KEY', dispatched: false }),
      )
      expect(ledger.records.size).toBe(0)
      expect(fs.existsSync(ledger.file)).toBe(false)
    },
  )

  it('fails closed when an existing ledger is corrupt', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-operation-ledger-'))
    tempDirs.push(dir)
    const file = path.join(dir, 'operations.json')
    fs.writeFileSync(file, '{not-json')

    const ledger = new OperationLedger({ file })
    expect(ledger.begin({ fingerprint: 'standard-client-request' }).kind).toBe('new')
    expect(() => ledger.begin({ key: 'request-1', fingerprint: 'a' })).toThrowError(
      expect.objectContaining({ code: 'OPERATION_LEDGER_UNAVAILABLE' }),
    )
  })

  it('fails closed when the ledger JSON has an unknown shape', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-operation-ledger-'))
    tempDirs.push(dir)
    const file = path.join(dir, 'operations.json')
    fs.writeFileSync(file, JSON.stringify({ operations: [] }))

    const ledger = new OperationLedger({ file })
    expect(() => ledger.begin({ key: 'request-1', fingerprint: 'a' })).toThrowError(
      expect.objectContaining({ code: 'OPERATION_LEDGER_UNAVAILABLE' }),
    )
  })
})

it('FIFO-evicts oldest resolved entries at capacity while rejecting when all entries are unresolved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgptbox-capacity-'))
  try {
    const file = path.join(dir, 'operations.json')
    const ledger = new OperationLedger({ file, maxRecords: 2 })
    const a = ledger.begin({ key: 'a', fingerprint: 'a' }).record
    const b = ledger.begin({ key: 'b', fingerprint: 'b' }).record
    ledger.complete(a, 'answer')
    ledger.ambiguous(b, new Error('lost ack'))
    await ledger.flush()

    // Resolved `a` is FIFO-evicted to admit `c`, while ambiguous `b` stays protected
    const c = ledger.begin({ key: 'c', fingerprint: 'c' }).record
    expect(ledger.find('a')).toBeNull()
    expect(ledger.find('b').operationId).toBe(b.operationId)

    // Now both `b` (ambiguous) and `c` (dispatching) are unresolved: reject capacity before dispatch
    expect(() => ledger.begin({ key: 'd', fingerprint: 'd' })).toThrow('full')
    await ledger.flush()

    const restored = new OperationLedger({ file, maxRecords: 2 })
    expect(restored.begin({ key: 'b', fingerprint: 'b' }).record.operationId).toBe(b.operationId)
    expect(restored.begin({ key: 'c', fingerprint: 'c' }).record.operationId).toBe(c.operationId)
    expect(() => restored.begin({ key: 'd', fingerprint: 'd' })).toThrow('full')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it('does not expire an ambiguous write or an acknowledged but unresolved engine run', () => {
  const ledger = new OperationLedger({ ttlMs: 1 })
  const uncertain = ledger.begin({ key: 'unknown-effect', fingerprint: 'one' }).record
  const acknowledged = ledger.begin({ key: 'receipt-only', fingerprint: 'two' }).record
  ledger.ambiguous(uncertain, new Error('Lost acknowledgement'))
  ledger.complete(acknowledged, { runId: 'native-run', phase: 'preparing' })
  uncertain.updatedAt = acknowledged.updatedAt = '2000-01-01T00:00:00.000Z'
  ledger.prune()
  expect(ledger.begin({ key: 'unknown-effect', fingerprint: 'one' }).kind).toBe('existing')
  expect(ledger.begin({ key: 'receipt-only', fingerprint: 'two' }).kind).toBe('existing')
})
