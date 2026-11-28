# Contributing to ChatGPTBox

ChatGPTBox is a Preact extension built with Webpack for Chromium and Firefox.
Optional local Node.js processes provide its API gateway and MCP server.
Start with the [documentation map](docs/README.md) for product and interface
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
| Documentation structure | `npm run docs:check` | Metadata, lifecycle relationships, local links, and heading anchors |
| Documentation checker fixtures | `npm run docs:test` | Positive and negative checker tests (zero external dependencies) |
| Drafts package sync check | `npm run drafts:check` | Verifies generated Drafts actions and offline preview HTML match sources |
| Lint | `npm run lint` | Configured ESLint JS/JSX/MJS rules and module boundaries |
| Unit/integration tests | `npm test` | Vitest suite with controlled external boundaries |
| Focused tests | `npm test -- tests/browser-assistant.test.mjs` | Named test file |
| Large history export probe | `node scripts/check-history-backup-resources.mjs` | Synthetic 1,200-conversation / 300 MiB export under a 128 MiB V8 old-space cap |
| Search engine tables | `npm run verify` | Search integration configuration checks |
| Development build/watch | `npm run dev` | Unpacked `build/chromium/` and `build/firefox/` with watch mode |
| Production bundles | `npm run build` | Normal and reduced Chromium/Firefox archives |
| Installed extension update | `npm run build:extension` | Builds all four archives and updates `../browser-extensions/chatgptbox` |
| Fast Chromium install update | `npm run build:extension:fast` | Single-pass Chromium production build and install to `../browser-extensions/chatgptbox` |
| Gemini build adaptation | `npm run gemini:adapt -- <m=_b> <m=vLefie> [--write]` | Offline AST extraction, core-invariant verification, and profile update for public `gemini.gstatic.com` bundles (`src/services/clients/gemini-web/native-profiles.mjs`) |
| Release preparation check | `npm run release:prepare -- <version> --check-only` | Validates semver, synced manifests/lockfile, absent tag, and bilingual unreleased changelogs; see [RELEASING.md](RELEASING.md) |
| API gateway | `npm run api-server` | Local gateway process; see [API server](docs/api-server.md) for auth and bridge setup |
| MCP server | `npm run mcp-server` | Local MCP process; requires the API gateway |
| macOS login services | `npm run services -- install` | Installs and starts API/MCP LaunchAgents; see [service setup](docs/api-server.md#macos-login-services) |
| Initialized local Drafts update | `npm run drafts:update` | Regenerates and syncs shared Drafts scripts/templates while retaining credentials and preferences |
| Source formatting | `npm run pretty` | Formats JS/MJS/JSX/JSON/CSS with Prettier (leaves Markdown untouched) |

Choose checks matching the change:

- **Prose edits**: run `npm run docs:check` and inspect affected links and reader flow.
- **Checker or policy edits**: also run `npm run docs:test` and `npm run lint`.
- **Runtime or UI changes**: run affected tests and `npm run lint`; run production builds and real-browser verification when packaging or UI behavior changes. Record live-provider, real-account, or device limits explicitly per [verification rules](docs/contracts/development.md#verify-promises-and-effects).

## Browser builds

`npm run dev` writes unpacked extensions to `build/chromium/` and `build/firefox/`.

- **Chrome/Edge**: enable Developer mode on `chrome://extensions` and load `build/chromium/` as an unpacked extension.
- **Firefox**: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `build/firefox/manifest.json`.
- Chat requests require configured API credentials or a logged-in web provider session (an `UNAUTHORIZED` error without credentials is expected). Page entry, selection, and settings UI can be tested independently.

After updating files in an unpacked extension directory, click **Reload** on the browser's extensions page and refresh the active provider, bridge, and test tabs so the browser loads the new background worker and content scripts. Only update a user's active installed extension directory when explicitly intended.

`npm run build` produces four production archives:

- `build/chromium.zip`
- `build/firefox.zip`
- `build/chromium-without-katex-and-tiktoken.zip`
- `build/firefox-without-katex-and-tiktoken.zip`

Safari packaging (`build:safari`) and the former extension-internal agent runtime (`test:agent`) are retired. DeepSeek Harness features operate as a client of the external `dsh` engine.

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

- [PR tests](.github/workflows/pr-tests.yml): lint, Vitest, and production build.
- [Documentation job](.github/workflows/docs-check.yml): `docs:test` and `docs:check` on doc, checker, and source changes.
- [Configuration CI](.github/workflows/verify-configs.yml): search engine table checks.

The pre-commit hook runs `pretty`, `stage`, and `lint`. Inspect the formatted
diff before committing. Fix lint failures directly rather than bypassing the
hook or running broad blind auto-fixes.
