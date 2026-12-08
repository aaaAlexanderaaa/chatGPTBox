---
doc_type: design-system
status: current
authority: normative
last_reconciled: 2026-12-07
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

| Posture | Surfaces | Density | Theme & Isolation |
| --- | --- | --- | --- |
| **Transient** | Toolbar Popup, Selection Toolbar, PasteReview | `Regular (1.0x)` | Extension theme (`light` default); Selection Toolbar stays in scoped host DOM with explicit `px` sizing |
| **Sovereign** | Full Settings (4 grouped sidebar sections → 8 core pages + dynamic enabled-engine sub-items, global search & `@modified` filter, `<760px` slide-over drawer), Independent Panel / Side Panel, DeepSeek Harness | `Regular (1.0x)` | Daylight Cool Fog outer frame + white content cards; URL-synced navigation (`pushState` / `popstate`); responsive reflow (`@media` / `ResizeObserver`) |
| **Embedded** | Browser Assistant, Floating Chat, ChatGPT Enhancement Dock, Search Cards | `Regular (1.0x)` | Browser Assistant runs inside a Shadow DOM root with explicit `px` sizing and `[data-theme]`; Floating Chat, ChatGPT Enhancement Dock, and Search Cards stay in scoped host DOM with explicit `px` resets |
| **Daemonic / Ops** | API Server Bridge | `Compact (0.75x)` | Light structural cards + local dark terminal log pane; `Node / Bridge / Engine` health clearly separated |
| **Deep Reading** | Drafts Offline HTML Preview | `Spacious (1.35x)` | Warm Sand (`#faf9f6`) sheet, `42rem` prose measure, local horizontal scroll for wide tables/diagrams |

## 4. Token Ownership & Cross-Boundary Build Rules

- [src/styles/tokens.css](../../src/styles/tokens.css) is the single authoritative token source for all extension surfaces (`light` default, explicit `[data-theme='dark']`, and system-resolved `[data-theme='auto']`).
- [src/styles/globals.css](../../src/styles/globals.css) imports `tokens.css` and owns Tailwind base/utilities for extension pages.
- The static `<all_urls>` entry (`content-script.js`) is a lightweight zero-CSS trigger shell; `shared.js`, `content-script-ui.js`, `shared.css`, and `content-script.css` load on demand when a page UI surface activates. Injected content scripts never bundle ECharts (`genui-charts.js` loads only on extension pages and Drafts preview), ChatGPT proxy transport (`chatgpt-proxy.js` injects only into dedicated `?chatgptbox_proxy=1` proxy tabs), or site-specific ChatGPT native enhancements (`native-chatgpt-ui.js` loads only on `chatgpt.com`). Full extension builds include KaTeX fonts in `shared.css`; the `-without-katex-and-tiktoken` archive omits KaTeX and Tiktoken assets.
