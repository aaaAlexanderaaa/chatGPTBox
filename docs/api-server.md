---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-28
---

# API Server Bridge

ChatGPTBox ships with a local API gateway that lets compatible clients use web
engines through the extension. Standard completions currently route to ChatGPT
Web, Grok Web, or the explicit Gemini Web selector; custom conversation APIs
have different coverage, as documented below. DeepSeek Harness was retired to
git history.

The [engine contract](engine-contract.md) owns shared operations and exposure.
The gateway now serves `/engines/*` and `/runs/*` through one background runtime.
Legacy ChatGPT (`/chatgpt/conversations*`) and Grok (`/grok/conversations*`) routes remain compatibility aliases. Their native ID and JSON
formats, defaults and existing idempotency keys remain supported. During this
compatibility transition, unversioned standard completions retain their previous
thinking-transcript continuation; `X-ChatGPTBox-Engine-Contract: 1` selects an
independent prompt transcript. Neither profile grants native system-role or tool
execution semantics. A breaking default switch is separate release work.

The gateway has two layers:

- The local Node.js server in [`scripts/api-server.mjs`](../scripts/api-server.mjs)
- The extension bridge page in [`src/pages/ApiServer/App.jsx`](../src/pages/ApiServer/App.jsx)

Unless you changed the host or port, all examples below use the default local gateway at `http://127.0.0.1:18080`.

