---
doc_type: plan
status: completed
authority: guidance
last_reconciled: 2026-12-25
---

# v6 Personal Outpost overhaul

## Outcome and authority

Completed the three-wave v6 Personal Outpost overhaul converting ChatGPTBox into a
focused, personal-first, source-public **Chromium Manifest V3** browser assistant
organized around three orthogonal surfaces, hardened local runtime boundaries,
mechanical property and token-parity gates, upstream/downstream personal workflows,
and sandboxed offline PDF and silent-degradation defenses.

Authoritative product, architecture, and design contracts are reconciled at
[Architecture](../../ARCHITECTURE.md), [Product definition](../product/definition.md),
[Product contracts](../product/contracts.md),
[Browser assistant direction](../product/browser-assistant.md),
[Browser assistant guide](../browser-assistant.md),
[Design system](../design/DESIGN.md), and the
[discipline alignment record](../evidence/2026-12-25-discipline-update.md).

## Wave 1: Meta-governance, runtime/L1/gateway hardening, and personal-first slimdown

- [x] **1A Meta-governance and scope alignment** (`f852f89`): Aligned repository
  discipline contracts to `2026.12.4`, added `--ring-guard` meta-governance vs
  execution separation in [scripts/check-docs.mjs](../../scripts/check-docs.mjs)
  and [docs-policy.json](../../docs-policy.json), updated maintenance skills and
  `/grill`, codified the Chromium MV3 personal-outpost scope, and recorded
  [2026-12-25 discipline evidence](../evidence/2026-12-25-discipline-update.md).
- [x] **1B Runtime, L1 reasoning API, task service, and gateway hardening**
  (`f940df2`, `86c37ea`, [tests/wave1-runtime-hardening.test.mjs](../../tests/wave1-runtime-hardening.test.mjs)):
  - Removed obsolete 2024 reasoning-model restrictions (`o1`/`o3`/`o4`/`gpt-5*`/`gpt-6*`),
    clamped/omitted oversized default max-token payloads, updated Azure OpenAI's
    default `api-version`, removed silent legacy v1 credential fallbacks, and
    eliminated `lodash-es` usage from L1 API adapters.
  - Hardened [assistant-task-service.mjs](../../src/background/assistant-task-service.mjs):
    enforced fail-closed extension-page sender checks, rejected duplicate active
    `taskId`s, fixed the incomplete-stream contract so streams ending without
    `done: true` settle as `incomplete` rather than `completed`, added a 20-second
    MV3 keepalive while tasks are active, and throttled streaming storage writes.
  - Added streaming byte limits and non-extension SSRF scheme/private-host
    rejection across [capture-service.mjs](../../src/background/capture-service.mjs),
    [tab-context-service.mjs](../../src/background/tab-context-service.mjs), and
    [pdf-reader.mjs](../../src/services/pdf-reader.mjs).
  - Fixed all-site paste redaction sync so `redactionEnabledSites` updates
    reconcile dynamic MV3 script registration and `chatgpt.com` listed in
    `redactionEnabledSites` is not silently disabled.
  - Hardened the local gateway and engine store: explicit rejection of pending
    requests before replacing an active WebSocket bridge, 20-second ping/pong
    dead-socket termination, HTTP `413 Payload Too Large` on bodies exceeding
    48 MiB, asynchronous atomic ledger persistence, and FIFO eviction of only the
    oldest `resolved === true` entries at the 2,000-entry cap (never evicting
    unresolved or uncertain writes).
- [x] **1C Personal-first slimdown** (`2f17339`): Retired Firefox MV2,
  `-without-katex-and-tiktoken` archives, DeepSeek Harness (`src/modules/`),
  Grok Web, 10 non-core UI locales (keeping inline `en`, `zh-hans`, `zh-hant`),
  and unused dependencies to git history.

## Wave 2: Property guards, token parity and monolith splits, three-surface convergence

