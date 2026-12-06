/* eslint-env node */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function read(relative) {
  return readFileSync(path.join(root, relative), 'utf8')
}

describe('production bundle sharing invariants', () => {
  it('puts the UI kit in the shared webpack entry for every build', () => {
    const build = read('build.mjs')
    expect(build).toMatch(/'\.\/src\/components'/)
    expect(build).not.toMatch(
      /if\s*\(\s*isWithoutKatex\s*\)\s*shared\.push\('\.\/src\/components'\)/,
    )
  })

  it('packages shared.css next to shared.js', () => {
    const build = read('build.mjs')
    expect(build).toMatch(/src:\s*'build\/shared\.css',\s*dst:\s*'shared\.css'/)
  })

  it('keeps KaTeX woff2 inlined for content-script CSS', () => {
    const build = read('build.mjs')
    expect(build).toMatch(/test:\s*\/\\?\.woff2\$\/,\s*type:\s*'asset\/inline'/)
  })

  it('pins lowlight to the common language set', () => {
    const build = read('build.mjs')
    expect(build).toMatch(
      /(?:lowlight\$|(['"])lowlight\$\1):\s*path\.resolve\(__dirname,\s*'node_modules\/lowlight\/lib\/common\.js'\)/,
    )
  })

  it('injects shared.css in both manifests before content-script.css', () => {
    for (const relative of ['src/manifest.json', 'src/manifest.v2.json']) {
      const manifest = JSON.parse(read(relative))
      const css = manifest.content_scripts.find((entry) =>
        entry.js.includes('content-script.js'),
      ).css
      expect(css).toContain('shared.css')
      expect(css).toContain('content-script.css')
      expect(css.indexOf('shared.css')).toBeLessThan(css.indexOf('content-script.css'))
    }
  })

  it('keeps native paste opt-in dynamically registered and never injects or registers model-lock early URL script', () => {
    for (const file of ['src/manifest.json', 'src/manifest.v2.json']) {
      const scripts = JSON.parse(read(file)).content_scripts
      expect(scripts.some((entry) => entry.js.includes('native-chatgpt-early.js'))).toBe(false)
      expect(scripts.some((entry) => entry.js.includes('native-chatgpt-model-early.js'))).toBe(
        false,
      )
    }
    const activation = read('src/background/native-paste-activation.mjs')
    expect(activation).toContain("runAt: 'document_start'")
    expect(activation).toContain("js: ['native-chatgpt-early.js']")
    expect(activation).toContain('persistAcrossSessions: true')
    const modelActivation = read('src/background/native-model-lock-activation.mjs')
    expect(modelActivation).toContain('chatgptbox-native-model-lock')
    expect(modelActivation).toContain('unregisterContentScripts')
    expect(modelActivation).not.toMatch(/\bregisterContentScripts\b/)
    expect(read('build.mjs')).not.toContain('native-chatgpt-model-early')
  })

  it('scopes ChatGPT and Grok proxy scripts to their own origins without double-injecting shared.js', () => {
    for (const relative of ['src/manifest.json', 'src/manifest.v2.json']) {
      const manifest = JSON.parse(read(relative))
      const chatgptEntry = manifest.content_scripts.find((entry) =>
        entry.js.includes('chatgpt-proxy.js'),
      )
      const grokEntry = manifest.content_scripts.find((entry) => entry.js.includes('grok-proxy.js'))
      expect(chatgptEntry?.matches).toEqual(['https://chatgpt.com/*'])
      expect(chatgptEntry?.js).toEqual(['chatgpt-proxy.js'])
      expect(grokEntry?.matches).toEqual(['https://grok.com/*'])
      expect(grokEntry?.js).toEqual(['grok-proxy.js'])
    }
  })

  it('proxy fallback injectors load only their self-contained domain-scoped proxy script', () => {
    expect(read('src/background/chatgpt-proxy-service.mjs')).toMatch(
      /files:\s*\[['"]chatgpt-proxy\.js['"]\]/,
    )
    expect(read('src/background/grok-proxy-service.mjs')).toMatch(
      /files:\s*\[['"]grok-proxy\.js['"]\]/,
    )
    const buildSrc = read('build.mjs')
    expect(buildSrc).toMatch(/'chatgpt-proxy':\s*\{[^}]*chunkLoading:\s*false/s)
    expect(buildSrc).toMatch(/'grok-proxy':\s*\{[^}]*chunkLoading:\s*false/s)
  })

  it('does not re-export crop-text from the utils barrel', () => {
    const barrel = read('src/utils/index.mjs')
    expect(barrel).not.toMatch(/from ['"]\.\/crop-text['"]/)
    expect(read('src/content-script/index.jsx')).toMatch(/from ['"]\.\.\/utils\/crop-text\.mjs['"]/)
  })
})
