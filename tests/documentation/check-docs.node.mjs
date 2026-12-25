/* eslint-env node */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import { checkDocumentation, checkRingGuard, parseCliArgs } from '../../scripts/check-docs.mjs'

const temporaryRoots = []
afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'chatgptbox-docs-'))
  temporaryRoots.push(root)
  const write = (name, content) => {
    const file = path.join(root, name)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  const policy = {
    version: 1,
    canonicalRoots: ['docs'],
    canonicalFiles: [],
    entrypoints: ['README.md'],
    requiredFiles: ['README.md', 'docs/README.md'],
  }
  write('docs-policy.json', JSON.stringify(policy))
  write('README.md', '# Entry\n\n[Docs](docs/README.md)\n')
  write('docs/README.md', '# Guide\n')
  return {
    root,
    write,
    policy,
    check: () => checkDocumentation(root),
  }
}

const errors = (result) => result.findings.filter((finding) => finding.severity === 'error')
const has = (result, rule, pattern) =>
  result.findings.some((finding) => finding.rule === rule && pattern.test(finding.message))

test('a valid minimal repository passes without requiring YAML frontmatter', () => {
  const f = fixture()
  f.write('docs/nested/new.md', '# Plain guide\n')
  assert.deepEqual(f.check().findings, [])
  assert.equal(f.check().documents, 3)
})

test('required entrypoints and core docs must exist', () => {
  const f = fixture()
  rmSync(path.join(f.root, 'README.md'))
  rmSync(path.join(f.root, 'docs/README.md'))
  const result = f.check()
  assert.ok(has(result, 'inventory', /Required document/))
})

test('unknown policy keys and escaping paths fail cleanly', () => {
  const f = fixture()
  f.write('docs-policy.json', JSON.stringify({ ...f.policy, silentlyIgnored: true }))
  assert.ok(has(f.check(), 'policy', /Unknown key/))
  f.write('docs-policy.json', '{')
  assert.ok(has(f.check(), 'policy', /Cannot read policy/))
  f.write('docs-policy.json', JSON.stringify({ ...f.policy, canonicalRoots: ['../../outside'] }))
  assert.ok(has(f.check(), 'policy', /escaping path/))
  f.write('docs-policy.json', JSON.stringify({ ...f.policy, canonicalRoots: [] }))
  assert.ok(has(f.check(), 'policy', /At least one canonical/))
})

test('live links and fragments fail, including links to renamed source files', () => {
  const f = fixture()
  f.write('docs/guide.md', '[Missing](../src/renamed.mjs)\n[Heading](README.md#gone)\n')
  assert.ok(has(f.check(), 'link', /renamed.mjs/))
  assert.ok(has(f.check(), 'fragment', /#gone/))
})

test('archived historical docs report broken links as advisories rather than errors', () => {
  const f = fixture()
  f.write('docs/history.md', '---\nstatus: historical\n---\n\n[Old](missing-chat-id)\n')
  const result = f.check()
  assert.equal(errors(result).length, 0)
  assert.equal(result.findings[0].severity, 'advisory')
})

test('fenced/inline code and comments are examples, not live links', () => {
  const f = fixture()
  f.write(
    'docs/guide.md',
    '```md\n[example](missing.md)\n```\n~~~md\n[x](absent.md)\n~~~\n`[sample](gone.md)`\n<!--[hidden](no.md)-->\n',
  )
  assert.deepEqual(f.check().findings, [])
})

test('quoted and nested quoted fences ignore examples but preserve live link locations', () => {
  const f = fixture()
  const examples = [
    '> ```md',
    '> [example](missing.md)',
    '> ```',
    '',
    '  > > ~~~md',
    '  > > [example][missing]',
    '  > > ~~~',
    '',
  ].join('\n')
  f.write('README.md', examples)
  assert.deepEqual(f.check().findings, [])
  f.write('README.md', `${examples}[live](missing.md)\n`)
  const result = f.check()
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].rule, 'link')
  assert.equal(result.findings[0].line, 8)
})

test('an unclosed quoted fence ends when its block quote container ends', () => {
  const f = fixture()
  for (const source of [
    '> ```md\n> [example](ignored.md)\n\n[live](missing.md)\n',
    '> ```md\n> [example](ignored.md)\n\n> [live](missing.md)\n',
    '> > ~~~md\n> > [example](ignored.md)\n> [live](missing.md)\n',
  ]) {
    f.write('README.md', source)
    const result = f.check()
    assert.equal(result.findings.length, 1)
    assert.match(result.findings[0].message, /missing.md/)
  }
})

test('quote markers inside an active fence do not close it', () => {
  const f = fixture()
  f.write(
    'README.md',
    '```md\n> ```\n[example](ignored.md)\n```\n\n> ```md\n> > ```\n> [example](ignored.md)\n> ```\n',
  )
  assert.deepEqual(f.check().findings, [])
})

