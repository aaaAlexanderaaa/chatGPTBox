---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-28
---

# Conversation Cache Lifecycle

This document explains how ChatGPTBox stores, synchronizes, hydrates, and backs
up local conversation history for **ChatGPT Web** and **Gemini Web** (and how
their shared pacing policy and isolated storage boundaries work).

## Overview

ChatGPT Web and Gemini Web maintain separate, opt-in local conversation caches
in `Browser.storage.local` so users can search, browse, hydrate, and back up
conversation history without mixing remote engine histories into Box's own Side
Panel session list. Both engines share pure jittered RPM pacing and alarm
scheduling primitives in
[`src/services/history/sync-policy.mjs`](../src/services/history/sync-policy.mjs).
**Grok Web** does not use a local conversation cache; all `/grok/conversations*`
reads fetch live snapshots through the `grok.com` proxy tab.

## Data Stored

- **Conversation Index**: A list of all conversations with basic metadata (title, update time, etc.).
- **Conversation Snapshots**: The native conversation JSON, including message history, current node, and (for paginated responses) `page_info`.
- **Metadata**: Global cache state, including last synchronization timestamps.

## Synchronization Mechanism

The cache uses a safety-first, opt-in approach:

1. **Manual Full List Sync**: After history synchronization is enabled, a user can explicitly start a full list sync. It reads 100 conversations per request, applies the configured RPM limit, and saves every page immediately. It does not pre-download every conversation body.
2. **Optional Background Sync**: Automatic sync is off by default. Adaptive or fixed scheduling can be enabled; every scheduled run reads only the newest 100 active conversations.
3. **Event-driven Invalidation**: Actions that modify a conversation mark only its cached snapshot as stale. They do not start a full list scan.
4. **On-demand Refresh**: When a stale conversation is accessed via the UI or API, that conversation is immediately re-fetched.
5. **Rate-limit Safety Lock**: HTTP 429 stops the current history job, clears automatic scheduling, preserves completed pages, and remains locked until the user reviews the settings and unlocks it.

## Concurrent index updates

The background owns the single serialized read/merge/write queue for the
conversation index. Proxy list pages, snapshots and extension-page imports send
restricted mutations through `CHATGPT_WEB_CACHE_MUTATION`; acknowledged creates
and turn-status changes use the same owner locally. The router explicitly
registers the local writer in the Chromium MV3 background service worker;
DOM availability does not determine ownership. Snapshot index
messages contain metadata, not duplicated conversation bodies. Callers await
persistence before clearing their acknowledgement or reporting a page saved. A failed write
does not poison subsequent queue entries. Delayed list/snapshot metadata cannot
clear a newer locally acknowledged turn's running status.

This queue serializes index updates across extension contexts; body snapshots,
metadata, and continuation backups are written as separate storage keys. Import's
index merge reads the latest index inside that owner, while other imported keys
retain the idle-use requirement below. Local Box records and remote binding
snapshots have separate identities; cross-provider binding generations prevent
an old provider snapshot from resurrecting a discarded continuation.

Local Box session mutations also use a named background owner. A connection
switch declares its parent binding generation; an older window cannot replace
a later stored binding. Such a save fails visibly in the independent panel,
which offers reopening the stored conversation while retaining the current view.
This guards binding changes, not automatic merging of simultaneous transcripts
that still use the same binding: those writes replace the stored session in
queue order, so a later stale snapshot can overwrite same-generation updates.

Persisted-panel sends join this same queue before the provider starts. Admission
checks that the session still exists, validates its binding transition and saves
the chosen snapshot; a deleted or superseded session is rejected before dispatch.
The token-bearing start acknowledgement admits that request and lets the input
clear. A later connection switch does not cancel a request already admitted.
Retry admission retains the original completed record. A separate replacement
target lets API prompt context omit that answer while storage keeps it; only a
successful producer commits its replacement. Failed, stopped, incomplete and
rejected retries preserve the record on reopening. A new ordinary question or
connection choice clears that replacement intent.

Input drafts use `inputbox-draft:<draftKey>` in extension storage. Within one
live extension context, reads wait for prior queued writes and writes/removals
serialize by key. Edit versions prevent late loads or older saves from replacing
new typing or marking it saved. Explicit panel navigation/reopening awaits a
flush; failure keeps the view and draft. Blur, pagehide and unmount initiate a
final write. A delayed autosave checks the current edit/key and dirty flag when
it runs, so a cleared, admitted draft is not written back by its old timer.
Separate windows do not merge draft edits, and a process lost before
storage acknowledges the write has no durability guarantee.

