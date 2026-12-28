/* eslint-env node */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SHADOW_BASE_CSS } from '../src/content-script/shadow-host.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readRepoFile(relativePath) {
  return readFileSync(path.join(root, relativePath), 'utf8')
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function parseCustomProps(blockBody) {
  const props = new Map()
  const declRe = /(--[a-z0-9-]+)\s*:\s*([^;{}]+?)\s*(?:;|$)/gi
  let match
  while ((match = declRe.exec(blockBody)) !== null) {
    props.set(match[1].trim(), match[2].replace(/\s+/g, ' ').trim())
  }
  return props
}

/**
 * Balanced-brace CSS rule extractor supporting nested `@media (...) { ... }` blocks.
 */
function parseCssRules(rawCss, mediaQuery = null) {
  const css = stripCssComments(rawCss)
  const rules = []
  let i = 0
  const len = css.length

  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++
    if (i >= len) break

    const openIdx = css.indexOf('{', i)
    if (openIdx === -1) break
    const prelude = css.slice(i, openIdx).replace(/\s+/g, ' ').trim()

    let depth = 1
    let j = openIdx + 1
    while (j < len && depth > 0) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    const body = css.slice(openIdx + 1, j - 1)
    i = j

    if (prelude.startsWith('@media')) {
      rules.push(...parseCssRules(body, prelude))
    } else if (!prelude.startsWith('@')) {
      rules.push({ selector: prelude, mediaQuery, props: parseCustomProps(body) })
    }
  }
  return rules
}

function findRule(rules, { mediaDark = false, selectorPattern }) {
  return rules.find((rule) => {
    const isDarkMedia = Boolean(
      rule.mediaQuery && /prefers-color-scheme\s*:\s*dark/i.test(rule.mediaQuery),
    )
    return isDarkMedia === mediaDark && selectorPattern.test(rule.selector)
  })
}

const CORE_DIRECTION_A_TOKENS = [
  '--frame',
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--accent-soft',
  '--accent-ink',
  '--border',
  '--border-strong',
  '--input',
  '--switch-off',
  '--primary',
  '--primary-hover',
  '--primary-foreground',
  '--ring',
  '--destructive',
  '--destructive-foreground',
  '--status-ok',
  '--status-ok-bg',
  '--status-ok-border',
  '--status-warn',
  '--status-warn-bg',
  '--status-warn-border',
  '--status-warn-solid',
  '--status-danger',
  '--status-danger-bg',
  '--status-danger-border',
  '--status-info',
  '--status-info-bg',
  '--status-info-border',
]

const SHADOW_CB_TOKEN_MAP = [
  ['--cb-bg', '--card'],
  ['--cb-bg-subtle', '--secondary'],
  ['--cb-bg-frame', '--frame'],
  ['--cb-fg', '--foreground'],
  ['--cb-fg-muted', '--muted-foreground'],
  ['--cb-border', '--border'],
  ['--cb-border-strong', '--border-strong'],
  ['--cb-primary', '--primary'],
  ['--cb-primary-hover', '--primary-hover'],
  ['--cb-primary-fg', '--primary-foreground'],
  ['--cb-accent-soft', '--accent-soft'],
  ['--cb-accent-ink', '--accent-ink'],
  ['--cb-success', '--status-ok'],
  ['--cb-success-bg', '--status-ok-bg'],
  ['--cb-success-border', '--status-ok-border'],
  ['--cb-warn', '--status-warn'],
  ['--cb-warn-bg', '--status-warn-bg'],
  ['--cb-warn-border', '--status-warn-border'],
  ['--cb-danger', '--status-danger'],
  ['--cb-danger-bg', '--status-danger-bg'],
  ['--cb-danger-border', '--status-danger-border'],
  ['--cb-info', '--status-info'],
  ['--cb-info-bg', '--status-info-bg'],
  ['--cb-info-border', '--status-info-border'],
]

