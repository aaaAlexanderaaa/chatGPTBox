// Lightweight runtime registry so shared.js / content-script.js do not pull
// ECharts (1+ MiB) into every web page. Extension pages load genui-charts.js,
// which registers mountGenuiChart here; pages without it fall back to the
// accessible HTML <details> data table rendered inside each chart block.

const GLOBAL_KEY = '__chatgptboxMountGenuiChart'

export function registerGenuiChartMounter(fn) {
  if (typeof fn === 'function') globalThis[GLOBAL_KEY] = fn
}

export function getGenuiChartMounter() {
  return typeof globalThis[GLOBAL_KEY] === 'function' ? globalThis[GLOBAL_KEY] : null
}