The supplied September ChatGPT Web streaming/resume protocol is studied in
[`docs/chatgpt-web-stream-resume.md`](./chatgpt-web-stream-resume.md). That dated
reference does not replace the current [gateway recovery boundary](#at-most-once-writes-and-bounded-recovery)
or current extension code.

## Common engine interface

Enable a web engine in `Settings → Engines & API`, then toggle `Allow external API access`
under `External engine access` in `Settings → Local API & MCP` for that engine. API, MCP, and Drafts share the
gateway API token, caller identity, and that per-engine external access switch
(internal-only operations like delete/feedback remain extension-only). Turning
external access or the engine off blocks new operations; the original caller can
still read/stop/recover/release its existing runs.
The bridge connection, engine adaptation and account/page readiness are distinct.

| Request | Behavior |
| --- | --- |
| `GET /engines` | Registered externally visible engines, supported operations, schemas, shared grants, caller-specific `effectiveOperations` and known readiness; no login probe |
| `GET /engines/:id/models?refresh=true` | Adapter model catalog with source, freshness and availability |
| `POST /engines/:id/runs` | Register independent generation or explicit append; accepts optional `Idempotency-Key` for deduplication; returns `202` and `runId` |
| `GET /runs/:runId` | Local snapshot only, including whether the final body is still available |
| `GET /operations/:id` | Read the original gateway operation by idempotency key or operation ID after a lost receipt; no submission. The old `/chatgpt/operations/:id` path remains an alias |
| `POST /runs/:runId/recover` | Exact readonly recovery if adapted; never resubmits input |
| `POST /runs/:runId/cancel` | Record local Stop and attempt the matching native cancellation once; remote cancellation is not assumed |
| `POST /runs/:runId/release` | Release the write lease and native hold for a single unconfirmed/ended run without resending its prompt |
| `GET /engines/:id/conversations` | Granted native history; list entries include an opaque reference |
| `GET /engines/:id/conversations/:ref` | Fresh detail and a verified continuation reference/revision; appending requires a detail-verified reference |

For example, POST `/engines/geminiweb/runs` with a fresh idempotency key:

```json
{"contractVersion":1,"operation":"generation.start","input":{"prompt":"Explain the trade-offs in the supplied proposal."}}
```

For append, use `operation: "conversation.append"` and
`conversation: {"ref": "<verified reference>", "expectedRevision": 1}` from the
most recent result/detail. An unavailable or changed binding fails without
creating another conversation. Gemini history and reopening use its verified
native history service and server head. Exact Gemini recovery requires a persisted
server turn identity; the client-only ID is absent from historical requests.
Grok exact recovery remains unadapted.
An unsupported Gemini runtime refuses the
operation; capability errors never redirect to another provider. Gemini lists
use `cursor`/`limit`, include pinned and ordinary conversations, and support an
exact native `conversationId` filter for rebinding a recovered run. Detail pages
have `nextCursor`; every page still checks the current native head.

A receipt confirms local registration, not provider acceptance. Only
`phase: settled`, `outcome: completed` and an available `result` permit a success
body. `preview` never substitutes for a final answer. Results include format
and version. The extension runtime retains supported native HTML/GenUI internally;
HTTP API endpoints default to `markdown` output (converting native `safe-html`
and embedded GenUI widgets to Markdown while leaving surrounding Markdown and
code fences intact). Clients that render portable HTML, such as Drafts Preview,
must opt in explicitly with `?format=safe-html` (or `X-ChatGPTBox-Output-Format: safe-html`,
JSON body `format: "safe-html"` on `/runs/:runId/recover` and `/chatgpt/conversations/:id/refresh`,
or `output_format: "safe-html"` on `/v1/chat/completions`). Invalid or conflicting
format values return `400` without dispatching a write. Final bodies are bounded
in memory (30 finished runs); durable metadata and protected identities are
separate. After a worker restart, reads report unknown or recoverable state,
not a fresh execution. Unsupported recovery returns a typed capability error.

The bridge uses `chatgptbox-engine/1` for both transports. Upgrade the gateway
and extension together and reconnect: incompatible private wire messages are
refused before submission. Old public HTTP clients do not need to implement
this bridge protocol. Queued writes retain their original installation identity;
clearing or reinstalling extension storage never permits replay.

`/v1/models` uses the same enabled/exposed adapter catalogs, with source and
availability metadata. It no longer invents an available static fallback.

## Startup

1. Open the extension settings.
2. Go to `Settings → Local API & MCP` and click `Open Bridge Console`.
3. Turn on `Enable API Server Bridge` on that page.
4. Start the local server:

```bash
npm run api-server
```

5. Copy the `Bridge token` the server prints on startup into the `Bridge token` field on the bridge page.
6. Read the separate API token from `~/.chatgptbox/gateway-api-token` and configure your HTTP client to send `Authorization: Bearer <API token>`.
   Paste the same API token into the bridge page's `API token` field so its Server Health panel can make authenticated HTTP requests. ChatGPT Web history browsing, sync, and backup now live in `Settings → Data, History & Diagnostics` (reachable via the quick link on `ApiServer.html`).
7. In `Settings → Local API & MCP → External engine access`, toggle `Allow external API access` for each web engine you want to expose. Upgrades retain full external grants. Engines with an older restricted operation list require you to enable this toggle again because it now grants all supported external operations, including private history reads.
8. Keep the bridge page open.
9. Sign in to the websites of the web engines you want to use. The default examples below use ChatGPT Web.

### macOS login services

After pairing the bridge and starting API/MCP once to create their token files,
install both as per-user LaunchAgents:

```bash
npm run services -- install
npm run services -- status
```

Fresh installations bind to `127.0.0.1` on ports `18080` (API) and `18081` (MCP),
matching the manual server defaults (override with `--api-port` / `--mcp-port`).
For an explicitly chosen remote-client setup, add `--host 0.0.0.0`, following
the authentication and trusted-network requirements below. Reinstalling without
options retains any previously installed host and ports and refreshes the
absolute Node and checkout paths.
Run the installer again after moving the checkout or removing its Node version.

[`scripts/macos-services.mjs`](../scripts/macos-services.mjs) installs
`local.chatgptbox.api.plist` and `local.chatgptbox.mcp.plist` under
`~/Library/LaunchAgents`. Both start at user login and launchd restarts exited
processes, with a ten-second throttle. The services use the existing
`~/.chatgptbox` token files and ledger; no tokens are embedded in the plists.
They run directly under the installed Node executable, without a terminal or
shell startup files. The installer refuses an occupied port rather than
terminating an unrelated process.

```bash
npm run services -- restart
npm run services -- stop
npm run services -- start
npm run services -- uninstall
```

`stop` also disables login startup until `start` or `install` enables it again.
`uninstall` removes the two LaunchAgents and retains tokens, records and logs.
Restarting interrupts active connections; observe known runs instead of
resending an uncertain write. Each service writes private console logs to
`~/.chatgptbox/<api|mcp>-service.<out|err>.log`; these console logs are not
automatically rotated. The existing bounded gateway process log remains in use.

These services start after user login. Browser-based operations still require
the browser, an enabled bridge page, and logged-in engine websites. An API
`/health` response of `503` means the Node process is running while the browser
bridge is offline.

### Unexpected exits and bridge disconnections

`Extension bridge disconnected (WebSocket)` means the browser connection closed.
The Node.js server keeps listening, and the extension can reconnect. `/health`
returns `503` while the bridge is absent and `200` when it is connected.

Malformed request URLs or encoded conversation IDs return `400`. Invalid bridge
messages are ignored over WebSocket. An unexpected HTTP handler failure ends
that request; an unexpected WebSocket message-handler failure closes that
bridge. Neither restarts the server or replays an upstream write. Existing
uncertain-write recovery still applies.

On startup the server prints its PID, Node.js version and process-log location.
`~/.chatgptbox/gateway-process.log` records startup, listening, catchable termination
signals, fatal exception locations and exit codes as JSON lines. `--data-dir`
also relocates this log. The log and its single `.1` backup each have a 1 MiB
limit and private file permissions. The logger does not collect request URLs,
headers, prompts or answers, drops the exception-message prefix, and redacts
gateway tokens from retained stack frames. Custom exception stacks may contain
other private data. Node's ordinary fatal stderr output is separate and may
contain exception details. Inspect and redact both logs before sharing them.
If the process log cannot be written, the server warns and still writes
lifecycle events to stdout.

To investigate another failure, retain the last lifecycle records and terminal
output, compare the PID with the startup record, and check whether the HTTP port
still accepts connections. `SIGINT`, `SIGTERM` and `SIGHUP` are logged before normal
signal termination. Fatal exceptions remain fatal; diagnostics do not keep a
possibly damaged process running. `SIGKILL`, power loss, and OOM kills terminate the process before an in-process
exit record can be written; if a startup has no preceding exit record, check OS
or power logs. Manually launched processes stay exited until restarted; the
optional macOS login services above restart automatically via launchd.

The [November 6 investigation](evidence/2026-11-06-gateway-process-exits.md)
records controlled crash reproductions and the limits of the historical diagnosis.

## Bridge Authentication

The bridge channel carries every prompt and every answer, so it is gated on a shared token: without it the gateway refuses the WebSocket upgrade with `401`, and any web page that tries to connect to `ws://127.0.0.1:18080/bridge` is rejected on its `Origin` as well.

The token is generated on first run and stored in `~/.chatgptbox/gateway-bridge-token`, so it stays stable across restarts and only needs to be pasted into the bridge page once. To set it yourself:

```bash
npm run api-server -- --bridge-token <token>
# or
CHATGPT_GATEWAY_BRIDGE_TOKEN=<token> npm run api-server
```

The token is accepted as a `?token=` query parameter, an `X-Bridge-Token` header, or an `Authorization: Bearer` header.

The client API uses a **different** bearer token, stored in `~/.chatgptbox/gateway-api-token` or supplied with `--api-token` / `CHATGPT_GATEWAY_API_TOKEN`. Every non-bridge HTTP endpoint, including `/health` and `/v1/chat/completions`, requires it. The paired extension page can use its bridge token from its own extension origin. The gateway no longer returns wildcard CORS: it reflects only the paired extension origin or origins explicitly set in `CHATGPT_GATEWAY_ALLOWED_ORIGINS` (comma-separated). An allowed browser origin still needs the API token. Non-browser clients can send the bearer token without an `Origin` header. The server also checks the `Host` header to limit DNS rebinding when bound to loopback.

For the shell examples below, load the API token first:

```bash
export CHATGPT_GATEWAY_API_TOKEN="$(cat ~/.chatgptbox/gateway-api-token)"
```

If you need to open the bridge page manually, run this in the extension service worker console:

```js
chrome.tabs.create({ url: chrome.runtime.getURL('ApiServer.html') })
```

## Request Flow

1. Your client sends an HTTP request to the local gateway.
2. The gateway forwards the request to the extension bridge over WebSocket.
3. The bridge forwards the versioned operation to the background engine runtime, which checks current authorization and invokes the selected adapter.
4. The adapter reaches its native website transport; only a verified final result becomes a successful completion response. Standard SSE keeps the connection alive while the bridge observes that run.

## Client HTTP Endpoints

### Drafts engine selection

On 2026-11-15 the user selected note prefixes instead of an engine picker for
the common Drafts actions. At the beginning of an unbound note, `:c ` selects
ChatGPT and `:g ` selects Gemini; no prefix selects ChatGPT. A prefix may also
occupy its own first line. Only this leading selector is removed from a new
question. Unknown selectors fail visibly before HTTP rather than defaulting to
another engine. Selectors elsewhere, including Waiting Reply, remain user text.

The source registry owns these aliases and supported adapter operations. Lists,
new questions and preparation such as Project/photo selection use this rule.
Persist the selected engine with the generated note when preparation, a list or
a request is saved. Subsequent Get, Send and More use that binding. Existing
version-2 and recognizable legacy ChatGPT notes bind to ChatGPT; version-3
Gemini notes retain their existing engine identity and controls. A conflicting
leading selector, unknown/damaged header or unsupported operation stops before
HTTP and keeps the original note. A bound conversation cannot change engines.
Use a new note for another engine. List accepts an empty/selector-only note or
an existing generated list; it cannot overwrite a conversation or unsent text.
Version 2 itself remains the implicit ChatGPT binding, without a new required
field. Reads and new operations follow the currently configured gateway URL.
An unresolved ChatGPT text or photo send retains its original `gatewayUrl` with
its frozen key and request. Send can replay that key only at the saved address;
a different or missing address permits observation through Get. This includes
Mac (`127.0.0.1`) and iPhone (LAN/VPN) aliases until Get recovers the original
receipt. The URL records the destination, not a durable gateway identity; keep
the original gateway ledger when changing processes or addresses.

On 2026-11-16 the user requested readable note beginnings and a single command
for frequent updates after initialization. New saves put the document's versioned
state in a trailing HTML comment; the title, list and transcript remain first.
The common router reads both the former leading comment and the trailing form,
normalizing only its in-memory adapter input. Pending identities, complete
original payloads and provider bindings retain their meaning. Duplicate or
misplaced document-state comments stop processing and preserve the note.

The optional macOS shared-library installation keeps five small actions that load
maintained code from Drafts' iCloud script library using native `require`.
`npm run drafts:update` regenerates and copies scripts and the offline Preview
template, then switches a local version pointer after all assets are written.
An unchanged Preview input set reuses its generated template. Each execution
loads one version; the updater retains the preceding code version. This command
updates code and templates only. Existing Credential and shared settings remain
the owners of authentication and preferences. Routine updates run no regression
suite or provider requests and require no action-import UI after initialization.
The [Drafts guide](drafts/README.md) owns the initial import and operator command.

Common entry names do not equalize capabilities: photos and Projects remain
ChatGPT-only, with Project selection limited to a note before its first send;
older native pages remain Gemini-only. Get observes the original operation and
never sends a question. Send preserves the adapter's complete original request,
idempotency identity and pending-turn protection. Upgrade does not rewrite an
unresolved request into another engine or protocol.

Drafts actions send HTTP to this gateway, which forwards through
`ApiServer.html` to the existing background/provider owner. Client-side prefix
selection uses the existing gateway authorization and native provider protocols.
The [Drafts guide](drafts/README.md) owns installation and usage steps.

### Drafts shared settings

On 2026-11-15 the user approved **More → 设置** to remove repeated edits to
copied action scripts. The common List/Get/Send/More actions read one versioned
settings file in `iCloud Drive/Drafts/ChatGPTBox/settings.json`. The settings
window edits the gateway URL, ChatGPT model override and inclusion of ChatGPT
thinking blocks. An empty URL retains the address in the existing shared
`ChatGPTBox Gateway` credential (or its loopback default); an empty model keeps
the extension/new-conversation and existing-conversation defaults. The thinking
switch controls displayed reasoning, not model thinking effort. Gemini keeps its
native model/settings behavior. Preview remains independent and offline.

The API token stays in that existing Credential, outside the file, note and
packages. The settings window provides its reset instructions. Replacing action
packages retains both settings and credentials; older per-script customizations
must be entered once in the settings window. Import the common network actions
together so an older copy cannot ignore the shared preferences.

Opening, cancelling or saving settings makes no HTTP request and never changes
the current note, its engine binding or frozen pending request. Reads and new
operations use the configured URL; unresolved ChatGPT sends retain the address
restriction described in [Drafts engine selection](#drafts-engine-selection).
Changing model or display
preferences does not change a saved operation's original payload or key;
Get/recovery continue to use the adapter's existing recovery semantics.

When `settings.json` does not exist yet, network actions fall back to the
default preferences (`http://127.0.0.1:18080` or the Credential's URL, extension
default model, thinking blocks hidden) so first-time users can start immediately.
Unreadable or malformed existing `settings.json` still stops visibly so corrupt
files are not silently ignored; **More → 设置** can repair and replace them.
Saving validates all fields and writes `settings.json` directly via Drafts'
`FileManager.writeJSON` without leaving a staging file behind.

### Image inputs and ChatGPT Projects

The bridge accepts up to four JPEG, PNG or WebP images per request, each no larger
than 8 MiB. These limits apply to this gateway, independently of the official
OpenAI API. Remote image URLs and arbitrary file attachments are not supported.

For an OpenAI-compatible client, pass the usual user content array to
`POST /v1/chat/completions`:

```json
{
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "Describe this meal and give approximate portions." },
        { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,<IMAGE_BYTES>" } }
      ]
    }
  ],
  "stream": false
}
```

The gateway validates the bytes and dimensions, then sends the images to the
extension. The signed upload URL comes from ChatGPT; authentication stays in the
ChatGPT page. The extension waits for `file.processing.file_ready` for the exact
file before constructing a `multimodal_text` user message; readiness requires
that exact event rather than EOF or upload completion. Signed blob uploads
omit cookies and never receive the ChatGPT page's authentication headers.

Upload compatibility (2026-10-16): the native uploader identifies AWS destinations
by the case-insensitive `X-Amz-Algorithm` query parameter. Other direct storage
destinations, including Azure's `oaiusercontent.com` aliases, receive
`x-ms-blob-type: BlockBlob`, `x-ms-version: 2020-04-08`, and the image MIME type in
`x-ms-blob-content-type`. Server-provided upload headers override these defaults
case-insensitively. Estuary multipart uploads retain the native page headers as a
plain object because the native fetch wrapper copies them with object spread.
Image processing accepts both the native NDJSON stream and older SSE responses,
including events split across transport chunks. Both formats still require
`file.processing.file_ready` with the exact uploaded file ID; processing completion
or EOF alone never permits submission.
After a content-script injection succeeds, subsequent upload/processing errors
are preserved rather than being replaced with a site-permission error.

If upload fails before the message is submitted, the compatible API returns
`dispatched: false` and releases its idempotency key so a manual retry can upload
again. Non-streaming requests return HTTP 503; streaming requests report the
same error in the SSE stream. Both retain `x-should-retry: false` to prevent an
automatic SDK retry. A timeout or lost acknowledgement remains ambiguous unless
the extension explicitly confirms that no message was submitted.

For Drafts and clients that need resumable preparation, first stage the image:

```text
POST /chatgpt/attachments
Authorization: Bearer <API token>
Content-Type: application/json

{"name":"lunch.jpg","data_url":"data:image/jpeg;base64,<IMAGE_BYTES>"}
```

Alternatively use `{"name":"lunch.jpg","mime_type":"image/jpeg","base64":"<IMAGE_BYTES>"}`.
The `201` response contains `id`, `name`, `mimeType`, dimensions, size and
`expiresAt`, but never the photo bytes. Identical bytes produce the same attachment
ID, so a lost upload acknowledgement can be retried. Staging works even while the
extension is disconnected. `GET /chatgpt/attachments/:id` reads this metadata.

Then send to a new or existing conversation, using the same custom endpoints and
optional `Idempotency-Key` as text sends:

```text
POST /chatgpt/conversations
Idempotency-Key: <one ID for this meal>

{"query":"Analyze this meal; give ranges and uncertainties.","attachments":["img-<SHA256>"],"project_id":"<Project ID>"}
```

`POST /chatgpt/conversations/:id/messages` accepts the same attachment fields.
Requests containing attachments, a Project, or `async: true` return `202` with
an `operationId` immediately. Read `GET /chatgpt/operations/:operationId` (or use
the original idempotency key in place of the operation ID) until `phase` is
`accepted`. Its `result.conversationId` and `result.messageId` then use the existing
conversation and turn-status read APIs. `accepted` means the message was
acknowledged; it does not mean the answer is complete.

| Phase                                            | Meaning                               | Recovery                                                                    |
| ------------------------------------------------ | ------------------------------------- | --------------------------------------------------------------------------- |
| `preparing`, `uploading`                         | No user message has been submitted    | Get reads progress; repeated Send keeps the same operation                  |
| `interrupted`, `failed` with `dispatched: false` | Preparation stopped before submission | Explicit Send with the same key/request resumes preparation                 |
| `sending`                                        | The only message write is in flight   | Wait and read the operation                                                 |
| `accepted`                                       | An acknowledgement is available       | Read the exact conversation/message from `result`                           |
| `ambiguous`                                      | Submission may have succeeded         | Inspect the original conversation; never submit a replacement automatically |

The gateway persists the submission boundary before forwarding the message. A
restart during upload permits explicit preparation recovery; a restart during
submission is uncertain and cannot replay the message. Keep the text, attachment
IDs, Project and model unchanged for a retry. Changed photos are a different
request even if the accompanying text is identical. Operation lookup is an
authenticated local read and does not contact ChatGPT.

For an ambiguous follow-up with a known conversation ID, Drafts Get also reads
that conversation using the operation record's `operationId` as `user_message_id`
and `force_refresh=true`. Only that exact user message confirms submission;
an older question with the same text does not. A confirmed turn resumes normal
answer collection and preserves newly edited text. Missing messages and failed
reads retain the original operation. A new conversation whose ID was never
acknowledged still needs manual inspection; it is never automatically resent.

`GET /chatgpt/projects` lists accessible owned Projects with a pagination cursor;
pass `?cursor=...` for later pages. `project_id` selects an existing Project when
creating a conversation, including text-only conversations. An existing
conversation inherits its Project; an explicit conflicting Project is rejected
before submission. The extension verifies the selected resource is a Project and
passes its identity through conversation initialization, preparation and sending.
This does not create, move, share or change Project instructions.

On October 15, 2026, the current [official client module](https://chatgpt.com/cdn/assets/698524.5a976aea8c.js)
still identifies Project resources with `gizmo_type: "snorlax"`. Both the Project
list and selected-Project validation use that value; ordinary GPT resources
with `gizmo_type: "gpt"` are excluded. Synthetic regression cases cover the native
sidebar/detail structures and image preparation after Project verification.
Project listing uses the official default of 20 resources per page and follows
the returned cursor instead of requesting an unsupported larger page.

Staged photos stay under `~/.chatgptbox/gateway-attachments` with private file
permissions. They expire after seven days; expired files are removed on a later
upload. Storage is capped at 256 MiB. The HTTP request limit is 48 MiB.
`--data-dir <path>` / `CHATGPT_GATEWAY_DATA_DIR` selects a different directory for
tokens, operations and staging, useful for an isolated test instance. These photos
are staging copies, not a permanent photo library. Missing or expired photos fail
before the message write. Retain the original until the message is acknowledged.

The standard completion endpoint waits for the final answer and keeps its
existing retry contract. The custom operation API above is the recovery path for
Drafts; its preparation state is not inferred from conversation `pending` flags.

### `POST /v1/chat/completions`

OpenAI-compatible chat completions endpoint.

- Supports `stream: true` and `stream: false`
- Works with standard OpenAI clients using their API-key/Bearer-token setting
- Requires a non-empty `messages` array
- Defaults to model `gpt-6-thinking` with `xhigh` thinking effort (sent as `max` for Chat Thinking) if `model` and effort are omitted. Explicit per-request overrides are preserved. Chat GPT-6 Pro is `gpt-6-pro` (quota-limited); Work / TPP uses `gpt-6-astra-wm` and other `*-wm` slugs.
- Accepts `reasoning_effort` or `thinking_effort` per request with `min`, `standard`, `extended`, `xhigh`, or `max`; both are forwarded as ChatGPT Web `thinking_effort`
- Returns `markdown` by default across ChatGPT Web, Grok Web, and Gemini Web, converting native `safe-html` and GenUI widgets to Markdown; opt into `safe-html` explicitly with `?format=safe-html`, `X-ChatGPTBox-Output-Format: safe-html`, or body `output_format: "safe-html"`. The response sets `X-ChatGPTBox-Output-Format` to the applied projection format.
- ChatGPT model slugs pass through to ChatGPT's backend, including `auto` and new model slugs not yet in the extension's local config. Explicit Grok (`grok-chat-*` / `grokweb/*`) and Gemini (`gemini-*` / `geminiweb/*`) selectors route to their respective web adapters.
- Request bodies exceeding 48 MiB return HTTP `413` JSON (`dispatched: false`) without forwarding to the extension.

Minimal request:

```bash
curl http://127.0.0.1:18080/v1/chat/completions \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-6-thinking",
    "reasoning_effort": "max",
    "messages": [{"role": "user", "content": "Hello"}],
    "stream": false
  }'
```

Streaming request:

```bash
curl http://127.0.0.1:18080/v1/chat/completions \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-6-thinking",
    "reasoning_effort": "max",
    "messages": [{"role": "user", "content": "Summarize this page"}],
    "stream": true
  }'
```

Common errors:

- `400` invalid JSON or missing `messages`
- `409` the write result is uncertain, or the same key was used with a different request
- `503` extension bridge is not connected
- `500` upstream bridge or ChatGPT Web request failed

#### Gemini Web completions

Enable `Gemini Web` under `Settings → Engines & API`, then use `Check Gemini page` in its `Gemini Web` sub-page
after signing into Gemini. Requests default to `model: "gemini-4-neon-high"` (or
`geminiweb/gemini-4-neon-high`, and accept `gemini-*` / `geminiweb/*` selectors
following the active model on the Gemini page). Omit effort to follow the active
Gemini page selection (defaulting fresh dedicated tabs to High), or pass
`thinkingEffort` / `reasoning_effort` / `thinking_effort` as `"low"`, `"medium"`,
or `"high"`. Image and Project inputs are rejected before dispatch.

The originating `ApiServer.html` page forwards this selector through the
background Gemini provider to a dedicated native Gemini document. No ChatGPT
upload, history or conversation API runs for this request. Standard messages
are formatted into one text prompt for a new independent completion. There is
no history replay through this legacy completions route. Native history and
explicit append use the common `/engines/geminiweb/conversations*` and run
interfaces. Both the MCP `ask_gemini` alias and generic `ask_engine` tool select
Gemini using the same external engine toggle. Common Drafts actions route Gemini
notes through these
interfaces and ChatGPT notes through their retained ChatGPT compatibility
endpoints. Their prefix and engine-binding behavior is described above.

Common Gemini final results expose a valid native response instant as
`result.metadata.responseTimestamp`; assistant history messages expose
`responseTimestamp`. These are ISO timestamps, not official thinking durations.
Live and subsequent native history values may differ for the same turn; see
[Gemini timestamp limits](gemini-web.md#model-selection-timestamps-and-history). Use native
turn identity to correlate results, not this time field.
Run `createdAt` and `updatedAt` are local lifecycle timestamps.

Both streaming and ordinary completions wait for the verified final native
result. Gemini HTML snapshots can change while generating, so the append-only
SSE stream receives one final content chunk, with gateway heartbeats while
waiting. Stop, partial output and disconnection are errors rather than successful
final completions. The extended thinking deadline applies.

The [Gemini account and recovery contract](gemini-web.md) also applies here:
one extension native invocation per request, website-owned transport recovery,
three independent active or unresolved Gemini slots, and a durable hold for each
uncertain or interrupted request. Same-native-conversation appends remain exclusive.
One unknown run consumes one slot; a fourth request is refused without queuing.
Known account notices or challenges pause new writes across all slots. Check
the existing result on Gemini before explicitly allowing new requests. Do not
change the dedicated tab's model during submission. At most three owned tabs
are retained. New work may retire a hidden, unchanged completed writer after fresh
account/head/idle/no-draft checks; otherwise close a finished tab explicitly.

### At-most-once writes and bounded recovery

The protocol contract is:

- Standard OpenAI-compatible endpoints use the normal API-key bearer header; no additional private fields are required.
- If supplied, an idempotency key must have 1–200 characters after trimming and
  contain no control characters. An invalid key is rejected with HTTP 400 before
  dispatch; it never downgrades a standard request to an unkeyed write.
- The gateway dispatches each inbound write request to ChatGPT Web at most once. It never
  automatically re-submits that write after a timeout, transport failure, bridge disconnect, or
  missing acknowledgement.
- `/chatgpt/conversations*`, `/grok/conversations*`, and `/engines/:engineId/runs` accept an
  optional `Idempotency-Key`; when supplied, the same key and payload return the recorded result or
  uncertain state without contacting the web provider again. The Drafts actions always persist and
  send an `Idempotency-Key` before HTTP submission.
- Keys belong to a single gateway's ledger, so checking another gateway leaves
  the original request's status unresolved. Drafts Get can recover a text send
  by reading `/chatgpt/operations/:key` and then the exact conversation and
  message from its accepted receipt, including a first send with no saved
  conversation ID. Missing or ambiguous receipts preserve the saved key, request
  and user text; Get can still observe a known follow-up conversation without
  starting a new write.
- A separate retry of a standard request is a new request and cannot be safely deduplicated by the
  gateway. Standard clients should decide explicitly whether to retry an `ambiguous_dispatch` error.

Conversation create/follow-up acknowledgements require explicit provider
acceptance or nonempty normal output. A session binding or progress packet alone
does not confirm submission.

Network failures, timeouts, HTTP errors, bridge disconnects, and missing acknowledgements after
dispatch are reported as `ambiguous_dispatch` with `retryable: false`.

The gateway reports `dispatched: false` only when the authenticated request
owner explicitly rejects the write before submission (such as failed initial
authentication or native pre-send validation). Missing dispatch notices or
failed recovery reads stay ambiguous. Polling an ordinary operation reports
`phase: sending, pending: true` only while this gateway process still owns its
active execution. Restarted or unresolved writes remain ambiguous.

Resolved operations retain their keys for seven days. Ambiguous writes and
acknowledged engine runs without a verified final disposition do not expire
automatically; final state reads update their metadata without storing another
answer body. Capacity (2,000 keyed operations) never evicts a protected key. At
saturation a new key fails with `OPERATION_LEDGER_FULL` before submission while
existing keys remain recoverable. Wait for expiry or resolve existing operations
instead of clearing the ledger or changing keys. Restart retains the same
protection.

Custom conversation write state is persisted under `~/.chatgptbox/gateway-operations.json`.
Standard unkeyed requests are not written to that ledger. The initial `/f/conversation` POST is the
write and stays at-most-once after dispatch. `/f/conversation/resume` is a reconnectable read: the
gateway may POST it again with an event `offset` (up to 12 times). After resume retries are
exhausted or resume cannot start, recovery falls back to the existing conversation poll
timeout/interval.

ChatGPT Web may attach visualization metadata or resolve citations after the first text arrives.
Its `stream: true` responses therefore keep the SSE connection alive with heartbeat comments,
then send the complete answer as a content delta followed by `stop` and `[DONE]`. This avoids
publishing text that would later need to be replaced by HTML. The extension's own chat display
can still receive intermediate snapshots.

Once streaming has begun, an error event closes the stream without a success `stop` or `[DONE]`.
Non-monotonic final snapshots are reported as errors instead of silently returning truncated text.

History synchronization for ChatGPT Web and Gemini Web has a separate safety
policy: any HTTP `429` immediately stops that engine's history job, clears its
automatic scheduling, preserves pages already stored, and requires manual
unlocking in `Settings → Data, History & Diagnostics` before history sync can
run again (without blocking normal chat).

### `GET /v1/models`

Returns the models available through the gateway.

The endpoint reads the common engine catalog, then each enabled and externally
available adapter's model catalog. Entries include their engine, source,
checked/expiry time and availability. A catalog error omits that engine's entries;
a bridge error fails the request. There is no hardcoded available-model fallback.
ChatGPT refreshes its native catalog; Grok uses its account-probe cache and
Gemini its page-check state, both honestly marked unknown when not freshly
observed.
Opening `/v1/models` does not submit a question.

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" http://127.0.0.1:18080/v1/models
```

### `GET /status`

Fast status probe for bridge connectivity.

Example response fields:

- `status`
- `bridge_connected`
- `bridge_type`
- `pending_requests`

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" http://127.0.0.1:18080/status
```

### `GET /health`

Detailed diagnostics endpoint.

Returns:

- server host/port and uptime
- bridge transport and connection status
- total request/error counters
- pending request count
- request timeout settings
- troubleshooting steps when the bridge is disconnected

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" http://127.0.0.1:18080/health
```

### `GET /chatgpt/conversations`

Returns the locally cached ChatGPT conversation list from the extension.

Reading this endpoint does not implicitly contact ChatGPT. History synchronization is disabled by default and must be enabled in the extension settings before `force_sync=true` can run. A manual full sync is RPM-limited, saves each completed page immediately, and does not pre-download every conversation body. Optional automatic synchronization fetches only the newest 100 active conversations per run.

If a history request receives HTTP 429, the extension stops the task, clears automatic scheduling, and keeps the pages already saved. History automation remains locked until the user reviews the settings and unlocks it manually.

The cache uses incremental upserts:

- new active IDs are appended to the list index; their full snapshots are fetched on demand
- missing upstream IDs are kept locally instead of being deleted
- changed `update_time` / `async_status` / `is_archived` values update the cached list entry

The response still uses the upstream-style list shape (`items`, `total`, `limit`, `offset`), but the source is the local browser cache rather than a fresh upstream proxy call.

Each item also includes an explicit `pending` flag. A locally accepted create or follow-up marks its conversation pending; a successful final answer clears it for that exact turn. Stream errors and partial text do not count as completion. Saving a fresh conversation detail updates the list status and timestamp too. Manage ChatGPT Web history browsing, sync, and backup in `Settings → Data, History & Diagnostics`; reading this endpoint returns the local list, and `force_sync=true` requests a new upstream list sync.

Query parameters:

- `offset`
- `limit`
- `order`
- `is_archived`
- `is_starred`
- `force_sync`

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" "http://127.0.0.1:18080/chatgpt/conversations?offset=0&limit=100&order=updated&force_sync=true"
```

Typical response fields include:

- `items`
- `total`
- `limit`
- `offset`
- `source`
- `cached_at`

### `GET /chatgpt/conversations/:id`

Returns a normalized conversation snapshot from the local browser cache by default.

When the cached list entry shows a newer `update_time` or different `async_status`, the gateway overlays the latest status immediately and attempts to fetch a fresher snapshot before responding.
After a successful detail fetch, the fetched status takes precedence over the index captured before the request, and `cache.stale` is `false`.
This endpoint can contact ChatGPT on a cache miss or stale snapshot. Use `GET /chatgpt/conversations/:id/turns/:messageId` for repeated local-only status checks.

Optional query parameters:

- `user_message_id`
- `assistant_message_id`
- `think`
- `force_refresh`
- `format` (`markdown` by default; pass `format=safe-html` or header `X-ChatGPTBox-Output-Format: safe-html` for portable GenUI/HTML output used by Drafts Preview)

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" "http://127.0.0.1:18080/chatgpt/conversations/<conversation-id>?think=true"
```

`user_message_id` anchors the snapshot to one turn: the `messageId` returned by `POST /chatgpt/conversations` or `POST /chatgpt/conversations/:id/messages`. When the snapshot contains that user message, `message`, `query`, and the top-level thought timing describe only that turn:

- If the user message has no assistant beneath it yet, `message` is `null` and the thought timing fields are `null`. The previous turn's answer is never reported in its place.
- `messages` includes the anchored turn even while `current_node` still points at the previous answer.
- If the user message is not in the snapshot at all (ChatGPT has not stored the send yet), the anchor cannot narrow anything and the snapshot follows `current_node` as if no anchor were given. Check `messages` for the anchored id to tell this case apart, and poll again later.

Without `user_message_id` the snapshot follows `current_node` as before.

Native paginated reads pass the requested message ID as `include_message_id` when selecting the branch. If both message IDs are provided, `assistant_message_id` takes precedence so a specific regenerated answer can be retrieved. A cached branch missing either requested ID is not reused.

ChatGPT's numeric conversation async status is preserved as `asyncStatus`.
`4` means `UNREAD`, not an active generation; legacy `2` means finished.
Neither value makes `pending` true. Streaming/realtime values and unknown
non-null statuses remain pending. A non-pending conversation still needs the exact user-message match and a
nonempty final assistant reply before recovery or Drafts Get releases its
awaited turn. The November 16
[website module](https://chatgpt.com/cdn/assets/200429.b3f88f116c.js)
declares `UNREAD: 4` separately from streaming/realtime
and handles it in completion recovery; the older checked-in native reference
also names legacy `2` as `DEPRECATED_FINISHED`.

An older-history download failure does not discard successfully downloaded messages or overwrite their status with an older list entry. The response retains those messages, reports `history.complete: false`, and exposes the failure in `cache.refreshError`; this is usable answer evidence, but not a complete history backup.

The response includes fields such as:

- `conversationId`
- `title`
- `query`
- `queryMessage`
- `messages` (assistant entries also carry `thoughtDurationSec` / `thoughtDurationText` / `thoughtDurationLabel` for their own turn)
- `thoughtDurationSec` / `thoughtDurationText` / `thoughtDurationLabel` (thinking time of the turn that produced `message`, for example `90`, `"1m 30s"`, and `"Thought for 1m 30s"`)
- `thinking` when `think=true`
- `defaultModel`
- `currentNode`
- `asyncStatus`
- `pending`
- `message`
- `cache`

Thinking time is a per-turn property, so every assistant entry in `messages` carries its own value and the top-level fields describe the turn that produced `message`. They do **not** require `think=true`.

Timing prefers ChatGPT's official fields: `metadata.finished_duration_sec`, then the page sentence in `metadata.finished_text` (`Worked for 2 minutes 30 seconds`, `Worked for 2分30秒`, or the older `Thought for …`). Those can sit on a `reasoning_recap` node or on the visible answer. A turn normally also has a `thoughts` node spanning the same window, so deriving a duration from node timestamps would report that turn twice and is not used as a fallback. When no official field is present, the duration fields are `null` rather than an estimate.

`thoughtDurationText` is the compact display form (`12s`, `1m`, `1m 30s`). `thoughtDurationLabel` is ChatGPT's own sentence — the segment's `finished_text` verbatim when the turn has a single timed segment, otherwise `Thought for <duration>`.

`thinking` is best-effort data extracted from ChatGPT Web reasoning-related nodes such as `thoughts`, `reasoning_recap`, and reasoning metadata that are present in the conversation snapshot. When requested, each entry also includes `durationSec`, `durationText`, `finishedDurationSec`, `finishedText`, and `reasoningStartTime`.

### `POST /chatgpt/conversations`

Starts a brand-new ChatGPT conversation from a user prompt and returns as soon as the gateway knows the new `conversationId`. The assistant response continues in the browser after the HTTP response returns. Poll the local turn-status endpoint below for its final answer.

JSON body:

- `query` or `message`
- `model` (optional)

When omitted, the extension uses its ChatGPT Web default from `src/config/limits.mjs`.

Optional header: `Idempotency-Key` (recommended when retrying after network drops). The Drafts client generates and persists this value before it
sends the request, so retrying the same Drafts action does not create another conversation.

Example:

```bash
curl -X POST http://127.0.0.1:18080/chatgpt/conversations \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"query":"Start a new thread from this note"}'
```

The response includes:

- `conversationId`
- `messageId` (the id of the user message that opened the thread; pass it back as `user_message_id` on `GET /chatgpt/conversations/:id` to anchor the snapshot to this turn)
- `defaultModel`
- `createdAt`
- `pending`
- `query`

### `POST /chatgpt/conversations/:id/messages`

Before submission, the extension reads the newest remote conversation page to
select its current parent. A failed background network read tries the dedicated
proxy page even when a cached snapshot preserved that read's error. If the fresh
read still fails or only stale cached evidence is available, it reports an unsent
failure instead of branching from an old parent.
For a completed merged answer at `currentNode`, its native
`continuationMessageId` is the send parent. That visible node and its verified
continuation identify the same head; an older anchored answer cannot authorize
this substitution. A genuinely changed head still fails before submission; concurrent edits from
another client are detected on the next fresh read.

Sends a follow-up user message into an existing ChatGPT conversation and returns as soon as ChatGPT acknowledges it. The answer keeps generating in the browser after the HTTP response returns. Collect its final answer with the local turn-status endpoint below.

JSON body:

- `query` or `message`
- `model` (optional, defaults to the conversation's default model when present)
- `think` (accepted for compatibility, but ignored: this route returns an acknowledgement rather than a snapshot)

Optional header: `Idempotency-Key` (recommended when retrying after network drops). The Drafts client stores one key in the waiting-reply metadata
and reuses it if the same send action is retried.

Example:

```bash
curl -X POST http://127.0.0.1:18080/chatgpt/conversations/<conversation-id>/messages \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"query":"continue from the cached thread","think":true}'
```

The response includes:

- `conversationId`
- `messageId` (the id of the user message just sent; pass it back as `user_message_id` on `GET /chatgpt/conversations/:id` to anchor the snapshot to this turn)
- `createdAt`
- `pending` (always `true`; the answer has not been generated yet)
- `query`

### `GET /chatgpt/conversations/:id/turns/:messageId`

Reads the extension background's locally recorded status for one sent turn. Without query options it never calls ChatGPT. Use the `conversationId` and `messageId` from either write acknowledgement. `status` is `running`, `completed`, or `failed`; `text` can contain interim output while running, so only `completed` means the answer is final. Running turns and the newest 30 finished turns are retained. An unknown or expired turn returns `404` with guidance to check the acknowledgement IDs and inspect the existing conversation; a disconnected bridge returns `503`.

Add `?recover=true` to repair a missing completion event or revalidate an existing record. The extension reads one fresh native conversation page anchored to this user message, with a 10-second page timeout and a 15-second recovery deadline. It records completion only for a matching, non-pending final answer with nonempty text. It rejects stale cache evidence and shares recovery checks between callers, with at most one check per turn per minute. A verified final answer can also repair an earlier failed or incorrect terminal record; ordinary late stream events cannot overwrite it. Recovery never submits the prompt again. The MCP waiter requests this check once per minute and retries temporary bridge outages within its original deadline.

Recovery pages are used only for the status check. Previously downloaded conversation history and its pagination checkpoint remain intact for later reads and exports.

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  http://127.0.0.1:18080/chatgpt/conversations/<conversation-id>/turns/<message-id>
```

### `POST /chatgpt/conversations/:id/refresh`

Fetches the conversation snapshot again and, when the conversation is still pending, optionally calls the ChatGPT resume stream to pull newer assistant output.

If a later history page fails, refresh returns the successful checkpoint and can still attempt resume. Inspect `conversation.history.complete` and `conversation.cache.refreshError` for incomplete history. If the initial page fails, refresh reports the error rather than substituting a previously cached answer.

Optional JSON body:

- `userMessageId` (same anchoring as `user_message_id` on `GET /chatgpt/conversations/:id`)
- `assistantMessageId`
- `offset` (start offset for the resume POST; the response `resume.offset` is the **consumed** offset)
- `preferResume` (defaults to `false`; enabling it sends a resume POST when a conduit token is supplied or the conversation is still pending)
- `conduitToken` (`X-Conduit-Token`; required for HTTP resume)
- `resumeTimeoutMs` (clamped; thinking turns need much more than 10s)
- `think`
- `format` (`markdown` by default; pass `"safe-html"` in the body, `?format=safe-html`, or header `X-ChatGPTBox-Output-Format: safe-html` for portable GenUI/HTML output)

Example:

```bash
curl -X POST http://127.0.0.1:18080/chatgpt/conversations/<conversation-id>/refresh \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"preferResume":false,"think":true}'
```

The response includes:

- `conversationId`
- `pending`
- `asyncStatus`
- `source`
- `conversation` (same snapshot shape as `GET /chatgpt/conversations/:id`, including per-turn thinking time on `messages`)
- `resume`
- `text`

### `GET /grok/conversations`

Returns a live Grok Web conversation list through the extension's `grok.com` proxy tab (`grok-proxy.js`).

Enable Grok Web under `Settings → Engines & API → Web Engines` and turn on `Allow external API access` for Grok Web in `Settings → Local API & MCP`. Unlike `/chatgpt/conversations`, this endpoint always performs a live GET. There is no local conversation cache, no `force_sync`, and no history-sync / 429 lock behavior.

Query parameters:

- `limit` or `pageSize` (default `20`)

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" "http://127.0.0.1:18080/grok/conversations?limit=20"
```

Typical response fields include:

- `items` (each with `conversationId`, `title`)
- `total`

### `GET /grok/conversations/:id`

Returns a live Grok Web conversation snapshot (messages flattened from response nodes).

Example:

```bash
curl -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" "http://127.0.0.1:18080/grok/conversations/<conversation-id>"
```

The response includes fields such as:

- `conversationId`
- `title`
- `messages`
- `defaultModel`
- `pending`

### `POST /grok/conversations`

Starts a brand-new Grok Web conversation from a user prompt. The write is at-most-once after dispatch: the gateway does not auto-retry create on timeout or bridge error. Request bodies exceeding 48 MiB are rejected before dispatch with HTTP `413` JSON (`dispatched: false`).

JSON body:

- `query` or `message`
- `model` (optional Grok slug such as `grok-chat-expert`; when omitted, the bridge selects the default Grok model for the signed-in account tier)

Optional header: `Idempotency-Key` (or `X-Idempotency-Key`). Ledger keys are scoped under `/grok/conversations` and cannot collide with `/chatgpt/` writes.

Example:

```bash
curl -X POST http://127.0.0.1:18080/grok/conversations \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"query":"Hello","model":"grok-chat-fast"}'
```

### `POST /grok/conversations/:id/messages`

Sends a follow-up message into an existing Grok Web conversation. Same at-most-once write contract and 48 MiB HTTP `413` JSON payload limit as create: optional `Idempotency-Key` for caller deduplication; no automatic replay after dispatch.

JSON body:

- `query` or `message`
- `model` (optional)
- `previousResponseID` (required parent response id from create, GET, or the previous send)

Example:

```bash
curl -X POST http://127.0.0.1:18080/grok/conversations/<conversation-id>/messages \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"query":"Follow up","previousResponseID":"<parent-response-id>"}'
```

### `POST /grok/conversations/:id/refresh`

Re-GETs the conversation snapshot. This is not ChatGPT-style resume: there is no conduit token, `preferResume`, or streaming resume path.

Example:

```bash
curl -X POST http://127.0.0.1:18080/grok/conversations/<conversation-id>/refresh \
  -H "Authorization: Bearer $CHATGPT_GATEWAY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

## Internal Bridge Endpoint

The extension bridge page connects to the local gateway over WebSocket using the bridge token (see [Bridge Authentication](#bridge-authentication)):

- `WS /bridge`

## Conversation Endpoints

If you meant the manual conversation APIs, these are the current endpoints:

ChatGPT Web:

- `GET /chatgpt/conversations`
- `GET /chatgpt/conversations/:id`
- `GET /chatgpt/conversations/:id/turns/:messageId`
- `POST /chatgpt/conversations`
- `POST /chatgpt/conversations/:id/messages`
- `POST /chatgpt/conversations/:id/refresh`

Grok Web:

- `GET /grok/conversations`
- `GET /grok/conversations/:id`
- `POST /grok/conversations`
- `POST /grok/conversations/:id/messages`
- `POST /grok/conversations/:id/refresh`

Gemini Web (via common engine routes):

- `GET /engines/geminiweb/conversations`
- `GET /engines/geminiweb/conversations/:ref`

The HTTP routing for them is in [`scripts/api-server.mjs`](../scripts/api-server.mjs) (with Grok handlers in [`scripts/lib/gateway-grok-routes.mjs`](../scripts/lib/gateway-grok-routes.mjs)). ChatGPT Web data-fetching lives in [`src/services/clients/chatgpt-web/conversation-api.mjs`](../src/services/clients/chatgpt-web/conversation-api.mjs); Grok Web uses the standalone `grok-proxy.js` tab and [`src/services/clients/grok-web/`](../src/services/clients/grok-web/); Gemini Web uses [`src/background/gemini-web-service.mjs`](../src/background/gemini-web-service.mjs).
