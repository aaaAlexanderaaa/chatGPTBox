---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-11-28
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

Before choosing design or verification weight, check three angles at once:

1. **Executor**: Separate settled owner choices from open engineering choices;
   follow settled decisions directly unless concrete evidence justifies a
   trade-off proposal.
2. **Collaborator**: Keep early exploration light so ideas validate quickly;
   record clear boundaries in the owning contract once direction settles.
3. **Senior Architect**: Check the domain's maturity stage (`prototype`,
   `usable`, or `stable`) and focus effort on what decides success there. Core
   ChatGPTBox extension, storage, provider, and gateway paths are `stable`;
   isolated new experiments can start at `prototype` or `usable`.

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

## Investigate the decisive uncertainty

Inspect repository sources first, then primary external sources (official docs,
specifications, actual upstream code, and reproducible experiments). Expand
research through credible practitioners and check counter-arguments on
contested questions before settling a recommendation.

- Choose observations that distinguish competing explanations and explain the
  mechanism, holding conditions, and what would change the conclusion.
- For consequential or disputed conclusions, run a bounded comparison with a
  meaningful difference in evidence, question framing, or independent model
  within the active permission envelope.
- For a substantive recommendation, compare the strongest feasible alternative
  under current constraints, naming expected value, cost, and switching
  conditions.
- Separate exact, reproducible engineering facts from open-domain or
  multi-definition data: present differing sources and premises side by side
  rather than inventing composite scores or false precision.
- When a tool or access path fails, switch to a permitted fallback that preserves
  evidence quality. Report exact remaining boundaries plainly without bypassing
  access controls, sandboxes, or CAPTCHAs.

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

1. **Positioning, promises, and non-goals**: Who the module serves, what it
   guarantees, and what stays outside its scope so modules stay centered on
   their primary promise.
2. **End-to-end runtime and failure flow**: How requests, state transitions,
   and failure recovery run from trigger to completion.
3. **Bounded domains, narrow interfaces, and forbidden couplings**: Explicit
   seams such as `src/modules/api.mjs`, `src/protocol/messages.mjs`, and the
   ESLint + `tests/module-boundary.test.mjs` rules. Lower shared layers never
   import upper feature or UI layers.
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
folders over adding new catch-all `utils/` or `helpers/` buckets. For growing
UI surfaces, layer CSS cleanly: design tokens (`tokens` / CSS custom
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
   deviations in the design doc. When establishing a new visual direction for a
   non-designer owner, show rendered multi-scene specimens built from mature
   design systems (covering form, list, reading, overview, and dialog scenes)
   with key parameters labeled in plain words (background, typography, radius,
   separation, density, palette source).
2. **Specialist design craft (agent executes directly and shows screenshots)**:
   - Derive layout from the reader's task and continuous user actions: stable
     coordinates for sequential triage (avoiding jarring row jumps), aligned
     panes for side-by-side comparison, comfortable reading measure (`45–75`
     Latin or `25–40` CJK characters), and progressive disclosure for rare
     options.
   - Establish clear focal hierarchy, resting interactive signifiers (no hover
     hunting), and proportional panel weight.
   - Match data presentation to the relationship being read (position/length
     visuals for proportions and trends; `tabular-nums` tables for exact
     lookup), and take colors from mature design-system tokens or published
     data-visualization palettes.
3. **Mandatory frontend engineering baseline (non-negotiable; outranks style)**:
   - **WCAG 2.2 AA & ergonomics**: Measured contrast `>= 4.5:1` for normal text
     (`>= 3:1` for large text, icons, control borders, `:focus-visible` rings,
     and chart marks); never rely on color alone; full keyboard navigation
     (`Tab`, `Enter`/`Space`, `Escape` closing overlays and restoring focus);
     desktop targets `>= 24x24px` (touch `40–44px`); usable at `200%` zoom and
     down to `320px` width without two-dimensional page overflow.
   - **State, URL sync & async safety**: Sync view-shaping state (tabs,
     filters, search, selection) to URL parameters where applicable; handle
     `loading`, `empty`, `partial`, `error`, `offline`, and `stale` states;
     cancel or ignore stale out-of-order async responses; guard against double
     submission; survive reload, sleep, and permission changes cleanly.
   - **Semantic HTML, primitives & forms**: Prefer native elements (`button`,
     `a`, `label`, `dialog`, `table`) and shared accessible primitives; bind
     every input to a visible `<label>`, keep paste enabled, handle CJK IME
     composition safely on `Cmd/Ctrl+Enter` and `Escape`, preserve user input
     on error, and focus the first invalid field on submit.
   - **Resilient styling & motion**: Layer tokens -> layout -> component CSS,
     use `dvh` for full-height shells and `scrollbar-gutter: stable`, animate
     only `transform`/`opacity` under `200ms` with `ease-out` when motion adds
     clarity, and honor `prefers-reduced-motion`.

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
recovery cost rather than file count:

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
  fresh-context review before closing milestones.

### Independent review and `/grill` protocol

When running an independent review or `/grill` check:

1. **Fresh context, withheld rationale**: Run in a fresh session supplied with
   the user's original request, standing repository agreements, and the actual
   deliverable—without the author's explanations or defense.
2. **Open-ended holistic scope first**: Inspect judgments with open expectation
   violations and simplification/subtraction candidates first; evaluate goal
   alignment, architecture boundaries, cross-document consistency, and real
   usability before targeted bug lists.
3. **Expectation-first coverage and dated evidence**: For coverage or current-
   state reviews, list expected coverage before inspecting the deliverable and
   verify current-state claims against dated primary sources fetched at review
   time.
4. **Findings, not verdicts**: Reviewers return severity-ranked findings; the
   owner confirms milestone completion.
5. **Closed-loop re-verification**: After fixing findings, return the updated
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

1. **Promise -> Observation**: Exercise the real runtime entrypoint (Vitest
   unit/integration tests, built extension bundles, local gateway/MCP server,
   or real browser interaction) for every promised user outcome.
2. **Observation -> Unintended side effects**: Check `git status`, written
   files, network/storage side effects, error states, and layout bounds to
   confirm nothing extra leaked or broke.
3. **UI visual verification**: For modified UI surfaces, check rendered output
   in a real browser across narrow (`360–540px`), split (`800px`), standard
   (`1280px`), and wide (`1920px+`) widths plus `200%` zoom, and inspect real
   screenshots visually for CJK wrapping, clipping, contrast, and spacing.
4. **Separate automated checks from human acceptance**: Report exactly what
   ran, under what environment, and what remains outside tested scope (such as
   live account behavior, native Drafts/iCloud sync, or Firefox runtime). Keep
   automated green checks distinct from user sign-off.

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

The [2026-11-28 comparison record](../evidence/2026-11-28-discipline-update.md)
documents the latest alignment with `template-project` (`2026.11.6`).
