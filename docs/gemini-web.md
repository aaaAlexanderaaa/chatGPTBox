---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-28
---

# Gemini Web

For Gemini Web maintenance, use the repository's
[Gemini adaptation skill](../.agents/skills/gemini-web-adapt/SKILL.md).
This contract owns behavior; the skill routes investigation, regression and
installation checks without extending account-test authorization.

## Model selection, timestamps, and history

Gemini Web exposes the models available on the signed-in account, discovered
during **Check Gemini page** and stored in `geminiWebAccountModels`:

- `gemini-4-neon-high` (**4 Neon**, default selector `geminiweb/gemini-4-neon-high`)
- `gemini-4-carbon-high` (**4 Carbon**)
- `gemini-4-hydrogen` (**4 Hydrogen**)
- `gemini-helium` (**Helium**)
- `gemini-auto` (**Auto**)

API, MCP, and common engine-run callers may pass any of these local selectors
(or aliases such as `gemini-4-carbon-medium`) and an optional
`thinkingEffort: "low" | "medium" | "high"`. Before submission on an
extension-owned tab, the zero-debugger DOM driver opens Gemini's public mode
picker and Thinking level submenu via public DOM/ARIA clicks to apply and verify
the requested model and thinking level. Unavailable models or thinking levels fail
closed before sending; the adapter never silently downgrades to another model.
Earlier runs retain their recorded model and outcomes.

Gemini's wire response carries a protobuf timestamp pair; preserve it as
`responseTimestamp` in final result metadata and assistant history messages when
valid. Public run `createdAt`/`updatedAt` remain local lifecycle timestamps, and
`thoughtDurationSec` stays null when Gemini returns no official duration field.

History reads use Gemini's same-origin `batchexecute` RPCs (`MaZiqc` for
conversation lists and `hNvQHb` for conversation turns) using public page config
from `window.WIZ_global_data` (`SNlM0e`, `cfb2h`, `FdrFJe`).
Reads never submit prompts or change the model. Pinned and ordinary
conversations are both reachable. Reopening a writer requires the pinned
account, native conversation and completed server head to match before
continuing.

Exact recovery requires a produced-output identity associating the common run
and native request with the server turn (`r_...`) and response identity
(`rc_...`) observed and persisted after acceptance. The previous head is only a
continuation input. Only a matching verified terminal read resolves its own
submission hold; Drafts keeps the same run/idempotency identity across
uncertain acknowledgement and Get. Earlier delivery records live in
[2026-11-12 Gemini Web](plans/2026-11-12-gemini-web.md) and
[2026-11-13 gap closure](plans/2026-11-13-gap-closure.md).

## Operation and account boundary

Gemini Web is off by default. Enabling it does not open a site, probe an account
or submit a question. `Settings → Engines & API` enables the engine; the
`Gemini Web` sub-page owns its page check, model detection, account rebinding
and hold recovery. An explicit page check reads the current website's readiness
and available account models without sending a prompt, and every submission
re-checks readiness before running.

The first successful page check binds the current account using a random local
salt and a SHA-256 fingerprint of its visible Google Account link label in the
page DOM. Raw account labels remain in the website context. A later account
mismatch refuses work until the user explicitly clicks **Rebind current account**
in `Settings → Engines → Gemini Web` (available when no generation is
active).

This integration uses `scripting` (`chrome.scripting.executeScript` in `world:
'MAIN'`) without requesting `chrome.debugger`. Credentials remain
in the website's MAIN context (owned by the website); the extension receives
only the salted account fingerprint, readiness, available model selectors, turn
metadata, and Markdown output.

## Public DOM and batchexecute transport

<a id="automatic-compatibility-for-identifier-changes"></a>

Gemini Web interacts only with stable outer boundaries instead of Angular/NgRx
Closure internals or `chrome.debugger` (live A/B testing on 2026-12-06 proved
that attaching `chrome.debugger` triggers Google BotGuard/WAA soft-refusals
returning canned "language model" replies on `gemini.google.com`):

