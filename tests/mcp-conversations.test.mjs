/* eslint-env node */
import { describe, expect, it, vi } from 'vitest'
import { createTurnCallLimiter } from '../scripts/lib/mcp-conversations.mjs'

describe('MCP turn concurrency limiter', () => {
  it('rejects a fifth active turn before dispatch and releases slots after completion', async () => {
    const withTurnSlot = createTurnCallLimiter(4)
    const releases = []
    const send = vi.fn(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    const active = Array.from({ length: 4 }, () => withTurnSlot(send))
    expect(send).toHaveBeenCalledTimes(4)
    await expect(withTurnSlot(send)).rejects.toMatchObject({
      code: 'concurrency_limit',
      message: expect.stringContaining('No message was sent'),
    })
    expect(send).toHaveBeenCalledTimes(4)

    releases[0]('done')
    await expect(active[0]).resolves.toBe('done')
    const next = withTurnSlot(send)
    expect(send).toHaveBeenCalledTimes(5)
    releases.slice(1).forEach((release) => release('done'))
    await Promise.all([...active.slice(1), next])
  })

  it('supports engine-scoped labels on concurrency limiters', async () => {
    const withGeminiSlot = createTurnCallLimiter(3, 'Gemini')
    const releases = []
    const send = vi.fn(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    const active = Array.from({ length: 3 }, () => withGeminiSlot(send))
    await expect(withGeminiSlot(send)).rejects.toMatchObject({
      code: 'concurrency_limit',
      message: expect.stringContaining('at most 3 concurrent Gemini turns'),
    })
    releases.forEach((release) => release('done'))
    await Promise.all(active)
  })
})