test('Unicode, repeated headings, setext headings and explicit HTML ids resolve', () => {
  const f = fixture()
  f.write(
    'docs/guide.md',
    '# 中文范围\n## Repeat\n## Repeat\nSetext title\n===\n<a id="custom-id"></a>\n',
  )
  f.write(
    'README.md',
    '[CN](docs/guide.md#中文范围)\n[R](docs/guide.md#repeat-1)\n[S](docs/guide.md#setext-title)\n[ID](docs/guide.md#custom-id)\n',
  )
  assert.deepEqual(f.check().findings, [])
})

test('heading emphasis uses visible text while literal underscores remain in anchors', () => {
  const f = fixture()
  f.write(
    'docs/guide.md',
    '# _Setup_\n## __Setup__\n## ___Setup___\n## __Nested _emphasis___\n## snake_case\n## `_literal_`\n## \\_escaped\\_\n',
  )
  f.write(
    'README.md',
    ['setup', 'setup-1', 'setup-2', 'nested-emphasis', 'snake_case', '_literal_', '_escaped_']
      .map((anchor) => `[Heading](docs/guide.md#${anchor})\n`)
      .join(''),
  )
  assert.deepEqual(f.check().findings, [])
})

test('reference-linked headings use link text and share duplicate heading numbering', () => {
  const f = fixture()
  f.write(
    'docs/guide.md',
    '# [Setup][entry]\n## [_Setup_][ENTRY]\n## [Setup][]\n## [Setup]\n\n[entry]: README.md\n[Setup]: README.md\n',
  )
  f.write(
    'README.md',
    ['setup', 'setup-1', 'setup-2', 'setup-3']
      .map((anchor) => `[Heading](docs/guide.md#${anchor})\n`)
      .join(''),
  )
  assert.deepEqual(f.check().findings, [])
})

test('raw heading markup does not create extra fragment aliases', () => {
  const f = fixture()
  f.write('docs/guide.md', '# _Setup_\n## [Setup][entry]\n\n[entry]: README.md\n')
  f.write('README.md', '[Emphasis](docs/guide.md#_setup_)\n[Reference](docs/guide.md#setupentry)\n')
  const result = f.check()
  assert.equal(errors(result).length, 2)
  assert.ok(result.findings.every((finding) => finding.rule === 'fragment'))
})

test('nested parentheses, angle destinations and reference-style links are checked', () => {
  const f = fixture()
  f.write('src/file(name).mjs', '')
  f.write('src/with space.mjs', '')
  f.write(
    'README.md',
    '[nested](src/file(name).mjs)\n[space](<src/with space.mjs>)\n[full][guide]\n[guide][]\n[guide]\n[guide]: docs/README.md#guide\n',
  )
  assert.deepEqual(f.check().findings, [])
  f.write('README.md', '[missing][undefined]\n')
  assert.ok(has(f.check(), 'link', /Undefined reference/))
})

test('external URLs are not fetched and broken local URL encoding is reported', () => {
  const f = fixture()
  f.write('README.md', '[web](https://example.invalid/never-fetched)\n[bad](docs/%ZZ.md)\n')
  assert.equal(f.check().findings.length, 1)
  assert.ok(has(f.check(), 'link', /encoding/))
})

test('existing files outside the repository, file URLs and symlink escapes fail', () => {
  const f = fixture()
  const outside = mkdtempSync(path.join(tmpdir(), 'chatgptbox-outside-'))
  temporaryRoots.push(outside)
  writeFileSync(path.join(outside, 'private.md'), '# Private\n')
  symlinkSync(outside, path.join(f.root, 'external'))
  f.write(
    'README.md',
    '[outside](external/private.md)\n[file](file:///tmp/private.md)\n[escape](../../private.md)\n',
  )
  const result = f.check()
  assert.ok(has(result, 'link', /escapes/))
  assert.ok(has(result, 'link', /not portable/))
})

test('canonical tree symlinks cannot hide uncontrolled Markdown', () => {
  const f = fixture()
  symlinkSync('README.md', path.join(f.root, 'docs/alias.md'))
  assert.ok(has(f.check(), 'inventory', /symlinks/))
})

test('the PR documentation gate covers docs-only and checker changes without a build', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/docs-check.yml', import.meta.url),
    'utf8',
  )
  for (const entry of [
    '**/*.md',
    'docs-policy.json',
    'scripts/check-docs.mjs',
    'tests/documentation/**',
    'src/**',
  ]) {
    assert.ok(workflow.includes(`"${entry}"`), `Missing workflow path: ${entry}`)
  }
  assert.match(workflow, /npm run docs:test/)
  assert.match(workflow, /npm run docs:check/)
  assert.doesNotMatch(workflow, /npm run build/)
})

