# services/

Provider integrations and shared session state for chatGPTBox.

[Project architecture](../../ARCHITECTURE.md) owns runtime and dependency
boundaries; product and gateway contracts live in the
[documentation map](../../docs/README.md).

## Layout

```
services/
├── apis/         # adapters: convert a port message into a provider stream
├── clients/      # vendored/handwritten SDKs for providers that need one
├── wrappers.mjs  # cross-cutting helpers (access tokens, port routing)
└── *.mjs         # session/cache/init helpers used by background + UI
```

## `apis/` vs `clients/`

**`apis/`** — Adapters between the extension's port-message protocol and a single
provider. An apis/ module receives a `session` + `port` and is responsible for:

- Building the request (headers, body, model name mapping).
- Streaming results back through `port.postMessage(...)`.
- Translating provider errors into the shared error shape from `apis/shared.mjs`.

Most apis/ files for REST-only formats (`openai-api.mjs`, `claude-api.mjs`,
`ollama-api.mjs`, ...) speak HTTP directly via `fetch` / `fetchSSE` and have no
peer in `clients/`.

**`clients/`** — Vendored or custom SDKs for providers that need significant
client-side logic (auth, websocket lifecycle, request signing):

| Client                    | Used by                     |
|---------------------------|-----------------------------|
| `clients/chatgpt-web/`    | `apis/chatgpt-web.mjs`      |
| `clients/grok-web/`       | `apis/grok-web.mjs`         |
| `clients/gemini-web/`     | `background/gemini-web-service.mjs` (and split `gemini-web-{journal,tabs,history,maintenance}.mjs`) |

The rule of thumb: if it can be expressed as plain HTTP/SSE, put it in `apis/`.
If it needs websockets, complex state, or a hand-rolled protocol, extract a
client and have the apis/ file consume it. `apis/chatgpt-web.mjs` follows this
pattern: it is a thin re-export adapter, while the websocket transport,
conversation state, caching, and history-transfer logic lives in
`clients/chatgpt-web/` (`client.mjs`, `client-debug.mjs`,
`client-model-policy.mjs`, `client-websocket.mjs`, `client-poll-resume.mjs`,
`conversation-api.mjs`, `conversation-cache.mjs`, `conversation-state.mjs`,
`websocket-state.mjs`, `thread-state.mjs`, `history-transfer.mjs`,
`thinking.mjs`).

Gemini Web uses a zero-debugger public DOM/ARIA + same-origin `batchexecute`
stack under `clients/gemini-web/` (`dom-driver.mjs`, `page-driver.mjs`,
`wire-parser.mjs`): public DOM/ARIA controls run in the pinned MAIN document
(avoiding `chrome.debugger` so Google BotGuard does not degrade responses into
canned refusals) and same-origin `batchexecute` (`MaZiqc` / `hNvQHb`) provides
history reads and authoritative server turn/Markdown enrichment. The background
service owns submission, account/tab bindings and the durable uncertain-write
journal. The [Gemini contract](../../docs/gemini-web.md) owns supported models,
completion evidence and manual recovery.

## `wrappers.mjs`

Higher-level helpers that span providers — access-token fetching, port routing
between background and content-script, model-name to api-mode translation. Code
that touches multiple providers (or doesn't belong to any single one) lives here
rather than under `apis/` or `clients/`.

## Session helpers

The standalone `*.mjs` files at the root of `services/` (`init-session.mjs`,
`local-session.mjs`, `model-lists.mjs`) hold cross-cutting state and are
imported from both the background service worker and content scripts. Keep these
stateless or storage-backed — module-scope state does **not** survive an MV3
service-worker restart.

`local-session.mjs` routes mutations to the named background owner. Persisted
panel requests validate existence and binding generation in that owner's queue
before execution. `input-drafts.mjs` orders draft reads/writes/removals per key
within a live UI context; it does not merge edits across windows. The
[cache lifecycle](../../docs/cache-lifecycle.md#concurrent-index-updates) owns the
storage and recovery limits.

## Removed providers

The web-scraper providers (Poe, Bing/Sydney, Bard, Claude web) were removed —
their upstream endpoints have been dead for years. Stored model selections for
those providers are migrated back to the default model at config load
(`config/migrations.mjs`).
