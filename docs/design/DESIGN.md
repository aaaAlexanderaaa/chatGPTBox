---
doc_type: design-system
status: current
authority: normative
last_reconciled: 2026-12-25
---

# ChatGPTBox Design System (Direction A)

ChatGPTBox uses one shared light-first design language across its extension pages,
injected web surfaces, and offline Drafts reading view, scaling density and surface
isolation to each surface's posture.

## 1. Visual Direction & Palette Source

- **Direction**: **Daylight Cool Fog + Apple Blue** (selected by owner on 2026-12-05).
- **Official color sources only** (no ad-hoc hex mixing):
  - **Surfaces & neutral text**: `@radix-ui/colors` v3 `Slate` / `Gray` (soft cool-mist outer canvas `#eef3f8` supporting crisp white `#ffffff` work surfaces and `1px` structural borders `#d7e0ea`; dark mode uses layered neutral elevations `#111315` / `#181a1f` / `#22252b`).
  - **Primary accent**: **Apple Blue** (`#0071e3` / `#0062c4` light; `#3b9eff` / `#5cadff` dark; soft tint `#e6f2ff` / `#0058b0` text).
  - **Semantic statuses (WCAG 2.2 AA `>= 4.5:1` on both light and dark surfaces)**:
    - Success: `#18794e` on `#e9f9ee` (light) / `#4cc38a` on `#132a20` (dark)
    - Warning: `#9a4a00` on `#fff4d6` (light) / `#ffb224` on `#2b2111` (dark)
    - Danger: `#ce2c31` on `#feeaec` (light) / `#ff6369` on `#2d1619` (dark)
  - **Local dark surfaces**: Allowed inside light-mode views only where dark naturally fits — live API Bridge terminal logs, code blocks, and dark media previews.
  - **Reading sheet**: Offline Drafts HTML preview uses warm daylight sand (`#faf9f6`) with comfortable prose measure (`42rem`, ~36–40 CJK / ~65–72 Latin chars) while allowing tables, charts, and diagrams to expand into locally scrollable `960px` containers.

## 2. Geometry, Typography & Motion

- **Geometry**: Pill-rounded (`9999px`) buttons, chips, segmented controls, and status badges; `12–14px` smooth corners on cards, popovers, and panels; `1px` borders at rest, shadows reserved for floating overlays.
- **Typography**:
  - UI & prose: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", system-ui, sans-serif`.
  - Long-form reading headings (Drafts preview): `"New York", "Songti SC", "Noto Serif CJK SC", Georgia, serif`.
  - Code & telemetry: `ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, monospace`.
  - Rules: `font-variant-numeric: tabular-nums` on counters, timers, metrics, and log timestamps; `text-wrap: pretty` on prose; `text-wrap: balance` on Latin headings only (never on CJK headings); `scrollbar-gutter: stable` on scrollable panes.
- **Motion**: `180ms cubic-bezier(0.22, 1, 0.36, 1)` on `transform` / `opacity` / `background-color` / `border-color`; zero hover layout or font-weight shift; full `@media (prefers-reduced-motion: reduce)` disablement.
- **Iconography**: Single icon library (`lucide-react`); no decorative `Sparkles` icons or marketing chrome.

## 3. Surface Postures & Density Matrix

ChatGPTBox converges onto three orthogonal interactive surfaces — the in-page
3-second micro-layer, the Chrome Side Panel deep workspace, and the 1-screen
Toolbar Popup hub — alongside Full Settings, the API Server Bridge console,
and the offline Drafts reading view (floating chat windows, Popup chat tabs,
and legacy search-engine injection cards are retired):