## Gemini Web history library

Gemini Web stays completely separate from ChatGPT Web's cache keys and
exporters, and separates its write-safety journal from its opt-in local history
library:

- **Write-safety journal (`geminiWebRuntimeV1`)**: Owned exclusively by the
  background service, holding the salted account binding, up to three live
  writer tab bindings, uncertain-operation holds, and manual-review state; it
  never stores prompts, answers, or credentials. It has no expiry that silently
  releases an uncertain write. The [Gemini contract](gemini-web.md) owns its
  checked-document and explicitly unconfirmed recovery paths; neither replays
  the old request. Clearing browser extension storage removes local protection
  records without canceling or confirming any upstream write.
- **Isolated history storage keys**: Owned by
  [`src/services/clients/gemini-web/history-cache.mjs`](../src/services/clients/gemini-web/history-cache.mjs)
  under `Browser.storage.local`:
  - `geminiWebConversationIndex`: per-conversation metadata index (`id`,
    `title`, `pinned`, `updatedAt`, `firstSeenAt`, `lastSeenAt`, `hasSnapshot`,
    `completeness`, `messageCount`, `turnCount`, `lastHydratedAt`, `serverHead`,
    `responseId`, `nextCursor`).
  - `geminiWebConversationMeta`: sync/hydrate timestamps, cursors, adaptive
    interval, request statistics, `safetyLock`, `syncState`, `hydrateState`,
    and `hydrateFailures`.
  - `geminiWebConversationSnapshot:<conversationId>`: per-conversation
    normalized snapshot with chronologically ordered messages (`oldest ->
    newest`), `completeness` (`complete` or `partial`), `nextCursor`, and
    `pagesLoaded`.
- **Single-`readTab` sync and multi-page hydration**:
  [`src/background/gemini-web-history-sync.mjs`](../src/background/gemini-web-history-sync.mjs)
  routes every `MaZiqc` (pinned + unpinned list) and `hNvQHb` (detail turn)
  read through `geminiWebService`'s single dedicated `readTab` and
  `exclusiveRead` lock, never competing with Gemini's three concurrent write
  slots. Pacing uses the shared pure primitives in
  [`src/services/history/sync-policy.mjs`](../src/services/history/sync-policy.mjs)
  via
  [`src/services/clients/gemini-web/history-sync-policy.mjs`](../src/services/clients/gemini-web/history-sync-policy.mjs):
  jittered `1–20` RPM (default `6`), optional adaptive (`6–24` hours) or fixed
  (`1–168` hours) incremental sync, and `onlyWhenIdle` deferral whenever
  `hasActiveRuns()` is true. Body hydration follows `hNvQHb` `nextCursor` up to
  50 pages per conversation, deduplicates by `nativeTurnId` (preferring the
  richer/completed entry), and records honest `complete` or `partial` status.
- **Safety lock, account pause, and circuit breaker**:
  - HTTP `429` latches `safetyLock` (`reason: 'rate_limited'`), stops active
    history work, clears auto-sync alarms, preserves saved pages, and requires
    manual unlock in `Settings → Data, History & Diagnostics → Gemini Web
    History Library & Sync`. In the Toolbar Popup, this displays an amber
    `warn` light (`Gemini sync paused` / `History sync paused`) noting that
    normal chat still works.
  - Non-429 `accountPause`, sign-in prompts, or page-attention errors pause
    history sync with a clear error without falsely latching a 429 `safetyLock`.
  - Five consecutive non-429 hydration failures open the hydrate circuit
    breaker (`status: 'circuit_open'`) until manual reset or resume.
  - Service worker restarts reconcile stale `'running'` / `'pause_requested'`
    sync or hydrate states back to `'paused'`.
- **Streaming multi-volume backup and single-conversation export**:
  [`src/services/clients/gemini-web/history-transfer.mjs`](../src/services/clients/gemini-web/history-transfer.mjs)
  streams multi-volume JSON backups (`format: 'chatgptbox.gemini-web-history'`,
  `schemaVersion: 1`, 16 MiB volume target, 40-key chunked storage reads) and
  strictly strips `accountSalt`, `accountFingerprint`, tokens, cookies, and
  tab/document IDs. Idempotent, non-destructive merge import rejects mixed
  `exportId` volume sets, merges by `conversationId` preferring higher
  `updatedAt`, `complete` over `partial`, and higher `messageCount`, never
  deletes existing local conversations absent from the import file, and
  preserves the local browser's `safetyLock` and sync metadata. Extension-page
  index merges serialize through the background owner
  (`GEMINI_WEB_CACHE_MUTATION`), and partial-volume imports report missing
  volumes while leaving missing conversation bodies unhydrated
  (`hasSnapshot: false`) so they can be hydrated later. Single
  conversations export via `GeminiHistoryBrowser`
  (`src/components/GeminiHistoryBrowser/index.jsx`) as Markdown with YAML
  frontmatter (`source: gemini-web`, `conversation_id`, `url`, `title`,
  `pinned`, `updated_at`, `completeness`, `message_count`, plus a partial
  warning notice when incomplete) or JSON
  (`chatgptbox.gemini-web-conversation` v1).

