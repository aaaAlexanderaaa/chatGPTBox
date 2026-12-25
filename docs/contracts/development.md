---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-25
---

# Development and collaboration

## Start from the requested outcome

Read the request, the owning product or interface contract, the relevant
architecture boundary, and current code before proposing changes. Resolve
checkable technical facts from the codebase, Git history, local tests, and
primary documentation before asking the user.

### Decision authority boundary

The user owns product direction, audience priority, visual direction, scope vs.
cost trade-offs, irreversible external side effects, and risk acceptance.
Contributors own technical architecture, specialist UX and information
architecture craft, reversible implementation choices, and factual
investigation:

- **Own specialist judgments directly**: When a technical or UX question has one
  clearly superior engineering answer—such as keeping controls spatially stable,
  fixing accessibility contrast, choosing responsive breakpoints, or organizing
  information for the reader's first question—implement it directly. Keep
  technical details out of multiple-choice prompts.
- **Escalate real trade-offs with visible baseline context**: Ask the user only
  when viable options trade off genuine product outcomes (audience priority,
  capability vs. cost, overall aesthetic direction, or security/account risk).
  State what exists today and why it falls short in plain words, attach real
  screenshots or rendered visual previews whenever UI or layout is involved,
  frame choices around plain outcomes, and keep the requested primary goal
  separate from opportunistic cleanup or side fixes.
- **Stay aligned with the full request**: Compare each step and the final
  deliverable against the original request and later corrections. When the user
  authorizes work through a named end state, deliver through that end state
  instead of stopping early with a list of remaining steps. Pause only a
  blocked path while continuing unaffected authorized work.

### Three-perspective judgment before code

When a request arrives broad, vague, or mainly negative ("this feels wrong"),
translate it into a clear **goal, boundary, constraints, direction, and phased
plan** before designing or coding. For uncertain or negative feedback, explore
contrasting experience-backed directions sized to the problem and summarize
choices aloud into a stronger rule instead of making blind one-off tweaks; when
the user asks for everything at once, separate sequencing from genuine UX or
architecture conflicts.

Before choosing design or verification weight, check three angles at once:

1. **Executor**: Separate settled owner choices from open engineering choices;
   follow settled decisions directly unless concrete evidence justifies a
   trade-off proposal.
2. **Collaborator**: Check outside prior art first (survey mature open-source,
   commercial, and niche products and recommend direct reuse when one already
   solves the need) and keep early exploration light so ideas validate quickly;
   record clear boundaries in the owning contract once direction settles.
3. **Senior Architect**: Check the domain's maturity stage (`prototype`,
   `usable`, or `stable`) and **leverage**: focus effort on real
   differentiation, reuse proven libraries, public data, and authorities rather
   than hand-maintaining weaker copies, keep supporting surfaces free of obvious
   weak spots, and protect ChatGPTBox's `stable` core (extension, storage,
   provider, and gateway paths) while allowing isolated new experiments to start
   at `prototype` or `usable`.

### Judgments, expectations, and three resolutions

Standing technical judgments—contracts, architecture invariants, build-failing
checks, and health constraints—state their expectation: what should happen and
what observation would contradict it. When later work contradicts an
expectation, record the discrepancy at the owning document and resolve it in one
of three ways:

1. **Revise the expectation**: Change or retire the rule when the expectation
   proved wrong or obsolete.
2. **Correct the phenomenon**: Fix the code or docs when the expectation still
   serves the product goal.
3. **Accept with a stronger description**: Replace the old rule with one clear
   statement that covers both cases and remains falsifiable.

Numbers (such as file line budgets) act as reminders to inspect responsibility;
build-failing checks enforce concrete facts.

Keep active workspace documents (`AGENTS.md`, `ARCHITECTURE.md`, active
contracts, plans, and skills) limited to rules, boundaries, and expectations
that still govern the repository today. Retire or move superseded trade-offs and
obsolete drafts out of active paths and let `git` history preserve older detail.

## Investigate the decisive uncertainty

