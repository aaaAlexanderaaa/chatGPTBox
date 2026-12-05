---
doc_type: evidence
status: historical
authority: evidence
last_reconciled: 2026-11-28
---

# Discipline alignment and prose cleanup, 2026-11-28

## Scope and baseline

On 2026-11-28, ChatGPTBox's local engineering discipline was updated from
`template-project` (`discipline_version = "2026.11.6"`, commit `d3ea547`),
live documentation and maintenance skills were cleaned into direct plain
language, and an authorized 8-phase simplification pass addressed architectural,
boundary, UX/accessibility, bundle, and governance debt.

### Target repository inventory (`read_rules.py onboard`)

- **Baseline commit**: `d7da1e3` (clean working tree, 0 uncommitted entries).
- **Stack and scale**: Preact + Webpack Chromium MV3 / Firefox MV2 browser
  extension plus Node.js 22 local API/MCP servers; `134,747` code/style LOC
  across `728` files (`UI/CSS = True`).
- **Existing discipline tooling**: `docs-policy.json`, `scripts/check-docs.mjs`
  (`npm run docs:check`), `tests/documentation/check-docs.node.mjs`
  (`npm run docs:test`), ESLint module boundary rules, `tests/module-boundary.test.mjs`,
  and Vitest (`npm test`).
- **Oversized files noted as non-blocking inspection reminders**:
  `docs/drafts/templates/chatgptbox-preview.html` (3,927L, generated bundle),
  `src/content-script/styles-new.css` (2,495L), `scripts/api-server.mjs` (2,457L),
  `docs/drafts/scripts/action-3-send-waiting-reply.js` (2,143L, generated),
  `resources/chatgpt-web/current/conversation-small-dem1o3a5ym7cm94l.js` (2,142L,
  vendored upstream reference).
- **Existing catch-all directories noted as reminders**: `src/utils`, `tests/helpers`.
- **Maturity stage**: `stable` for core extension, storage, provider, and
  gateway boundaries; experimental surfaces may start lighter as `prototype`
  or `usable`.

## Complete source-rule comparison (`template-project@d3ea547`, `2026.11.6`)

Every operative rule in `template-project` (`AGENTS.md`, `docs/README.md`, all
six contracts under `docs/contracts/`, and all three guides under `docs/guides/`)
was read before judging fit.

