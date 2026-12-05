---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-01
---

# Gemini Web

For native-runtime maintenance, use the repository's
[Gemini adaptation skill](../.agents/skills/gemini-web-adapt/SKILL.md).
This contract owns behavior; the skill routes investigation, regression and
installation checks without extending account-test authorization.

## Model selection, timestamps, and history

The default Gemini Web selector is `gemini-4-neon-high` (`geminiweb/gemini-4-neon-high`),
targeting **4 Neon / High** (`THINKING_LEVEL_EXTENDED`). API, MCP, and common
engine-run callers may pass `thinkingEffort: "low" | "medium" | "high"`
(`THINKING_LEVEL_STANDARD`, `THINKING_LEVEL_MEDIUM`, `THINKING_LEVEL_EXTENDED`),
which applies and verifies that thinking level on the dedicated Gemini tab
(including reused owned tabs). When a request omits `thinkingEffort`, the adapter
follows the active model and thinking level selected on the Gemini page
(defaulting fresh extension-owned tabs to High thinking when available). Earlier
runs retain their recorded model and outcomes.

Gemini's converted native response contains a `timestamp` Date from the server
response's protobuf timestamp field; preserve it as `responseTimestamp` in final
result metadata and assistant history messages when valid. Public run
`createdAt`/`updatedAt` remain local lifecycle timestamps. Do not label their
difference or frontend event intervals as official thinking time (`thoughtDurationSec`
stays null when no official duration field is returned), and do not use timestamps
in place of request/turn identity or terminal-response evidence.

History uses the website's verified native read service, with explicit paging,
freshness and incomplete/unsupported content. Reads never submit prompts or
change the model. Pinned and ordinary conversations are both reachable.
Reopening a writer requires the pinned account, native conversation and completed
head to match in its new dedicated document; it never reconstructs a conversation
by sending its transcript as a new question.

Because the native client request ID is absent from historical requests, exact
recovery requires a produced-output identity associating the common run and
native request with the server turn (and response identity when available)
observed and persisted after acceptance. The previous head is only a continuation
input. Only a matching verified terminal read resolves its own submission hold;
Drafts keeps the same run/idempotency identity across uncertain acknowledgement
and Get. Earlier delivery records live in
[2026-11-12 Gemini Web](plans/2026-11-12-gemini-web.md) and
[2026-11-13 gap closure](plans/2026-11-13-gap-closure.md).

## Operation and account boundary

Gemini Web is off by default. Enabling it does not open a site, probe an account
or submit a question. `Engines & Models → Overview` enables the engine; the `Gemini Web` sub-tab owns its page
check, account-session instructions and recovery. An explicit page check reads the current website's readiness without sending a
prompt, and every submission re-checks readiness before running.

The first successful page check binds the current account using a random local
salt and a fingerprint of its native account label. Raw account labels remain
in the website context. A later account mismatch refuses work until the user
explicitly clicks **Rebind current account** in `Settings → Engines & Models → Gemini Web` (available when
no generation is active).
Rebinding keeps the selected document's owner identity while checking the
current account without the previous expected fingerprint. Existing native
context and document checks still apply.

The local selector `geminiweb/gemini-4-neon-high` identifies this adapter; it is
not a Google API model ID. When a request explicitly specifies a model or
thinking effort (`requireModel`/`requireThinking`), the adapter checks the
selected native model and thinking state before submitting; otherwise it follows
the page's current selection (defaulting fresh extension-owned tabs to High
thinking when available). It never reconstructs Google HTTP requests or bypasses
website checks.

In a fresh extension-owned blank tab, the adapter applies High through the
inspected native thinking-menu setter when that runtime supports it, then
checks the selected value. This handles the website resetting thinking to Low
on a new document. The setter chooses from the site's available options; an
unavailable High remains a refusal. It does not rewrite request fields or
change another model to a fallback. Existing manual tabs are not configured.

