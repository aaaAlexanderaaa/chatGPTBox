<p align="center">
  <img src="./src/logo.png" alt="ChatGPTBox logo" width="128" height="128" />
</p>

<h1 align="center">ChatGPTBox</h1>

<div align="center">

Personal-first, source-public Chromium MV3 browser AI assistant: a 3-second in-page micro-layer, a page-aware Chrome Side Panel deep workspace, a 1-screen Popup Control & Ambient Health-Light Hub, local privacy redaction, and a local API/MCP gateway.

[![license][license-image]][license-url]
[![release][release-image]][release-url]

English &nbsp;&nbsp;|&nbsp;&nbsp; [中文](./README_CN.md)

[Features](#features) &nbsp;&nbsp;|&nbsp;&nbsp; [Screenshots](#screenshots) &nbsp;&nbsp;|&nbsp;&nbsp; [Install](#install) &nbsp;&nbsp;|&nbsp;&nbsp; [Usage](#usage) &nbsp;&nbsp;|&nbsp;&nbsp; [Configuration](#configuration) &nbsp;&nbsp;|&nbsp;&nbsp; [Development](#development) &nbsp;&nbsp;|&nbsp;&nbsp; [API Server Bridge](#api-server-bridge) &nbsp;&nbsp;|&nbsp;&nbsp; [Changelog](#changelog) &nbsp;&nbsp;|&nbsp;&nbsp; [Credits](#credits)

</div>

## Features

- **Three orthogonal surfaces**:
  - **In-page 3-second micro-layer** (`content-script.js <= 80 KiB`, zero host CSS, Shadow DOM with `popover="manual"` top-layer mounting): selection micro-capsule (with 1-click site mute), global Command Bar (`Alt+K`) with physical context inference, `InlineBubble` streaming answers, word/CJK-char Diff rewrite previews, blank-input drafting, hoverable page annotations, opt-in long-draft loss protection, and ChatGPT native enhancement dock (`chatgpt.com` draft rewrite, default model lock, local paste check).
  - **Chrome Side Panel (`Alt+Shift+S`, sole deep workspace)**: multi-turn sessions, active-tab Readability + Turndown Markdown extraction (including GitHub discussions and YouTube transcripts), DOM element picker, masked visible-region screenshot capture, image attach/paste (up to 4 images), MV3 sandboxed offline PDF reading (`PdfSandbox.html` with `pdfjs-dist` + CJK CMaps), explicit 2–5 multi-tab synthesis, indirect prompt injection data-boundary framing (`<untrusted_web_context>`), background task handoff, and URL history.
  - **Toolbar Popup (3-second Control & Ambient Health-Light Hub)**: single-screen zero-FOUC control center (no embedded chat tab) with 1-click launchers (`Side Panel`, `Command Bar`, `Screenshot`, `Pick Block`), current-site Mute / Paste Redaction / History strip, **3 clickable Ambient Health Lights** (Bridge/Drafts tab check; Fast/Deep Engines clearly separating red engine-level chat blockers like `Gemini paused` / `No engine` from amber `warn` history-sync HTTP 429 locks `ChatGPT sync paused` / `Gemini sync paused` / `History sync paused` that link directly to `Data, History & Diagnostics` while normal chat still works, plus missing-key, sign-in/check, `Grok Web disabled`, and ChatGPT Web health alerts; and Privacy Guard), plus compact quick controls.
- **Three Side Panel zero-dust exits**: export or send finished Side Panel work directly via **Research Context Packet** (YAML-frontmatter Markdown copy/download), **Drafts Reading Card** (`drafts://x-callback-url/create` with long-URL clipboard fallback and optional Reading Card webhook in `Settings → Data, History & Diagnostics`), and **Source Candidate Capture** (tracking-stripped canonical URL in TOML/JSON plus optional Source Candidate inbox webhook in `Settings → Data, History & Diagnostics`).
- **Personal Sync Pack**: bundle portable skills (`*.md` / `SKILL.md`) and redaction rules with `npm run pack:personal` (`chatgptbox.personal-sync-pack` v1) and idempotently import/export them in `Data, History & Diagnostics` without touching API keys, tokens, or site activation toggles.
- **Local History Libraries (ChatGPT Web & Gemini Web)**: opt-in local history sync, multi-page body hydration, search/preview/Markdown & JSON export, and 16 MiB streaming multi-volume backups in `Settings → Data, History & Diagnostics`. Gemini Web history reuses its single dedicated `readTab` (never competing with its 3 concurrent write slots), paces at `1–20` RPM with `onlyWhenIdle` deferral, hydrates up to 50 `hNvQHb` pages chronologically with honest `complete`/`partial` flags, keeps HTTP 429 `safetyLock` separate from `accountPause`, and exports `chatgptbox.gemini-web-history` v1 volumes with zero account fingerprints or tokens.
- **All-site local privacy redaction**: opt-in MV3 `document_start` paste checking across configured AI sites, unified outbound prompt redaction (warn / auto-redact / local Ollama fallback), and memory-only local placeholder display restore in Side Panel.
- **Active engines and locales**: **ChatGPT Web** (default, no API key), **Gemini Web**, and **Grok Web** (opt-in via `Settings → Engines & API → Web Engines`), plus custom OpenAI-compatible presets (including modern streaming reasoning models), Anthropic, Ollama, Completions, and Azure providers. UI locales ship inline in `en`, `zh-hans`, and `zh-hant`.
- **Local API Server Bridge, MCP server, and Drafts actions**: OpenAI-compatible local gateway (ChatGPT Web, Gemini Web, and Grok Web), MCP server (`ask_chatgpt`, `ask_gemini`, `ask_engine`, `get_engine_run`), macOS LaunchAgent installer (`npm run services`), and unified Drafts actions for ChatGPT and Gemini (`:c ` / `:g `).
- **Markdown rendering**: incremental block rendering with code blocks, syntax highlighting, table CSV/Markdown copy, and KaTeX.

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_options_page.webp" alt="Options Page (Light)" /><br />
      <b>Options Page (Light Mode)</b><br />
      <sub>Daylight Cool Fog settings center with 4 grouped navigation sections</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_darkmode.webp" alt="Options Page (Dark)" /><br />
      <b>Options Page (Dark Mode)</b><br />
      <sub>Layered dark surfaces with per-theme accent colors</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_popup_window.webp" alt="Toolbar Popup Hub" /><br />
      <b>Toolbar Popup Hub</b><br />
      <sub>Single-screen 3-second control center with Ambient Health Lights and compact quick settings</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_context_menu.webp" alt="Context Menu" /><br />
      <b>Context Menu</b><br />
      <sub>Right-click actions for pages, selections, editable inputs, and images</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_independent_panel.webp" alt="Chrome Side Panel Workspace" /><br />
      <b>Chrome Side Panel Workspace</b><br />
      <sub>Deep-work surface with multi-tab &amp; sandboxed PDF reading, URL history, task inbox, and 3 downstream exits</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_features_tab.webp" alt="Sites &amp; Enhancements" /><br />
      <b>Sites &amp; Enhancements</b><br />
      <sub>ChatGPT native enhancements (draft rewrite, default model lock), muted sites, per-site engine overrides, and custom extractors</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./screenshots/preview_modules_tab.webp" alt="Engines &amp; API" /><br />
      <b>Engines &amp; API</b><br />
      <sub>Custom API providers, ChatGPT Web, Gemini Web, and Grok Web</sub>
    </td>
    <td align="center" width="50%">
      <img src="./screenshots/preview_functions_tab.webp" alt="Functions Library" /><br />
      <b>Functions Library</b><br />
      <sub>Reusable page, selection, and rewrite functions shared across every entry point</sub>
    </td>
  </tr>
</table>

## Install

ChatGPTBox is a **personal-first, source-public** Chromium Manifest V3 extension (not listed on official browser extension stores).

To install, grab `chromium.zip` from [GitHub Releases](https://github.com/aaaAlexanderaaa/chatGPTBox/releases) or build from source:

```bash
npm ci
npm run dev        # development build → build/chromium/
npm run build      # production build → build/chromium.zip
npm run build:extension # production build and update ../browser-extensions/chatgptbox/
```

For local updates, run `npm run build:extension`. The destination is resolved relative to the project. The script replaces the Chromium extension only after a successful build, removing stale files from previous versions. Load `../browser-extensions/chatgptbox/` once, then reload ChatGPTBox on your browser extensions page after each update. The script manages this directory; do not store personal files there.

Load the extension:

- **Chromium-based browsers (Chrome, Brave, Edge)**: enable Developer mode on `chrome://extensions` and load `build/chromium/` as an unpacked extension.

## Usage

- Open Command Bar: <kbd>Alt</kbd>+<kbd>K</kbd> (or click **Command Bar** in the toolbar Popup; configurable in browser shortcuts).
- Open page-aware Chrome Side Panel: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> (or click **Side Panel** in the toolbar Popup).
- Summarize page: <kbd>Alt</kbd>+<kbd>B</kbd> (via shortcut or right-click menu).
- Select text on a page to open the Shadow DOM selection micro-capsule (with 1-click site mute).
- Click the extension icon to open the 1-screen Control & Ambient Health-Light Hub (primary launchers, current-site controls, Bridge / Engines / Privacy health lights, and quick settings). Use `Full Settings` for the complete configuration workspace.
- In Chrome Side Panel, use **Export / Send** to copy or dispatch a Research Context Packet, Drafts Reading Card, or Source Candidate entry.
- Build a portable Personal Sync Pack from local skill Markdown and redaction JSON with `npm run pack:personal -- --skills-dir <dir> --redaction <file> --out sync-pack.json`, then import it in `Gateway & Data -> Data, History & Diagnostics`.

## Configuration

Open the Settings UI from `Full Settings` in the toolbar Popup or the extension options page.

- The toolbar popup is a 1-screen control hub: primary actions, current-site mute/redaction/history strip, 3 clickable Ambient Health Lights (Bridge/Drafts, Fast/Deep Engines distinguishing engine blockers from amber history-sync 429 warnings and ChatGPT Web health alerts, and Privacy Guard), theme, language (`en`, `zh-hans`, `zh-hant`), selection trigger, and Fast/Deep track selectors.
- The full settings workspace uses 4 sidebar navigation groups (8 core pages plus dynamic sub-pages for enabled web engines), with global search (`⌘K`), a `Modified` filter button, and the `@modified` search filter:

Main areas in the full settings workspace:

- **Workspace**: `General & Shortcuts` (language, shortcuts, selection trigger), `Appearance & Interaction` (theme, accent color, code theme, send shortcut, reading comfort), and `Functions` (built-in and custom page, selection, and rewrite functions).
- **Engines**: `Engines & API` (custom OpenAI-compatible presets and API providers, web engine toggles, fast/deep routing) plus dynamic sub-pages for enabled web engines (`ChatGPT Web`, `Gemini Web`, `Grok Web`).
- **Sites & Privacy**: `Privacy & Redaction` (4-layer local paste checking, outbound redaction, live test sandbox) and `Sites & Enhancements` (ChatGPT site enhancements, muted sites, per-site engine overrides, and custom content extractors).
- **Gateway & Data**: `Local API & MCP` (API Server Bridge, external engine access toggles, recent runs) and `Data, History & Diagnostics` (secret-stripped config export/import, Personal Sync Pack import/export, opt-in Personal Exit Endpoints, ChatGPT Web & Gemini Web history libraries/sync/backup, diagnostics, and safe reset).

Provider notes:

- Add OpenAI-compatible providers with a `/v1` base URL. Fetch models from `{base}/models`, or type a model id.
- **Ollama** and **Anthropic** / **Azure** / **Completions** are formats on a custom provider, not vendor cards.

## Documentation

- [Documentation map](docs/README.md): current product, interface, architecture, and historical owners.
- [Page functions](docs/browser-assistant.md): reading, annotations, input rewriting, and reusable functions.
- [Architecture](ARCHITECTURE.md): browser, provider, module, and local server boundaries.
- [Contributing](CONTRIBUTING.md): supported Node version, setup, commands, browser builds, and checks.

## Development

Follow [Contributing](CONTRIBUTING.md) for runtime setup, then run `npm ci` and
`npm run dev`. Development builds are written to `build/chromium/`.
The same guide lists production archive (`build/chromium.zip`) and browser loading
steps. After documentation edits, run `npm run docs:check`.

## API Server Bridge

ChatGPTBox includes a local OpenAI-compatible gateway that proxies ChatGPT Web, Gemini Web, and Grok Web through the extension:

- Open `Gateway & Data -> Local API & MCP -> Open Bridge Console` in the extension.
- On that page, turn on `Enable API Server Bridge`.
- Start the local server with `npm run api-server`.
- Set your HTTP client's API key to the value in `~/.chatgptbox/gateway-api-token`.
- Keep the API Server page open while using the gateway.
- Make sure you are logged in at [chatgpt.com](https://chatgpt.com).
- Send requests to `http://127.0.0.1:18080/v1/chat/completions` by default.
- Standard OpenAI clients work with their usual API-key setting. The gateway does not automatically replay a
  ChatGPT Web write when its result is uncertain.

If you need to open the page manually, you can also run this from the extension service worker console:

```js
chrome.tabs.create({ url: chrome.runtime.getURL('ApiServer.html') })
```

How the bridge works:

- Your client sends an HTTP request to the local Node.js gateway in [`scripts/api-server.mjs`](./scripts/api-server.mjs).
- The gateway forwards the request to the extension page at [`src/pages/ApiServer/App.jsx`](./src/pages/ApiServer/App.jsx) over WebSocket.
- That page asks the extension background to run the request through the selected web engine.
- The response is streamed back to your client in an OpenAI-compatible format, or tracked via `/engines/:engineId/runs` and `/runs/:runId`.

Supported endpoints:

- `POST /v1/chat/completions`, `GET /v1/models`
- `GET /engines`, `GET /engines/:engineId/models`, `POST /engines/:engineId/runs`
- `GET /runs/:runId`, `POST /runs/:runId/recover`, `POST /runs/:runId/cancel`, `POST /runs/:runId/release`
- `GET /engines/:engineId/conversations`, `GET /engines/:engineId/conversations/:ref`
- `GET /status`, `GET /health`
- ChatGPT and Grok compatibility endpoints (`/chatgpt/conversations*`, `/grok/conversations*`)

For MCP clients, run `npm run mcp-server` after starting the API server (or install both as macOS login services with `npm run services -- install`), and configure the Streamable HTTP endpoint `http://127.0.0.1:18081/mcp` with the bearer token in `~/.chatgptbox/mcp-token`. The MCP server exposes `ask_chatgpt`, `ask_gemini`, `ask_engine` (`chatgptweb`, `geminiweb`, `grokweb`), and `get_engine_run`; it waits for the final answer without resending uncertain writes. See [`docs/mcp-server.md`](./docs/mcp-server.md).

Gateway configuration:

- CLI flags: `--port`, `--host`, `--timeout-seconds`, `--thinking-timeout-seconds`
- Environment variables: `CHATGPT_GATEWAY_PORT`, `CHATGPT_GATEWAY_HOST`, `CHATGPT_GATEWAY_TIMEOUT_SECONDS`, `CHATGPT_GATEWAY_THINKING_TIMEOUT_SECONDS`
- Extension settings: `Keep API Server chats in ChatGPT history`, `API request timeout (s)`, `Thinking request timeout (s)`

The default health endpoint is `http://127.0.0.1:18080/health`.

Conversation API notes:

- `GET /chatgpt/conversations` only reads the locally cached ChatGPT Web list. Add `force_sync=true` to request a rate-limited full list sync first; ChatGPT history synchronization must be enabled in the extension settings.
- Full list syncs save each page immediately and do not pre-download every conversation body. Automatic sync is off by default and, when enabled, fetches only the newest 100 conversations per run.
- Automatic and bulk history requests use the configured RPM limit. An HTTP 429 stops automatic history activity and remains locked until the user reviews the settings and unlocks it.
- `GET /chatgpt/conversations/:id` returns a normalized conversation snapshot. Add `think=true` to include reasoning-related nodes and `force_refresh=true` to fetch a fresh snapshot immediately.
- `POST /chatgpt/conversations`, `POST /chatgpt/conversations/:id/messages`, and `POST /engines/:engineId/runs` accept an optional `Idempotency-Key` header for client-controlled deduplication; the Drafts actions generate and persist it automatically before sending.
- `POST /chatgpt/conversations/:id/messages` sends a follow-up into an existing ChatGPT conversation and returns an acknowledgement; use the local turn-status route to wait for the final answer.
- `POST /chatgpt/conversations/:id/refresh` refreshes a conversation and can optionally resume pending assistant output.
- `/grok/conversations*` performs live reads through the standalone `grok.com` proxy tab (`grok-proxy.js`, no local cache) and at-most-once writes with `Idempotency-Key` support and 48 MiB HTTP `413` JSON payload rejection.
- Gemini Web history sync, multi-page body hydration, and 16 MiB multi-volume backups are managed under `Settings → Data, History & Diagnostics → Gemini Web History Library & Sync` (reusing Gemini's single `readTab`, 1–20 RPM pacing, and an HTTP 429 safety lock that leaves normal chat unaffected).

Full API server docs: [`docs/api-server.md`](./docs/api-server.md)

## Architecture Notes

The extension has no hosted project backend or database. Optional local Node.js
processes provide its API gateway and MCP server. See [Architecture](ARCHITECTURE.md)
for runtime boundaries and the [services guide](src/services/README.md) for
provider adapters and clients.

## Privacy

ChatGPTBox runs in your browser, with optional local gateway/MCP processes.
Requests use the configured providers and web-engine sessions. User actions,
enabled history synchronization, and recovery of acknowledged turns can make
network requests. Review the [cache](docs/cache-lifecycle.md) and
[gateway](docs/api-server.md) settings for these background operations. Keep
configuration exports and diagnostic captures private when they contain credentials.

## Changelog

### Unreleased

### v6.1.0

- **Restored Grok Web as the third supported web engine**: opt-in under `Settings → Engines & API → Web Engines` with its dynamic `Grok Web` settings sub-page, standalone `grok-proxy.js` (`https://grok.com/*`), extension-page-gated manual GET-only account/model probe (`GrokWebProbe`), and full local gateway/MCP routing (`/engines/grokweb/*`, `/grok/conversations*`, and MCP `ask_engine`) hardened with v6 HTTP `413` JSON payload limits and fail-closed sender trust—while keeping DeepSeek Harness, Firefox MV2, legacy floating/search-engine surfaces, and 10 retired locales out of the active build.
- **Added Gemini Web History Library, Sync, Hydration & Export**: opt-in under `Settings → Data, History & Diagnostics → Gemini Web History Library & Sync`, reusing Gemini's single dedicated `readTab` and `exclusiveRead` serialization (`MaZiqc` pinned+unpinned list sync and `hNvQHb` multi-page chronological turn hydration up to 50 pages/conversation with `nativeTurnId` deduplication and honest `complete`/`partial` status) without competing with Gemini's 3 concurrent write slots. Powered by a shared pure jittered RPM sync policy (`1–20`, default `6`), `onlyWhenIdle` deferral, separate HTTP 429 `safetyLock` (manual unlock) vs non-429 `accountPause` handling, a 5-failure hydrate circuit breaker, 16 MiB streaming multi-volume JSON backup & idempotent non-destructive merge import (`chatgptbox.gemini-web-history` v1, zero `accountSalt`/`accountFingerprint`), plus `GeminiHistoryBrowser` (search, filters, preview, single-conversation refresh, Copy/Download Markdown with YAML frontmatter and JSON).
- **Clarified Toolbar Popup Ambient Health Lights**: separated HTTP 429 history-sync safety locks for ChatGPT Web and Gemini Web into amber `warn` badges (`ChatGPT sync paused`, `Gemini sync paused`, `History sync paused`) linking directly to `Data, History & Diagnostics` while noting that normal chat still works—keeping red `danger` alerts strictly for engine-level chat blockers (`Gemini paused`, `No engine`) and adding `Grok Web disabled` when an active track targets Grok Web while disabled.

### v6.0.0

- Converged onto the v6 Personal Outpost Chromium MV3 architecture across three orthogonal surfaces (in-page `<= 80 KiB` `popover="manual"` Shadow DOM micro-layer with single-source presets, Chrome Side Panel as sole deep workspace, and single-screen Toolbar Popup Control & Ambient Health-Light Hub), retiring legacy floating chat windows, Popup chat tabs, 17 search-engine injection cards, Firefox MV2, DeepSeek Harness, Grok Web, and 10 non-core UI locales.
- Hardened L1 reasoning APIs, background assistant tasks (fail-closed sender checks, 20s MV3 keepalive, incomplete-stream contract), streaming byte limits and SSRF checks, all-site paste redaction sync, and local gateway WebSocket/413/ledger durability; added deterministic property and Direction A token-parity guards plus modular splits of Privacy, ApiServer, and ConversationCard.
- Added the secret-free Personal Sync Pack (`npm run pack:personal`), three zero-dust Side Panel downstream exits (Research Context Packet, Drafts Reading Card / optional webhook, Source Candidate Capture / optional inbox webhook), MV3 sandboxed offline PDF parsing (`PdfSandbox.html`), indirect prompt injection data-boundary framing (`<untrusted_web_context>`), and ChatGPT Web PoW friction / silent model-downgrade observability.

### v5.1.3

- Overhauled the browser assistant and all-site privacy workflow: isolated the lightweight selection micro-capsule (with 1-click site mute), global Command Bar (`Alt+K`), toolbar Popup hub, full right-click menus, and page-aware Chrome Side Panel (`Alt+Shift+S`) inside Shadow DOM; added Readability + Turndown Markdown extraction, DOM element picker, masked visible-region screenshot capture, image attachments/paste (up to 4 images), offline PDF reading (`pdfjs-dist` with CJK CMaps), 2–5 multi-tab synthesis, word/CJK diff rewrite previews, blank-input drafting, hoverable page annotations, opt-in long-draft loss protection, fast/deep engine routing, background task handoff, inline error recovery, and all-site local privacy redaction (multi-site MV3 paste checking, unified outbound redaction with local Ollama fallback, and memory-only Side Panel placeholder restore).
- Added the `ask_gemini` MCP tool to the local MCP server alongside `ask_chatgpt`, `ask_engine`, and `get_engine_run`, enforcing a 3-concurrent Gemini cap within the 4-call server limit without queuing.
- Updated ChatGPT Web native model lock and catalog for the merged 2026 unified model picker (handling segmented trigger/header spans, `Older models`, and `Max`/`Pro` effort ranks) and added `GPT-6.3 Astra` and `GPT-6.2 Thinking` Work model entries.
- Improved Gemini Web model coverage and background-tab reliability: added `Helium` (`gemini-helium` and aliases) to the model catalog and wire parser, switched newly created and reloaded writer/history tabs to direct DOM/session readiness checks instead of blocking on `tab.status === 'complete'` (`window.onload`), prevented double-toggling the mode menu when waking hidden tabs (with early exit if controls unmount), guarded `document.readyState === 'loading'` and unhydrated Google Account badge text against false account-mismatch pauses, and isolated stale pre-reload document 401/403 responses from latching an in-memory account pause.

### v5.1.2

- Added automatic pre-dispatch recovery for ChatGPT Web session expiry and runtime drift: checks JWT `exp` claims in cached storage and MAIN snapshots before sending, deduplicates `cache: 'no-store'` `/api/auth/session` refreshes across read-only history/model/poll paths, reloads an idle dedicated `?chatgptbox_proxy=1` tab once on pre-dispatch expiry or `CHATGPT_WEB_RUNTIME_UNSUPPORTED` / integrity-setup failures, and reconnects once on same-account pre-dispatch token/generation rotation (`CHATGPT_WEB_TOKEN_ROTATED`) while keeping true account switches (`BINDING_CHANGED`) and uncertain writes strictly fail-closed.
- Added automatic recovery across Gemini Web background tabs: auto-clears Gemini's cross-tab restored text-only drafts on hidden extension-owned writers while backing up and restoring proven `localStorage` draft keys inside MAIN (leaving active tabs, unowned tabs, busy tabs, and attachments untouched), raises hydration timeout with a brief hidden-tab wake and only latches `accountPause` when a Sign in prompt is visible, reloads a stale or 401/403 `readTab` in place once before pausing, backfills missing server turn IDs via read-only `history.read` and reclaims unreserved blank tabs at the 3-tab ceiling, wakes hidden tabs when the thinking submenu is throttled, and lets **Check Gemini page** probe models when the user tab only holds a text draft.
- Hardened proxy-tab, bridge-tab, Grok Web, and engine-runtime resilience: sets `autoDiscardable: false` and auto-reloads discarded tabs across ChatGPT proxy, Grok proxy, Gemini `readTab`, and `ApiServer.html`; automatically reloads open `ApiServer.html` bridge tabs on extension update and wakes discarded ones on startup; auto-runs read-only `recover()` on settled unresolved runs before returning `ENGINE_BUSY`; and hardens Grok Web proxy cold starts (`status === 'complete'` wait, `grok-proxy.js` ACK + `undefined` injection, idle 1-shot reload on pre-POST 401/login errors, and cancelled-tombstone idle cleanup).

### v5.1.1

- Reduced idle memory and CPU usage across everyday browsing tabs by splitting the `<all_urls>` content script into a lightweight, zero-CSS trigger shell (`content-script.js`) that injects the shared UI and stylesheets (`shared.js`, `content-script-ui.js`, `shared.css`, `content-script.css`) on demand only when you select text, invoke a menu/shortcut, click Rewrite draft, or visit an active site adapter.
- Scoped `chatgpt-proxy.js` dynamically to dedicated `?chatgptbox_proxy=1` proxy tabs instead of ordinary `chatgpt.com` tabs, cutting idle proxy memory and redundant session traffic on regular chats. Hardened proxy-tab creation, injection deduplication, live-URL verification, bounded connect timeouts (preserving at-most-once write safety after acceptance), unauthorized token clearing, jump-back login recovery, and the Settings `Refresh models` flow (including proxy fallback and catalog preservation on empty refreshes).
- Stabilized ChatGPT website enhancements (local paste checking, draft rewrite, and default model lock): fixed composer re-anchor loops when multiple enhancements coexist, prevented streaming answer DOM updates from waking idle composer observers, preserved controllers and dock theme watching across BFCache `pagehide`/`pageshow`, respected model-lock retry backoff and cross-project new-chat transitions, and kept `native-chatgpt-ui.js` free of heavy storage and reading modules.
- Improved streaming responsiveness and extension-wide runtime efficiency: coalesced streaming UI updates to 64ms intervals across ChatGPT Web, Gemini Web, and Grok Web (removing duplicate per-token session packets and deferring heavy syntax highlighting/KaTeX passes while streaming), cached `getUserConfig()` with single-IPC read coalescing and cloned return values, added bounded reconnect backoff on unexpected chat port disconnects, and shared page-lifecycle teardown across content bundles.

### v5.1.0

- Redesigned Settings into 4 grouped navigation sections (`Workspace`, `Engines`, `Sites & Privacy`, `Gateway & Data`) with 8 focused pages plus dynamic sub-pages for enabled engines, instant `⌘K` search with section deep-linking, a `Modified` filter, collapsible progressive-disclosure drawers with live summaries, a `<760px` mobile slide-over drawer, and unified `Local API & MCP` and `Data, History & Diagnostics` pages (syncing live with open `ApiServer.html` bridge tabs).
- Rebuilt local paste redaction (`Privacy & Redaction`) into a 4-layer AI-ready engine: toggleable built-in detector packs (Secrets & Tokens, checksum-verified PII including Mainland China ID cards and Luhn payment cards, Internal Network & Hosts), plain-text `Glossary & Aliases` with longest-first auto-escaped matching, an AI-ready `Bulk Config` editor supporting line mappings (`Original => [Alias]`), YAML, JSON, Markdown code fences, and a one-click safe AI prompt generator, plus an offline `Live Test Sandbox` and editable `PasteReview` candidate text guarded by active secret rescanning.
- Expanded local paste ergonomics: supports ChatGPT Projects (`/g/g-p-.../project` and `/g/g-p-.../c/...`), defaults zero-match rich-text paste to silent plain-text insertion (opt-in review available), configurable scan length up to 200,000 characters, and readable page-level monotonic placeholders (`[EMAIL_1]`).
- Added power-user controls and high-scale list polish across Settings and Popup: live browser shortcut display, `Enter` / `Cmd+Enter` send shortcut toggle, configurable floating window size and auto-scroll threshold, API provider presets (`OpenAI`, `Anthropic`, `DeepSeek`, `OpenRouter`, `Groq`, `SiliconFlow`, `Ollama`) with Ollama keep-alive and paginated model search, Gemini Web default thinking level, GET-only manual Grok Web account/model probe, FunctionLibrary scope filter pills, reordering, and clickable template variables, grouped Site Rules with on-demand per-site model overrides, configurable `pageContextMaxChars`, `protocolProbeEnabled` toggle, Popup current-tab site switch, and secret-stripped selective config export/import with local API key preservation and safe preference reset.
- Completed Simplified & Traditional Chinese localization across all settings, redaction workbenches, and the API Bridge page, with height-capped scrollable tables, inline filtering, and 40/50-item pagination so large rule lists stay readable.

### v5.0.1

- Fixed ChatGPT default model lock (`Lock default model on chatgpt.com`) getting stuck at `6 Medium` on ChatGPT's 2026 unified model picker: retired the `document_start` `?model=` URL seeding script and `?model=` redirect fallback (which ChatGPT 2026 treats as a sticky Medium-only override that rejects later changes), and actively unregister any legacy persisted `chatgptbox-native-model-lock` MV3 script on startup.
- Hardened the 2026 unified picker driver and state machine: prefer live open-menu status/header text over lagging trigger attributes while stepping the Power slider, fail closed when an effort change snaps back instead of misreporting locked, avoid `Escape` cancellation on successful menu close, preserve the current thinking stop when custom effort is set to `Model default`, yield immediately to trusted user clicks even during an in-flight lock cycle, and recognize 2026's sidebar `<button>New chat</button>` to reset manual overrides.

### v5.0.0

- Rewrote Gemini Web integration to a zero-debugger public DOM/ARIA + same-origin `batchexecute` (`MaZiqc` / `hNvQHb`) driver, retiring Closure AST / `structural-core` sniffing and removing `chrome.debugger` (preventing Google BotGuard from degrading automated replies into canned "language model" refusals). Adds automatic account model detection (`Auto`, `4 Hydrogen`, `4 Neon`, `4 Carbon`), pure-DOM model and thinking-effort switching (`low` / `medium` / `high`), background-tab wake flushing, clean Markdown output, one-click recovery, per-run release, account rebind, and idle-tab cleanup.
- Updated ChatGPT Web runtime discovery (`codex-webview` rspack profile and wider module inspection) and extended `Lock default model on chatgpt.com` to support the 2026 unified model picker (standard tiers, Thinking Power slider, and Instant lane fallback), with identity, cancellation, and single-send checks retained. The standalone ChatGPT proxy initializes translated progress and errors itself.
- Fixed Gemini account-pause recovery and preserved active, edited or changed tabs during cleanup and account rebinding. Releasing a completed run can clear a residual native hold after storage cleanup fails while retaining its verified result.
- Streamlined external engine access to one toggle per engine, added `POST /runs/:runId/release`, made `Idempotency-Key` optional for ad-hoc gateway callers, aligned `npm run services` defaults to ports 18080/18081, simplified the `ask_chatgpt` MCP text-response hint, and removed dead HTTP polling bridge code.
- Unified Drafts into five shared actions with `:c ` / `:g ` engine selection, readable note titles, shared settings, and `npm run drafts:update` after one-time initialization. Preview adds offline math, SVG and Mermaid rendering.
- Fixed Drafts recovery of lost first-send receipts while preserving edited questions and pending identities. Reads and new sends use the current gateway URL; unresolved ChatGPT sends retain their original destination and recover through Get before Send can use another address.
- Reduced Drafts and native paste friction: Drafts uses default preferences when `settings.json` is absent, removes Gemini note checksum locks, and prompts before clearing expired pending markers; native paste inserts clean plain text up to 20,000 characters directly, opens `PasteReview` for formatted rich pastes, matches, or pastes up to 200,000 characters, allows unchecking false-positive secrets, and always writes plain text.
- Split ChatGPT and Grok proxy handlers into origin-scoped content scripts (`chatgpt-proxy.js`, `grok-proxy.js`), decoupled ECharts into an extension-page-only `genui-charts.js` bundle, moved ChatGPT-only site UI into `native-chatgpt-ui.js`, extracted `re2js` config-import sanitization out of the shared storage path, unified background sender trust and positive `CONVERSATION_CHAT_PORT` whitelisting, and eliminated background dynamic chunk loading.
- Added an opt-in ChatGPT default-model lock and unified on-page enhancement dock (`chatgpt.com` only, hosting both model lock and draft rewrite), and defaulted ChatGPT Web external engine responses to clean Markdown (`format=safe-html` optional).
- Redesigned extension surfaces to a unified light-first Daylight Cool Fog + Apple Blue design system (`docs/design/DESIGN.md`): consolidated Settings into 5 fixed groups (`General & Appearance`, `Engines & Models`, `Functions`, `Sites & Integrations`, `Privacy, Bridge & Data`) with Back/Forward URL sync and inline Reset confirmation, removed the duplicate Options chat preview in favor of Popup "Continue in Panel", isolated the Browser Assistant overlay inside Shadow DOM with explicit `px` units, upgraded Drafts HTML preview to a Warm Sand reading layout (`42rem` prose measure), fixed IME/accessibility/contrast bugs (including off-state switch visibility, narrow Options header wrapping, user question bubble text contrast, and Markdown/usage list markers) across Popup, IndependentPanel, ApiServer, PasteReview, and DSH, switched remaining legacy icons to `lucide-react`, removed `@primer/octicons-react`, and refreshed extension-page screenshots.
- Retired the legacy v1 `models.mjs`/`predicates.mjs` catalogs, replaced `FakePort` with a structured `ExecutionChannel` (`src/engines/execution-sink.mjs`) for strictly acyclic provider routing, moved `engine-options.mjs` into `src/config/`, and split the five largest source files (`scripts/api-server.mjs`, `chatgpt-web/client.mjs`, `gemini-web-service.mjs`, `ConversationCard/index.jsx`, and `content-script/styles-new.css`) into focused modules.
- Fixed ChatGPT Web native message UUID mapping and plain-text rewrite application, and added `npm run services` and the manual-dispatch [Release workflow](RELEASING.md).

**Update:** reload ChatGPTBox and refresh its provider and API Server Bridge pages. Update the gateway/MCP source and restart both Node.js processes, keeping existing addresses, ports, tokens and operation records. Engines upgraded from restricted external operation grants require re-enabling **Engines → External engine access → Allow external API access**, which now grants all supported external operations, including history reads.

Replace the Drafts List/Get/Send/More actions together and update Preview using the [Drafts installation guide](docs/drafts/README.md). Disable old ChatGPT/Gemini actions before sending prefixed questions; old Send treats `:g` as ordinary ChatGPT text. Keep credentials, settings, existing notes and unresolved request identities. Initialized Mac installations use `npm run drafts:update` for later updates.

### v4.3.5

- Add a common web-engine interface across the extension, local API and MCP, with explicit per-engine external permissions, durable run identities and recovery that never resends uncertain writes. The MCP waiter observes active work without racing its writer.
- Add Gemini Web using **4 Hydrogen / Medium**, native conversation lists/detail/older pages, verified-head continuation after refresh or reopening, and exact produced-turn recovery. Native response timestamps are exposed as time points; they are not official thinking durations.
- Add four separate [Gemini Drafts actions](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.5/docs/drafts/README.md#gemini-history-requests-and-continuation): List Conversations, Get, Send and Load Older Turns. Persist the complete request before sending, recover lost receipts by the original key, and preserve unsent text and notes outside generated history.
- Share timestamped YouTube transcript material between video summaries and reusable page functions, including the current native transcript layout. Preview and freeze each video's own material; saved functions retain instructions rather than subtitles.
- Recognize the current logged-in ChatGPT rich composer for local paste review and the rewrite entry. Both site enhancements remain default-off.
- **Known limits:** the live ChatGPT rewrite request returned `400 Invalid conversation body`; ChatGPT request-body compatibility, complete rewrite/video-AI acceptance, native Drafts import/device sync and Firefox runtime acceptance remain pending. Two earlier Gemini Argon continuations remain unknown and were not replayed; successful Hydrogen trials do not establish their cause. Grok and DSH live acceptance remain deferred.
- **Update:** reload the extension and refresh its provider and API Server Bridge pages. Gateway/MCP users must update their local source and restart both Node.js processes, retaining existing addresses, ports and tokens. Gemini history/append require explicit external grants; an update does not add them. Import the four Gemini actions separately from the existing five ChatGPT actions, keeping configured copies private. Preserve old notes and unresolved request identities.

Validated with 2,061 local tests, lint, documentation checks and four production packages. Real Gemini generation/history/recovery/continuation and gateway-backed Drafts scripts passed; these script checks do not establish native Drafts or device behavior. Two real YouTube pages verified fresh transcript material and saved-method reuse without claiming completed video AI processing.

### v4.3.4

- Freeze the complete page-function request before running. Templates disclose and preview extra page context, including automatic entries; oversized requests are refused instead of silently shortened.
- Keep captured material and added requirements when changing an overview into source annotations, and save the changed result form for reuse on another page. GitHub summaries and page functions share the loaded discussion reader.
- Separate final answer text from progress and completion status. Stopped, failed, disconnected or output-limited responses retain partial content without enabling normal rewrite adoption or annotations. Cross-provider switches keep local history while starting a new remote conversation; successful Grok answers are saved locally.
- Preserve the original completed answer until a retry succeeds. Protect drafts, saved functions and conversations against delayed reads/writes, loading failures and stale connection saves. Reconnects, old Stop acknowledgements and pre-start rejections retain the correct request state without automatic resubmission.
- Bind Drafts controls to their generated document, reject List-as-Send and ambiguous controls, and recover uncertain text/photo sends with their original key and complete request. A full gateway ledger rejects new writes while keeping protected keys recoverable; concurrent ChatGPT cache-index updates share one background writer.
- Require an explicit workspace for new lightweight DSH tasks, merge history and live events by identity, and use confirmed final text rather than tool progress. Closing a DSH view only detaches; its explicit Stop requests shared-session cancellation. Ollama Stop no longer starts an extra generation.
- **Update:** reload ChatGPTBox and refresh its proxy and API Server Bridge pages. Gateway users must update their local source checkout and restart the Node.js server, keeping existing addresses, ports and tokens. Replace **all five [Drafts actions](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.4/docs/drafts/README.md)** together, preserving gateway/model options. Keep ambiguous old notes and unresolved send IDs intact; inspect the original conversation through a fresh List/Get note instead of minting a new send ID.

Validated with 1,840 local tests, lint, documentation checks, four production packages and controlled Chromium workflows. Native Drafts import/device sync, live provider/DSH tasks and Firefox runtime acceptance remain separate from these checks.

### v4.3.3

- Restored ChatGPT Web runtime discovery when startup script/preload references and resource timing no longer expose the loaded modules. The current page's public boot manifest supplies candidates, with account/session checks, cancellation, single-submit protection and conflicting-module rejection preserved.
- Hardened the local API gateway against malformed HTTP URLs, encoded conversation IDs and bridge messages. Added bounded private process logs for startup, termination signals and fatal exits; uncertain writes are not automatically replayed.
- Added native client-widget chart compatibility for bar, line, pie and scatter, including axis settings, interval bands and descriptive text. Writing, map and translation/learning widgets retain readable static content or a visible local fallback; generated code is not executed.
- Improved offline chart tooltips and curves in the extension and Drafts preview. Reduced memory use during large history exports and live statistics, and improved in-row function editing, template input, focus and save-state handling.
- After updating, reload ChatGPTBox and refresh its proxy and API Server Bridge pages. Gateway users must also update their local source checkout and restart the Node.js server, keeping their existing address, port and tokens. For the new charts, import the updated [Drafts Preview HTML or Action](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.3/docs/drafts/README.md#html-preview) and run Get again; Get/Send scripts do not need replacing.

### v4.3.2

- Preserved ChatGPT code blocks and visible reference text through live responses, resumed streams, history reads, and Drafts Get. Resolved code widgets render as escaped static code; unsupported content keeps its visible fallback.
- Recognized inline-exported native fetch wrappers and delegates after ChatGPT website changes, preserving account/session validation, cancellation, and single-submit behavior.
- ChatGPT history backups retain the existing schema-2 volume format and legacy import support. Known concurrent-import and mixed-timestamp limits are documented in the [cache guide](https://github.com/aaaAlexanderaaa/chatGPTBox/blob/v4.3.2/docs/cache-lifecycle.md#risks-and-limitations); import while local history activity is idle.

### v4.3.1

- Fixed the ChatGPT webpage compatibility error caused by the website's updated network runtime, restoring ChatGPT Web connections in the extension and local API/MCP bridge.
- Preserved account/session validation, cancellation and single-submit behavior. After updating, reload ChatGPTBox and refresh its ChatGPT proxy tab before retrying.

### v4.3.0

- Added two independent, default-off ChatGPT site enhancements under `Sites`: local paste checking and a native draft-rewrite entry. Rewriting reuses Functions, material preview, comparison, explicit Apply and Undo; native message sending remains under your control.
- Added local regex-to-replacement rules with RE2 syntax, case/multiline/dotall flags, capture substitutions and deletion. Paste review shows the original and proposed replacement; known secrets stay masked, and changed editors or cancelled reviews invalidate the operation. Existing custom terms are read as escaped literal rules.
- Clarified the `ask_chatgpt` MCP contract: every call starts an isolated conversation, so questions must include all relevant context, source excerpts and prior findings. Added current ChatGPT Web runtime regression coverage and documented proxy-page refresh recovery.
- Automatic paste checking initially targets supported desktop Chromium main editors. Real guest-editor paste/review/undo was verified; logged-in rich-editor, account-switch, physical IME and actual BFCache acceptance remain open. Both site enhancements stay off until enabled. See the [guide](docs/browser-assistant.md) and [verification record](docs/evidence/2026-10-30-chatgpt-native-input.md).

### v4.2.1

- Unified built-in and custom actions in one function library. The context menu, selection toolbar, function picker, and existing page-overview shortcut use the same catalog; each function can choose its entries, and existing settings and templates are preserved.
- Fixed reading-guide parsing for model reasoning prefixes, fenced JSON, and explanatory text. Ordinary answers remain readable when structured output is unavailable; rewrites apply and copy only the final text.
- Fixed Chinese and English language handling across saved preferences, built-in instructions, open settings, and native context menus. Built-ins follow language changes while user-authored text stays intact. Added simplified/traditional Chinese coverage and protected against stale asynchronous language reads.

### v4.2.0

- Added an on-page browser assistant with page overviews, selection explanations, link overviews, reading annotations, and input rewriting. Preview the material, choose an AI connection, and save reusable functions with JSON import/export.
- Added source-checked page annotations and rewrite previews with explicit application, undo, and protection against changed inputs. Page material excludes editable drafts, including plaintext-only and empty-attribute contenteditable editors.
- Improved API Server Bridge and MCP recovery after lost completion events or temporary disconnections: check the exact existing turn without resending, preserve downloaded history and pagination progress, and keep the original waiting deadline.
- Includes ChatGPT image uploads and native Projects, Drafts photo and Project support, selected conversation clipboard exports, and updated ChatGPT runtime compatibility.

### v4.1.2

- Added a shared local ChatGPT conversation browser with paginated history browsing, selected JSON and Markdown exports, and schema-2 volume backups; supports native cursor pagination, partial checkpoints, and branch preservation during recovery.
- Enhanced ChatGPT Web automatic runtime discovery to support both legacy authentication context comparison and new authentication generation checks, with wrapper tracking across module imports to handle compatible site updates smoothly without manual mappings.

### v4.1.1

- Fixed completed conversations remaining pending in API Server Bridge: synchronize list status for the exact turn, prefer fresh conversation details over stale cache status, and update badges after completion or refresh.
- Adapted the latest ChatGPT native runtime to its authentication-generation checks while preserving account/session validation and single-submit behavior.
- Expanded portable ChatGPT visual answers with more components and interactive charts; added an offline Drafts preview with bundled chart rendering and styles.

### v4.1.0

- Added GPT-6 Chat model support and made GPT-6 Thinking the default for new conversations; aligned model and thinking-effort handling across the extension, gateway, and Drafts.
- Render supported ChatGPT native visual answers as portable HTML, including cards, grids, tables, and safe citation links, with Markdown fallback for unsupported layouts.
- Fixed long-answer recovery to select the completed merged answer from the same turn, preserve the continuation message, and avoid sending the user's question again. Gateway SSE keeps the connection alive and emits the complete answer after final metadata arrives.
- Added the repository's `chatgpt-web-adapt` maintenance skill with compatibility checks and deployment guidance. This is a development skill, separate from runtime skills under `Agents -> Skills`.
- Includes the previously unreleased v4.0.3 improvements: native Rspack compatibility, an authenticated local MCP bridge and turn-status API, separate gateway/bridge tokens, and `npm run build:extension` for local Chromium installation.

### v4.0.3

- Adapted ChatGPT Web to the native Rspack frontend while retaining legacy runtime support; added the latest verified page runtime mapping.
- Added an authenticated local MCP bridge and local turn-status API, and separated the gateway API token from the extension bridge token.
- Added `npm run build:extension` for local Chromium installation, corrected conversation timestamp sorting, and aligned gateway and Drafts model defaults.

### v4.0.2

- Adapted ChatGPT Web to the current conversation protocol.

### v4.0.1

- ChatGPT Web history can now optionally back up conversation contents from the local list, with stop/resume and a circuit breaker, still under the RPM gate.
- Automatic and bulk history requests are jittered across a one-minute window and wait for that window to end, so a fast full sync cannot burst past the configured RPM.
- Conversation snapshots expose latest-turn thought duration, acknowledge sends immediately, and keep thinking-model generation in the browser so Drafts can collect answers by turn.
- Synced the latest ChatGPT conversation bundles and Chat/Work model catalogs, and watch `current/` scripts for protocol drift.

### v4.0.0

- The extension is now the full DeepSeek Harness Web client: Harness shell, workspace-grouped sessions, schema-driven settings and preset roster, composer controls for command/skill/permission/plan, plus jobs, subagents, trajectory, and workflow runs.
- Added Grok Web as a first-class engine, including a sign-in probe, conversation APIs, and API Server Bridge `/grok/conversations` routes.
- Redesigned popup and options around feature domains, and reclaimed the chat input on constrained surfaces.
- Hardened the ChatGPT Web / API Server Bridge lifecycle: create-ack, conversation GET, and model-cache races; signed-out Grok catalogs no longer linger, and 429/timeout responses are no longer advertised as blindly retryable.

### v3.2.2

- Added cached ChatGPT conversation APIs to the local API Server Bridge, including list, detail, create, follow-up message, and refresh endpoints.
- Added local conversation caching plus draft workflow scripts for inspecting threads and sending queued follow-ups through the gateway.
- Redesigned the settings experience around quick settings and clearer top-level tabs for General, Features, Agents, Modules, and Advanced configuration.
- Improved gateway and Brave compatibility with reverse-port messaging, connection health handling, buffered websocket events, and safer settings-page behavior.
- Updated model handling so ChatGPT Web conversation requests preserve upstream slugs and work with the newer dynamic model list flow.
- Expanded the API server documentation with exact endpoint behavior, cache semantics, and request/response examples.
- Improved ChatGPT Web bridge reliability on Brave and macOS with safer proxy routing, connection recovery, and buffered websocket handling.

## Maintainer

This fork is maintained by [@aaaAlexanderaaa](https://github.com/aaaAlexanderaaa).

## Credits

This project is forked from [ChatGPTBox-dev/chatGPTBox](https://github.com/ChatGPTBox-dev/chatGPTBox),
which was originally based on [josStorer/chatGPT-search-engine-extension](https://github.com/josStorer/chatGPT-search-engine-extension),
itself forked from [wong2/chat-gpt-google-extension](https://github.com/wong2/chat-gpt-google-extension) and inspired by
[ZohaibAhmed/ChatGPT-Google](https://github.com/ZohaibAhmed/ChatGPT-Google).

[license-image]: https://img.shields.io/badge/license-MIT-blue.svg
[license-url]: https://github.com/aaaAlexanderaaa/chatGPTBox/blob/master/LICENSE
[release-image]: https://img.shields.io/github/v/release/aaaAlexanderaaa/chatGPTBox?display_name=tag
[release-url]: https://github.com/aaaAlexanderaaa/chatGPTBox/releases/latest