Reuse verified local skills, evidence records, and shared source catalogs before
searching from scratch, then inspect primary sources across multiple lines:
official documentation, specifications, actual upstream source code, living
practitioner communities, public skill workflows (reading working patterns
without executing unaudited scripts), and native-language friction terms.
Separate discovery weight from settlement weight by jumping back to primary
records before settling facts, and check counter-arguments on contested
questions.

- **Discover blind spots externally first**: Never hypothesize blind spots from
  memory before searching. Look directly at real failures, migration-off
  postmortems, opposing views, scale inflection points, and independent
  reference checklists externally, then compare what you found against existing
  material.
- **Choose observations that distinguish competing explanations**: State the
  mechanism, holding conditions, and what observed result would change the
  conclusion. For a substantive recommendation, compare the strongest feasible
  alternative under current constraints (naming expected value, cost, and
  switching conditions).
- **Stop researching on explicit exits**: Match research depth to purpose and
  stop once one exit holds:
  - `STOP_TO_DRAFT`: switching source types no longer changes the main
    explanation, testing pessimistic vs. optimistic bounds does not flip the
    top-two choice, or multiple primary paths hit the same undisclosed wall.
  - `FILL_KEY_GAP`: cross-checks expose 1–2 concrete blind spots that could
    change the main explanation or choice -> run 1–2 targeted probes strictly
    for those gaps, fold them in, and move on.
  - `STOP_AND_TEST` (reversible tasks): confidence is ~60–70% and running one
    small real-world test beats another round of reading -> deliver the current
    judgment plus one concrete minimal test and the observation that would
    change the choice.
- **Keep backend verification hygiene separate from foreground delivery**:
  Verify versions, units, dates, and definitions against primary records in
  scratch notes, and keep raw search logs, lookup receipts, and accounting
  lists out of reader-facing outputs. Prune numbers that do not change the
  causal explanation or decision, give every retained figure a clear scale
  reference, and draft long reports in a clean context fed only distilled facts
  and conclusions.
- **Separate exact engineering facts from open-domain data**: Present differing
  sources and premises side by side rather than inventing composite scores or
  false precision. For consequential or disputed conclusions, run a bounded
  comparison with a meaningful difference in evidence, question framing, or
  independent model within the active permission envelope.
- **Prefer official public APIs over brittle scraping**: When a public web
  frontend returns a JS empty shell or WAF `403`, prefer the publisher's
  official open API, structured feed, `/llms.txt`, or upstream Git tag. On
  transient errors switch to a permitted fallback of comparable evidence
  quality; never bypass access controls, sandboxes, or CAPTCHAs, and report
  exact remaining boundaries plainly.

## Retain experience where matching work begins

Before repeating an investigation, check the owning contract or maintenance
skill (for example,
[chatgpt-web-adapt](../../.agents/skills/chatgpt-web-adapt/SKILL.md) or
[gemini-web-adapt](../../.agents/skills/gemini-web-adapt/SKILL.md)). Retain
reusable methods and failures alongside their observed result, explanation,
applicable conditions, and reason to revalidate.

Fix the smallest responsible default, interface, example, or retrieval route.
Check plausible sibling cases and boundaries where the lesson should stay
scoped, place a locator at the matching entrypoint, and keep current procedures
separate from dated evidence.

## Reconcile before dependent implementation

When changing behavior, update its owning product, interface, or architecture
document with the trigger, visible result, failure behavior, boundaries, and
verification scope. Small local fixes update their existing owner directly
without a standalone plan.

### Architecture clarity, state ownership, and modularity

Keep system and boundary descriptions clear across five pillars:

1. **Positioning, differentiation, leverage, and non-goals**: Who the module
   serves, what it guarantees, how it reuses proven libraries or authorities
   instead of hand-maintaining weaker copies, and what stays outside its scope
   so modules stay centered on their primary promise (without leaving obvious
   weak spots in supporting surfaces).
2. **End-to-end runtime and failure flow**: How requests, state transitions,
   and failure recovery run from trigger to completion.
