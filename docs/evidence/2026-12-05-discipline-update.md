---
doc_type: evidence
status: current
authority: evidence
last_reconciled: 2026-12-05
---

# Discipline alignment, 2026-12-05

## Scope and repository inventory

On 2026-12-05, ChatGPTBox's local engineering discipline was updated from
`template-project` `2026.11.6` (`d3ea547`) to `2026.11.11` (`2861b1a`) after
running `read_rules.py onboard` and reading all updated operative contracts,
release notes, and skills.

### Target inventory (`read_rules.py onboard`)

- **Baseline commit**: `e1bd965` (clean working tree, 0 uncommitted entries).
- **Stack and scale**: Preact + Webpack Chromium MV3 / Firefox MV2 browser
  extension plus Node.js 22 local API/MCP servers and Drafts integration;
  `82,643` code/style LOC across `737` files (`UI/CSS = True`).
- **Existing discipline tooling**: `docs-policy.json`, `scripts/check-docs.mjs`
  (`npm run docs:check`), `tests/documentation/check-docs.node.mjs`
  (`npm run docs:test`), ESLint module boundary rules,
  `tests/module-boundary.test.mjs`, and Vitest (`npm test`).
- **Oversized files noted as non-blocking inspection reminders**:
  `src/content-script/styles-new.css` (2,529L), `scripts/api-server.mjs`
  (2,357L), `resources/chatgpt-web/current/conversation-small-dem1o3a5ym7cm94l.js`
  (2,142L, vendored upstream reference),
  `src/services/clients/chatgpt-web/client.mjs` (1,635L),
  `src/components/ConversationCard/index.jsx` (1,437L).
- **Existing catch-all directories noted as reminders**: `src/utils`,
  `tests/helpers`.
- **Maturity stage**: `stable` for core extension, storage, provider, and
  gateway boundaries; newer experimental surfaces may run as `prototype` or
  `usable` before hardening.

## Delta comparison (`template-project@d3ea547` -> `2861b1a`, `2026.11.6` -> `2026.11.11`)

Every updated contract (`AGENTS.md`, `docs/README.md`, all six files under
`docs/contracts/`), `docs/guides/release-notes.md`, `docs/guides/grill.md`,
`docs/guides/research-and-access.md`, and updated skills were read in full
before judging applicability.

| Source delta (release) | Applicability & disposition | Local owner |
| --- | --- | --- |
| Complete neutral frontend baseline (`2026.11.6` post-`d3ea547`): real-world cross-domain benchmarks + atomic official-token calibration, application postures, shared-token density scaling, 60-30-10 area harmony & `OKLab`/`OKLCH`, honest materiality, deep-reading sidenote & half-screen/mobile inline pop-in ergonomics, high-density Micro/Macro observability, finite-state modeling, native Web Platform primitives, `INP < 200ms`, `0px` hover shift, bare-URL multi-viewport live scroll/hover browser audit | **Adopted** (`UI/CSS = True`: popup, settings, floating chat, browser assistant, paste review, API bridge, native enhancement dock, Drafts HTML preview) | [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches), [development.md](../contracts/development.md#verify-promises-and-effects) |
| Information organization refinements (`2026.11.7`): pure reader naming (no internal codes or todos in reader views), real scale in summary layers, local scaling with global verification, orthogonal visual channels & discrete semantic zoom | **Adopted** | [documentation.md](../contracts/documentation.md#one-owner-per-decision), [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches) |
| Problem framing, outward prior art, differentiation & leverage (`2026.11.8`): translate broad/vague/negative requests into goal/boundary/constraints/direction/phased plan, separate sequencing from conflicts, survey outside prior art, avoid hand-maintaining weaker copies while keeping supporting surfaces solid | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#start-from-the-requested-outcome), [grill skill](../../.agents/skills/grill/SKILL.md) |
| Reuse-first multi-line research & official-API access fallbacks (`2026.11.9`): reuse local skills/evidence/catalogs first, four-line primary discovery, separate discovery weight from settlement weight, prefer official open APIs / `/llms.txt` on JS shells or `403`s without bypassing controls | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#investigate-the-decisive-uncertainty) |
| Active-workspace hygiene (`2026.11.10`): keep active docs focused on current governing boundaries and retire superseded trade-offs or obsolete records out of active paths, leaving full history in `git` | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#start-from-the-requested-outcome), [documentation.md](../contracts/documentation.md#one-owner-per-decision), [grill skill](../../.agents/skills/grill/SKILL.md) |
| CJK `text-wrap: balance` correction (`2026.11.11`): apply `text-wrap: balance` to Latin headings only; avoid balancing CJK headings where 2-4 character words split awkwardly | **Adopted** (ChatGPTBox ships bilingual English/Chinese UI and Drafts preview) | [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches) |
| Live-browser frontend safeguards (`2026.11.11`): local horizontal container scrolling with sticky row/lane headers for wide matrices; explicit error/retry for lazy chunks, lightweight manifest cold-reload validation, clear/downgrade sync tombstones; fresh-port/clean-cache cold-reload & Back/Forward query cleanup checks | **Adopted** | [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches), [development.md](../contracts/development.md#verify-promises-and-effects) |
| High-Concurrency Fan-Out Baseline (`2026.11.11`): single-slice probe, exclusive file or `git worktree` isolation with centralized shared indexes/compilation, structural guards, and post-expansion blind review framed as a drift-containment floor | **Adopted** | [development.md](../contracts/development.md#verify-promises-and-effects) |
| Real-reuse extraction rule (`2026.11.11`): extract shared primitives only at `>= 2` real consumers; prune zero-consumer abstraction shells in reviews | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#reconcile-before-dependent-implementation), [grill skill](../../.agents/skills/grill/SKILL.md) |
| Minimal-start external `--root` Python tooling (`project.py init`, `--sync`, `--self-contained`, `--with-web`, `mark-reviewed` dirty-tree notice, `[layout].exclude_dirs` in `docs-policy.toml`) | **Not copied (local carrier retained)**: ChatGPTBox is a Node.js/Preact repo with a tested Node documentation checker (`scripts/check-docs.mjs`, `docs-policy.json`), ESLint module guards, and Vitest; replacing local checkers requires explicit owner authorization | [documentation.md](../contracts/documentation.md#mechanical-checks-and-limits) |
| Portable add-on skills (`deep-research`, `problem-framing`, `information-architecture`, `frontend-design-engineering`, `clean-chatgpt-flavor`) | **Referenced externally without duplication**: available in the workspace's `template-project` checkout; ChatGPTBox keeps only repo-specific skills (`chatgpt-web-adapt`, `gemini-web-adapt`, local `grill`) under `.agents/skills/` | `.agents/skills/` |

## Verification

- `npm run docs:check` passed with 0 errors after updating `AGENTS.md`,
  `docs/contracts/development.md`, `docs/contracts/documentation.md`,
  `.agents/skills/grill/SKILL.md`, `docs/evidence/README.md`, and this record.
