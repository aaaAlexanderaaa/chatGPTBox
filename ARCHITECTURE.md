---
doc_type: architecture
status: current
authority: normative
last_reconciled: 2026-12-28
---

# ChatGPTBox architecture

## System and runtime

ChatGPTBox is a **personal-first, source-public** Preact browser extension
targeting **Chromium Manifest V3**. Its interactive UI converges onto **three
orthogonal surfaces**, supported by Full Settings (`options.html`), the local
API Server Bridge page (`ApiServer.html`), and optional local Node.js HTTP API
and MCP processes (no hosted project backend or database):

1. **In-page 3-second Micro-layer** (`content-script.js` `<= 80 KiB`, zero host
   CSS): Shadow DOM overlays promoted via `popover="manual"` top-layer mounting
   ([shadow-host.mjs](src/content-script/shadow-host.mjs)), single-source
   [preset-metadata.mjs](src/browser-assistant/preset-metadata.mjs) with
   physical context inference, Selection Micro-Capsule, global Command Bar
   (`Alt+K`), [InlineBubble](src/browser-assistant/InlineBubble.jsx),
   word/CJK-char Diff rewrite, hoverable `CSS.highlights` marginalia, and the
   ChatGPT native enhancement dock on `chatgpt.com`.
2. **Chrome Side Panel** (`IndependentPanel.html`): the sole deep-work surface
   ([IndependentPanel](src/pages/IndependentPanel/App.jsx),
   [PageContextBar](src/pages/IndependentPanel/PageContextBar.jsx)), hosting
   multi-turn sessions, active-tab and 2–5 multi-tab extraction, MV3 sandboxed
   offline PDF reading, Region/Element capture, async task inbox handoff, URL
   history, and three zero-dust downstream exits
   (`src/browser-assistant/personal-exits.mjs`: Research Context Packet, Drafts
   Reading Card / optional webhook, Source Candidate Capture).
3. **Toolbar Popup** (`popup.html?popup=true`): a single-screen, zero-FOUC
   3-second Control & Ambient Health-Light Hub
   ([PopupNew.jsx](src/popup/PopupNew.jsx),
   [QuickHubBar.jsx](src/popup/QuickHubBar.jsx),
   [HealthLightsStrip.jsx](src/popup/components/HealthLightsStrip.jsx),
   [health-lights.mjs](src/popup/health-lights.mjs),
   [QuickSettingsTab.jsx](src/popup/components/QuickSettingsTab.jsx)) with zero
   embedded chat tab.

Active AI connections are **ChatGPT Web**, **Gemini Web**, **Grok Web**
(opt-in under `Settings → Engines & API → Web Engines`), and custom L1
API/Ollama providers; active UI locales are `en`, `zh-hans`, and `zh-hant` (all
bundled inline). Retired surfaces and engines live in git history:
`FloatingToolbar`, `DecisionCard`, 17 legacy search-engine `site-adapters`,
Popup `ChatPanel`, standalone chat window/page commands
(`openConversationWindow`, `openConversationPage`), Firefox MV2,
`-without-katex-and-tiktoken`, DeepSeek Harness (`src/modules/`), and
10 non-core UI locales.