3. **Bounded domains, narrow interfaces, and forbidden couplings**: Explicit
   seams such as `src/protocol/messages.mjs`, `src/engines/contract.mjs`, and
   the ESLint + AST `tests/module-boundary.test.mjs` rules. Lower shared layers
   never import upper feature or UI layers, and heavy optional libraries
   (`re2js`, `pdfjs-dist`) stay isolated out of `shared.js`, `background.js`,
   and `content-script.js`.
4. **Single source of state and hard invariants**: Give every piece of state or
   configuration read in multiple places one authoritative owner (config store,
   background owner, engine store, or URL parameter) and compute derived views
   mechanically. Pass explicit UTC timestamps or injectable clocks across
   boundaries, and isolate test fixtures from production paths.
5. **Entrypoints and fitness checks**: Named public entrypoints paired with
   automated guards.

Split oversized code and stylesheet files by cohesive responsibility when they
become hard to follow (using ~500 lines for source and ~300 lines for styles as
inspection reminders, never by squeezing formatting). Prefer capability-named
folders over adding new catch-all `utils/` or `helpers/` buckets. Promote
cross-module components or shared abstractions only once at least two real
consumers need them, and prune zero-consumer abstraction shells during reviews.
For growing UI surfaces, layer CSS cleanly: design tokens (`tokens` / CSS custom
properties) -> base and layout shell -> component-scoped styles and shared
accessible primitives.

## Apply the concerns the change actually touches

Read the complete applicable owner section and its exceptions before making
dependent changes. Route work by the boundaries a change actually affects:

