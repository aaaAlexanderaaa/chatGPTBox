# Working on ChatGPTBox

ChatGPTBox is a Preact browser extension (Chromium MV3 and Firefox MV2) with
page functions, multiple AI connections, and optional local Node.js API and MCP
servers. Core extension and gateway paths are `stable`; new experimental
surfaces may move faster as `prototype` or `usable` work before hardening.

## Priority order

Apply these priorities in order whenever requirements pull against each other:

1. **User data, account safety, and the requested outcome**: Protect user data,
   credentials, and real-account write boundaries, and deliver the working
   result requested rather than extra paperwork or side detours.
2. **One authoritative owner per fact**: Keep product meaning in product
   contracts, runtime boundaries in [ARCHITECTURE.md](ARCHITECTURE.md),
   interface rules in their owning contracts, and derived state computed from
   one source.
3. **Clear module and style boundaries**: Keep modules focused, follow the
   published module API and ESLint boundary rules, split oversized files by
   responsibility, and keep component styles separate from global layout CSS.
4. **Consequence- and stage-matched verification**: Exercise real execution
   paths, builds, and browser surfaces proportional to domain maturity and risk.
5. **Reconciled owners and active-workspace hygiene**: Update the owning
   contract, architecture boundary, and affected guide when behavior changes,
   and retire superseded trade-offs or obsolete records out of active paths
   (leaving full history in `git`).

## Before writing code

Check three perspectives together before choosing design or process depth:

- **Executor**: Separate settled user choices from open engineering choices.
  Follow settled decisions directly; propose a change only with concrete
  evidence of a better outcome and clear trade-offs.
- **Collaborator**: Check outside prior art first (survey real products and
  recommend reuse when one already solves the need) and match ceremony to
  design stability. Keep early exploration light; write clear boundaries into
  the owning contract once direction settles.
- **Senior Architect**: Check domain maturity (`prototype`, `usable`, or
  `stable`) and **leverage**: focus effort on real differentiation, reuse
  proven libraries and authorities instead of maintaining weaker copies, keep
  supporting surfaces free of obvious weak spots, and protect public API/MCP
  contracts, durable storage, and real-account writes strictly on ChatGPTBox's
  `stable` core.

## Concrete triggers