| Boundary | Source owner | Responsibility |
| --- | --- | --- |
| Surface 1: In-page micro-layer | [Content shell](src/content-script/shell.mjs), [Shell overlays](src/content-script/shell-overlays.mjs), [Shadow host](src/content-script/shadow-host.mjs), [Content UI](src/content-script/index.jsx), [UI injector](src/background/content-ui-injector.mjs), [browser assistant](src/browser-assistant/), [Preset metadata](src/browser-assistant/preset-metadata.mjs) | Lightweight `<all_urls>` trigger shell (`content-script.js`, `<= 80 KiB`, zero host CSS) that renders the Shadow DOM selection micro-capsule, global Command Bar (with physical context inference), and opt-in draft guard directly using `popover="manual"` top-layer mounting, then loads `shared.js`/`content-script-ui.js` on demand via `EnsureContentUi`. Generic overlays mount 100% inside Shadow DOM (`CONTENT_UI_CSS_FILES = []`), while ChatGPT's native enhancement dock and the cross-site paste status toast mount in host DOM by design |
| Surface 2: Chrome Side Panel & exits | [IndependentPanel](src/pages/IndependentPanel/App.jsx), [PageContextBar](src/pages/IndependentPanel/PageContextBar.jsx), [PDF reader](src/services/pdf-reader.mjs), `src/pages/PdfSandbox/index.html`, `src/pages/PdfSandbox/sandbox-entry.mjs`, `src/services/untrusted-context.mjs`, `src/browser-assistant/personal-exits.mjs` | Sole deep-work conversation workspace: active-tab Markdown extraction, explicit 2–5 multi-tab synthesis, MV3 sandboxed offline PDF parsing (`PdfSandbox.html`), indirect prompt injection data-boundary framing, background task handoff, URL history, and three zero-dust downstream exits (Research Context Packet, Drafts Reading Card / optional webhook, Source Candidate Capture) |
| Surface 3: Toolbar Popup hub | [PopupNew](src/popup/PopupNew.jsx), [QuickHubBar](src/popup/QuickHubBar.jsx), [HealthLightsStrip](src/popup/components/HealthLightsStrip.jsx), [Health lights](src/popup/health-lights.mjs), [QuickSettingsTab](src/popup/components/QuickSettingsTab.jsx) | Single-screen 3-second control & Ambient Health-Light Hub (no embedded chat tab): 4 primary launchers (Side Panel, Command Bar, Screenshot, Pick Block), current-site Mute / Paste Redaction / History strip, 3 clickable health lights (Bridge/Drafts; Engines Fast/Deep distinguishing engine-level chat blockers like `Gemini paused` / `No engine` from amber `warn` history-sync HTTP 429 locks `ChatGPT sync paused` / `Gemini sync paused` / `History sync paused` that link directly to `Data, History & Diagnostics` while normal chat still works, plus missing-key, sign-in/check, `Grok Web disabled`, and ChatGPT Web degradation alerts; and Privacy Guard), and compact quick controls |
| Origin-scoped site entries | [ChatGPT proxy entry](src/content-script/chatgpt-proxy-entry.mjs), [ChatGPT native UI](src/native-chatgpt/site-entry.mjs), [Grok proxy entry](src/content-script/grok-proxy-entry.mjs), [Grok proxy handlers](src/content-script/grok-proxy-handlers.mjs) | `chatgpt-proxy.js` injects dynamically only into dedicated `?chatgptbox_proxy=1` proxy tabs; `native-chatgpt-ui.js` loads on `https://chatgpt.com/*` with minimal native-only dependencies; `grok-proxy.js` runs standalone (`chunkLoading: false`) on `https://grok.com/*` |
| Shared conversation UI | [Components](src/components/), [ConversationCard](src/components/ConversationCard/index.jsx), [ConversationTimeline](src/components/ConversationCard/ConversationTimeline.jsx), [useCardScrollAndDraft](src/components/ConversationCard/useCardScrollAndDraft.mjs), [useCardPortTransport](src/components/ConversationCard/useCardPortTransport.mjs), [conversation runtime](src/hooks/useConversationRuntime.mjs), [layered content styles](src/content-script/styles-new.css), [chart bundle](src/components/MarkdownRender/genui-charts-entry.mjs) | Decomposed conversation presentation (`CardHeader`, `ModelPicker`, `ConversationTimeline`, port-transport and scroll/draft hooks), Direction A layered CSS (`src/content-script/styles/*.css`), lazy on-demand extension-page chart rendering (`genui-charts.js`), and `CONVERSATION_CHAT_PORT` messaging |
| Browser background | [Background entry](src/background/index.mjs), [message router](src/background/message-router.mjs), [sender trust](src/background/sender-trust.mjs), [assistant task service](src/background/assistant-task-service.mjs), [capture service](src/background/capture-service.mjs), [tab context service](src/background/tab-context-service.mjs), [dynamic script activator](src/background/dynamic-script-activator.mjs), [Grok proxy service](src/background/grok-proxy-service.mjs), [Grok probe service](src/background/grok-probe-service.mjs), [Gemini history sync](src/background/gemini-web-history-sync.mjs), [providers](src/background/providers/registry.mjs) | Lifecycle wiring, single-router runtime messages (admin, task-list, URL-history, Grok probe, and history-sync controls restricted to extension pages), persistent background assistant task execution (`ASSISTANT_TASK_PORT`, strict extension-page sender checks, duplicate-`taskId` guard, 20s MV3 keepalive), streaming-capped region & SSRF-guarded image capture, explicit multi-tab extraction, acyclic provider routing, MV3 opt-in early paste-script registration, and web-engine background services |
| Provider transport | [Services](src/services/README.md), [Shared history sync policy](src/services/history/sync-policy.mjs), `src/services/clients/chatgpt-web/degradation-telemetry.mjs` | Modern L1 API request adaptation (streaming-capable reasoning models, clamped output limits, zero legacy v1 key fallbacks), shared pure history-sync pacing primitives, and web-provider protocol, recovery, history cache/export, and silent-degradation observability |
| Configuration & sync pack | [Config storage](src/config/storage.mjs), [config schema](src/config/schema.mjs), [import/export](src/config/import-export.mjs), [engine resolution](src/config/engine-selection.mjs), [ChatGPT Web models](src/config/chatgpt-web-models.mjs), [Grok Web models](src/config/grok-web.mjs), `src/config/personal-sync-pack.mjs`, `scripts/build-personal-sync-pack.mjs` | Defaults, single-write migrations, single-owner site/domain/runtime key schema, secret-stripped selective export and local-key-preserving import, safe reset, engine selection, web model catalogs, and the secret-free Personal Sync Pack (`npm run pack:personal`, isolated to Options/CLI/tests so `re2js` never enters core bundles) |
| Browser functions | [Preset metadata](src/browser-assistant/preset-metadata.mjs), [Function catalog](src/browser-assistant/catalog.mjs), [functions](src/browser-assistant/functions.mjs) | Single-source preset metadata and physical context inference shared across shell and UI, full prompt templates, legacy-tool projection, validation, untrusted-data framing, and portable import/export |
| Full settings | [Settings center](src/options/SettingsCenter.jsx), [search index](src/options/settings-search-index.mjs), [options pages](src/options/pages/), [Privacy modules](src/options/pages/privacy/), [Grok Web tab](src/popup/components/GrokWebTab.jsx) | Grouped 4-section / 8-page settings center with global search (`⌘K`), `@modified` filter, dynamic enabled-engine sub-items (`ChatGPT Web`, `Gemini Web`, `Grok Web`), decomposed Privacy & Redaction panels (`SitePastePanel`, `OutboundPolicyPanel`, `RulesWorkbenchPanel`, `GlossaryEditorTab`, `BulkConfigTab`, `RedactionSandboxPanel`), and ChatGPT/Gemini History Libraries (`src/popup/components/gemini-web/*`, `src/components/GeminiHistoryBrowser/index.jsx`), Personal Sync Pack, and opt-in Exit Endpoints under `Data, History & Diagnostics` |
| Local API gateway | [Server](scripts/api-server.mjs), [gateway modules](scripts/lib/gateway-completions.mjs), [Grok gateway routes](scripts/lib/gateway-grok-routes.mjs), [bridge console](src/pages/ApiServer/App.jsx), [bridge panels](src/pages/ApiServer/) | Authenticated local HTTP clients connected to the extension over WebSocket (`scripts/lib/gateway-*.mjs` with ping/pong keepalive, atomic bridge replacement, HTTP 413 JSON payload limits across completions, ChatGPT, and Grok routes, and FIFO resolved-only ledger eviction); decomposed `ApiServer.html` console (`BridgeSettingsCard`, `BridgeStatusCards`, `BridgeLogTerminal`, `BridgeQuickLinksCard`) linking to Options for history management |
| Local MCP server | [Server](scripts/mcp-server.mjs) | Authenticated MCP (`ask_chatgpt`, `ask_gemini`, `ask_engine`, `get_engine_run`), using the local API gateway |
| Drafts client | [Sources](scripts/drafts/), [shared settings](scripts/drafts/settings.shared.txt), [generator](scripts/sync-drafts-engines.mjs), [local updater](scripts/update-drafts.mjs), [guide/packages](docs/drafts/README.md) | Common actions and shared preferences, readable notes with trailing document state, fixed provider bindings and isolated legacy adapters; optional small launchers load versioned code from Drafts' script library |

