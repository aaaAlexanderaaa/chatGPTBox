import { describe, expect, it, vi } from 'vitest'
import { applyActionBadge, resolveActionBadge } from '../src/background/action-badge.mjs'

describe('resolveActionBadge', () => {
  it('lets a ChatGPT 429 lock win over unread assistant task counts', () => {
    expect(resolveActionBadge({ rateLimited: true, unreadTasks: 5 })).toEqual({
      text: '429',
      color: '#b91c1c',
    })
  })

  it('shows unread assistant tasks when not rate-limited', () => {
    expect(resolveActionBadge({ rateLimited: false, unreadTasks: 3 })).toEqual({
      text: '3',
      color: '#0071e3',
    })
  })

  it('clears the badge when neither signal is active', () => {
    expect(resolveActionBadge({ rateLimited: false, unreadTasks: 0 })).toEqual({
      text: '',
      color: null,
    })
  })
})

describe('applyActionBadge', () => {
  it('clears a stale background color when the badge text goes empty', () => {
    const action = {
      setBadgeText: vi.fn(async () => {}),
      setBadgeBackgroundColor: vi.fn(async () => {}),
    }
    applyActionBadge(action, { text: '', color: null })
    expect(action.setBadgeText).toHaveBeenCalledWith({ text: '' })
    expect(action.setBadgeBackgroundColor).toHaveBeenCalled()
  })
})
