---
doc_type: evidence
status: current
authority: evidence
last_reconciled: 2026-12-25
---

# Discipline alignment, 2026-12-25

## Scope and repository inventory

On 2026-12-25, ChatGPTBox's local engineering discipline was updated from
`template-project` `2026.11.11` (`2861b1a`) to `2026.12.4` (`db6b3eb`) after
reading all release notes (`2026.12.1` through `2026.12.4`), normative
contracts (`delivery-and-verification.md`, `frontend-and-visual-discipline.md`),
`docs/guides/grill.md`, `docs/guides/research-and-access.md`,
`scripts/projectlib/governance_layers.py`, and `.agents/skills/deep-research/SKILL.md`.
This alignment ran alongside ChatGPTBox's v6 scope focus as a **personal-first,
source-public Chromium Manifest V3** extension.

### Target inventory

- **Stack and scope**: Preact + Webpack Chromium MV3 browser extension plus
  Node.js 22 local API/MCP servers and Drafts integration; active web engines
  are ChatGPT Web and Gemini Web plus custom L1 API/Ollama providers; active UI
  locales are `en`, `zh-hans`, and `zh-hant` (inline). Firefox MV2,
  `-without-katex-and-tiktoken`, DeepSeek Harness (`src/modules/`), Grok Web,
  and 10 non-core locales are retired to git history.
- **Existing local discipline carrier**: `docs-policy.json`,
  `scripts/check-docs.mjs` (`npm run docs:check`),
  `tests/documentation/check-docs.node.mjs` (`npm run docs:test`), ESLint
  boundary rules, `tests/module-boundary.test.mjs`, and Vitest (`npm test`).
- **Maturity stage**: `stable` for core extension, storage, provider, and
  gateway boundaries; experimental surfaces may run as `prototype` or `usable`
  before hardening.

## Delta comparison (`template-project@2861b1a` -> `db6b3eb`, `2026.12.1` -> `2026.12.4`)

| Source delta (release) | Applicability & disposition | Local owner |
| --- | --- | --- |
| Independent review upgrades (`2026.12.1`, `2026.12.2`): 4th angle (Code-to-Spec & Intent Alignment across 4 concrete gaps), unfamiliar-reader 2–5 sentence restatement before code, marking timed-out/failed parallel reviewers `not run`, evidence-based pushback & oscillation stop, and default 1–2 round AI review cap | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#choose-execution-depth-by-consequences), [grill skill](../../.agents/skills/grill/SKILL.md) |
| Multi-perspective 4-point alignment (Goal / Verifiable Facts vs. Judgments / Trade-offs & Second-Best / Two-Axis Placement) & three post-fact disagreement exits | **Adopted** (absorbed in generic repo-neutral language) | [development.md](../contracts/development.md#choose-execution-depth-by-consequences), [grill skill](../../.agents/skills/grill/SKILL.md) |
| Bidirectional verification tightening (`2026.12.1`, `2026.12.2`): current-turn verification with parent `git diff` & live command inspection after subagent work, honest boundaries for non-reproducible hardware/timing defects, property/counterexample tests for parsers/redactors/rule engines, stop-and-restart in clean context after 2–3 repeated failures, local checkpoint commits during multi-phase sprints, project-start rigor tier + review focus, and ban on fabricated simulated-user narratives in unattended runs | **Adopted** (directly relevant to ChatGPTBox's RE2 redaction engine, native DOM drivers, gateway ledger, and multi-worker sprints) | [development.md](../contracts/development.md#choose-execution-depth-by-consequences), [development.md](../contracts/development.md#verify-promises-and-effects) |
| Research workflow discipline: evidence-first external blind-spot discovery (never hypothesize blind spots from memory before searching), explicit stopping exits (`STOP_TO_DRAFT` / `FILL_KEY_GAP` / `STOP_AND_TEST`), and backend verification hygiene separated from clean foreground prose | **Adopted** | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#investigate-the-decisive-uncertainty) |
| Pre-release privacy & secret self-check (`2026.12.2`) & `.gitignore` hardening | **Adopted** (ChatGPTBox is a public GitHub repository with local API/MCP tokens and browser HAR diagnostics) | [.gitignore](../../.gitignore), [RELEASING.md](../../RELEASING.md#pre-release-privacy-check), [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#verify-promises-and-effects) |
| Frontend guardrails (`2026.12.2`, `2026.12.3`): effort tiers, pre-refactor capability/invariant inventory & visual-to-state-machine decoupling, prioritizing high-frequency compact surfaces (micro-capsule, Command Bar, InlineBubble, Popup, Side Panel) ahead of wide settings pages, low-cost standalone HTML sketches for complex layouts, visible `n = ...` sample-size denominators, deliverable-lifetime asset rules, CJK `text-wrap: balance` standardization, and fresh incognito multi-role walkthroughs | **Adopted** (`UI/CSS = True` across Shadow DOM overlays, Popup, Side Panel, Settings, PasteReview, ApiServer, and Drafts preview) | [AGENTS.md](../../AGENTS.md), [development.md](../contracts/development.md#apply-the-concerns-the-change-actually-touches), [development.md](../contracts/development.md#verify-promises-and-effects), [grill skill](../../.agents/skills/grill/SKILL.md) |
| Vertical governance layer guard (`2026.12.4`, `ADR-015`) | **Adapted to local Node carrier**: added optional `governanceFiles` in `docs-policy.json` and opt-in `node scripts/check-docs.mjs --ring-guard [--staged \| --diff-base <ref>]` protecting ONLY pure meta-governance files (`AGENTS.md`, `docs/contracts/development.md`, `docs/contracts/documentation.md`, `docs-policy.json`, `scripts/check-docs.mjs`) while allowing `ARCHITECTURE.md` and product/interface contracts to commit alongside `src/` sync updates | [docs-policy.json](../../docs-policy.json), [check-docs.mjs](../../scripts/check-docs.mjs), [check-docs.node.mjs](../../tests/documentation/check-docs.node.mjs), [documentation.md](../contracts/documentation.md#mechanical-checks-and-limits) |
| Python governance suite additions (`2026.12.1`–`2026.12.4`): `project.py init --dry-run`, `read_rules.py --max-layer` / `--omit-agents`, `[layout].exclude_dirs` in `docs-policy.toml`, cross-repo `consensus-inbox.toml`, shared Python `scripts/hooks/pre-commit`, and template-private origin guards | **Not copied (local Node carrier retained)**: ChatGPTBox is a Node.js 22 / Preact repository with a tested zero-dependency Node documentation checker (`scripts/check-docs.mjs`), ESLint module guards, and Vitest; adopting Python governance tooling or private-remote origin checks does not fit this public Node repository | [documentation.md](../contracts/documentation.md#mechanical-checks-and-limits) |

## Verification

- `npm run docs:test` — verified all existing documentation checker fixtures plus positive and negative `--ring-guard` (`changedFiles`, `--staged`, `--diff-base`, CLI argument validation, and `governanceFiles` policy validation) tests pass.
- `npm run docs:check` — verified 0 errors across all active docs, root entrypoints, and repo-local skills.
- `node scripts/check-docs.mjs --ring-guard --diff-base feat/v6-personal-outpost` — verified pure governance/doc branch passes with 0 errors.
- `npx eslint scripts/check-docs.mjs tests/documentation/check-docs.node.mjs` — verified 0 lint errors.