## Request flows

For a page function, the content script opens the browser assistant with the
selected material. The assistant uses the existing conversation transport and
extension runtime Port. The background provider registry selects an adapter.
An API adapter calls the configured provider endpoint; a web adapter delegates
to its service and site proxy page. The answer streams back through extension
messaging to the page UI. Source matching and stale-input checks happen before
annotations or text replacement. See the [usage guide](docs/browser-assistant.md).

For an external HTTP client, `scripts/api-server.mjs` accepts an authenticated
request. `ApiServer.html` receives it over the local bridge and asks the extension
background to run the web-provider request. ChatGPT Web traffic reaches the
site's HTTP APIs through the ChatGPT proxy page, using the logged-in browser
session. The gateway streams or acknowledges the result according to its
[interface contract](docs/api-server.md); an uncertain write is not silently
replayed. The [MCP server](docs/mcp-server.md) is an additional client of this
gateway, not an extension-internal agent runtime.

ChatGPT's standalone proxy initializes its own instance of the shared
[language owner](src/_locales/i18n.mjs) before handling translated progress or
errors. Its isolated bundle cannot rely on the generic content script's state.
Unknown native transports pass static single-send checks in
[runtime-fetch-capabilities](src/services/clients/chatgpt-web/runtime-fetch-capabilities.mjs).
Wrapper forwarding, diagnostics delegation and telemetry-only routing have
separate validators, sharing AST inspection primitives. These checks follow
actual imports and preserve request arguments, cancellation, response/error
identity and the `retry: never` return path without executing candidate code.
Guarded bindings also reject repeated initialized declarations in the same
scope; independent nested bindings remain separate.

ChatGPT Web also records non-secret silent-degradation telemetry via
`src/services/clients/chatgpt-web/degradation-telemetry.mjs`
(`chatgptWebHealthTelemetryV1` in `Browser.storage.local`, 2-hour TTL).
[page-integrity.mjs](src/services/clients/chatgpt-web/page-integrity.mjs),
[page-transport.mjs](src/services/clients/chatgpt-web/page-transport.mjs), and
[client.mjs](src/services/clients/chatgpt-web/client.mjs) capture OpenAI
Sentinel PoW difficulty hex (lower hex / more leading zeros indicates harder PoW:
3 leading zeros = `elevated`, 4+ = `severe`) and silent model substitution
(`requestedModel` compared against returned `resolvedModels` / `reportedModels`),
surfacing non-blocking advisory warnings in the Popup `Engines` health light
([health-lights.mjs](src/popup/health-lights.mjs)) and
[ChatgptWebTab](src/popup/components/ChatgptWebTab.jsx).

Gemini Web uses the same provider registry and conversation Port. Its
[background owner](src/background/gemini-web-service.mjs) coordinates dedicated
tabs and per-request durable uncertain-submission holds. Three independent
active or unresolved writes share the account; the common store atomically
reserves capacity and excludes same-native-conversation writers. Native
reservations and common protections are unioned by stable execution identity;
unmatched older records stay protected. The native state owner serializes
read/modify/write transactions, leaves generation and readonly history
independent, and avoids sticky in-memory locks after transient storage errors.
Execution uses a zero-debugger public DOM/ARIA + same-origin `batchexecute`
stack under `src/services/clients/gemini-web/`:
[dom-driver.mjs](src/services/clients/gemini-web/dom-driver.mjs) drives public
DOM/ARIA controls (editor, Send/Stop buttons, mode picker, thinking submenu,
and rendered Markdown extraction) and hashes the account label in the pinned
top-level MAIN document;
[wire-parser.mjs](src/services/clients/gemini-web/wire-parser.mjs) parses
same-origin `batchexecute` history (`MaZiqc` / `hNvQHb`) and clean Markdown;
and [page-driver.mjs](src/services/clients/gemini-web/page-driver.mjs)
orchestrates model/thinking selection, single-click submission (with a brief
tab-visibility wake pulse if Chromium throttles a hidden tab before flushing),
DOM stability observation, and authoritative `hNvQHb` turn/Markdown enrichment.
Gemini Web intentionally avoids `chrome.debugger` because debugger attachment
triggers Google BotGuard/WAA soft-refusals ("language model" canned replies).
Request preparation, BotGuard attestation, and transport remain with Gemini.
The [Gemini contract](docs/gemini-web.md) owns limits and manual recovery. Its
runtime is in the core, without a separate optional-module manifest or
background probe.

The same native owner reads Gemini lists and turns through same-origin
`batchexecute` RPCs (`MaZiqc` / `hNvQHb`) in
one bounded readonly tab. It never navigates or refreshes a writer for a read.
Native server-turn/response IDs anchor recovery and reopened continuation. A new
writer document must revalidate account, conversation and head before
submission. The three-writer bound remains separate from the read tab. New work
may retire an unchanged, hidden completed writer (with verified server turn and
response IDs) after fresh account, document, conversation/head/turn-count,
no-draft and idle checks. Held, active, foreground or changed pages remain
untouched; native history supplies a future verified reopening. An explicit
independent request may rebind an owned blank writer after a fresh
account/idle/no-draft/zero-turn inspection.