Keep the dedicated tab's model selection unchanged during a request. Native
preparation can be asynchronous: the adapter checks before invoking the handler
and verifies the model/High values in the resulting native request. A selection changed during that interval can already affect the native request;
it is reported and held without retry.

An extension conversation or page function reaches the background provider,
then an extension-owned Gemini tab. In the same pinned MAIN document, the
adapter fills the native input control and invokes its existing submission
handler once. That handler retains the website's input checks, request
construction, content-bound attestation and HTTP/streaming transport. There is
no hand-built Google HTTP request, copied cookie/token, synthetic Send event,
CAPTCHA bypass, fake input event or fabricated attestation.

This is a desktop Chromium integration for inspected runtimes and
structurally verified compilations discovered from public `gemini.gstatic.com`
bundles. Unconfirmed runtimes, missing document identity, mock service
instances, account changes, challenges, quota/errors, drafts, attachments and
active generation refuse further submission. Credentials remain in the
website's MAIN context (owned by the website); the extension receives the
salted account fingerprint, readiness, turn metadata, and output.

## Automatic compatibility for identifier changes

When Gemini ships a new obfuscated frontend build, `inspectGeminiPublicCompilation`
validates observed `gemini.gstatic.com` script URLs (single build version, safe
path) and selects the core runtime and application pair (`m=_b` plus `m=vLefie`
or `/exm=_b/`). `discoverStructuralGeminiContract` statically parses those
public bundles with Acorn (without executing website code) to locate the native
submission, attestation, model/thinking, and history anchors.

Core anchors are verified against the live DOM/service instances in MAIN before
invoking the native submission handler. Discovery is locale-agnostic and
decouples submission anchors from optional history anchors so a history bundle
change does not block chat. In `renderAnswer`, verified `nodeTypes` map known
structured blocks to inert HTML, while unknown `nodeType` values fall back to
visible plain text rather than discarding the answer.

Two recent static profiles are kept in
`src/services/clients/gemini-web/native-profiles.mjs` (separate from UI-facing
model config in `src/config/gemini-web.mjs`). Public bundle fetches stay
bounded (core units, 8 MiB limit, 12-second timeout) and document-scoped (never
persisted into trusted profiles). When an already-reused background read tab
still holds an older build and refuses with `GEMINI_RUNTIME_UNSUPPORTED`
(`dispatched: false`), `readImpl` retires that read tab once and retries on a
fresh read tab without touching writer tabs.

When automatic discovery refuses (for example after a structural refactor to
core submission anchors), `Settings → Engines & Models → Gemini Web` shows the public `Website build`
identifier and copy buttons for the two core bundle URLs and the offline
adaptation command `npm run gemini:adapt -- "<m=_b URL>" "<m=vLefie URL>" --write`
(which updates `src/services/clients/gemini-web/native-profiles.mjs`). For local
Chromium refreshes, `npm run build:extension:fast` builds only `build/chromium`;
full packaging uses `npm run build` / `npm run build:extension`.

## Submission, completion and recovery

The user's November 16 correction authorizes three independent concurrent Gemini
writes across extension, API, MCP and Drafts. Active and unresolved requests each
consume one of those slots. A fourth request is refused rather than queued;
another conversation may use a remaining slot while one result is unknown.
Appends to the same native conversation remain exclusive, including alternative
opaque references. The [concurrency delivery record](plans/2026-11-16-gemini-concurrency.md)
tracks implementation and acceptance of this replacement for global single-write
admission.

Each request has its own durable native submission record, acknowledged before
native preparation/submission. One serialized background owner merges state
updates without serializing generation waits, refuses invalid stored state
rather than guessing, and avoids sticky in-memory locks after transient storage
errors. A worker restart retains each uncertain record and blocks replay. Only
the background owns this state; UI and MAIN cannot clear it directly.
Known account changes, website challenges and error/account notices pause new
account writes across all slots. Other already-submitted requests keep their
own observation and recovery identities; no failure triggers another Send.