- **Write path (public DOM/ARIA controls, zero debugger)**:
  [`dom-driver.mjs`](../src/services/clients/gemini-web/dom-driver.mjs) drives
  the editor (`execCommand('insertText')` with paragraph fallback), Send/Stop
  buttons, and mode/thinking menus using public ARIA/DOM landmarks in the
  pinned MAIN document. When Gemini restores unsent text across newly opened
  tabs into a hidden extension-owned writer (never an active foreground tab,
  unowned tab, busy tab, or attachment), `page-driver.mjs` snapshots matching
  `localStorage` draft entries inside MAIN, clears the restored text before
  writing the prompt, and restores the proven user draft key after Gemini
  accepts the turn (or cleans up its own unsubmitted prompt on pre-send abort).
  Because Chromium suspends `requestAnimationFrame` on
  never-painted background tabs,
  [`page-driver.mjs`](../src/services/clients/gemini-web/page-driver.mjs)
  keeps writer tabs `autoDiscardable: false` and, if a hidden tab has not yet
  flushed the request after clicking Send, briefly activates it inside its
  window (without raising OS window focus) until Gemini starts generating and
  then immediately restores the user's previous tab. Gemini's own frontend runs
  BotGuard, builds the request, and owns the HTTP/streaming transport.
- **Read path (DOM stability + authoritative `hNvQHb` enrichment)**:
  `dom-driver.mjs` tracks visible Stop / `Answer now` / loading indicators and
  reads rendered `message-content` Markdown only (never scraping transient
  thinking/search banners). Once generation stops and DOM Markdown stays stable
  for 2.5 seconds, `page-driver.mjs` queries same-origin `batchexecute`
  (`hNvQHb`, parsed by [`wire-parser.mjs`](../src/services/clients/gemini-web/wire-parser.mjs))
  to attach authoritative `serverTurnId`, `responseId`, `responseTimestamp`, and
  raw server Markdown (falling back to the stabilized DOM Markdown if `hNvQHb`
  is temporarily unavailable, without ever resending).
- **Output format**: Native responses and history messages return clean
  `markdown` (stripping internal `[cite: ...]` markers and placeholder image
  URLs). Legacy `safe-html` payloads remain supported in `output-format.mjs`
  for existing records.

The older Closure AST/profile sniffing stack (`structural-contract.mjs`,
`native-profiles.mjs`, `scripts/adapt-gemini-build.mjs`) was retired on
2026-12-05 because Google's minified Angular bundles rotated internal property
names and NgRx structures too frequently.

## Submission, completion and recovery

Three independent concurrent Gemini writes share the account across extension,
API, MCP and Drafts. Active and unresolved requests each consume one of those
slots; a fourth request is refused rather than queued. Appends to the same
native conversation remain exclusive, including alternative opaque references.
See [Gemini concurrency](plans/2026-11-16-gemini-concurrency.md).

Each request has its own durable native submission record, acknowledged before
preparation/submission. One serialized background owner merges state updates
without serializing generation waits, refuses invalid stored state rather than
guessing, and avoids sticky in-memory locks after transient storage errors. A
worker restart retains each uncertain record and blocks replay. Only the
background owns this state; UI and MAIN cannot clear it directly. Known account
changes, website challenges and error/account notices pause new account writes
across all slots. Other already-submitted requests keep their own observation
and recovery identities; no failure triggers another Send.

An observed account notice raises an immediate local submission fence. Pause
publication and not-yet-dispatched Send share a short gate that rechecks after
browser tab lookup and before issuing the native Send click. The gate ends when
the click is dispatched; awaiting the response cannot block the other writers.
A racing Stop does not discard an observed account pause. Clearing it requires
review checks under the same gate.

The common owner counts the union of native reservations and protected common
runs, including records whose lease is missing. Only stable run/request and
original owner/document identity may merge two records into one slot. An
unresolved native request without a known conversation ID refuses continuation
whose independence cannot be established; fresh zero-turn independent writers
may still use the other slots.

The extension clicks Send once per logical request (`GEMINI_ALREADY_INVOKED`
guards against duplicate invocation). Gemini's own transport handles retries and
same-turn recovery internally. The extension never clicks Send again after a
timeout, disconnect, silent abort, missing result, or parse failure.

`prepare` and `send` re-check `user-query` counts, editor text, and Stop button
state before clicking Send; any unexpected external submission blocks our Send
click while retaining the hold. Stop wins until a verified final result is synchronously
published; after publication, Stop cannot replace that result with a second
terminal status. Journal cleanup follows the completed publication; a failed
cleanup can retain a hold without invalidating the already verified result.

If wire completion arrives while Gemini is idle with no attributable response,
the driver waits 2.5 seconds before ending observation as unconfirmed
(`GEMINI_RESULT_UNCONFIRMED`), preserving the hold rather than waiting the full
45-minute timeout or reusing the parent answer.