Opt-in **Gemini Web History Library, Sync, Hydration & Export** lives under
`Settings → Data, History & Diagnostics → Gemini Web History Library & Sync`
(`src/popup/components/gemini-web/*` and `src/components/GeminiHistoryBrowser/index.jsx`).
Its background controller
([gemini-web-history-sync.mjs](src/background/gemini-web-history-sync.mjs))
always delegates reads through
[gemini-web-history.mjs](src/background/gemini-web-history.mjs) and
`geminiWebService`, reusing the single dedicated `readTab` and `exclusiveRead`
serialization so background history reads never open extra tabs or contend
with Gemini's three concurrent write slots. Pure pacing and scheduling
primitives live in [sync-policy.mjs](src/services/history/sync-policy.mjs)
(shared by both ChatGPT Web and
[Gemini history sync policy](src/services/clients/gemini-web/history-sync-policy.mjs)):
jittered RPM pacing (`1–20`, default `6`), `onlyWhenIdle` deferral when Gemini
writes are active, HTTP 429 `safetyLock` (requiring manual unlock while leaving
normal chat available), separate non-429 `accountPause` handling that never
falsely latches a 429 lock, and a 5-failure hydrate circuit breaker.
`MaZiqc` pinned+unpinned list sync and `hNvQHb` multi-page chronological turn
hydration (up to 50 pages per conversation, deduplicated by `nativeTurnId` with
honest `complete`/`partial` flags) persist into isolated per-conversation
`Browser.storage.local` keys (`geminiWebConversationIndex`,
`geminiWebConversationMeta`, `geminiWebConversationSnapshot:<id>`) owned by
[history-cache.mjs](src/services/clients/gemini-web/history-cache.mjs).
[history-transfer.mjs](src/services/clients/gemini-web/history-transfer.mjs)
provides 16 MiB streaming multi-volume JSON backup and idempotent
non-destructive merge import (`chatgptbox.gemini-web-history` v1, strictly
stripping `accountSalt`, `accountFingerprint`, tokens, and tab IDs), plus
single-conversation Markdown (YAML frontmatter) and JSON
(`chatgptbox.gemini-web-conversation` v1) export.

**Grok Web** is an opt-in third web engine (`Settings → Engines & API → Web
Engines`) using the signed-in `grok.com` browser session through a standalone
origin-scoped proxy script (`grok-proxy.js` on `https://grok.com/*`, built with
`chunkLoading: false` from
[grok-proxy-entry.mjs](src/content-script/grok-proxy-entry.mjs) and
[grok-proxy-handlers.mjs](src/content-script/grok-proxy-handlers.mjs)). Its
background services
([grok-proxy-service.mjs](src/background/grok-proxy-service.mjs),
[grok-probe-service.mjs](src/background/grok-probe-service.mjs)) serialize
writes on one engine-wide lock (`maxConcurrent: 1`), maintain an
`autoDiscardable: false` proxy tab with idle 1-shot reload on pre-POST
401/login errors, restrict manual GET-only account/model probing
(`GrokWebProbe`) to extension pages via `requireExtensionPageSender`, and route
live conversation reads and at-most-once writes through `/engines/grokweb/*`,
`/grok/conversations*`
([gateway-grok-routes.mjs](scripts/lib/gateway-grok-routes.mjs), with v6 HTTP
`413` JSON payload limits), and MCP `ask_engine`. Grok Web keeps conversations
on `grok.com` with no local history cache and no exact recovery adapter.

## Unified engine runtime

The [engine contract](docs/engine-contract.md) owns generation, explicit append,
history and run semantics. [contract](src/engines/contract.mjs),
[catalog](src/engines/catalog.mjs), [schema](src/engines/schema.mjs) and
[policy](src/engines/policy.mjs) are pure data/validation boundaries. The
[runtime](src/engines/runtime.mjs) owns admission, run identity, observation,
resource effects and terminal reduction; the serialized
[store](src/engines/store.mjs) owns durable claims, bindings and leases.
[Native adapters](src/engines/adapters.mjs) invoke native web transports
directly (`chatgpt-proxy-service`, `grok-proxy-service`, `gemini-web-service`)
over the structured [execution sink](src/engines/execution-sink.mjs)
(`ExecutionChannel`) rather than adapting back through extension Port mocks.

[browser-runtime](src/engines/browser-runtime.mjs) authenticates extension senders
and projects the existing UI Port. [Legacy controls](src/engines/legacy-controls.mjs)
and [completion compatibility](src/engines/compat-completions.mjs) translate old
interfaces into those operations. Provider routing is strictly acyclic:
[registry](src/background/providers/registry.mjs) dispatches through
[web-engine-bridge](src/background/providers/web-engine-bridge.mjs) into
`browser-runtime` and `adapters`, without `adapters` importing back from
`background/providers/`. Native proxy response Ports are excluded from generic
UI dispatch. Existing exported native-service helpers are retained for internal
compatibility; production public controls use the common owner.

HTTP clients enter [the gateway](scripts/api-server.mjs), then
[ApiServer.html](src/pages/ApiServer/App.jsx), then the same background runtime.
[Versioned envelopes](scripts/lib/engine-bridge.mjs) pin the authenticated role,
operation ID and installation epoch over WebSocket. The bridge
only forwards methods and observes common runs. MCP uses the
[generic gateway/waiter](scripts/lib/engine-gateway.mjs) with the existing gateway
API credential, principal and external engine grants. It has no separate gateway
token or per-engine MCP authorization switch.

Run protection is separate from its bounded, volatile result cache. An orphaned
possibly submitted run remains unknown and protected; metadata eviction cannot
permit replay. Native conversation leases follow the actual conversation ID,
including alternative opaque references. Active runs use bounded extension API
activity for MV3 lifetime; termination still relies on the journal and exact
readonly recovery. See the [execution evidence](docs/evidence/2026-11-12-engine-runtime-review.md)
for what was actually tested, installed and observed.

## Dependency and state boundaries