describe('Direction A design token single-source parity', () => {
  const canonicalRules = parseCssRules(readRepoFile('src/styles/tokens.css'))
  const contentRules = parseCssRules(readRepoFile('src/content-script/styles/tokens.css'))
  const shadowHostRules = parseCssRules(SHADOW_BASE_CSS)

  const canonicalLight = findRule(canonicalRules, {
    mediaDark: false,
    selectorPattern: /:root\b/,
  })
  const canonicalDark = findRule(canonicalRules, {
    mediaDark: false,
    selectorPattern: /\[data-theme='dark'\]/,
  })
  const canonicalAutoDark = findRule(canonicalRules, {
    mediaDark: true,
    selectorPattern: /\[data-theme='auto'\]/,
  })

  it('keeps src/content-script/styles/tokens.css in exact light, dark, and auto-dark parity with src/styles/tokens.css', () => {
    const contentLight = findRule(contentRules, {
      mediaDark: false,
      selectorPattern: /^:host\b/,
    })
    const contentDark = findRule(contentRules, {
      mediaDark: false,
      selectorPattern: /:host\(\[data-theme='dark'\]\)/,
    })
    const contentAutoDark = findRule(contentRules, {
      mediaDark: true,
      selectorPattern: /:host\(\[data-theme='auto'\]\)/,
    })

    expect(canonicalLight).toBeTruthy()
    expect(canonicalDark).toBeTruthy()
    expect(canonicalAutoDark).toBeTruthy()
    expect(contentLight).toBeTruthy()
    expect(contentDark).toBeTruthy()
    expect(contentAutoDark).toBeTruthy()

    // Shadow DOM auto-dark media rule must target both :host and the shadow mount wrapper.
    expect(contentAutoDark.selector).toContain(":host([data-theme='auto'])")
    expect(contentAutoDark.selector).toContain("[data-chatgptbox-shadow-mount][data-theme='auto']")

    for (const token of CORE_DIRECTION_A_TOKENS) {
      expect(contentLight.props.get(token), `light ${token}`).toBe(canonicalLight.props.get(token))
      expect(contentDark.props.get(token), `dark ${token}`).toBe(canonicalDark.props.get(token))
      expect(contentAutoDark.props.get(token), `auto-dark ${token}`).toBe(
        canonicalAutoDark.props.get(token),
      )
    }
  })

  it('keeps SHADOW_BASE_CSS --cb-* tokens in exact light, dark, and auto-dark parity with src/styles/tokens.css', () => {
    const shadowLight = findRule(shadowHostRules, {
      mediaDark: false,
      selectorPattern: /^:host$/,
    })
    const shadowDark = findRule(shadowHostRules, {
      mediaDark: false,
      selectorPattern: /:host\(\[data-theme='dark'\]\)/,
    })
    const shadowAutoDark = findRule(shadowHostRules, {
      mediaDark: true,
      selectorPattern: /:host\(\[data-theme='auto'\]\)/,
    })

    expect(shadowLight).toBeTruthy()
    expect(shadowDark).toBeTruthy()
    expect(shadowAutoDark).toBeTruthy()

    for (const [cbToken, canonicalToken] of SHADOW_CB_TOKEN_MAP) {
      expect(shadowLight.props.get(cbToken), `light ${cbToken} -> ${canonicalToken}`).toBe(
        canonicalLight.props.get(canonicalToken),
      )
      expect(shadowDark.props.get(cbToken), `dark ${cbToken} -> ${canonicalToken}`).toBe(
        canonicalDark.props.get(canonicalToken),
      )
      expect(shadowAutoDark.props.get(cbToken), `auto-dark ${cbToken} -> ${canonicalToken}`).toBe(
        canonicalAutoDark.props.get(canonicalToken),
      )
    }
  })
})

describe('Bundle isolation and content-script size budget', () => {
  // Post-Wave-2 hard budget: 80 KiB (81,920 bytes). Current Chromium production
  // build of build/chromium/content-script.js measures ~75.4 KiB.
  const CONTENT_SCRIPT_MAX_BYTES = 80 * 1024

  it('keeps lightweight shell, background, and shared UI kit entries free of static re2js and pdfjs-dist imports', () => {
    for (const entry of [
      'src/content-script/shell.mjs',
      'src/content-script/shadow-host.mjs',
      'src/content-script/grok-proxy-entry.mjs',
      'src/background/index.mjs',
      'src/components/index.mjs',
    ]) {
      const source = readRepoFile(entry)
      expect(source, `${entry} must not import re2js`).not.toMatch(/\bre2js\b/)
      expect(source, `${entry} must not import pdfjs-dist`).not.toMatch(/\bpdfjs-dist\b/)
    }
  })

  it('enforces bundle isolation and content-script.js byte budget on built Chromium artifacts', () => {
    const chromiumDir = path.join(root, 'build/chromium')
    if (!existsSync(chromiumDir)) return

    for (const bundleName of ['shared.js', 'background.js', 'content-script.js', 'grok-proxy.js']) {
      const bundlePath = path.join(chromiumDir, bundleName)
      expect(existsSync(bundlePath), `${bundleName} exists`).toBe(true)
      const content = readFileSync(bundlePath, 'utf8')
      expect(content, `${bundleName} must not bundle re2js`).not.toMatch(/\bRE2JS\b|\bre2js\b/)
      expect(content, `${bundleName} must not bundle pdfjs-dist`).not.toMatch(
        /\bpdfjs-dist\b|\bpdfjsLib\b/,
      )
    }

    const contentScriptSize = statSync(path.join(chromiumDir, 'content-script.js')).size
    expect(contentScriptSize).toBeGreaterThan(0)
    expect(contentScriptSize).toBeLessThanOrEqual(CONTENT_SCRIPT_MAX_BYTES)
  })
})