Stop ends local observation and clicks Gemini's Stop button once via public DOM
controls when visible. Its acknowledgement does not promise remote cancellation.
A challenge, upstream error, uncertain submission, Stop, or lost document
preserves a durable hold. Open Gemini to inspect the existing result, then click
`Allow new requests` in `Settings → Engines → Gemini Web` (or `Release`
on an individual run in `Settings → Local API & MCP` /
`POST /runs/:runId/release`). Review runs in one click, checks that no
generation or account challenge is still active (when clearing an account
pause), retires the old binding, and allows
new work without replaying the old prompt. Releasing an individual run clears
only that run's hold and lease without clearing an active account pause.
`Settings → Engines → Gemini Web` also provides `Close idle Gemini tabs`
and `Rebind current account` controls.

Up to three writer tabs and one separate readonly history tab are retained.
Reads never refresh or navigate a writer; closing a tab does not delete its
website history. Newly created or reloaded writer and history tabs do not block
on `tab.status === 'complete'` (`window.onload`) once navigation has reached
`gemini.google.com/app`; instead they verify DOM/session readiness directly
(document parsed, editor/account/mode picker or `WIZ_global_data` mounted, and
existing turns rendered on continuation) so a slow or hung subresource cannot
stall sending or history reads. The readonly history tab is kept
`autoDiscardable: false`, reloaded automatically if Chromium discards it, and
reloaded in place once if a reused history tab hits a stale `WIZ_global_data`
token or 401/403 before pausing the account. Slow background-tab hydration wakes
the hidden tab without latching an account pause unless an actual sign-in prompt
is visible; **Check Gemini page** also probes models and reports ready when the
open Gemini tab contains only a text draft (no attachment and not generating).

When new work needs a writer and all three retained tabs are present, reclaim
first checks hidden verified completed writers with recorded `conversationId`,
`serverTurnId`, and `responseId` after fresh account, document, unchanged
conversation/head/turnCount, idle, and no-draft checks. If none qualifies, it
attempts a read-only `history.read` backfill on hidden DOM-fallback completed
writers (keeping them open if server turn/response IDs still cannot be verified)
and then reclaims unreserved hidden zero-turn blank tabs left from pre-send
failures.

A new independent request may reuse an extension-owned blank writer after fresh
account, zero-turn, no-draft and idle checks. Its local binding is changed
durably before configuration and preparation; blank new conversations require
their creation hash (`#chatgptbox-gemini-<ownerId>`) and unmarked pages are
never claimed.

## Local history library, sync, hydration, and backup

Opt-in Gemini Web history storage, synchronization, body hydration, and backup
live under `Settings → Data, History & Diagnostics → Gemini Web History Library
& Sync` (reachable directly from the quick link in `Settings → Engines → Gemini
Web`).

- **Single read tab, zero write-slot contention**: The background controller in
  [`src/background/gemini-web-history-sync.mjs`](../src/background/gemini-web-history-sync.mjs)
  always routes list and detail reads through `geminiWebService` and
  [`src/background/gemini-web-history.mjs`](../src/background/gemini-web-history.mjs),
  reusing the single dedicated `readTab` and `exclusiveRead` serialization. It
  never opens extra Gemini tabs and never competes with Gemini's three
  concurrent write slots.
- **Shared RPM pacing and scheduling**: Pacing reuses the pure primitives in
  [`src/services/history/sync-policy.mjs`](../src/services/history/sync-policy.mjs)
  through
  [`src/services/clients/gemini-web/history-sync-policy.mjs`](../src/services/clients/gemini-web/history-sync-policy.mjs).
  History synchronization is off by default (`geminiWebHistorySyncEnabled:
  false`, `geminiWebHistoryAutoSyncMode: 'off'`). Enabled jobs use jittered
  RPM pacing (`1–20`, default `6` RPM), optional adaptive (`6–24` hours) or
  fixed (`1–168` hours) incremental runs, and `onlyWhenIdle` deferral whenever
  Gemini has active writes (`hasActiveRuns() === true`).
- **List sync and multi-page chronological turn hydration**: List sync pages
  through `MaZiqc` (pinned and unpinned conversations), persisting each page
  and cursor immediately so paused runs can resume without restarting. Body
  hydration follows `hNvQHb` `nextCursor` up to `50` pages per conversation,
  merges pages oldest-to-newest, deduplicates overlapping turns by
  `nativeTurnId` (preserving the richer or completed entry), and honestly marks
  snapshots as `complete` or `partial` (retaining `nextCursor` when capped or
  interrupted).