test('ring guard blocks mixing pure meta-governance files with runtime code while allowing architecture and contract sync', () => {
  const f = fixture()
  const governanceFiles = [
    'AGENTS.md',
    'docs/contracts/development.md',
    'docs/contracts/documentation.md',
    'docs-policy.json',
    'scripts/check-docs.mjs',
  ]
  f.write('docs-policy.json', JSON.stringify({ ...f.policy, governanceFiles }))

  // Negative: mixing pure meta-governance with runtime code fails.
  const mixed = checkRingGuard(f.root, {
    changedFiles: ['AGENTS.md', 'src/background/index.mjs'],
  })
  assert.equal(errors(mixed).length, 1)
  assert.ok(has(mixed, 'ring-guard', /AGENTS\.md/))
  assert.ok(has(mixed, 'ring-guard', /src\/background\/index\.mjs/))

  const mixedChecker = checkRingGuard(f.root, {
    changedFiles: ['scripts/check-docs.mjs', 'scripts/api-server.mjs'],
  })
  assert.equal(errors(mixedChecker).length, 1)
  assert.ok(has(mixedChecker, 'ring-guard', /scripts\/check-docs\.mjs/))
  assert.ok(has(mixedChecker, 'ring-guard', /scripts\/api-server\.mjs/))

  // Positive: ARCHITECTURE.md and product/interface contracts may commit alongside src/ changes.
  const syncCode = checkRingGuard(f.root, {
    changedFiles: [
      'ARCHITECTURE.md',
      'docs/product/contracts.md',
      'docs/engine-contract.md',
      'README.md',
      'src/background/index.mjs',
      'tests/example.test.mjs',
    ],
  })
  assert.deepEqual(syncCode.findings, [])

  // Positive: pure meta-governance commit with docs, skills, .gitignore, and checker tests passes.
  const pureGovernance = checkRingGuard(f.root, {
    changedFiles: [
      'AGENTS.md',
      'docs/contracts/development.md',
      'docs-policy.json',
      'scripts/check-docs.mjs',
      'tests/documentation/check-docs.node.mjs',
      'docs/evidence/2026-12-25-discipline-update.md',
      '.agents/skills/grill/SKILL.md',
      '.gitignore',
    ],
  })
  assert.deepEqual(pureGovernance.findings, [])
})

test('ring guard validates optional governanceFiles policy entries and git --staged / --diff-base modes', () => {
  const f = fixture()
  f.write('docs-policy.json', JSON.stringify({ ...f.policy, governanceFiles: ['../outside.md'] }))
  assert.ok(has(checkRingGuard(f.root, { changedFiles: [] }), 'policy', /escaping path/))

  f.write(
    'docs-policy.json',
    JSON.stringify({
      ...f.policy,
      governanceFiles: ['AGENTS.md', 'docs-policy.json'],
    }),
  )
  f.write('AGENTS.md', '# Agents\n')
  f.write('ARCHITECTURE.md', '# Architecture\n')
  f.write('src/app.mjs', 'export const ok = true\n')

  const git = (args) =>
    execFileSync('git', args, {
      cwd: f.root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })

  git(['init'])
  git(['config', 'user.email', 'test@example.invalid'])
  git(['config', 'user.name', 'Test User'])
  git(['add', '.'])
  git(['commit', '-m', 'base'])

  // Staged runtime + ARCHITECTURE.md passes.
  f.write('ARCHITECTURE.md', '# Architecture v2\n')
  f.write('src/app.mjs', 'export const ok = 2\n')
  git(['add', 'ARCHITECTURE.md', 'src/app.mjs'])
  assert.deepEqual(checkRingGuard(f.root, { staged: true }).findings, [])

  // Staging AGENTS.md alongside src/app.mjs fails --staged.
  f.write('AGENTS.md', '# Agents v2\n')
  git(['add', 'AGENTS.md'])
  const stagedMixed = checkRingGuard(f.root, { staged: true })
  assert.equal(errors(stagedMixed).length, 1)
  assert.ok(has(stagedMixed, 'ring-guard', /AGENTS\.md/))

  // Committed mixed diff fails --diff-base HEAD~1.
  git(['commit', '-m', 'mixed'])
  const diffBaseMixed = checkRingGuard(f.root, { diffBase: 'HEAD~1' })
  assert.equal(errors(diffBaseMixed).length, 1)
  assert.ok(has(diffBaseMixed, 'ring-guard', /src\/app\.mjs/))

  // CLI argument validation catches invalid option combinations.
  assert.deepEqual(parseCliArgs(['--ring-guard', '--staged']), {
    ringGuard: true,
    staged: true,
    diffBase: '',
  })
  assert.deepEqual(parseCliArgs(['--ring-guard', '--diff-base', 'main']), {
    ringGuard: true,
    staged: false,
    diffBase: 'main',
  })
  assert.throws(() => parseCliArgs(['--staged']), /require --ring-guard/)
  assert.throws(() => parseCliArgs(['--ring-guard', '--staged', '--diff-base', 'main']), /combine/)
  assert.throws(() => parseCliArgs(['--ring-guard', '--diff-base']), /requires a git ref/)
})