An observed account notice raises an immediate local submission fence. Pause
publication and not-yet-dispatched Send share a short gate that rechecks after
browser tab lookup and before MAIN dispatch. The gate ends when the browser call
is issued; awaiting that document's reply cannot block the other writers. An
already-dispatched MAIN call retains its original possibly-submitted protection,
including the website's asynchronous preparation/transport. A racing Stop does
not discard an observed account pause. Clearing it requires the existing native
review checks under the same gate.

The common owner counts the union of native reservations and protected common
runs, including records whose lease is missing. Only stable run/request and
original owner/document identity may merge two records into one slot. Unmatched
legacy records stay separately protected. An unresolved native request without
a known conversation ID also refuses continuation whose independence cannot be
established; fresh zero-turn independent writers may still use the other slots.

The extension invokes one native submission handler for a logical request;
Gemini's own transport handles retries and same-turn recovery internally. The
extension never invokes Send again after a timeout, disconnect, missing result,
or parse failure.

Correlate the newly observed native request ID with its response and terminal
action. Publish `started` only with matching native response evidence, and
`finalContent` only with the matching successful terminal action and complete
final response from the same native row. Do not match website DOM by question
text: Angular can rebuild an older same-text answer or render behind the native
final state. Convert known native text, code, list, table and layout blocks to inert HTML,
flatten inline annotations, and fall back to visible plain text for unknown
`nodeType` blocks rather than discarding the answer.

If the matching native success action arrives while Gemini is idle but no
response can be attributed to this request, allow two seconds for native state
delivery, then end observation as unconfirmed. Preserve the submission hold and
original run; do not wait the full generation deadline, use the parent answer,
or invoke Send again. This boundary was added after a November 14 live append
ended its native stream without an attributable response; that append is not
counted as successful continuation acceptance.

Observe native Send actions from preparation onward. An unexpected website/user
submission prevents the adapter from invoking its handler and retains the hold,
even if the draft/busy state subsequently looks unchanged. Stop wins until a
verified final result is synchronously published; after publication, it cannot
replace that result with a second terminal status. Journal cleanup follows the
completed publication; a failed cleanup can retain a hold without invalidating
the already verified result.

Stop ends local observation and attempts the matching native Stop action once.
Its acknowledgement does not promise remote cancellation. A challenge, native
failure, uncertain submission, Stop, lost document or observer failure preserves
a durable hold. Open Gemini to inspect the existing result, then click
`Allow new requests` in `Settings → Engines & Models → Gemini Web` (or `Release` on an individual
run in `Settings → Engines & Models → Overview` / `POST /runs/:runId/release`). Review runs in one
click without a second confirmation checkbox, checks that no generation or
account challenge is still active (when clearing an account pause), retires the
old binding, and allows new work without ever replaying the old prompt.
Releasing an individual run clears only that run's hold and lease without
clearing an active account pause. `Settings → Engines & Models → Gemini Web` also provides
`Close idle Gemini tabs` and `Rebind current account` controls.
Account review checks native readiness separately from the saved submission
pause. It clears the captured pause only after the native checks succeed and
no newer pause was observed, then updates the connection's readiness.
A check that positively fails before native preparation/submission
does not claim an uncertain write occurred and need not create a hold.

The Gemini settings review goes through the common engine runtime. Only after
the native review succeeds does that owner release the engine's durable write
lease, retire uncertain continuation bindings and record permission for new work.
API, MCP, and Drafts require releasing both the native hold and the common
engine write lease through Settings review. The old run retains its submission
status and unknown outcome; review never replays it.
Manual review excludes live writes and racing new admissions, clearing only the
captured old requests after their native checks succeed. A failed native check
or required acknowledgement still awaiting confirmation leaves the
corresponding write protection in place. Exact readonly recovery can run beside
unrelated writers and releases only its own matched hold and lease.

Text submissions and continuation use a verified native head. A refreshed or
reopened document is checked against the original account, conversation, server
turn and response before its native input handler can run. Earlier bindings that
only recorded a client ID cannot be guessed back after document loss; open their
native history to establish a fresh reference. Regeneration and attachments
remain unsupported. Up to three writer tabs and one separate readonly history
tab are retained. Reads never refresh or navigate a writer; closing a tab does
not delete its website history.

