/* eslint-env node */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BUILTIN_SITE_KEYS } from '../src/config/schema.mjs'
import { config as siteAdapterConfig } from '../src/content-script/site-adapters/index.mjs'
import { listFunctions } from '../src/browser-assistant/catalog.mjs'
import { FUNCTION_PRESETS } from '../src/browser-assistant/functions.mjs'
import {
  ALL_BUILTIN_SELECTION_KEYS,
  SELECTION_TOOLBAR_PRESETS,
} from '../src/content-script/shell.mjs'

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

  it('packages shared.css next to shared.js and emits content-script-ui assets', () => {
    const build = read('build.mjs')
    expect(build).toMatch(/src:\s*'build\/shared\.css',\s*dst:\s*'shared\.css'/)
    expect(build).toMatch(/src:\s*'build\/content-script-ui\.css',\s*dst:\s*'content-script\.css'/)
    expect(build).toMatch(/src:\s*'build\/content-script-ui\.js',\s*dst:\s*'content-script-ui\.js'/)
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

  it('keeps <all_urls> static content_scripts on the lightweight shell without shared JS or CSS', () => {
    for (const relative of ['src/manifest.json', 'src/manifest.v2.json']) {
      const manifest = JSON.parse(read(relative))
      const allUrlsEntry = manifest.content_scripts.find((entry) =>
        entry.js.includes('content-script.js'),
      )
      expect(allUrlsEntry?.js).toEqual(['content-script.js'])
      expect(allUrlsEntry?.css).toBeUndefined()
    }
    const buildSrc = read('build.mjs')
    expect(buildSrc).toMatch(/'content-script':\s*\{[^}]*shell\.mjs[^}]*chunkLoading:\s*false/s)
    expect(buildSrc).toMatch(/'content-script-ui':\s*\{[^}]*dependOn:\s*'shared'/s)
  })

  it('injects shared.css before content-script.css and shared.js before content-script-ui.js on demand', () => {
    const injector = read('src/background/content-ui-injector.mjs')
    expect(injector).toContain("['shared.css', 'content-script.css']")
    expect(injector).toContain("['shared.js', 'content-script-ui.js']")
  })

  it('keeps BUILTIN_SITE_KEYS synchronized with site-adapters config keys for the thin shell', () => {
    expect([...BUILTIN_SITE_KEYS].sort()).toEqual(Object.keys(siteAdapterConfig).sort())
  })

  it('keeps shell selection tool keys and presets synchronized with browser-assistant catalog', () => {
    const catalogBuiltinKeys = listFunctions({}, { includeDisabled: true })
      .filter((item) => item.legacyKey)
      .map((item) => item.legacyKey)
    expect([...ALL_BUILTIN_SELECTION_KEYS].sort()).toEqual(catalogBuiltinKeys.sort())

    const expectedPresets = FUNCTION_PRESETS.filter((item) => item.id !== 'preset.selection').map(
      ({ id, scope }) => ({ id, scope }),
    )
    expect(SELECTION_TOOLBAR_PRESETS).toEqual(expectedPresets)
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

  it('does not statically inject chatgpt-proxy.js into ordinary chatgpt.com tabs and scopes grok-proxy to grok.com', () => {
    for (const relative of ['src/manifest.json', 'src/manifest.v2.json']) {
      const manifest = JSON.parse(read(relative))
      const chatgptEntry = manifest.content_scripts.find((entry) =>
        entry.js.includes('chatgpt-proxy.js'),
      )
      const grokEntry = manifest.content_scripts.find((entry) => entry.js.includes('grok-proxy.js'))
      expect(chatgptEntry).toBeUndefined()
      expect(grokEntry?.matches).toEqual(['https://grok.com/*'])
      expect(grokEntry?.js).toEqual(['grok-proxy.js'])
    }
    expect(read('src/background/chatgpt-proxy-service.mjs')).toContain(
      'registerChatgptProxyTabWatcher',
    )
    expect(read('src/background/index.mjs')).toContain('registerChatgptProxyTabWatcher()')
  })

  it('keeps proxy injectors self-contained and excludes protocol-probe collect.mjs from Babel helpers', () => {
    expect(read('src/background/chatgpt-proxy-service.mjs')).toMatch(
      /files:\s*\[['"]chatgpt-proxy\.js['"]\]/,
    )
    expect(read('src/background/grok-proxy-service.mjs')).toMatch(
      /files:\s*\[['"]grok-proxy\.js['"]\]/,
    )
    const buildSrc = read('build.mjs')
    expect(buildSrc).toMatch(/'chatgpt-proxy':\s*\{[^}]*chunkLoading:\s*false/s)
    expect(buildSrc).toMatch(/'grok-proxy':\s*\{[^}]*chunkLoading:\s*false/s)
    expect(buildSrc).toContain('protocol-probe\\/collect\\.mjs')
  })

  it('keeps native-chatgpt-ui free of storage.mjs and youtube/reading context modules', () => {
    const siteEntry = read('src/native-chatgpt/site-entry.mjs')
    const draftEntry = read('src/native-chatgpt/draft-entry.mjs')
    expect(siteEntry).not.toMatch(/from\s+['"][^'"]*config\/storage/)
    expect(draftEntry).toContain('browser-assistant/input-context.mjs')
    expect(draftEntry).not.toContain('browser-assistant/context.mjs')
  })

  it('does not re-export crop-text from the utils barrel', () => {
    const barrel = read('src/utils/index.mjs')
    expect(barrel).not.toMatch(/from ['"]\.\/crop-text['"]/)
    expect(read('src/content-script/index.jsx')).toMatch(/from ['"]\.\.\/utils\/crop-text\.mjs['"]/)
  })
})
