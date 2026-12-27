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
   code-to-spec gaps, cross-document contradictions, or unnecessary complexity.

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
  and bundle-isolation rules in `.eslintrc.json` and
  `tests/module-boundary.test.mjs`, failing or fragile checks).

## 2. Pre-Implementation Design Grill

Never extend an unapproved UI sketch, product flow, or structural shortcut as
settled consent:

- Re-read the user's goal from scratch and diagnose concrete flaws in any
  existing draft (task order, cognitive load, missing failure/recovery states,
  real usability).
- **Pre-refactor capability & invariant inventory**: Before simplifying or
  refactoring an existing UI or subsystem, list the core user capabilities and
  layout/behavior invariants that must survive so useful features are not
  accidentally dropped, and keep visual changes decoupled from core business
  state machines.
- **High-frequency compact surfaces first**: Prioritize daily compact working
  surfaces (selection micro-capsule, Command Bar, InlineBubble, Popup, Side
  Panel, primary input areas) ahead of wide settings pages. For complex or
  unfamiliar layouts, verify spacing, hierarchy, and breakpoints in a low-cost
  standalone HTML sketch before editing full application code.
- Separate **owner product/visual direction trade-offs** from **specialist
  engineering and UX craft**:
  - Own single-answer UX, accessibility, layout, and engineering decisions
    directly (following the WCAG 2.2 AA / URL-state / async / `n = ...`
    denominator / incognito multi-role screenshot baseline in
    [development.md](../../../docs/contracts/development.md#apply-the-concerns-the-change-actually-touches)).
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
   defenses until after initial findings are recorded. Verify that isolation
   actually holds (no build-session rationales injected) rather than assuming
   it from starting a new subagent.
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
     code/CSS maintainability, privacy/secret hygiene
     ([RELEASING.md](../../../RELEASING.md#pre-release-privacy-check)), and
     real usability for an unfamiliar user or contributor.
3. **Vary the angle (use at least two for milestone or repo-wide reviews)**:
   - **Holistic Architecture, Consistency & Maintainability reviewer**: checks
     product promises vs. actual code seams, single-source state, monolith
     pressure, real-account/gateway safety invariants, and doc-vs-code drift.
   - **Unfamiliar Reader & User Experience reviewer**: reads entry docs,
     settings/popup/assistant UI flows, gateway/MCP/Drafts workflows, and tests
     as a first-time user or new maintainer with zero insider memory. **Before
     reading source files**, restate in **2–5 plain sentences** what the system
     is meant to do and how it currently runs; a missing or distorted
     restatement is itself a high-priority clarity gap to report before listing
     details.
   - **Coverage & Freshness reviewer** (when judging current-state or
     compatibility claims): lists expectations *before* reading the deliverable
     and settles currency using dated primary sources retrieved during the
     review rather than model memory.
   - **Code-to-Spec & Intent Alignment reviewer** (when checking doc-lagged
     modules or auditing a substantive feature diff): inspects live code
     directly against spec promises rather than trusting checked task boxes.
     Check four concrete code-to-spec gaps:
     1. promised behavior missing from code;
     2. data models missing documented fields or states;
     3. hardcoded or mocked shortcuts replacing real logic;
     4. undeclared architectural or dependency shifts (plus major undocumented
        code behavior).
     When auditing a specific change diff, list the reasonable ways to read the
     original request first, note which reading the diff actually implemented,
     and confirm that tests exercise the interface the request cares about.
4. **4-point alignment across perspectives**: When combining findings from
   multiple reviewers or angles, organize each position on four points so
   agreements and disagreements compare directly:
   - **Goal**: the core outcome this perspective protects;
   - **Verifiable Facts vs. Judgments**: observable file/runtime evidence kept
     separate from interpretation and value trade-offs;
   - **Trade-offs & Second-Best**: what the recommendation gives up and how the
     strongest runner-up compares;
   - **Two-Axis Placement**: current position on two non-overlapping dimensions
     and which axis moves first.
   Resolve genuine post-fact disagreements via one of three exits: run a
   factual test/command, physically decouple conflicting goals into separate
   artifacts, or present a concise one-screen decision card when trade-offs are
   inseparable.
5. **Mark failed runs `not run` and return findings, not verdicts**: If a
   parallel reviewer session times out or errors out, explicitly record that
   angle as `not run` rather than counting silence as a clean pass. Reviewers
   return severity-ranked findings with concrete file evidence, user/maintenance
   consequences, and simplification options. Milestone or release acceptance
   stays with the owner.
6. **Cap multi-pass AI review at 1–2 rounds by default**: Independent AI
   reviews surface new comments on every pass. Fix real defects and direction
   mismatches, then stop after 1–2 rounds once those are resolved rather than
   looping toward zero comments.

## 4. Evidence-Based Response & Closed-Loop Re-Verification

Handle findings on evidence before re-checking:

- Read full feedback, verify each claim against live code, and clarify ambiguous
  points together before editing.
- Fix confirmed defects directly. If you push back on a finding, cite concrete
  files or runtime output the reviewer can inspect. When a disagreement rests on
  hidden context the reviewer could not see, hand that item to the owner instead
  of dismissing it unilaterally.
- **Anti-oscillation stop**: If follow-up fixes start oscillating — fixing one
  finding breaks another or undoes an earlier fix — stop the review loop and
  bring the trade-off to the owner.
- **Closed-loop re-verification**: After fixing findings, return the updated
  deliverable to the original reviewer context (and run a fresh unprimed pass
  when structural changes are large) to confirm the root defects are gone
  before closing the review.