Core module, token, contract, and bundle boundaries are enforced mechanically by
[ESLint](.eslintrc.json), the AST-based
[module boundary test](tests/module-boundary.test.mjs), the
[bundle budget and token parity test](tests/bundle-budget-and-tokens.test.mjs),
the [cross-boundary contract test](tests/cross-boundary-contracts.test.mjs), and
deterministic property tests
([redaction properties](tests/redaction-properties.test.mjs),
[wire and markdown properties](tests/wire-and-markdown-properties.test.mjs)):
lower shared layers never import feature/UI layers, provider routing remains
acyclic, `content-script.js` stays `<= 80 KiB`, Direction A tokens stay in
parity across `src/styles/tokens.css`, `src/content-script/styles/tokens.css`,
and `SHADOW_BASE_CSS`, `re2js` and `pdfjs-dist` stay isolated out of
`shared.js`, `background.js`, `content-script.js`, and `grok-proxy.js` (and
`PdfSandbox.js` loads `pdfjs` dynamically without bundling it), Chromium
`web_accessible_resources` use `use_dynamic_url: true`, and retired
engine/surface paths (`src/modules/`, DSH, `FloatingToolbar`, `DecisionCard`,
`site-adapters`, `ChatPanel`) cannot be re-imported. Changing these boundaries
requires updating this owner and the corresponding guards together.

Shared runtime messages are defined in [the protocol](src/protocol/messages.mjs).
Update senders and receivers through that owner. Provider-specific request,
response, and recovery semantics stay in their provider/service code and
interface contract, rather than being independently inferred by UI surfaces.

