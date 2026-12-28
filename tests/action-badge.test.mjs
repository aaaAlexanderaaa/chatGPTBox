import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ACTION_TITLE,
  HISTORY_SYNC_RATE_LIMIT_TITLE,
  RATE_LIMIT_BADGE_COLOR,
  applyActionBadge,
  resetActionBadgeState,
  resolveActionBadge,
  setRateLimitedFlag,
  setUnreadTasksCount,
} from '../src/background/action-badge.mjs'

afterEach(() => {
  resetActionBadgeState()
})

describe('resolveActionBadge', () => {
  it('lets a history-sync 429 lock win over unread assistant task counts with an amber badge and clear history-sync title', () => {
    expect(RATE_LIMIT_BADGE_COLOR).toBe('#b45309')
    expect(resolveActionBadge({ rateLimited: true, unreadTasks: 5 })).toEqual({
      text: '429',
      color: '#b45309',
      title: HISTORY_SYNC_RATE_LIMIT_TITLE,
    })
  })

  it('shows unread assistant tasks when not rate-limited', () => {
    expect(resolveActionBadge({ rateLimited: false, unreadTasks: 3 })).toEqual({
      text: '3',
      color: '#0071e3',
      title: DEFAULT_ACTION_TITLE,
    })
  })

  it('clears the badge when neither signal is active', () => {
    expect(resolveActionBadge({ rateLimited: false, unreadTasks: 0 })).toEqual({
      text: '',
      color: null,
      title: DEFAULT_ACTION_TITLE,
    })
  })

  it('tracks ChatGPT and Gemini history-sync 429 locks independently and clears only when both unlock', () => {
    setUnreadTasksCount(2)
    const chatgptOnly = setRateLimitedFlag(true, 'chatgpt')
    expect(chatgptOnly.text).toBe('429')
    expect(chatgptOnly.title).toContain('ChatGPT Web history sync paused after HTTP 429')

    const both = setRateLimitedFlag(true, 'gemini')
    expect(both.text).toBe('429')
    expect(both.title).toContain('ChatGPT & Gemini history sync paused after HTTP 429')

    // Unlocking ChatGPT keeps 429 active while Gemini is still locked
    const geminiOnly = setRateLimitedFlag(false, 'chatgpt')
    expect(geminiOnly.text).toBe('429')
    expect(geminiOnly.title).toContain('Gemini Web history sync paused after HTTP 429')

    // Unlocking Gemini restores unread tasks count and default title
    const cleared = setRateLimitedFlag(false, 'gemini')
    expect(cleared).toEqual({
      text: '2',
      color: '#0071e3',
      title: DEFAULT_ACTION_TITLE,
    })
  })
})

describe('applyActionBadge', () => {
  it('clears a stale background color and sets title when the badge text goes empty', () => {
    const action = {
      setBadgeText: vi.fn(async () => {}),
      setBadgeBackgroundColor: vi.fn(async () => {}),
      setTitle: vi.fn(async () => {}),
    }
    applyActionBadge(action, { text: '', color: null, title: DEFAULT_ACTION_TITLE })
    expect(action.setBadgeText).toHaveBeenCalledWith({ text: '' })
    expect(action.setBadgeBackgroundColor).toHaveBeenCalled()
    expect(action.setTitle).toHaveBeenCalledWith({ title: DEFAULT_ACTION_TITLE })
  })
})