- **Failure boundaries**:
  - **HTTP 429 `safetyLock`**: Any rate-limit error immediately stops the active
    history job, clears automatic sync alarms, preserves already-saved pages,
    and requires manual unlocking in `Data, History & Diagnostics`. In the
    Toolbar Popup, this surfaces as an amber `warn` light (`Gemini sync paused`
    or `History sync paused`) linking directly to `Data, History & Diagnostics`,
    while normal Gemini chat remains usable.
  - **Separate non-429 `accountPause` handling**: Account pause, sign-in
    prompts, or page-attention errors pause history sync cleanly without
    falsely latching a 429 `safetyLock`. Engine-level chat blockers continue to
    surface separately as the red `Gemini paused` alert.
  - **Hydrate circuit breaker**: Five consecutive non-429 hydration failures
    open the hydrate circuit (`status: 'circuit_open'`) until the user reviews
    failed entries and manually resets or resumes.
- **Isolated storage, streaming multi-volume backup, and browser UI**: Per-conversation
  state stays in isolated `Browser.storage.local` keys
  (`geminiWebConversationIndex`, `geminiWebConversationMeta`,
  `geminiWebConversationSnapshot:<id>`) owned by
  [`src/services/clients/gemini-web/history-cache.mjs`](../src/services/clients/gemini-web/history-cache.mjs),
  separate from `geminiWebRuntimeV1` and ChatGPT Web's cache.
  [`src/services/clients/gemini-web/history-transfer.mjs`](../src/services/clients/gemini-web/history-transfer.mjs)
  streams portable multi-volume JSON backups (`chatgptbox.gemini-web-history`
  v1, 16 MiB volume target, 40-key chunked reads, strictly stripping
  `accountSalt`, `accountFingerprint`, tokens, cookies, and tab/document IDs)
  and performs idempotent, non-destructive merge imports (rejecting mixed
  `exportId` volumes, warning when backup volumes are missing while keeping
  missing bodies unhydrated for later hydration, serializing extension-page
  index merges through `GEMINI_WEB_CACHE_MUTATION`, preferring newer
  `updatedAt`, `complete` over `partial`, and higher `messageCount`, never
  deleting existing local conversations absent from the file, and preserving
  local `safetyLock` and sync metadata). The
  embedded `GeminiHistoryBrowser` (`src/components/GeminiHistoryBrowser/index.jsx`)
  and settings panels (`src/popup/components/gemini-web/*`) provide search,
  status filters (`Pinned`, `Hydrated`, `Missing body`, `Partial`), preview,
  single-conversation **Refresh from Gemini**, **Copy Markdown**, **Download
  Markdown** (with YAML frontmatter and a partial notice when incomplete), and
  **Download JSON** (`chatgptbox.gemini-web-conversation` v1). See
  [Cache lifecycle](cache-lifecycle.md#gemini-web-history-library) for full
  storage and merge rules.

## External clients and verification limits

The authenticated gateway's explicit Gemini model selectors (`gemini-4-neon-high`,
`gemini-4-carbon-high`, `gemini-4-hydrogen`, `gemini-helium`, `gemini-auto`) use the same
provider via `ApiServer.html`. Legacy chat-completions requests remain
independent, with the same durable Gemini hold and no automatic replay. Native
history and continuation are exposed through `/engines/geminiweb/conversations*`
and common runs, with exact readonly recovery of recorded server turns. Drafts'
common actions (with the `:g` prefix) consume those interfaces.

The [engine contract](engine-contract.md) exposes verified native-head append
through the common run interface. Both `ask_gemini(query=...)` and
`ask_engine(engine_id="geminiweb", query=...)` use that same engine after
enabling `Allow external API access` in `Settings → Local API & MCP`. API, MCP,
and Drafts share that single per-engine toggle.

Unit tests cover wire parsing (`StreamGenerate`, `processSession`, `MaZiqc`,
`hNvQHb`), zero-debugger page driver flows, DOM fallback, serialization
self-containment, and background holds/concurrency. On a website challenge or rate limit, stop
account-bound testing instead of switching identities, models, transports, or
prompts. Disable Gemini Web to roll back the adapter while keeping any
unresolved submission record until checked on the website.
