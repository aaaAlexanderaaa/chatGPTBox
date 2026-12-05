import { render } from 'preact'
import Browser from 'webextension-polyfill'
import { changeLanguage } from 'i18next'
import { App } from './app.jsx'
import { applyDocumentAppearance } from '../../api.mjs'
import './tokens.css'

// Full-page DeepSeek Harness. The client follows the extension's theme
// choice (light/dark/auto + accent) like every other surface, reading
// storage directly — the module seam cannot re-export core config without
// an import cycle. Initial theme resolves synchronously so Tailwind's
// `[data-theme="dark"]` selectors match on first paint.
const THEME_KEYS = [
  'themeMode',
  'accentColorLight',
  'accentStrengthLight',
  'accentColorDark',
  'accentStrengthDark',
  'preferredLanguage',
  'userLanguage',
]

function resolveThemeMode(themeMode) {
  if (themeMode === 'dark' || themeMode === 'light') return themeMode
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

document.documentElement.dataset.theme = resolveThemeMode('auto')
document.body.style.margin = '0'

function applyStoredTheme(stored) {
  const themeMode = stored.themeMode || 'auto'
  const resolved = resolveThemeMode(themeMode)
  document.documentElement.dataset.theme = resolved
  applyDocumentAppearance(document.documentElement, stored, resolved)
  const lang =
    stored.preferredLanguage === 'auto' || !stored.preferredLanguage
      ? stored.userLanguage
      : stored.preferredLanguage
  if (lang) void changeLanguage(lang)
}

async function boot() {
  await Browser.storage.local
    .get(THEME_KEYS)
    .then(applyStoredTheme)
    .catch(() => {})

  // Live-follow: settings edits and (in auto mode) system theme flips
  Browser.storage.local.onChanged.addListener((changes) => {
    if (!Object.keys(changes).some((key) => THEME_KEYS.includes(key))) return
    void Browser.storage.local
      .get(THEME_KEYS)
      .then(applyStoredTheme)
      .catch(() => {})
  })
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    void Browser.storage.local
      .get(THEME_KEYS)
      .then(applyStoredTheme)
      .catch(() => {})
  })

  render(<App />, document.getElementById('app'))
}

void boot()