| Posture | Surfaces | Density | Theme & Isolation |
| --- | --- | --- | --- |
| **Transient (Surface 1 & Surface 3)** | Toolbar Popup 1-screen Control & Ambient Health-Light Hub ([PopupNew.jsx](../../src/popup/PopupNew.jsx), [QuickHubBar.jsx](../../src/popup/QuickHubBar.jsx), [HealthLightsStrip.jsx](../../src/popup/components/HealthLightsStrip.jsx), [QuickSettingsTab.jsx](../../src/popup/components/QuickSettingsTab.jsx); zero embedded chat tab: Header → 4 Primary Actions → Current Site Strip → 3 Ambient Health Lights → Compact Quick Controls), Selection Micro-Capsule, Global Command Bar, `InlineBubble`, Diff Rewrite Preview, Marginalia Popover, `PasteReview` | `Regular (1.0x)` | Extension theme (`light` default, zero-FOUC first paint in Popup); all in-page overlays run inside isolated Shadow DOM roots promoted via `popover="manual"` / `showPopover()` top-layer mounting (with active `<dialog>` awareness and fail-safe `z-index` fallback) and keyboard/IME event fencing |
| **Sovereign (Surface 2 & Settings)** | Chrome Side Panel (`IndependentPanel.html`, sole deep-work surface: `<760px` collapsed session drawer, page-context bar, Export/Send 3-exit popover, task inbox, URL history) and Full Settings (`options.html`: 4 grouped sidebar sections → 8 core pages + dynamic enabled-engine sub-items, global search & `@modified` filter, `<760px` slide-over drawer) | `Regular (1.0x)` | Daylight Cool Fog outer frame + white content cards; URL-synced navigation (`pushState` / `popstate`); responsive reflow (`@media` / `ResizeObserver`) |
| **Embedded** | Browser Assistant dialog, Jump-Back Notice, Element Picker, Region Capture overlay, ChatGPT Enhancement Dock | `Regular (1.0x)` | Generic overlays run inside isolated Shadow DOM roots with `popover="manual"` top-layer mounting, explicit `px` sizing, and `[data-theme]` on both host and mount; ChatGPT Enhancement Dock adapts to `chatgpt.com` light/dark theme |
| **Daemonic / Ops** | API Server Bridge ([src/pages/ApiServer/](../../src/pages/ApiServer/), slimmed to Bridge status/settings/logs with a direct link to Options ChatGPT history) | `Compact (0.75x)` | Light structural cards + local dark terminal log pane; `Node / Bridge / Engine` health clearly separated |
| **Deep Reading** | Drafts Offline HTML Preview | `Spacious (1.35x)` | Warm Sand (`#faf9f6`) sheet, `42rem` prose measure, local horizontal scroll for wide tables/diagrams |

## 4. Token Ownership & Cross-Boundary Build Rules

- **Single-source Direction A token parity** (mechanically verified across light, dark, and `@media (prefers-color-scheme: dark)` `auto` modes by [tests/bundle-budget-and-tokens.test.mjs](../../tests/bundle-budget-and-tokens.test.mjs)):
  - [src/styles/tokens.css](../../src/styles/tokens.css) is the authoritative token source for all extension pages (`light` default, `[data-theme='dark']`, and system-resolved `[data-theme='auto']`).
  - [src/content-script/styles/tokens.css](../../src/content-script/styles/tokens.css) mirrors the full Direction A token palette after `all: initial` for Shadow DOM content-UI surfaces, including `:host([data-theme='auto'])` and `[data-chatgptbox-shadow-mount][data-theme='auto']`.
  - `SHADOW_BASE_CSS` in [src/content-script/shadow-host.mjs](../../src/content-script/shadow-host.mjs) mirrors the 24 lightweight `--cb-*` tokens (light, dark, auto-dark) plus `:host([popover])` UA style resets for the zero-Preact shell overlays.
- [src/styles/globals.css](../../src/styles/globals.css) imports `tokens.css` and owns Tailwind base/utilities for extension pages.
- **Top-layer Shadow DOM mounting**: `createShadowOverlay` in [src/content-script/shadow-host.mjs](../../src/content-script/shadow-host.mjs) checks `findActiveModalDialog` (`dialog:modal` with `dialog[open]` fallback) and promotes overlays via `popover="manual"` / `showPopover()`, stripping `popover` on throw so UA `[popover]:not(:popover-open)` never hides the overlay under `z-index` fallback.
- **Bundle & sandbox boundaries**: The static `<all_urls>` entry (`content-script.js`, `<= 80 KiB`) renders the Selection Micro-Capsule, Global Command Bar (backed by single-source [preset-metadata.mjs](../../src/browser-assistant/preset-metadata.mjs)), and opt-in draft guard without loading heavy bundles. `shared.js` and `content-script-ui.js` load on demand with zero host stylesheets (`CONTENT_UI_CSS_FILES = []`). Chromium MV3 builds bundle inline `en`/`zh-hans`/`zh-hant` locales, expose `katex-fonts.css` (pre-inlined `data:font/woff2` `@font-face` rules only) for Shadow DOM math rendering, and isolate offline `pdfjs-dist` parsing inside the `null`-origin MV3 `PdfSandbox.html` page (`src/pages/PdfSandbox/index.html`, `src/pages/PdfSandbox/sandbox-entry.mjs`). Injected content scripts never bundle ECharts (`genui-charts.js`), ChatGPT proxy transport (`chatgpt-proxy.js`), or site-specific ChatGPT native enhancements (`native-chatgpt-ui.js`), and extension pages lazy-load `genui-charts.js` on demand.
