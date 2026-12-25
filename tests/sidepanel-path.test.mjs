import { describe, expect, it } from 'vitest'
import {
  createSidePanelPathStore,
  whitelistSidePanelPath,
} from '../src/background/sidepanel-path.mjs'

describe('whitelistSidePanelPath', () => {
  it('always resolves side panel path to IndependentPanel.html', () => {
    expect(whitelistSidePanelPath('IndependentPanel.html')).toBe('IndependentPanel.html')
    expect(whitelistSidePanelPath('dsh.html')).toBe('IndependentPanel.html')
    expect(whitelistSidePanelPath('https://evil.example/x.html')).toBe('IndependentPanel.html')
    expect(whitelistSidePanelPath(undefined)).toBe('IndependentPanel.html')
  })
})

describe('side panel path store', () => {
  it('stores whitelisted IndependentPanel.html per tab and clears on forget', () => {
    const store = createSidePanelPathStore()
    expect(store.pathFor(12)).toBe('IndependentPanel.html')
    store.remember(12, 'https://evil.example/x.html')
    expect(store.pathFor(12)).toBe('IndependentPanel.html')
    expect(store.pathFor(99)).toBe('IndependentPanel.html')
    store.forget(12)
    expect(store.pathFor(12)).toBe('IndependentPanel.html')
  })
})