- [x] **2A Deterministic property guards and six property-discovered fixes**
  (`dfd2503`, `2cd12a5`):
  - Added [tests/redaction-properties.test.mjs](../../tests/redaction-properties.test.mjs),
    [tests/wire-and-markdown-properties.test.mjs](../../tests/wire-and-markdown-properties.test.mjs),
    and [tests/cross-boundary-contracts.test.mjs](../../tests/cross-boundary-contracts.test.mjs).
  - Fixed six concrete defects surfaced by those guards: trailing token boundary
    regexes in [builtins.mjs](../../src/redaction/builtins.mjs), custom-rule PII
    echo masking in [engine.mjs](../../src/redaction/engine.mjs), fail-closed JSON
    top-level validation and whitespace-safe YAML serialization in
    [declarative.mjs](../../src/redaction/declarative.mjs), bounded proto timestamp
    conversion in [wire-parser.mjs](../../src/services/clients/gemini-web/wire-parser.mjs),
    CommonMark §4.5 backtick info-string validation in
    [markdown-blocks.mjs](../../src/components/MarkdownRender/markdown-blocks.mjs),
    and lossless whitespace-only reconstruction in
    [diff-view.mjs](../../src/browser-assistant/diff-view.mjs).
- [x] **2B Direction A token parity, top-layer resilience, and monolith splits**
  (`f5228db`):
  - Unified Direction A light, dark, and system-`auto` tokens across
    [src/styles/tokens.css](../../src/styles/tokens.css),
    [src/content-script/styles/tokens.css](../../src/content-script/styles/tokens.css),
    and `SHADOW_BASE_CSS` in [src/content-script/shadow-host.mjs](../../src/content-script/shadow-host.mjs),
    guarded mechanically by [tests/bundle-budget-and-tokens.test.mjs](../../tests/bundle-budget-and-tokens.test.mjs).
  - Added `popover="manual"` / `showPopover()` top-layer mounting with active
    `<dialog>` detection and fail-safe `z-index` fallback in
    [shadow-host.mjs](../../src/content-script/shadow-host.mjs).
  - Split three oversized modules by responsibility:
    - [PrivacyRedactionPage.jsx](../../src/options/pages/PrivacyRedactionPage.jsx)
      (`1,441 -> 135` LOC) into [src/options/pages/privacy/](../../src/options/pages/privacy/).
    - [ApiServer/App.jsx](../../src/pages/ApiServer/App.jsx) (`1,185 -> 537` LOC)
      into [src/pages/ApiServer/](../../src/pages/ApiServer/), removing duplicated
      ChatGPT history list/export UI in favor of a direct link to Options.
    - [ConversationCard/index.jsx](../../src/components/ConversationCard/index.jsx)
      (`1,001 -> 570` LOC) into
      [ConversationTimeline.jsx](../../src/components/ConversationCard/ConversationTimeline.jsx),
      [useCardScrollAndDraft.mjs](../../src/components/ConversationCard/useCardScrollAndDraft.mjs),
      and [useCardPortTransport.mjs](../../src/components/ConversationCard/useCardPortTransport.mjs).
- [x] **2C Three-surface convergence, Popup Health-Light Hub, and single-source presets**
  (`6e1bde4`, `7304598`, [tests/surface-convergence.test.jsx](../../tests/surface-convergence.test.jsx)):
  - Retired `FloatingToolbar`, `DecisionCard`, 17 legacy search-engine
    `site-adapters`, Popup `ChatPanel`, `verify-configs.yml`, and standalone chat
    window/page commands (`openConversationWindow`, `openConversationPage`),
    routing region screenshots and image actions cleanly through
    [InlineBubble.jsx](../../src/browser-assistant/InlineBubble.jsx) with 1-click
    Side Panel handoff.
  - Rebuilt Surface 3 (`popup.html?popup=true`) into a single-screen, zero-FOUC
    3-second Control & Ambient Health-Light Hub ([PopupNew.jsx](../../src/popup/PopupNew.jsx),
    [QuickHubBar.jsx](../../src/popup/QuickHubBar.jsx),
    [health-lights.mjs](../../src/popup/health-lights.mjs),
    [HealthLightsStrip.jsx](../../src/popup/components/HealthLightsStrip.jsx),
    [QuickSettingsTab.jsx](../../src/popup/components/QuickSettingsTab.jsx)) with
    zero embedded chat tab.
  - Introduced pure-data single-source [preset-metadata.mjs](../../src/browser-assistant/preset-metadata.mjs)
    with physical context inference (`input -> replacement/fast`,
    `selection -> chat/fast`, `page -> chat/deep`) and tightened the `content-script.js`
    production budget to `<= 80 KiB` (`74.10 KiB` measured after Wave 2 integration).