| Affected boundary | Required consideration and local owner |
| --- | --- |
| UI, settings, popup, or visual surfaces | Frontend design/engineering handshake below, [SettingsCenter](../../src/options/SettingsCenter.jsx), and owning product/surface doc |
| Public interface, web provider, or external protocol | Request/response/event/error semantics, identity, auth, capability, streaming, stop, timeout, uncertain writes, compatibility and removal; [Product contracts](../product/contracts.md), [Engine contract](../engine-contract.md), provider owner |
| Local gateway or MCP | [API server](../api-server.md), [MCP server](../mcp-server.md); caller auth, request identity, concurrency, acknowledgement, actionable errors, bounded recovery |
| Stored state, cache, or migration | Existing storage owner and [Cache lifecycle](../cache-lifecycle.md); atomicity, ordering, MV3 restart, stale data, replay safety, retention, schema evolution |
| Both sides of a message | [Architecture](../../ARCHITECTURE.md#dependency-and-state-boundaries) and [messages.mjs](../../src/protocol/messages.mjs); update producer and consumer together |
| Permissions, identity, or untrusted input | Least privilege, trust boundaries, redaction/sanitization, and real-account write safety |
| Hot path, scale, or resource cost | Actual load, memory/time bounds, saturation, backpressure, and exhaustion handling |
| Availability, timeout, retry, or operator flow | Dependency failures, diagnostics, intervention and rollback triggers |
| Build, dependency, or release | [Contributing](../../CONTRIBUTING.md), [RELEASING.md](../../RELEASING.md), lockfile, webpack bundles, and CI workflows |
| Time or clock | Declared UTC instant, calendar, or duration meaning; injectable consumer clock; explicit handling for missing or ambiguous inputs |
| Visible samples, metrics, or analytical views | Raw input source, explicit filter/exclusion rules, counts beside proportions, verifiable records, and declared reference time |
| Documentation | [Documentation discipline](documentation.md); single owner, reader-first structure, lifecycle, and verified links |

### Frontend design and engineering handshake

Frontend work combines two coupled layers with clear decision ownership:

1. **Product and visual direction (owner decides)**: Primary audience, overall
   visual character, owner preferences, and genuine workflow trade-offs. Read
   any provided owner preference profile first and record only project-specific
   deviations in `docs/design/DESIGN.md`. Declare upfront whether a UI task
   calls for a fast build (quick validation) or fine craft (long-lived primary
   surface). Before simplifying or refactoring an existing UI, write down the
   core user capabilities and layout invariants that must survive so useful
   features are not accidentally dropped, and keep visual changes decoupled from
   core business state machines. For complex or unfamiliar layouts, verify
   spacing, hierarchy, and breakpoints in a low-cost standalone HTML sketch
   before editing full application code. When aligning a new visual direction
   with a non-designer owner, start with contrasting real-world cross-domain
   benchmarks or proven palettes across multiple real scenes, summarize kept and
   rejected choices into a clearer rule, and calibrate narrower options on
   official-token style tiles or live interactive surfaces rather than
   single-screen fake mockups.
2. **Specialist design craft (agent executes directly and shows screenshots)**:
   - **High-frequency compact surfaces first**: Prioritize daily compact working
     surfaces (selection micro-capsule, Command Bar, InlineBubble, toolbar
     Popup, Chrome Side Panel, and primary input areas) ahead of wide settings
     or configuration pages so usable working space is never squeezed.
   - Derive layout from application posture (`sovereign` workspace, `transient`
     utility, `daemonic` background monitor, or `embedded` host widget) and
     continuous user actions: stable coordinates for sequential triage, aligned
     panes for side-by-side comparison, comfortable reading measure (`45–75`
     Latin or `25–40` CJK characters), shared-token density scaling (`compact`,
     `regular`, `spacious`), and progressive disclosure for rare options.
   - For deep-reading surfaces (such as Drafts HTML previews or long-answer
     readers): use a calm unified sheet, non-blocking left TOC + progress,
     collision-free aligned right sidenotes on wide screens, pointer-leave
     auto-dismissing inline previews, and inline pop-ins directly beneath the
     paragraph on half-screen (`~760–920px`) and mobile widths instead of
     dumping notes at section bottoms.
   - Establish clear focal hierarchy, resting interactive signifiers (no hover
     hunting), and proportional panel weight. Apply `W3C clreq` CJK-Latin
     spacing, `text-wrap: balance` on English or short headings only (turn it
     off on long CJK headings where 2–4 character words split awkwardly),
     `text-wrap: pretty` on prose, and `tabular-nums` on numbers.
   - Match data presentation to the relationship being read (orthogonal visual
     channels, discrete semantic zoom, Micro/Macro density with live
     denominators, visible sample-size denominators `n = ...` on proportion or
     percentage visuals, and dimmed Focus+Context instead of sparse fake
     minimalism), take colors from mature design-system tokens or published
     palettes coordinated around 60–30–10 area intensity with `OKLab`/`OKLCH`
     gradients, reserve shadows for transient overlays, and use translucent blur
     only over real scrolling content at verified `>= 4.5:1` contrast.
   - Match visual asset strategy to deliverable lifetime: keep long-lived
     production web UIs light on heavy bitmaps for maintainability, whereas
     one-off slides and concept decks should use crisp direct screenshots
     instead of forcing complex diagrams into clumsy hand-drawn vectors.
3. **Mandatory frontend engineering baseline (non-negotiable; outranks style)**:
   - **WCAG 2.2 AA & ergonomics**: Measured contrast `>= 4.5:1` for normal text
     (`>= 3:1` for large text, icons, control borders, `:focus-visible` rings,
     and chart marks); never rely on color alone; full keyboard navigation
     (`Tab`, `Enter`/`Space`, `Escape` closing overlays and restoring focus);
     desktop targets `>= 24x24px` (touch `40–44px`); usable at `200%` zoom and
     down to `320px` width without two-dimensional page overflow.
   - **State, URL sync, lazy chunks & async safety**: Sync view-shaping state
     (tabs, filters, search, selection) to URL parameters where applicable;
     model multi-step flows with explicit finite states rather than overlapping
     booleans; handle `loading` (keep stale data visible; delay spinners
     `150–300ms`), `empty`, `partial`, `error`, `offline`, and `stale` states;
     cancel or ignore stale async responses; guard against double submission.
     For lazy-loaded chunks, render explicit error and manual retry states
     instead of re-calling failed imports in render loops, validate persisted
     state against a lightweight initial manifest so cold reloads never drop
     saved progress, and record clear/downgrade tombstones so reset entries do
     not resurrect during sync.
   - **Semantic HTML, Web Platform primitives & forms**: Prefer native elements
     (`button`, `a`, `label`, `dialog`, `table`), Web Platform primitives
     (`Popover API`, `CSS Anchor Positioning`, `@container`, `@layer`,
     `View Transitions API`), and shared accessible headless primitives; choose
     DOM for text/forms/UI, SVG for bounded charts, and Canvas only for high-
     volume dynamic marks with text fallbacks. Bind every input to a visible
     `<label>` with seamless click targets (zero dead gaps), keep paste
     enabled, handle CJK IME composition (`isComposing`) on `Cmd/Ctrl+Enter`
     and `Escape`, preserve input on error, and focus the first invalid field.
   - **Resilient styling, horizontal containers & motion**: Layer tokens ->
     layout -> component CSS, size controls from content with `@container`
     collapse, use `dvh` / `safe-area-inset` and `scrollbar-gutter: stable`,
     and prefer local horizontal container scrolling with sticky row/lane
     headers for wide timelines or dense matrices instead of crushing 2D views
     into cramped stacks. Keep `INP < 200ms` (yielding long tasks), prevent
     hover layout or font-weight shift (`0px` shift; use `pointer-events: none`
     floating tooltips or fixed slots), give immediate visual feedback before
     commit, limit interruptible `transform`/`opacity` transitions to
     `<= 200–300ms` (`ease-out` or spring), and honor `prefers-reduced-motion`.

### Service, state, and time rules

- Define explicit state transitions and actionable public errors (stating cause
  and next action). Validate against the input contract so invalid config or a
  missing dependency fails cleanly instead of silently downgrading capability.
- Keep payloads, counts, cursors, stored state, and replay aligned to one truth;
  UI surfaces project authoritative state and permissions rather than guessing
  from private internals.
- Preserve external timestamps' units, interpret declared offsets as instants,
  and inject clocks through the real consumer path for midnight, duration, and
  missing-policy tests.

## Choose execution depth by consequences

Match process weight to domain stage (`prototype` / `usable` / `stable`) and
recovery cost rather than file count. At project or sprint start, declare both
the **rigor tier** (light for early exploration or low-risk scripts, strict for
shared interfaces or persistent user data) and the **review focus** (product
direction, usability, data safety, or contract stability):

- **Routine changes** (authorized, bounded, cheap to recover): Update the
  existing owner directly and verify on the real path; no standalone plan.
- **Material changes** (public API/MCP contracts, durable storage/migrations,
  cross-subsystem refactors): Use a concise plan under
  [plans and closure](documentation.md#plans-and-closure).
- **High-risk changes** (authentication/isolation, irreversible migrations,
  serious user-data or real-account harm): Require independent design review
  before implementation and fresh completion review before release.
- **Interactive vs. unattended collaboration**: In interactive work with the
  owner on a strong reasoning model, keep routine delivery direct and reserve
  multi-agent or independent `/grill` reviews for high-risk boundaries, major
  accumulated change (for example ~12 commits or 4+ modules since the last
  holistic review), or explicit owner requests. Unattended autonomous loops
  require explicit owner authorization, bounded write/resource limits, and
  fresh-context review before closing milestones. When no real user feedback
  exists in an unattended run, never fabricate simulated-user takeaway or
  value-gained narratives; record only observed command results, actual file or
  data changes, and open blockers.

### Independent review and `/grill` protocol

When running an independent review or `/grill` check:

1. **Fresh context, withheld rationale**: Run in a fresh session supplied with
   the user's original request, standing repository agreements, and the actual
   deliverable—without the author's explanations or defense. Verify that
   isolation actually holds (no build-session rationales injected) rather than
   assuming it from spawning a subagent.
2. **Open-ended holistic scope first**: Inspect judgments with open expectation
   violations and simplification/subtraction candidates first; evaluate goal
   alignment, architecture boundaries, cross-document consistency, and real
   usability before targeted bug lists.
3. **Vary the angle (use at least two for milestone reviews)**:
   - **Holistic Architecture & Consistency**: system boundaries, single-source
     state, real-account/gateway invariants, and cross-document consistency.
   - **Unfamiliar Reader / Owner**: before reading source files, restate in 2–5
     plain sentences what the system is meant to do and how it currently runs;
     a missing or distorted restatement is itself a high-priority clarity gap
     reported first.
   - **Coverage & Freshness**: list expected coverage before inspecting the
     deliverable and verify current-state claims against dated primary sources
     fetched at review time.
   - **Code-to-Spec & Intent Alignment**: inspect live code directly against
     spec promises (rather than trusting checked task boxes) across four
     concrete gaps—promised behavior missing from code, data models missing
     documented fields or states, hardcoded or mocked shortcuts replacing real
     logic, and undeclared architectural or dependency shifts—plus major code
     behavior missing from specs. On a feature diff, list reasonable readings
     of the original request first, note which reading was implemented, and
     confirm tests exercise the requested interface.
4. **Align multi-perspective conclusions on four points**: When multiple
   reviewers or perspectives inspect the same object, align each conclusion on
   (a) **Goal** (core outcome protected), (b) **Verifiable Facts vs. Judgments**
   (observable evidence separated from interpretation and value trade-offs),
   (c) **Trade-offs & Second-Best** (what the proposal gives up and how the
   strongest runner-up compares), and (d) **Two-Axis Placement** (current
   position on two non-overlapping dimensions and which axis moves first).
   Resolve genuine post-fact disagreements by running a factual test, physically
   decoupling conflicting goals into separate artifacts, or presenting a
   one-screen decision card when trade-offs are inseparable.
5. **Mark failed reviewers `not run` and report findings, not verdicts**: Record
   any timed-out or failed parallel reviewer session as `not run` rather than
   counting silence as a clean pass. Reviewers return severity-ranked findings;
   the owner confirms milestone completion.
6. **Evidence-based response, oscillation stop, and 1–2 round cap**: Read full
   feedback, verify each claim against code, and ask ambiguous points together
   before editing. Push back with concrete file or runtime evidence when a
   suggestion conflicts with project constraints, hand disagreements rooted in
   hidden context to the owner, and stop to involve the owner if follow-up fixes
   start oscillating (fixing one finding breaks another or undoes an earlier
   fix). Cap multi-pass independent AI review at **1–2 rounds by default**: fix
   real defects and direction mismatches, then stop once resolved rather than
   looping toward zero comments.
7. **Closed-loop re-verification**: After fixing findings, return the updated
   deliverable to the original reviewer (and a fresh reviewer for large
   structural shifts) to confirm the root issues are gone.

### Experiments and bounded delegation

A technical experiment inside existing authority names its question, disposable
path, stop bound, and cleanup steps; it produces evidence until adopted into an
authorized change. Delegated subagents receive the parent outcome, relevant
constraints, baseline, allowed effects, verification target, and stop condition;
the parent reconciles conflicts and verifies the integrated result.

## Bound repeated work and account use

Before spending rate-limited, billed, or real-account resources, declare the
expected volume and stop condition, then report actual use. On rate limits or
account challenges, stop the affected path and inspect the cause instead of
retrying blindly or switching models/keys on an ambiguous write.

Reuse prior verification only while the artifact, dependencies, criteria, and
freshness still match. When scale matters, distinguish object count,
accumulated runs, and concurrency/rate, and test the consequential axis.

## Verify promises and effects

Verify changes from both directions before claiming completion:

1. **Promise -> Observation (verified in the current turn)**: Exercise the real
   runtime entrypoint (Vitest unit/integration tests, built Chromium MV3
   extension bundle, local gateway/MCP server, or real browser interaction) in
   the current turn for every promised user outcome—including parent inspection
   of `git diff` and live command output after subagent work.
   - For locally reproducible defects, confirm the new regression test actually
     catches the defect before relying on it.
   - When a defect depends on hardware, timing races, or external environments
     that local tests cannot reproduce, state that boundary plainly and verify
     via live observation or diagnostic logs instead of artificial mocks or
     extra test-only branches.
   - For reusable parsers, redactors, filters, or rule engines, add
     domain-covering property or counterexample tests so logic cannot pass by
     hardcoding a few examples.
   - If the same error, visual/prose defect, or owner rejection repeats 2–3
     times in a row, stop patching in place: check whether observation is
     missing or restart in a clean context supplied only with isolated inputs
     (code: interface contract + failing test without old implementation; UI:
     sample data + layout goal without old CSS/SVG; prose: verified facts +
     positive samples), moving old drafts and intermediate outputs out of active
     paths first.
2. **Observation -> Unintended side effects**: Check `git status`, written
   files, network/storage side effects, error states, and layout bounds to
   confirm nothing extra leaked or broke. Check live code directly against
   documented promises instead of trusting checked-off task boxes.
3. **UI visual verification**: For created or modified UI surfaces, test
   against a fresh port or clean cache context at the exact bare default URL or
   entry route across narrow (`360–390px`), half-screen (`760–800px`), standard
   (`1280–1440px`), and wide (`1920px+`) widths plus `200%` zoom. Walk through
   desktop and mobile viewports in a fresh incognito session across distinct
   roles (first-time visitor, repeat operator, or multi-role states) rather than
   testing only one cached path. Verify cold reload persistence, Back/Forward
   query-parameter cleanup, `0px` hover shift, and `prefers-reduced-motion`.
   Scroll top, middle, and bottom while exercising real hover/hover-leave,
   clicks, tabs, drawers, and reflow, and inspect real screenshots visually for
   CJK wrapping, clipping, translucent contrast, and spacing.
4. **High-concurrency fan-out baseline (drift-containment floor)**: Before
   fanning out parallel subagents for bulk generation or multi-module edits,
   run a single-slice probe first, isolate workers by exclusive file boundaries
   or separate `git worktree` branches while keeping shared indexes and full
   builds centralized, enforce deterministic structural guards, and run a
   post-expansion fresh-context blind review. Treat this protocol as a floor
   that contains drift and blind spots rather than a gold standard—focused
   editing and human judgment still determine quality.
5. **Local checkpoint commits during multi-phase sprints**: During rapid
   multi-milestone sprints, create a local checkpoint commit on the working or
   feature branch after each verified phase so distinct tracks stay reversible
   and readable instead of accumulating one mixed tree. Keep checkpoints
   strictly local until the owner explicitly authorizes `git push`.
6. **Pre-release privacy and secret self-check**: Before any public commit, tag,
   or external share, complete the checklist in
   [RELEASING.md](../../RELEASING.md#pre-release-privacy-check) to confirm no
   secrets, HAR captures, private hostnames, or local username paths enter Git.
7. **Separate automated checks from human acceptance**: Report exactly what
   ran, under what environment, and what remains outside tested scope (such as
   live account behavior, native Drafts/iCloud sync, or physical OS IME and
   live BFCache hits). Keep automated green checks distinct from user sign-off.

Run the relevant checks from [Contributing](../../CONTRIBUTING.md). Docs-only
changes run `npm run docs:check` (plus `npm run docs:test` when editing the
checker) without unnecessary extension rebuilds or account traffic.

## Close and communicate

Deliver the authorized outcome completely, reconcile owning contracts, guides,
and plan states under [documentation closure](documentation.md#plans-and-closure),
and report what changed, why it matters, exact checks run, and any real open
limits in plain language.

When checks pass but real value disappoints or corrections repeat, inspect the
problem framing, alternatives, and selection standard before adding another
rule; consider goal-anchored subtraction (simplifying how to meet the goal
without abandoning it) before adding complexity.

The [2026-12-25 comparison record](../evidence/2026-12-25-discipline-update.md)
documents the latest alignment with `template-project` (`2026.12.4`).