When new work needs a writer and all three retained tabs are present, only a
hidden, verified completed writer may be retired. Recheck the pinned account,
original document, unchanged conversation/server/response head, idle state and absence of
a draft before closing it. Active or held writers, foreground tabs, changed
documents/heads and drafts remain untouched. If no safe candidate exists, ask
the caller to close a finished tab. Reopening a retired conversation uses native
history and verifies its head again. Manual review retires uncertain bindings
while leaving their pages open for inspection.
Missing response identity refuses automatic retirement. Exact recovery may mark
only its own now-completed, unreserved writer as a candidate; the same fresh
document/head checks still apply before it is closed.
Explicit idle-tab cleanup and account-change cleanup use these same checks.
Empty owned writers and read tabs can close after a fresh zero-turn, no-draft,
idle check in the original document. Failed checks and failed browser closes
retain the page. If an old history tab has an unsupported website version, the
owner leaves it open and performs the read once in a fresh tab if that retained
tab had previously completed a history read. Repeated failures on the fresh page keep the same read tab open instead of
treating it as empty.

Gemini's successful navigation can remove the fragment used to mark a newly
created writer. After refresh, a tracked writer may use its canonical conversation
URL only with a fresh pinned-account/conversation/server-head check. MAIN requires
that same path and native head (plus a known response ID), with no active turn or
draft, before configuration/connection. Blank new conversations require their creation marker; unmarked pages are never
claimed.

A new independent request may reuse an extension-owned blank writer after fresh
account, zero-turn, no-draft and idle checks. Its local binding is changed durably
before native configuration/preparation; later guards still check the document
and empty native state. Drafts, attachments, active work, existing history and the
separate read tab are not reused this way. No prior question is replayed. This
also prevents a local runtime refusal from consuming another empty tab on every
explicit attempt; an unknown runtime is still refused.

## External clients and verification limits

The authenticated gateway's explicit Gemini model uses the same provider via
`ApiServer.html`; it must never run ChatGPT uploads, projects or history for that
request. Legacy chat-completions requests remain independent, with the same durable
Gemini hold and no automatic replay. Native history and continuation are exposed
through `/engines/geminiweb/conversations*` and common runs, with exact readonly
recovery of recorded server turns. Drafts' common actions (with the `:g` prefix)
consume those interfaces. No provider-specific `ask_gemini` tool is needed. Existing ChatGPT
defaults and `ask_chatgpt` remain at their owners.

The [engine contract](engine-contract.md) exposes verified native-head append
through the common run interface. `ask_engine(engine_id="geminiweb", query=...)`
uses that same engine after enabling `Allow external API access` in
`Settings → Engines & Models → Overview`. API, MCP, and Drafts share that single per-engine toggle
(covering generation, append, history, and recovery). Account/native-head
binding, one native invocation, and the durable hold remain required boundaries.

Synthetic tests cover the local guards and event handling; live account trials
cover the exact build and flow observed in each record
([2026-11-12 trial](plans/2026-11-12-gemini-web.md#user-authorized-brave-installation-and-one-live-trial),
[corrected single-response trial](plans/2026-11-12-gemini-web.md#correction-after-the-users-runtime-check-clarification),
[November 14 delivery](plans/2026-11-13-gap-closure.md#real-gemini-and-drafts-evidence)).
On a website challenge or rate limit, stop account-bound testing instead of
switching identities, models, transports, or prompts. Disable Gemini Web to
roll back the adapter while keeping any unresolved submission record until
checked on the website.

For maintenance, distinguish local adapter mismatches from provider errors: a
runtime/profile mismatch stops before spending any Gemini submission and reports
as a local adapter diagnostic. Within an authorized trial, inspect the public
bundles and live read-only state, update the mapping, and continue while keeping
all prerequisite checks and single-invocation holds intact.