## Wave 3: Personal-OS pipelines, observability and sandbox defenses, docs reconciliation

- [x] **3A Personal-OS upstream sync pack and downstream Side Panel exits**:
  - Added the portable, secret-free Personal Sync Pack (`chatgptbox.personal-sync-pack`
    v1) in `src/config/personal-sync-pack.mjs` and the standalone CLI
    `scripts/build-personal-sync-pack.mjs` (`npm run pack:personal`) with
    idempotent Import/Export wired into
    [DataDiagnosticsPage.jsx](../../src/options/pages/DataDiagnosticsPage.jsx)
    while keeping `re2js` isolated out of core bundles.
  - Added three zero-dust Side Panel exits in `src/browser-assistant/personal-exits.mjs`
    (Research Context Packet, Drafts Reading Card with `drafts://` safe-length
    clipboard fallback and optional `outboundWebhookUrl`, and Source Candidate
    Capture with canonical URL stripping and optional `sourceInboxWebhookUrl`),
    wired into [PageContextBar.jsx](../../src/pages/IndependentPanel/PageContextBar.jsx)
    and [IndependentPanel/App.jsx](../../src/pages/IndependentPanel/App.jsx),
    alongside complete `en` / `zh-hans` / `zh-hant` i18n coverage and tests in
    `tests/personal-sync-and-exits.test.mjs`.
- [x] **3B ChatGPT Web degradation observability, sandboxed PDF, and prompt-injection boundary**:
  - Added non-secret ChatGPT Web silent-degradation telemetry in
    `src/services/clients/chatgpt-web/degradation-telemetry.mjs`
    (`chatgptWebHealthTelemetryV1`, 2-hour TTL), assessing OpenAI Sentinel PoW
    difficulty hex (3 leading zeros elevated, 4+ severe) and silent model
    substitution, surfacing non-blocking advisory warnings in the Popup `Engines`
    health light and [ChatgptWebTab.jsx](../../src/popup/components/ChatgptWebTab.jsx).
  - Isolated offline `pdfjs-dist` parsing inside a `null`-origin MV3 sandbox page
    (`src/pages/PdfSandbox/index.html`, `src/pages/PdfSandbox/sandbox-entry.mjs`,
    `PdfSandbox.html` in `manifest.json` `sandbox.pages` and `build.mjs`) bridged
    via transferable `ArrayBuffer` `postMessage` from
    [pdf-reader.mjs](../../src/services/pdf-reader.mjs).
  - Added indirect prompt injection data-boundary framing in
    `src/services/untrusted-context.mjs` (`<untrusted_web_context>` with closing-tag
    escaping) across multi-tab, PDF, webpage, and page-function material assembly,
    covered by `tests/wave3-observability-and-sandbox.test.mjs`.
- [x] **3C Documentation reconciliation**:
  - Reconciled [Architecture](../../ARCHITECTURE.md), [README](../../README.md),
    [README_CN](../../README_CN.md), [Design system](../design/DESIGN.md),
    [Browser assistant guide](../browser-assistant.md),
    [Product definition](../product/definition.md),
    [Product contracts](../product/contracts.md),
    [Browser assistant direction](../product/browser-assistant.md), and
    [Plans index](README.md); verified with `npm run docs:test && npm run docs:check`.
