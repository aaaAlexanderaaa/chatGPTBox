// Lightweight runtime registry + on-demand script loader so shared.js,
// content-script.js, and extension pages do not eagerly load ECharts (690+ KB)
// on startup. Extension pages load genui-charts.js lazily the first time a
// chart actually renders; web content scripts fall back to the accessible HTML
// <details> data table inside each chart block.

import Browser from 'webextension-polyfill'

const GLOBAL_KEY = '__chatgptboxMountGenuiChart'
let inflightLoad = null

export function registerGenuiChartMounter(fn) {
  if (typeof fn === 'function') globalThis[GLOBAL_KEY] = fn
}

export function getGenuiChartMounter() {
  return typeof globalThis[GLOBAL_KEY] === 'function' ? globalThis[GLOBAL_KEY] : null
}

function isExtensionPageDocument() {
  return (
    typeof document !== 'undefined' &&
    typeof location === 'object' &&
    location.protocol === 'chrome-extension:'
  )
}

export function ensureGenuiChartMounter() {
  const existing = getGenuiChartMounter()
  if (existing) return Promise.resolve(existing)
  if (!isExtensionPageDocument()) return Promise.resolve(null)
  if (inflightLoad) return inflightLoad

  inflightLoad = new Promise((resolve) => {
    const src = Browser.runtime?.getURL?.('genui-charts.js') || 'genui-charts.js'
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => {
      resolve(getGenuiChartMounter())
    }
    script.onerror = () => {
      inflightLoad = null
      resolve(null)
    }
    ;(document.head || document.documentElement || document.body)?.appendChild(script)
  })
  return inflightLoad
}