| Source contract / rule | Applicability & disposition | Local owner |
| --- | --- | --- |
| Priority order, three-perspective pre-code judgment, short concrete trigger rows, direct prohibitions | **Adopted** into ChatGPTBox's root entrypoint using local paths and terminology (zero template-internal names) | [AGENTS.md](../../AGENTS.md) |
| Plain language standard (`docs/README.md#language-standard`): positive-first rules, direct explanation, audience language | **Adopted** and applied across live docs and skills; bilingual READMEs and Chinese product records preserved | [docs/README.md](../README.md#language-standard) |
| Collaboration & governance: decision authority boundary (own specialist engineering/UX craft directly; no fake multiple-choice quizzes; visual context for genuine trade-offs; separate primary goal from side fixes) | **Adopted** | [development.md](../contracts/development.md#start-from-the-requested-outcome) |
| Judgments state expectations & three resolutions; numbers remind while facts fail builds; goal-anchored subtraction | **Adopted** | [development.md](../contracts/development.md#start-from-the-requested-outcome), [documentation.md](../contracts/documentation.md#mechanical-checks-and-limits) |
| Architecture & modularity: five clarity pillars, single source of state, anti-monolith splitting by responsibility, capability-named folders, 3-layer CSS (`tokens -> layout -> component`) | **Adopted** as guidance alongside existing ESLint and `tests/module-boundary.test.mjs` guards; no forced immediate refactor of legacy `src/utils/` or `styles-new.css` | [development.md](../contracts/development.md#reconcile-before-dependent-implementation), [ARCHITECTURE.md](../../ARCHITECTURE.md) |
| Frontend design & engineering handshake (`2026.11.5`–`2026.11.6`): product/visual direction gate with multi-scene specimens, owner preference profile + project deviations, specialist design craft, official palettes, proportional panel weight, mandatory WCAG 2.2 AA / URL-state / async / primitives / resilient CSS / live screenshot baseline | **Adopted** (`UI/CSS = True`: popup, settings, floating chat, browser assistant, paste review, API bridge, Drafts preview) | [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches) |
| Information organization: reader-task-first, answer first, consistent organizing schemes, three disclosure layers, form follows content, Diátaxis separation, separating stable structure from volatile catalogs | **Adopted** | [documentation.md](../contracts/documentation.md#one-owner-per-decision) |
| Delivery & verification: stage-matched rigor (`prototype`/`usable`/`stable`), bidirectional verification, interactive vs. unattended collaboration, open-ended blind-to-rationale closed-loop `/grill` review, expectation-first coverage & retrieved dated evidence for currency, findings-not-verdicts, change-based cadence, separating exact engineering facts from open-domain data | **Adopted** | [development.md](../contracts/development.md#choose-execution-depth-by-consequences), [development.md](../contracts/development.md#verify-promises-and-effects) |
| Research & capability-preserving fallback: primary sources first, practitioner-led discovery, counter-arguments, honest boundary reporting | **Adopted** | [development.md](../contracts/development.md#investigate-the-decisive-uncertainty) |
| External learning & onboarding protocol | **Adopted** and reconciled with existing local carrier preservation | [documentation.md](../contracts/documentation.md#read-rules-before-judging-their-fit) |
| Template Python governance carrier (`scripts/project.py`, `scripts/check_docs.py`, `docs-policy.toml`, `docs/sources.toml`, `docs/work.toml`, `docs/specs/**`, `# Role:` headers, local web viewer) | **Not copied** (local carrier retained): ChatGPTBox is a Node.js/Preact repo with a tested Node documentation checker (`scripts/check-docs.mjs`, `docs-policy.json`, 18 fixture tests), ESLint module-boundary rules, and established `docs/` authority map. Migrating carriers or adding new blocking gates requires explicit owner authorization | [documentation.md](../contracts/documentation.md#mechanical-checks-and-limits) |
| Template add-on skills (`grill`, `onboard-discipline`, `frontend-design-engineering`, `clean-chatgpt-flavor`) | **Adopted `grill`** (adapted to ChatGPTBox paths at `.agents/skills/grill/SKILL.md` and registered in `docs-policy.json`); `chatgpt-web-adapt` and `gemini-web-adapt` retained and cleaned | `.agents/skills/grill/SKILL.md` |

## Scope completed

- Rewrote `AGENTS.md`, `docs/README.md`, `docs/contracts/development.md`,
  `docs/contracts/documentation.md`, and `CONTRIBUTING.md` in positive-first,
  direct prose and added the single-user local-tool boundary to `AGENTS.md`.
- Removed stale 2026-10-22 review disclaimer banners, stacked negative hedges,
  verbose deployment logs, and raw 64-character SHA-256 hashes from live
  contracts, guides, and maintenance skills while preserving real invariants,
  protocol rules, and heading anchors.
- Slimmed `scripts/check-docs.mjs` and `docs-policy.json` to practical structural
  checks (required files, symlink containment, repo-local links and heading
  anchors, with advisory severity for `historical`/`completed`/`superseded`
  records) and reconciled live docs and skills with the 8-phase code cleanup.
- Completed the 8-phase code simplification and closed-loop review fixes:
  structural Gemini runtime discovery (`structural-core`) with per-request
  `low`/`medium`/`high` thinking effort, `engineExposureVersion: 2` single-toggle
  external access with `POST /runs/:runId/release` and transient unkeyed
  operation lookup, plain-text native paste review for formatted/matched/long
  pastes (up to 200,000 characters), modular `ChatgptWebSettingsSection`
  subcomponents with WCAG 2.2 AA form/button controls, sanitized config
  import/export, Drafts 7-day expiry prompts and hash-checked preview rebuilds,
  and Firefox MV2 proxy script fallback.