Persisted settings and migrations belong to config storage. The browser function
catalog projects existing selection tools alongside saved functions; this is
separate from the retired extension-internal agent runtime. ChatGPT Web
history/cache and acknowledged turn recovery live under
`src/services/clients/chatgpt-web/`, Gemini Web's isolated history library and
multi-volume exporter live under `src/services/clients/gemini-web/` and
[gemini-web-history-sync.mjs](src/background/gemini-web-history-sync.mjs), and
both reuse the pure sync-pacing primitives in
[sync-policy.mjs](src/services/history/sync-policy.mjs); see
[cache lifecycle](docs/cache-lifecycle.md) and
[gateway recovery](docs/api-server.md#at-most-once-writes-and-bounded-recovery).
The [September stream study](docs/chatgpt-web-stream-resume.md) records its
protocol sources. UI visibility does not
determine whether an acknowledged remote turn has finished.

Popup Ambient Health Lights ([health-lights.mjs](src/popup/health-lights.mjs),
[HealthLightsStrip](src/popup/components/HealthLightsStrip.jsx)) separate
engine-level chat blockers (red `danger`: `Gemini paused` from
`geminiWebRuntimeV1.accountPause`, or `No engine`) from HTTP 429 history-sync
safety locks (amber `warn`: `ChatGPT sync paused`, `Gemini sync paused`, or
`History sync paused`, linking directly to `Data, History & Diagnostics` to
unlock while confirming normal chat still works), as well as `Grok Web disabled`
when an active track selects `grokweb/*` while Grok Web is turned off.

MV3 service workers can restart. Store durable state in extension storage or
the owning recovery journal, since module-local memory resets on restart.
Page context is sent according to the chosen function scope. Config export and
function export have different contents.

### Material, execution and binding ownership

The page assistant freezes the prepared request before Run; template-derived extra
page material is disclosed by that same object. Reading snapshots retain DOM
anchors locally; saved functions contain methods, never the captured page.
The GitHub discussion reader is shared by the legacy summary and page functions.
The YouTube reader likewise supplies one asynchronous subtitle snapshot to both
paths. Page functions wait visibly for acquisition and freeze that snapshot;
subtitle failures cannot fall back to page chrome. Timestamp locations and DOM
ranges are distinct source actions, and saved functions contain neither snapshot.

The conversation Port carries display `answer`, optional `finalContent`, terminal
`outcome` (`completed`, `stopped`, `incomplete`, `failed`), and `done` (input may
resume). A transport ack preserves any earlier non-success outcome.
Only an explicit new send/retry resets that state; a late terminal frame carrying
answer text leaves the closed result gate intact.
Each Card send/retry creates a local `preparing` transition before waiting, so
pre-start failure can end that attempt and show its actual cause. It carries a
`requestToken`; the wrapper echoes that token on the run's messages and emits
`started: true` only after explicit provider acceptance or usable answer output.
Entering the provider keeps the draft intact, and missing output leaves
submission state unknown until confirmed. Explicit Stop targets the current token;
synchronous provider finalization precedes the fallback acknowledgement and
invalidation of late output. A stale Stop leaves a newer token active, and
untagged acknowledgements leave its attempt open. Other Port clients can
still omit the optional token.
Persisted-panel requests additionally carry `localSession: true`; the background
validates stored binding/existence before execution. The input clears only after
the matching `started` confirmation.
Conversation items, session and readiness transition in one reducer state, so
batched Stop/start packets cannot reuse stale readiness. A UI retry prepares its
local history separately from the provider's retry flag before appending a new
local record. Retry identifies its completed target by both question and stored
answer (confirmed final content or the provider's persisted display form) without
removing durable history. API request context can omit that target; only a
successful producer replaces it through `pushRecord`. Failed, incomplete,
stopped or unadmitted retries retain the original completed record. A new
ordinary question or connection choice clears the old replacement intent.
Result consumers use final content only after successful completion.

Local conversation records remain separate from remote continuation fields.
Cross-provider switches advance a stored binding generation and clear remote
fields; provider snapshots may restore only matching generations and providers.
ChatGPT index mutations from proxy pages (via `CHATGPT_WEB_CACHE_MUTATION`) and
Gemini history index imports from extension pages (via
`GEMINI_WEB_CACHE_MUTATION`) route to their respective background serialized
owners; a page-local Promise queue cannot serialize different JS contexts.
Local Box session mutations likewise use a named background owner and compare
binding-parent generations before replacement. A stale window keeps its view
and draft but blocks further input until the saved conversation is reopened;
an active request can still be explicitly stopped. Same-binding concurrent
transcripts are not automatically merged.
After a Port reconnect, explicit retry and automatic regeneration after a model
choice use the current connection; reconnecting never resends a question.
Input drafts retain edit versions and serialize writes per storage key within a
live extension context. Explicit navigation waits for their flush; late loads
discard stale edits. Separate windows keep independent drafts, and edits become
durable once storage acknowledges the write.

## Build and verification boundaries

[Webpack build entrypoints](build.mjs) produce a single Chromium MV3 build
(`build/chromium/` and `build/chromium.zip`). [Package scripts](package.json)
and [CI](.github/workflows/pr-tests.yml) declare the supported development
runtime. Firefox MV2, `-without-katex-and-tiktoken` reduced archives, Safari
packaging, the former extension-internal agent runtime, DeepSeek Harness
(`src/modules/`), and 10 non-core UI locales are retired to git
history; old documents referring to them remain in `docs/history/` or frozen
records.

Structural guards and unit tests verify code boundaries; live provider
compatibility and UI quality require direct verification
under the [development contract](docs/contracts/development.md#verify-promises-and-effects).
Product scope lives in [product contracts](docs/product/contracts.md).

<a id="browser-experience-proposal"></a>

## Native ChatGPT input, 2026-10-30

The accepted [input scope](docs/product/browser-assistant.md#experience-design-2026-10-30)
adds local paste checking and a nearby draft-rewrite entry. These are page
features, independent of provider/API/MCP activation. Native message labels,
answer restoration, quota estimates and synchronization remain separate work.
[Delivery evidence](docs/plans/2026-10-30-chatgpt-native-input.md) distinguishes
implemented code, controlled browser checks, current-site acceptance and installation.

### Entries and request paths

| Action | Origin, forwarding and destination |
| --- | --- |
| Check an ordinary paste | Chromium's standalone [early entry](src/native-chatgpt/early.mjs) listens at `document_start`; the [controller](src/native-chatgpt/paste-controller.mjs) captures the supported event and runs [local rules](src/native-chatgpt/redaction.mjs). No provider or HTTP API receives this material |
| Review a match | The controller sends an operation ID to [background addressing](src/background/native-paste-review.mjs). The authenticated [extension review page](src/pages/PasteReview/App.jsx) receives text directly from the source document over a private Port; the background receives metadata only |
| Rewrite a draft | The [site entry](src/native-chatgpt/draft-entry.mjs) opens the existing browser assistant. Explicit Run uses the conversation Port, provider registry and chosen provider's HTTP API or site proxy; guarded input effects apply the result |
| Send on the website | The user operates ChatGPT's native frontend and its HTTP API. The enhancement does not create another Box request or relay this through the gateway |

[Activation](src/background/native-paste-activation.mjs) registers the standalone
early script using the existing scripting permission after opt-in. Default-off
has no early entry. Already injected documents get policy changes, while
enabling protection requires a source-page reload. Unknown inputs remain native
with an unsupported status.

### Responsibility and dependencies

| Responsibility | Owner |
| --- | --- |
| Local computation | 4-layer redaction engine under [src/redaction/](src/redaction/engine.mjs) (`builtins.mjs`, `rules.mjs`, `declarative.mjs`, `engine.mjs`; re-exported by [redaction](src/native-chatgpt/redaction.mjs)): toggleable built-in detector packs (Secrets, PII with CN ID/Luhn checksums, Internal Network), longest-first literal glossary, AI-ready declarative YAML/lines/JSON parser, and pinned RE2JS regex rules. `re2js` stays isolated to `native-chatgpt-early.js`, `PasteReview.js`, `options.js`, `IndependentPanel.js`, `popup.js`, and `content-script-ui.js` (never bundled into `shared.js`, `background.js`, or `content-script.js`) |
| Input capture and effects | Existing browser-assistant snapshots, preview, replacement and undo; [shared editable text](src/utils/editable-text.mjs) preserves paragraphs/BRs. The separate [paste target](src/native-chatgpt/paste-target.mjs) also protects the native insertion caret |
| Site interpretation | [Editor adapter](src/native-chatgpt/editor.mjs): exact HTTPS host, top document, and SPA-aware activation for main `/`, `/c/...`, or ChatGPT Projects `/g/g-p-.../project` & `/g/g-p-.../c/...` URLs; filters hidden/disabled/dialog fallback inputs before requiring a unique visible main editor. Custom GPTs (`/g/g-...` without `g-p-`), authentication and proxy pages stay excluded; selectors do not enter shared provider transport |
| Settings and persistence | `Privacy & Redaction` (decomposed under [src/options/pages/privacy/](src/options/pages/privacy/)) owns the local paste check toggle, built-in detector packs, glossary/YAML/regex workbench, live test sandbox, and rich-text/scan-limit policy; `Sites & Enhancements` owns Rewrite Draft, Default Model Lock, muted sites, per-site engine overrides, and custom extractors; `Functions` owns reusable instructions and `Engines & API` connections. [Native config](src/config/native-chatgpt.mjs) stays dependency-free for the early entry |
| Model/agent execution | Existing runtime and provider services. The enhancement creates no new tool loop, conversation database or engine; external invocation continues through existing authenticated API/MCP interfaces |

Rules use the existing storage key and support legacy literal-policy reads;
reading does not rewrite storage. Saving validates and atomically publishes the
normalized policy. Malformed imports remain invalid until repaired. Loading or
failed config reads cannot authorize an overwrite. Full config backups include
saved rules, never transient pasted originals. Older literal-only releases cannot
consume rule objects; rollback uses a compatible backup or disables checking.

### Privacy and operation lifecycle

The website owns its DOM; an isolated world or Shadow DOM is not a confidential
viewer. Status/cancellation may appear on the host, while originals, match values
and candidates stay in source memory and the extension-origin review. They are
not put into page events, postMessage, storage, generic provider Ports, logs or
exports. The generic listener excludes the private review protocol before logging.
This boundary does not sandbox other privileged software.

Protection covers a trusted, cancelable intercepted paste, not independent
website clipboard reads, typing, existing drafts, attachments, drag/drop, voice,
script input or API/MCP material. No clipboard/content-settings permission is
added. Only desktop Chromium MV3 is targeted (Firefox MV2 is retired). Image-only paste carries
an unchecked notice; mixed file/text is rejected.

One source document owns one pending operation; a second paste is blocked without
reading or queuing it, and pastes above 200,000 characters are refused upfront.
Unmatched plain text up to the configured scan limit (default 100,000 characters,
configurable 5,000–200,000) inserts automatically as plain text; unmatched rich
text defaults to silent plain-text insertion with an explicit status notice
(`chatgptNativePasteRichTextPolicy: 'plain'`), with an opt-in `'review'` mode to
always open the review window. Rule matches, pastes above the scan limit up to
200,000 characters, or `'review'`-mode rich text open the isolated extension
review window, where built-in secrets are checked by default, individual false
positives can be unchecked, the candidate text can be edited before insertion
(guarded by the post-redaction secret rescan), and insertion always writes plain
text. Page-level monotonic counters (`[EMAIL_1]`, `[EMAIL_2]`, reset on URL
change) keep placeholders readable without storing raw originals in memory.
Invalid rules or failed reviews never silently fall back to raw insertion.
Precise rule semantics and limits remain at the owners linked above.

The handshake binds extension ID, the exact background-created review tab/URL,
frame zero and document ID. Runtime authentication returns the same random,
one-use proof privately to source and review. The private Port targets the original
tab/document; missing sender fields cannot replace the proof, and present fields
must match. Wrong proofs, copied URLs, duplicate readers and stale editors cannot
release text. Background capability records and source buffers have bounded
capacity/lifetimes; closure, navigation, disconnect, timeout and worker restart
invalidate the handshake rather than recover retained text.

Application rechecks source URL/document, editor instance, editor text and saved
range endpoints. Edits, caret changes, composition, navigation or policy changes
invalidate pending effects. Native insertion is attempted once, with no fallback
after failure or a partial effect. Pagehide cancels and releases pending work;
BFCache restoration reinstalls current settings without reviving a review or
model request. Disabling removes UI/observers and cancels the operation; an already
injected early listener stays inert. Disabled provider startup likewise performs
no token capture or first-run probe for that provider.

The initial target is desktop Chromium's ChatGPT main editor. Current-site
framework acceptance, account transitions, and installation status are tracked
in the [delivery evidence](docs/plans/2026-10-30-chatgpt-native-input.md).

### Native default-model lock and enhancement dock, 2026-12-05

An independent default-off setting (`chatgptNativeModelLockEnabled`) locks the
default model and thinking effort for new chats on `https://chatgpt.com/` while
leaving existing `/c/...` threads untouched.

| Responsibility | Owner |
| --- | --- |
| Config schema and target resolution | [Native config](src/config/native-chatgpt.mjs) (dependency-free) and [model-lock policy](src/native-chatgpt/model-lock-policy.mjs) — follows ChatGPTBox's configured ChatGPT Web default or a site-specific model/effort override, using the shared thinking-effort rules |
| Legacy early-script cleanup (Chromium MV3) | [Activation cleanup](src/background/native-model-lock-activation.mjs) — actively unregisters any previously persisted `chatgptbox-native-model-lock` `document_start` script on startup so `chatgpt.com/` is never seeded with `/?model=`, which ChatGPT 2026 treats as a sticky Medium-only override |
| Native picker driver | [Page model driver](src/native-chatgpt/page-model-driver.mjs), [unified picker driver](src/native-chatgpt/unified-model-picker.mjs), and [controller](src/native-chatgpt/model-lock-controller.mjs) — drives ChatGPT's visible model switcher and Power/thinking-effort controls directly without monkey-patching `window.fetch` or rewriting `/?model=`, pauses immediately on trusted manual switches until the next new chat, and never alters `/c/...` conversations |
| Extensible on-page UI | [Enhancement dock](src/native-chatgpt/enhancement-dock.mjs), [model-lock UI](src/native-chatgpt/model-lock-ui.mjs), [draft entry](src/native-chatgpt/draft-entry.mjs), [site entry](src/native-chatgpt/site-entry.mjs), and [dock CSS](src/native-chatgpt/native-dock.css) — shared slot-based bar on `https://chatgpt.com/*` hosting both Model Lock and Rewrite Draft slots, adapting to ChatGPT's light/dark theme, synced with `Sites` settings ([NativeModelLockSettings](src/popup/components/NativeModelLockSettings.jsx)) |

## All-site browser assistant surfaces and isolation (2026-12-25)

The v6 Personal Outpost architecture keeps injected page surfaces isolated from
host styles, hotkeys, and stacking contexts, confines heavy parsing and deep
work to extension-origin or sandboxed surfaces, and protects local boundaries
without blocking personal workflows:

| Capability | Source owner | Boundary & isolation rule |
| --- | --- | --- |
| Zero-host-CSS Shadow DOM overlays (`popover="manual"` top-layer) & host-DOM exceptions | [Shadow host](src/content-script/shadow-host.mjs), [Shadow mount](src/content-script/shadow-mount.mjs), [Shadow styles](src/content-script/shadow-styles.mjs), [InlineBubble](src/browser-assistant/InlineBubble.jsx), [Markdown](src/components/MarkdownRender/markdown.jsx) | `CONTENT_UI_CSS_FILES` is empty; all generic in-page overlays (micro-capsule, Command Bar, inline bubble, assistant dialog, jump-back notice, element picker, region capture, marginalia popover) mount 100% inside Shadow DOM with Direction A token parity, keyboard/IME event fencing, and feature-detected `popover="manual"` / `showPopover()` top-layer promotion (checking active `<dialog>` modals and falling back cleanly to `z-index`). Region screenshots and image actions route through `InlineBubble` with 1-click Side Panel handoff. Two native-page pieces mount in host DOM by design: ChatGPT's native enhancement dock ([enhancement-dock.mjs](src/native-chatgpt/enhancement-dock.mjs), styled via `native-dock.css` on `chatgpt.com`) and the cross-site paste status toast ([paste-controller.mjs](src/native-chatgpt/paste-controller.mjs), non-sensitive status/cancel chrome only). `build.mjs` extracts pre-inlined `data:font/woff2` KaTeX `@font-face` blocks into `katex-fonts.css`, linked once per page via `ensureKatexHostFonts()` with zero `/node_modules/` URLs |
| Background assistant tasks & handoff | [Task service](src/background/assistant-task-service.mjs), [Task client](src/services/assistant-tasks.mjs), [Action badge](src/background/action-badge.mjs) | Bubble runs execute in background over virtual provider Ports (`assistantTasks` in `Browser.storage.local`, attachments stripped before persist), surviving bubble close with a 20s MV3 keepalive while active, rejecting duplicate active `taskId`s, and settling streams that end without `done: true` as `incomplete`. Non-extension-page `ASSISTANT_TASK_PORT` connections receive updates only for explicitly watched `taskId`s; task list, task delete, and URL session lookup strictly require an authenticated extension-page sender. Action badge priority stays `HTTP 429 history-sync rate-limit lock (amber #b45309, gated on enabled engines, single owner action-badge.mjs) > active/unread tasks > idle` |
| Inline core locales & MV3 sandboxed offline PDF | [Locale sync](src/_locales/language-sync.mjs), [PDF reader](src/services/pdf-reader.mjs), `src/pages/PdfSandbox/index.html`, `src/pages/PdfSandbox/sandbox-entry.mjs`, [Build script](build.mjs) | Supported UI locales (`en`, `zh-hans`, `zh-hant`) are bundled inline. Offline PDF parsing runs inside a hidden `PdfSandbox.html` MV3 sandbox iframe (`sandbox.pages` + `content_security_policy.sandbox`, opaque `null` origin, zero `chrome.*` APIs, `isEvalSupported: false`, `useWorkerFetch: false`). The trusted parent extension page supplies the packaged `pdf.min.mjs` / `pdf.worker.min.mjs` sources (loaded as same-origin `blob:` URLs inside `PdfSandbox.html`), exchanges transferable `ArrayBuffer` messages via `postMessage`, and proxies trimmed CJK `.bcmap` reads via `BinaryDataFactory` over `postMessage`, avoiding opaque-origin CORS issues while keeping `pdfjs-dist` isolated from privileged extension APIs (`0` bytes bundled in `shared.js`, `background.js`, `content-script.js`, or `PdfSandbox.js`) |
| Structured context, SSRF & prompt-injection data boundary | [Markdown extractor](src/browser-assistant/markdown-extract.mjs), [Element picker](src/content-script/element-picker.mjs), [Region capture](src/content-script/region-capture.mjs), [Capture service](src/background/capture-service.mjs), [Tab context](src/background/tab-context-service.mjs), `src/services/untrusted-context.mjs`, [API shared](src/services/apis/shared.mjs) | Readability + Turndown extracts structured Markdown while preserving frozen `blocks` for annotation switching; `capture-service.mjs`, `tab-context-service.mjs`, and `pdf-reader.mjs` enforce streaming byte caps and block non-`http(s)` or private/loopback/link-local image URLs for non-extension callers. `untrusted-context.mjs` frames untrusted webpage, PDF, and multi-tab content inside `<untrusted_web_context>` tags (escaping literal closing delimiters) so embedded page text cannot hijack model instructions. Element picker & region capture supply multimodal image attachments (`<= 4`) to OpenAI, Anthropic, Azure, Custom, and ChatGPT Web. Multi-tab synthesis extracts only user-checked tabs (2–5) and reports skipped/restricted tabs |
| Personal Sync Pack & Side Panel downstream exits | `src/config/personal-sync-pack.mjs`, `scripts/build-personal-sync-pack.mjs`, `src/browser-assistant/personal-exits.mjs`, [DataDiagnosticsPage](src/options/pages/DataDiagnosticsPage.jsx), [PageContextBar](src/pages/IndependentPanel/PageContextBar.jsx) | `personal-sync-pack.mjs` (`chatgptbox.personal-sync-pack` v1) and `npm run pack:personal` idempotently bundle and merge portable skills and redaction rules without touching secrets, tokens, or activation-only keys (loaded only in Options, CLI, and tests to keep `re2js` out of core bundles). `personal-exits.mjs` powers the Side Panel's three zero-dust exits (Research Context Packet Markdown/download, Drafts Reading Card via `drafts://x-callback-url/create` with long-URL clipboard fallback + optional `outboundWebhookUrl`, and canonicalized Source Candidate TOML/JSON + optional `sourceInboxWebhookUrl`); webhook URLs default to `""`, validate as `http(s)://`, and fire only on explicit click |
| All-site paste & outbound redaction | [Paste activation](src/background/native-paste-activation.mjs), [Outbound redaction](src/services/outbound-redaction.mjs), [Ephemeral restore](src/redaction/ephemeral-restore.mjs) | User-configured `redactionEnabledSites` stays in `ACTIVATION_ONLY_KEYS` (excluded from portable import/export, cleared on safe reset) and reconciles MV3 `document_start` paste checks fail-closed on `storage.onChanged`. `evaluateOutboundRedaction` guards InlineBubble, Command Bar, BrowserAssistant, and Side Panel sends (`off` / `warn` / `redact` / `local_only` with local Ollama fallback). Optional placeholder restoration lives strictly in extension-page RAM (`ephemeral-restore.mjs`), excludes secrets, and clears on session switch/close |
| Diff writing & opt-in draft guard | [Diff view](src/browser-assistant/diff-view.mjs), [Input draft guard](src/content-script/input-draft-guard.mjs) | Editable-input rewrites show word/CJK-char inline diffs with clean-text toggle, live streaming preview, lossless whitespace-only reconstruction, and stale-input overwrite checks. Webpage long-draft protection (`inputDraftGuardEnabled`) defaults to `false` (strict opt-in; capture-phase listeners attach only when enabled), stores only in extension `Browser.storage.local` (30-entry / 7-day cap), and excludes passwords, payment fields, `chatgpt.com`, `redactionEnabledSites`, and obvious secrets |
