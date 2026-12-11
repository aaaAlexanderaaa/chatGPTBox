---
doc_type: plan
status: completed
authority: planning
last_reconciled: 2026-12-11
---

# Browser assistant overhaul (waterfall execution)

## Outcome and authority

Completed the full waterfall overhaul transforming ChatGPTBox into a fast, all-site, mouse-first
browser assistant with 100% Shadow DOM isolation, all-site local paste and outbound privacy
redaction, multimodal/PDF/element-picker/multi-tab context acquisition, word/CJK-char diff writing,
page-aware Chrome Side Panel, and fast/deep dual-track engine routing.

Owning product and architecture contracts are reconciled at [Architecture](../../ARCHITECTURE.md),
[Browser assistant direction](../product/browser-assistant.md),
[Product contracts](../product/contracts.md), [Browser assistant guide](../browser-assistant.md),
and [Design system](../design/DESIGN.md).

## Baseline vs final measured metrics (2026-12-11)

| Metric | Baseline (`v5.1.2` / `126d03e`) | Final verified build |
| --- | --- | --- |
| `build/chromium/content-script.js` | `42 KB` (no inline capsule/command bar) | `80.95 KiB` (`82,895` bytes, zero host CSS, includes Shadow DOM micro-capsule, Command Bar, and opt-in draft guard) |
| `re2js` / `pdfjs-dist` / `pdf.worker` in `shared.js`, `background.js`, `content-script.js` | n/a | `0` occurrences across all three core bundles |
| Stray dynamic Webpack chunks in `build/` | `0` | `0` (`exportsPresence: 'error'` enabled in `build.mjs`) |
| `build/chromium/katex-fonts.css` | n/a | `20` pre-inlined `data:font/woff2` `@font-face` blocks, `0` `/node_modules/` paths |
| `build/chromium` / `build/firefox` total | `7.6 MB` | `14 MB` (includes isolated offline `pdfjs/` + CJK `cmaps/` + 10 lazy `locales/*.json`, `0` bytes loaded on ordinary pages until used) |
| Automated lint & tests | `lint`: 0 errors; `docs:check`: 78 files | `npm run lint`: 0 errors; `npm test`: **183/183 files, 2,437/2,437 tests passed**; `npm run docs:check` & `docs:test`: 0 errors |

## Work packages

- [x] **WP-0**: Plan registration, baseline capture, manifest command (`Alt+K` Command Bar, `Alt+Shift+S` Side Panel) and menu contracts.
- [x] **WP-1**: Config schema (`fastEngineSelection`, `deepEngineSelection`, `selectionTriggerMode`, `mutedSites`, `redactionEnabledSites` in `ACTIVATION_ONLY_KEYS`, `outboundRedactionMode`, `localFallbackEngine`, `inputDraftGuardEnabled` default `false`), runtime message protocol, persistent background `assistant-task-service.mjs`, action badge priority, URL-indexed local sessions.
- [x] **WP-2**: Bundle splitting (10 lazy `locales/*.json` with `changeLanguageSafely`, isolated `re2js`/`pdfjs-dist` + CJK `cmaps/`), lightweight `< 80 KiB` Shadow DOM selection micro-capsule & Command Bar shell, 100% Shadow DOM isolation (`CONTENT_UI_CSS_FILES = []`), `katex-fonts.css` host font stylesheet, keyboard/IME event fence.
- [x] **WP-3**: All-site user-configured local paste redaction (`SetRedactionEnabledSites`, fail-closed MV3 registration), unified outbound redaction (`evaluateOutboundRedaction` across InlineBubble, BrowserAssistant, Side Panel, and Popup with local Ollama fallback), session-memory-only ephemeral placeholder restore (`ephemeral-restore.mjs`).
- [x] **WP-4**: Readability + Turndown Markdown page extraction (preserving frozen `blocks`), Shadow DOM element picker, visible-region screenshot capture with black-box masking and exact Base64 size validation, image context menu & clipboard/button attach (`<= 4` images), L1 multimodal payloads (OpenAI/Anthropic/Azure/Custom/ChatGPT Web), offline `pdfjs-dist` reader with local drag-and-drop fallback, explicit 2–5 multi-tab Side Panel extraction.
- [x] **WP-5**: All-site in-place writing & blank-input drafting, word/CJK-char inline diff preview with clean-text toggle and live streaming rewrite preview, overwrite guard, opt-in local long-input draft loss protection.
- [x] **WP-6**: Global Command Bar, unobtrusive inline micro-layer (`InlineBubble` + auto-applied hoverable `CSS.highlights` marginalia), page-aware Chrome Side Panel (active tab + multi-tab + PDF + URL history + async task inbox + handoff + Markdown copy, `< 760px` sidebar auto-collapse), mouse-hub Toolbar Popup (`QuickHubBar` with zero-FOUC theme init), full right-click context menu coverage.
- [x] **WP-7**: Incremental block-memoized streaming Markdown, accessible non-truncating default-collapsed Thinking block with live timer, Markdown table Copy CSV / Copy Markdown, smart auto-scroll with jump-to-bottom pill, inline actionable `ErrorRecoveryCard` (strict no-auto-retry `write-hold`), SettingsCenter updates with `⌘K`/`@modified` indexing and complete `zh-hans`/`zh-hant` translations.
- [x] **WP-8**: Full automated verification (`lint`, `build` with `exportsPresence: 'error'`, full 183-file `npm test`, `docs:check`, `docs:test`), live headless Chrome screenshot inspection across light/dark/narrow/wide views, two fresh-context closed-loop independent `/grill` reviews (all P0/P1/P2 findings fixed and verified closed), and owner documentation reconciliation.