## Long conversations

History reads follow the website's existing loading sequence:

1. Read `/backend-api/conversations/:id?num_turns=10&include_has_versions=true` for the newest page.
2. While `page_info.has_previous_page` is true, read `/backend-api/conversations/:id/messages?before=<start_cursor>&num_turns=10&include_has_versions=true`.
3. Prepend the older messages in their native order, deduplicate overlapping message IDs, and save the accumulated snapshot after every successful page.

The existing snapshot record holds `messages` and the server's `page_info`; there is no additional chunk format or independent paging protocol. Body backup applies the existing RPM gate to each request. Each page has its own request timeout, which starts after the RPM wait.

A 502, timeout, or Stop preserves successful pages. A subsequent read/body retry can continue from the native cursor when the cached conversation is still fresh. An updated conversation or explicit force refresh starts from the newest page. An `invalid_cursor` response permits one restart from the newest page, matching the website's behavior. Repeated cursors and invalid message IDs stop the load instead of silently completing it.

Only an unavailable initial pagination endpoint (HTTP 404/405) falls back to the legacy singular `/backend-api/conversation/:id` full-tree request. Auth errors, HTTP 429/502, and later-page failures do not trigger a full-tree fallback.

Native pages cover **the current branch**, including version indicators;
alternate branches are fetched on demand rather than downloaded upfront. Legacy full-tree snapshots retain their original mapping. The formatted history, library viewer, Markdown export, and settings statistics distinguish partial snapshots and current-branch coverage. Incomplete snapshots remain eligible for body backup even if the list update time is unchanged. Message traversal uses cycle detection without the former 256-node cutoff.

API reads with `userMessageId` or `assistantMessageId` select the requested branch using the native `include_message_id` parameter on the initial page. An explicit assistant ID takes precedence when both IDs are supplied, so regenerated answers remain selectable. A cache missing either requested ID is refreshed rather than reused, and cursor restarts preserve the selection. Anchored pages that exclude the server's current node do not replace the shared current-branch cache.

If an older page fails after a successful download, GET and answer refresh return that request's latest checkpoint with its own status, `history.complete: false`, and `cache.refreshError`. Refresh includes this metadata under `conversation` and can still read the resume stream. A failure before any new page is downloaded remains an error for refresh; it does not substitute an old cached answer. Full body backup and selected exports still require complete history.

## Export and Import

### Resource boundaries during large backups

The November 4 user report describes freezes/crashes after several hundred
conversations in a library of thousands. Inspection found that the generic
configuration hook retained snapshot storage events as configuration, and the
settings statistics reread every body on each progress event. These mechanisms
can amplify memory and work across open pages; the reporter's crash and exact
heap limit have not been reproduced.

Configuration consumers accept only declared configuration keys. Body snapshots,
indexes and job progress stay with their history owners. Live library statistics
read catalog metadata and key names, never all conversation bodies; coverage
without indexed metadata is shown as unknown. Refreshes are coalesced and have
at most one read in flight. Progress and Stop remain available during backup.
The backup still writes successful pages immediately and preserves its existing
RPM, HTTP 429 lock, and resume behavior.
The [November 4 evidence](evidence/2026-11-04-history-backup-and-functions.md)
records the regressions, controlled browser checks and resource-probe limits.

Full-file export reads one snapshot at a time and awaits the volume writer
before reading the next volume. It retains catalog metadata and the current
volume, rather than all raw bodies. Schema 2 and the importer remain unchanged.
A single unusually large conversation can exceed the volume target and still
requires memory for that snapshot. Export/import are not atomic snapshots of
concurrent history writes; use them while history jobs and chats are idle.

To prevent data loss and allow for migration, the cache can be exported and imported:

