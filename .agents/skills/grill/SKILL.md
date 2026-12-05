---
name: grill
description: Challenge ChatGPTBox product direction, architecture, module boundaries, UX, or accumulated debt from first principles before building unapproved designs or after major changes, and run open closed-loop independent reviews.
---

# Grill Skill (ChatGPTBox)

Use `/grill` in two moments:

1. **Pre-implementation Design Grill** — before building an unapproved product,
   workflow, or UI direction so assumptions and trade-offs are settled first.
2. **Holistic Project Review** — after substantial change accumulation (for
   example ~12 commits or 4+ modules since the last holistic check) or on
   explicit owner request to catch goal drift, architectural erosion,
   cross-document contradictions, or unnecessary complexity.

## 1. Collect Objective Facts First

Before judging, gather live repository facts:

- Run `npm run docs:check` and inspect `git log` / changed files across `src/`,
  `scripts/`, `docs/`, and `tests/`.
- Read the owning product, architecture, and delivery contracts:
  [docs/README.md](../../../docs/README.md),
  [docs/product/definition.md](../../../docs/product/definition.md),
  [docs/product/contracts.md](../../../docs/product/contracts.md),
  [ARCHITECTURE.md](../../../ARCHITECTURE.md), and
  [docs/contracts/development.md](../../../docs/contracts/development.md#choose-execution-depth-by-consequences).
- Note structural pressure points (oversized files, catch-all folders, module
  boundary rules in `.eslintrc.json` and `tests/module-boundary.test.mjs`,
  failing or fragile checks).

## 2. Pre-Implementation Design Grill

Never extend an unapproved UI sketch, product flow, or structural shortcut as
settled consent:

- Re-read the user's goal from scratch and diagnose concrete flaws in any
  existing draft (task order, cognitive load, missing failure/recovery states,
  real usability).
- Separate **owner product/visual direction trade-offs** from **specialist
  engineering and UX craft**:
  - Own single-answer UX, accessibility, layout, and engineering decisions
    directly (following the WCAG 2.2 AA / URL-state / async / screenshot
    baseline in [development.md](../../../docs/contracts/development.md#apply-the-concerns-the-change-actually-touches)).
  - Escalate genuine product or visual direction trade-offs with rendered
    visual previews or real screenshots (including current-screen screenshots
    when changing an existing UI, and contrasting real-world benchmarks plus
    atomic official-token calibration across multiple scenes when picking a new
    visual direction) plus plain outcome trade-offs.

## 3. Open-Ended, Blind-to-Rationale Independent Review

A valid independent Grill review requires fresh isolation and open inquiry:

1. **Fresh context with withheld author rationale**: Spawn fresh read-only
   subagent(s) that did not write the code or proposal. Supply only repository
   access, the user's original goal, and standing agreements (`AGENTS.md`,
   `ARCHITECTURE.md`, owning contracts) — withhold the author's excuses or
   defenses until after initial findings are recorded.
2. **Open-ended holistic mandate first**: Never pre-confine reviewers to a
   narrow bug checklist or yes/no gate. Start with open first-principles
   questions:
   - Inspect judgments with open expectation violations first, and consider
     **removing or simplifying** complexity before proposing additions —
     including pruning zero-consumer abstraction shells and retiring superseded
     early trade-offs or obsolete docs out of active paths (leaving full history
     in `git`).
   - Check goal alignment vs. proxy drift, prior-art reuse and leverage (never
     hand-maintaining weaker copies of existing tools, libraries, or authorities
     while leaving obvious weak spots in supporting areas), system boundaries
     and state ownership, runtime/failure flows, cross-document consistency,
     code/CSS maintainability, and real usability for an unfamiliar user or
     contributor.
3. **Vary the angle (use at least two for milestone or repo-wide reviews)**:
   - **Holistic Architecture, Consistency & Maintainability reviewer**: checks
     product promises vs. actual code seams, single-source state, monolith
     pressure, real-account/gateway safety invariants, and doc-vs-code drift.
   - **Unfamiliar Reader & User Experience reviewer**: reads entry docs,
     settings/popup/assistant UI flows, gateway/MCP/Drafts workflows, and tests
     as a first-time user or new maintainer with zero insider memory.
   - **Coverage & Freshness reviewer** (when judging current-state or
     compatibility claims): lists expectations *before* reading the deliverable
     and settles currency using dated primary sources retrieved during the
     review rather than model memory.
4. **Findings, not verdicts**: Reviewers return severity-ranked findings with
   concrete file evidence, user/maintenance consequences, and simplification
   options. Milestone or release acceptance stays with the owner.
5. **Closed-loop re-verification**: After fixing findings, return the updated
   deliverable to the original reviewer context (and run a fresh unprimed pass
   when structural changes are large) to confirm the root defects are gone
   before calling the review closed.