| Object or effect | Required action and local owner |
| --- | --- |
| Broad, vague, or negative request ("build X", "feels wrong", or "want all") | Translate into goal, boundary, constraints, direction, and a phased plan first; separate sequencing from real conflicts and use bounded experience-guided exploration with generalizing summaries. Owner: [Development](docs/contracts/development.md#start-from-the-requested-outcome) |
| Unfamiliar domain research or external compatibility claims | Reuse verified local skills, evidence, and shared source catalogs first; run multi-line primary discovery and prefer official public APIs over brittle scraping without bypassing access controls. Owner: [Development](docs/contracts/development.md#investigate-the-decisive-uncertainty) |
| Any human- or agent-facing prose (`README*`, `ARCHITECTURE.md`, `docs/`, skills, UI copy, CLI errors) | Write direct, plain language in the audience's language; state what the object is, how it works, and any real scope boundary in one factual sentence. Owner: [Plain language standard](docs/README.md#language-standard) |
| Any state or config read in multiple places (storage, cache, Port, bridge, DOM, URL) | Assign one authoritative owner and derive downstream views from it. Owner: [Architecture](ARCHITECTURE.md#dependency-and-state-boundaries) and [Development](docs/contracts/development.md#reconcile-before-dependent-implementation) |
| Architecture, new modules, growing code/CSS, or cross-boundary messages | Preserve the five architecture pillars (positioning/leverage/non-goals, runtime flow, bounded interfaces, single-source state, verification), extract shared primitives only at `>= 2` real consumers (pruning zero-consumer shells), split oversized files by responsibility, and layer CSS from tokens to layout to components. Owner: [Architecture](ARCHITECTURE.md) and [Development](docs/contracts/development.md#reconcile-before-dependent-implementation) |
| UI design, layout, settings, popup, or visual presentation | Own specialist UX craft (posture, density, CJK-safe typography) and the mandatory WCAG 2.2 AA / URL-state / async / accessible-primitive / bare-URL live screenshot baseline directly; escalate only genuine product or visual direction trade-offs with rendered previews/screenshots. Owner: [Development](docs/contracts/development.md#apply-the-concerns-the-change-actually-touches) and [SettingsCenter](src/options/SettingsCenter.jsx) |
| Structuring docs, screens, guides, or reference content | Organize around the reader's task, put the answer first, keep one organizing scheme per level, use reader words (no internal codes or todos in reader views), and separate stable structure from volatile lists. Owner: [Documentation](docs/contracts/documentation.md#one-owner-per-decision) |
| Product direction, trade-offs, or scope changes | Investigate repository facts first, own reversible engineering choices directly, keep the primary goal separate from side fixes, and escalate genuine product/risk trade-offs with plain options. Owner: [Development](docs/contracts/development.md#start-from-the-requested-outcome) |
| ChatGPT Web or Gemini Web compatibility | Follow the repository's [ChatGPT Web skill](.agents/skills/chatgpt-web-adapt/SKILL.md) or [Gemini Web skill](.agents/skills/gemini-web-adapt/SKILL.md) and their owning interface contracts. |
| API gateway, MCP server, or Drafts workflows | Reconcile [API server](docs/api-server.md), [MCP server](docs/mcp-server.md), [Engine contract](docs/engine-contract.md), and [Drafts guide](docs/drafts/README.md). |
| Independent review or requested `/grill` | Load [.agents/skills/grill/SKILL.md](.agents/skills/grill/SKILL.md): run in a fresh context with author rationale withheld, start open-ended across goals, architecture, leverage/prior art, consistency, active-workspace hygiene, and open expectation violations, return findings (not verdicts), and re-verify fixes closed-loop. Owner: [Development](docs/contracts/development.md#choose-execution-depth-by-consequences) |
| External discipline learning or update | Inventory target facts first, read the source's complete operative rules before judging fit, record applicability by concrete repo facts, keep minimal footprint by default, and confirm before copying governance scripts or adding blocking gates. Owner: [Documentation](docs/contracts/documentation.md#read-rules-before-judging-their-fit) |

## Direct boundaries

- **Single-user local tool threat model**: ChatGPTBox is a single-user local
  browser extension plus optional local Node.js API/MCP gateway. Keep its four
  real boundaries solid (native account safety without replaying writes or
  probing disabled engines; local port/Host/Origin/Bearer auth and extension
  sender checks; user text safety on writes and paste redaction; practical
  lint, module-boundary, and doc-link checks), and avoid adding multi-step
  confirmations, sticky error locks, or forensic proofs that block the user's
  own recovery.
- **Verify real paths**: Run real commands, tests, builds, and browser checks
  matching the claim instead of stopping at mocks or static checks.
- **Finish authorized work**: Complete implementation, integration, docs
  reconciliation, and verification instead of stopping mid-task with a
  "Next steps" list unless a genuine human decision or hard blocker applies.
- **Respect real-account safety**: Never replay uncertain writes, probe write
  paths on real accounts without authorization, or silently downgrade models or
  permissions.
- **Use exact current UI labels**: [SettingsCenter](src/options/SettingsCenter.jsx)
  owns current settings navigation organized into 4 sidebar groups (`Workspace`:
  `General & Shortcuts`, `Appearance & Interaction`, `Functions`; `Engines`:
  `Engines & API` plus dynamic sub-pages for enabled engines `ChatGPT Web`,
  `Gemini Web`, `Grok Web`, `DeepSeek Harness`; `Sites & Privacy`:
  `Privacy & Redaction`, `Sites & Enhancements`; `Gateway & Data`:
  `Local API & MCP`, `Data, History & Diagnostics`).
- **Maintain docs at their owners**: Reconcile guides and plan states at
  closure, and run `npm run docs:check` (`npm run docs:test` when changing the
  checker). Executable commands and Node version live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Current paths

- [Documentation map](docs/README.md) — find the owning contract, guide, or record.
- [Product definition](docs/product/definition.md) and [Product contracts](docs/product/contracts.md) — accepted browser assistant direction and cross-feature guarantees.
- [Architecture](ARCHITECTURE.md) — extension, provider, module, and local server boundaries.
- [Contributing](CONTRIBUTING.md) — Node 22 setup, build outputs, lint, tests, and release hooks.

<a id="discipline-comparison-retained-on-2026-10-29"></a>

## Discipline alignment (2026-12-05)

ChatGPTBox's local discipline was updated on 2026-12-05 from `template-project`
(`2026.11.11`, commit `2861b1a`). The [comparison record](docs/evidence/2026-12-05-discipline-update.md)
lists target inventory facts, every delta from `2026.11.6` through `2026.11.11`,
and why ChatGPTBox keeps its tested Node documentation checker
(`scripts/check-docs.mjs`, `docs-policy.json`) and ESLint module guards rather
than adopting the template's Python governance suite. Earlier records remain in
[2026-11-28](docs/evidence/2026-11-28-discipline-update.md),
[2026-10-29](docs/evidence/2026-10-29-discipline-refresh.md), and
[2026-10-22](docs/evidence/2026-10-22-documentation-discipline.md).

| Area | Local owner |
| --- | --- |
| Priority order, problem framing, three-perspective leverage, authority boundary, expectations & active-workspace hygiene | [Start from the requested outcome](docs/contracts/development.md#start-from-the-requested-outcome) |
| Reuse-first multi-line research and official-API access fallbacks | [Investigate the decisive uncertainty](docs/contracts/development.md#investigate-the-decisive-uncertainty) |
| Five-pillar architecture clarity, single-source state, `>= 2` consumer reuse, anti-monolith splitting, layered CSS | [Reconcile before dependent implementation](docs/contracts/development.md#reconcile-before-dependent-implementation) |
| Neutral frontend design/engineering handshake, CJK typography, live-browser safeguards, visual-first trade-offs | [Apply the concerns](docs/contracts/development.md#apply-the-concerns-the-change-actually-touches) |
| Reader-task-first information organization & positive-first plain language | [One owner per decision](docs/contracts/documentation.md#one-owner-per-decision), [Language standard](docs/README.md#language-standard) |
| Stage-matched delivery, fan-out containment floor, bidirectional verification, open closed-loop `/grill` review | [Choose execution depth](docs/contracts/development.md#choose-execution-depth-by-consequences), [Verify promises and effects](docs/contracts/development.md#verify-promises-and-effects) |
| External learning & local carrier preservation (Node checker + ESLint + Vitest retained) | [Read rules before judging their fit](docs/contracts/documentation.md#read-rules-before-judging-their-fit) |