- **Export**: Creates schema-2 JSON volumes containing the local index, cached snapshots, metadata, and continuation state. Both settings **Export ChatGPT History** and API Server **Export Cache** use the same exporter. Export does not fetch missing remote history.
- **Import**: Merges volumes into the local cache, preserving native pagination cursors for incomplete snapshots. The former API Server version-1 cache exports remain readable.

Provider continuation snapshots retain both local session identity and binding
generation. Import preserves their composite keys rather than merging different
generations into one session entry. Clear removes that session's saved generations
and advances the authoritative local binding; a late old snapshot cannot restore
the cleared remote conversation.
If snapshot deletion fails after the binding commits, Clear keeps the new empty
conversation and reports the remaining cleanup so the user can retry it.
Surviving older bare-key entries remain readable only for a matching session
and generation. Import normalizes aliases before merging by freshness; a later
save writes the canonical key without letting an older alias replace the new
continuation position.
Conflicting conversation IDs within the same binding key are not combined with
each other's parent/message/WebSocket IDs.

Snapshot merges prefer the newer server revision. For the same revision, a complete snapshot wins over a partial one, a complete legacy tree wins over current-branch coverage, and a partial snapshot with more downloaded messages wins over a shorter one. Download time breaks equal-coverage ties; importing a recently interrupted copy does not discard history already cached locally.

### How to use:

Both history libraries live under **Settings → Data, History & Diagnostics**:

- **ChatGPT Web History Library & Sync**: Search the local list by title or ID, filter active/archived conversations, and page through results (reading metadata and storage keys rather than every cached body). Click a title to preview cached messages (20 at a time, newest first), load missing bodies on demand or resume partial caches with **Load remaining history**, and export or copy single conversations as JSON (compatible with the schema-2 importer) or Markdown (full loaded transcript). Use **Export ChatGPT History** / **Import ChatGPT History** for 16 MiB schema-2 multi-volume backups.
- **Gemini Web History Library & Sync** (`src/popup/components/gemini-web/*`, `src/components/GeminiHistoryBrowser/index.jsx`): Enable sync, run list sync or multi-page body backup at `1–20` RPM, search and filter cached conversations (`Pinned`, `Hydrated`, `Missing body`, `Partial`), preview transcripts, run single-conversation **Refresh from Gemini**, **Copy Markdown**, **Download Markdown** (with YAML frontmatter), **Download JSON**, or run **Export Gemini History** / **Import Gemini History** for 16 MiB `chatgptbox.gemini-web-history` v1 multi-volume backups.

## Risks and Limitations

- **Browser Storage**: The cache is stored in `Browser.storage.local`. If the browser's local storage is cleared, the cache will be lost.
- **Data Freshness**: While sync intervals and event-driven invalidation help, the cache may still be out of sync if changes occur in another browser tab or on another device.
- **Concurrent Import**: Import reads the existing cache and writes its merged result in batches. Import while history synchronization, content backup, and chats that update the cache are idle: a write between that read and the import write can be overwritten, including a newer body snapshot or continuation record. Index merges separately use the background owner described above. Import writes keys in batches rather than one atomic transaction, so keep the
original volume files if a write fails; remote conversations on ChatGPT are
unaffected.
- **Mixed Timestamp Imports**: Index merging does not yet normalize numeric Unix timestamps and ISO dates to the same unit. Older or mixed-format backups without a newer `lastSeenAt` can prefer older titles, archive flags, or list update times. Snapshot revision comparison separately normalizes seconds and milliseconds. Retain the original backup and verify list metadata after importing such files; v4.3.2 does not fix this boundary.
- **Performance**: File export measures records individually, then reads/writes one volume at a time, retaining the catalog and current volume. A single conversation or catalog can exceed the approximately 16 MiB target. Import and the explicit in-memory export helper still materialize their input; importing a very large cache can require substantial memory. The backup format is unchanged.
- **API Limits**: Full sync is deliberately opt-in and RPM-limited. Use a conservative RPM and leave automatic sync off if another client already accesses the account frequently.

## Troubleshooting

If a history cache seems stuck or inconsistent:

- Review synchronization status under **Settings → Data, History & Diagnostics** (**ChatGPT Web History Library & Sync** or **Gemini Web History Library & Sync**). Resume a paused sync/hydration job, reset an open hydrate circuit after reviewing failures, or unlock a job stopped by HTTP 429 after lowering its RPM.
- Use single-conversation refresh (**Refresh** / **Refresh from Gemini**) for a specific thread.
- Perform a manual **Export** followed by an **Import** when migrating history to a new browser profile.
