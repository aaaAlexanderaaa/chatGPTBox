# Contributing to ChatGPTBox

ChatGPTBox is a personal-first, source-public Preact extension built with Webpack for
Chromium Manifest V3. Optional local Node.js processes provide its API gateway and MCP
server. Start with the [documentation map](docs/README.md) for product and interface
owners, and [ARCHITECTURE.md](ARCHITECTURE.md) for code boundaries.

## Setup

[package.json](package.json) requires Node.js 22 or newer, matching
[PR CI](.github/workflows/pr-tests.yml). With nvm:

```bash
nvm use 22
npm ci
```

Use `npm ci` to install reproducibly from `package-lock.json`.

## Commands and affected checks

| Task | Command | Scope |
| --- | --- | --- |
| Documentation structure | `npm run docs:check` | Required files, symlink containment, local links, and heading anchors |
| Governance ring guard | `node scripts/check-docs.mjs --ring-guard --staged` | Optional check blocking mixed pure meta-governance and runtime edits (`--diff-base <ref>` also supported) |
| Documentation checker fixtures | `npm run docs:test` | Positive and negative checker and ring-guard tests (zero external dependencies) |
| Drafts package sync check | `npm run drafts:check` | Verifies generated Drafts actions and offline preview HTML match sources |
| Lint | `npm run lint` | Configured ESLint JS/JSX/MJS rules and module boundaries |
| Unit/integration tests | `npm test` | Vitest suite with controlled external boundaries |
| Focused tests | `npm test -- tests/browser-assistant.test.mjs` | Named test file |
| Large history export probe | `node scripts/check-history-backup-resources.mjs` | Synthetic 1,200-conversation / 300 MiB export under a 128 MiB V8 old-space cap |
| Search engine tables | `npm run verify` | Search integration configuration checks |
| Development build/watch | `npm run dev` | Unpacked `build/chromium/` with watch mode |
| Production bundle | `npm run build` | Chromium MV3 production archive (`build/chromium.zip`) |
| Installed extension update | `npm run build:extension` | Builds Chromium MV3 production bundle and updates `../browser-extensions/chatgptbox` |
| Release preparation check | `npm run release:prepare -- <version> --check-only` | Validates semver, synced manifests/lockfile, absent tag, and bilingual unreleased changelogs; see [RELEASING.md](RELEASING.md) |
| API gateway | `npm run api-server` | Local gateway process; see [API server](docs/api-server.md) for auth and bridge setup |
| MCP server | `npm run mcp-server` | Local MCP process; requires the API gateway |
| macOS login services | `npm run services -- install` | Installs and starts API/MCP LaunchAgents; see [service setup](docs/api-server.md#macos-login-services) |
| Initialized local Drafts update | `npm run drafts:update` | Regenerates and syncs shared Drafts scripts/templates while retaining credentials and preferences |
| Source formatting | `npm run pretty` | Formats JS/MJS/JSX/JSON/CSS with Prettier (leaves Markdown untouched) |

Choose checks matching the change:

- **Prose edits**: run `npm run docs:check` and inspect affected links and reader flow.
- **Checker or policy edits**: also run `npm run docs:test` and `npm run lint`.
- **Runtime or UI changes**: run affected tests and `npm run lint`; run `npm run drafts:check` when Drafts templates/actions or shared preview assets change; run `npm run build` and real-browser verification when packaging or UI behavior changes. Record live-provider, real-account, or device limits explicitly per [verification rules](docs/contracts/development.md#verify-promises-and-effects).
- **Before public commits or releases**: run the [Pre-release privacy and secret self-check](RELEASING.md#pre-release-privacy-check).

## Browser builds

`npm run dev` writes the unpacked Chromium MV3 extension to `build/chromium/`.

- **Chromium-based browsers (Chrome, Brave, Edge)**: enable Developer mode on `chrome://extensions` and load `build/chromium/` as an unpacked extension.
- Chat requests require configured API credentials or a logged-in web provider session (an `UNAUTHORIZED` error without credentials is expected). Page entry, selection, and settings UI can be tested independently.

After updating files in an unpacked extension directory, click **Reload** on the browser's extensions page and refresh the active provider, bridge, and test tabs so the browser loads the new background worker and content scripts. Only update a user's active installed extension directory when explicitly intended.

`npm run build` produces the Chromium MV3 production archive:

- `build/chromium.zip` (unpacked output in `build/chromium/`)

Firefox MV2, `-without-katex-and-tiktoken` reduced archives, Safari packaging (`build:safari`), the former extension-internal agent runtime (`test:agent`), DeepSeek Harness, Grok Web, and 10 non-core UI locales are retired to git history. Supported UI locales (`en`, `zh-hans`, `zh-hant`) are bundled inline.

## Code and document changes

Follow existing ESM, Preact, Tailwind, and `webextension-polyfill` conventions.
Keep provider logic, shared state, module APIs, and UI at their owners in
[ARCHITECTURE.md](ARCHITECTURE.md), check existing implementations before
adding duplicates, and preserve unrelated working changes.

For behavior changes, reconcile the owning contract under
[development discipline](docs/contracts/development.md). For documentation,
follow [documentation discipline](docs/contracts/documentation.md): keep one
owner per decision, keep live docs direct and readable, and preserve bilingual
READMEs and existing Chinese product records.

## Pull requests and hooks

Describe the problem, resulting behavior, exact checks run, and any remaining
environment limits. Keep automated test results clearly separate from unrun
browser or live-provider checks.

CI runs three workflows:

- [PR tests](.github/workflows/pr-tests.yml): `drafts:check`, `lint`, Vitest, and Chromium production build.
- [Documentation job](.github/workflows/docs-check.yml): `docs:test` and `docs:check` on doc, checker, and source changes.
- [Configuration CI](.github/workflows/verify-configs.yml): search engine table checks.

The pre-commit hook runs lint/staged checks without modifying unstaged files across
the working tree. Fix lint failures directly rather than bypassing the hook or running
broad blind auto-fixes.
