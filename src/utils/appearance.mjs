/**
 * Accent (bubble / highlight) theme tokens — Direction A palette.
 * Default accent is Apple Blue (#0071e3 light / #3b9eff dark); all six
 * presets stay WCAG AA (>= 4.5:1) against their respective primary-foreground.
 */
const ACCENT_PALETTES = {
  blue: {
    light: { soft: '#0e6fd1', normal: '#0071e3', vivid: '#005bb5', fg: '#ffffff', softBg: '#e6f2ff', ink: '#0058b0' },
    dark: { soft: '#5baeff', normal: '#3b9eff', vivid: '#66b5ff', fg: '#09131f', softBg: '#172a40', ink: '#8cc4ff' },
  },
  teal: {
    light: { soft: '#14847c', normal: '#0d746e', vivid: '#0a5c57', fg: '#ffffff', softBg: '#e6f6f4', ink: '#0a5c57' },
    dark: { soft: '#4ad4c5', normal: '#2dd4bf', vivid: '#5eead4', fg: '#042f2e', softBg: '#102d2a', ink: '#67e8d9' },
  },
  purple: {
    light: { soft: '#7e3af2', normal: '#6e36c9', vivid: '#5727a6', fg: '#ffffff', softBg: '#f3edff', ink: '#5727a6' },
    dark: { soft: '#b993ff', normal: '#a87ffb', vivid: '#c4a5ff', fg: '#170d2b', softBg: '#241a38', ink: '#ccb3ff' },
  },
  green: {
    light: { soft: '#1d8356', normal: '#18794e', vivid: '#125e3c', fg: '#ffffff', softBg: '#e9f9ee', ink: '#125e3c' },
    dark: { soft: '#58cf97', normal: '#4cc38a', vivid: '#6ee0a8', fg: '#072215', softBg: '#132a20', ink: '#74dfa9' },
  },
  orange: {
    light: { soft: '#bd5700', normal: '#a84b00', vivid: '#8a3c00', fg: '#ffffff', softBg: '#fff3e5', ink: '#8a3c00' },
    dark: { soft: '#ffaa4d', normal: '#ff9632', vivid: '#ffb96b', fg: '#261202', softBg: '#302010', ink: '#ffbe78' },
  },
  rose: {
    light: { soft: '#d92d4b', normal: '#c62441', vivid: '#a31b34', fg: '#ffffff', softBg: '#feecef', ink: '#a31b34' },
    dark: { soft: '#ff7b90', normal: '#ff637d', vivid: '#ff8da0', fg: '#2b0810', softBg: '#33161c', ink: '#ff99aa' },
  },
}

export function getAccentOklch({ theme, color, strength }) {
  const mode = theme === 'dark' ? 'dark' : 'light'
  const palette = ACCENT_PALETTES[color] || ACCENT_PALETTES.blue
  const group = palette[mode]
  return group[strength] || group.normal
}

export const CODE_THEME_STYLES = {
  'github-dark': {
    bg: '#0d1117',
    text: '#c9d1d9',
    keyword: '#ff7b72',
    string: '#a5d6ff',
    comment: '#8b949e',
    function: '#d2a8ff',
  },
  'github-light': {
    bg: '#f6f8fa',
    text: '#24292f',
    keyword: '#cf222e',
    string: '#0a3069',
    comment: '#6e7781',
    function: '#8250df',
  },
  monokai: {
    bg: '#272822',
    text: '#f8f8f2',
    keyword: '#f92672',
    string: '#e6db74',
    comment: '#75715e',
    function: '#a6e22e',
  },
  dracula: {
    bg: '#282a36',
    text: '#f8f8f2',
    keyword: '#ff79c6',
    string: '#f1fa8c',
    comment: '#6272a4',
    function: '#50fa7b',
  },
  nord: {
    bg: '#2e3440',
    text: '#d8dee9',
    keyword: '#81a1c1',
    string: '#a3be8c',
    comment: '#616e88',
    function: '#88c0d0',
  },
}

export function getCodeThemeVars(codeTheme) {
  const theme = CODE_THEME_STYLES[codeTheme] || CODE_THEME_STYLES['github-dark']
  return {
    '--code-bg': theme.bg,
    '--code-text': theme.text,
    '--code-keyword': theme.keyword,
    '--code-string': theme.string,
    '--code-comment': theme.comment,
    '--code-function': theme.function,
  }
}

export function getAccentVars(config, resolvedTheme) {
  const mode = resolvedTheme === 'dark' ? 'dark' : 'light'
  const color = mode === 'light' ? config.accentColorLight : config.accentColorDark
  const strength = mode === 'light' ? config.accentStrengthLight : config.accentStrengthDark
  const palette = ACCENT_PALETTES[color] || ACCENT_PALETTES.blue
  const group = palette[mode]
  const primary = group[strength] || group.normal
  return {
    '--primary': primary,
    '--primary-foreground': group.fg,
    '--ring': primary,
    '--accent': group.softBg,
    '--accent-soft': group.softBg,
    '--accent-foreground': group.ink,
    '--accent-ink': group.ink,
  }
}

export function getResolvedCodeTheme(config, resolvedTheme) {
  if (resolvedTheme === 'light') return config.codeThemeLight || 'github-light'
  return config.codeThemeDark || 'github-dark'
}

export function applyCssVars(element, vars) {
  if (!element) return
  for (const [key, value] of Object.entries(vars)) {
    element.style.setProperty(key, value)
  }
}

const CHATGPTBOX_ROOT_SELECTOR = [
  '.chatgptbox-container',
  '#chatgptbox-container',
  '.chatgptbox-selection-window',
  '.chatgptbox-toolbar-container',
  '.chatgptbox-toolbar-container-not-queryable',
  '.chatgptbox-selection-toolbar',
  '[data-chatgptbox-assistant]',
].join(',')

export function applyChatGptBoxAppearance(rootElement, config, resolvedTheme) {
  if (!rootElement) return

  const targets = new Set()
  if (rootElement.matches && rootElement.matches(CHATGPTBOX_ROOT_SELECTOR)) targets.add(rootElement)
  if (rootElement.querySelectorAll)
    rootElement.querySelectorAll(CHATGPTBOX_ROOT_SELECTOR).forEach((el) => targets.add(el))

  const accentVars = getAccentVars(config, resolvedTheme)
  const codeTheme = getResolvedCodeTheme(config, resolvedTheme)
  const codeVars = getCodeThemeVars(codeTheme)

  for (const el of targets) {
    if (el.dataset) el.dataset.theme = resolvedTheme
    applyCssVars(el, accentVars)
    applyCssVars(el, codeVars)
  }
}

export function applyDocumentAppearance(documentElement, config, resolvedTheme) {
  if (!documentElement) return
  const accentVars = getAccentVars(config, resolvedTheme)
  applyCssVars(documentElement, accentVars)
  applyCssVars(documentElement, {
    '--sidebar-primary': accentVars['--primary'],
    '--sidebar-ring': accentVars['--ring'],
  })
}
