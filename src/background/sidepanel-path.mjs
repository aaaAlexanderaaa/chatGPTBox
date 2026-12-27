// Per-tab side-panel path. Whitelists IndependentPanel.html so sidePanel
// requests can never be pointed outside the extension.

export const DEFAULT_SIDE_PANEL_PATH = 'IndependentPanel.html'

export function whitelistSidePanelPath() {
  return DEFAULT_SIDE_PANEL_PATH
}

export function createSidePanelPathStore() {
  const byTab = new Map()
  return {
    remember(tabId, path) {
      if (tabId == null) return
      byTab.set(tabId, whitelistSidePanelPath(path))
    },
    pathFor(tabId) {
      return byTab.get(tabId) || DEFAULT_SIDE_PANEL_PATH
    },
    forget(tabId) {
      byTab.delete(tabId)
    },
  }
}

export const sidePanelPaths = createSidePanelPathStore()
