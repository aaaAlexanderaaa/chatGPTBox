---
doc_type: contract
status: current
authority: normative
implementation: implemented
verification_status: partial
last_reconciled: 2026-12-25
---

# Documentation discipline

## Purpose and scope

Keep product decisions, architecture boundaries, active plans, guides, and
dated evidence clearly separated and verifiable. This contract governs
repository documentation and the local Node checker (`scripts/check-docs.mjs`).

- [Documentation map](../README.md) routes readers to owners.
- [Development discipline](development.md) owns collaboration, engineering
  standards, and verification.
- [2026-12-25 discipline update](../evidence/2026-12-25-discipline-update.md)
  records the latest alignment with `template-project` (`2026.12.4`), extending
  [2026-12-05](../evidence/2026-12-05-discipline-update.md),
  [2026-11-28](../evidence/2026-11-28-discipline-update.md),
  [2026-10-29](../evidence/2026-10-29-discipline-refresh.md), and
  [2026-10-22](../evidence/2026-10-22-documentation-discipline.md).

## One owner per decision

Before adding a document, identify what fact it owns and check whether an
existing owner should be updated instead. Split files when authority, audience,
lifecycle, or reason for change differs.

- **Product and interface contracts** own behavior, guarantees, and failure
  boundaries.
- **[Architecture](../../ARCHITECTURE.md)** owns system boundaries, runtime
  flows, and dependency direction.
- **Plans** record end state, baseline, execution order, risks, and completion
  evidence while linking back to owners.
- **Root entrypoints** (`AGENTS.md`, `README*`, `CONTRIBUTING.md`,
  `docs/README.md`) act as concise maps and executable entry paths.
- **Guides** summarize current owners for readers without introducing new rules.

When retiring a working record, merge any still-active decisions into their
surviving owner first. Keep active workspace files limited to rules and
boundaries that still govern the repository today; retire or remove superseded
early trade-offs and obsolete drafts out of active paths (leaving full history
in `git`), keeping dated records under `docs/history/` or `docs/evidence/` only
when they explain provenance or recovery.

### Organizing information for readers

Organize docs, guides, and reference pages around the reader's task:

1. **Start from the reader and put the answer first**: Open each document or
   section with what the object is, its current state, or the main action, then
   give reasons, details, and references. Use reader-facing terms rather than
   internal codes, and keep planning gaps, design change notes, and maintenance
   todos out of reader-facing pages and navigation.
2. **Keep one organizing scheme per level**: Group siblings consistently (by
   task, audience, topic, or time) with comparable depth and reader-friendly
   labels that predict what lies behind them.
3. **Layer detail with real scale and separate volatile catalogs**: Show a
   summary layer reflecting real scale and current state alongside working
   detail by default, and link to raw records or history on demand. Keep stable
   structure separate from growing catalogs or maintenance lists so backlog
   churn stays out of reader navigation; as collections scale, add items using
   local indexes while separate checks enforce global consistency.
4. **Match form to the question**: Use tables for comparisons and lookups,
   numbered steps for ordered procedures, diagrams for flows and topology, and
   prose for cause and mechanism. Keep tutorials, how-to guides, reference
   tables, and rationale explanations clearly separated (link between them
   rather than mixing long rationale into reference tables).

## Read rules before judging their fit

When learning from or updating an external discipline (such as
`template-project`):

1. **Inventory repository facts first**: Measure layout, existing entrypoints,
   Git cleanliness, stack/tooling, oversized files, and maturity stage on the
   target repository.
2. **Read the complete operative source rules before judging fit**: Open the
   source entrypoints, authority map, and every contract/guide triggered by
   target facts (keeping current rules distinct from target drafts). Understand
   each rule's problem, mechanism, scope, exceptions, and cost rather than
   judging from headings alone.
3. **Classify every rule against concrete target facts**: Record whether each
   rule is *already covered* (citing the local owner), *adopted* (adapted to
   local stack and stage), or *not applicable* (citing the concrete repo fact).
4. **Persist settled updates and respect local carriers**: Write settled rule
   updates into the owning local docs (`AGENTS.md`, `docs/contracts/*`, and a
   concise comparison record under `docs/evidence/`). Keep private
   personal-memory paths out of repository commits. Confirm with the owner
   before copying external governance scripts, enabling new blocking CI gates,
   replacing local checkers, or modifying product code.

For a narrow practice lookup inside an ordinary task, read that practice's full
operative owner and dependencies directly without repeating a full survey.

## Metadata

YAML frontmatter is optional. Documents in `docs/` may include a concise header
to note `status` (for example `status: historical`, `completed`, or `superseded`)
or `last_reconciled` date. `scripts/check-docs.mjs` treats broken links inside
documents marked `historical`, `completed`, or `superseded` as advisories so
archived records stay intact without blocking CI.

## Lifecycle

| State | Meaning |
| --- | --- |
| `current` | Operative decision, contract, or guidance |
| `active` | Execution plan currently in progress |
| `completed` | Finished execution plan kept for provenance |
| `historical` / `superseded` | Archived record kept for context; broken links report as advisories |

## Sources, language, and conflicts

- **Clear provenance**: Keep direct user instructions, accepted proposals,
  engineering choices, and open hypotheses distinguishable with date and scope.
  Retain verbatim owner intent when a decision reshapes product direction or
  boundaries; confirm before elevating a one-off preference into a standing
  rule. Scoped exceptions name their authorizer, rule, scope, reason, residual
  risk, and review condition.
- **Plain, direct prose**: Follow the
  [Plain language standard](../README.md#language-standard). Write for the
  reader's next action or decision, lead with the conclusion, use exact UI
  labels, and state real scope boundaries cleanly without stacked disclaimers
  or process narration. Keep private personal context, credentials, and raw
  captures out of the repository.
- **Conflict resolution**: Resolve contradictions at their owning contract or
  architecture file rather than picking the newest filename; note any unresolved
  conflict explicitly and continue unrelated authorized work.

## Plans and closure

Use a standalone plan for material changes with dependencies, migrations, or
handoff needs; update owners directly for routine changes. A plan states:

1. Requested outcome and authority;
2. Current baseline and gap;
3. Intended end state and explicit exclusions;
4. Execution order, material risks, and recovery;
5. Verification evidence and real limits;
6. Completed vs. open items.

At closure, merge settled decisions into their owners, reconcile guides and
entrypoints, finalize the plan's status, and run `npm run docs:check`.

## Mechanical checks and limits

[docs-policy.json](../../docs-policy.json) lists checked roots, entrypoints,
required core files, and optional `governanceFiles`. `npm run docs:check`
enforces practical structural facts: required files exist, no symlinks under
canonical roots, and valid repository-local Markdown links and heading anchors.
Broken links inside frozen `historical`, `completed`, or `superseded` records
report as advisories so original evidence stays intact without rewriting
history.

For optional governance-layer separation, run
`node scripts/check-docs.mjs --ring-guard --staged` (or
`--ring-guard --diff-base <ref>`). It prevents mixing pure meta-governance files
listed in `governanceFiles` (`AGENTS.md`, `docs/contracts/development.md`,
`docs/contracts/documentation.md`, `docs-policy.json`, `scripts/check-docs.mjs`)
with runtime implementation changes (`src/`, build/gateway scripts, or runtime
tests) in the same commit, while explicitly allowing `ARCHITECTURE.md` and
product/interface contracts to commit alongside `src/` sync updates.

Style and size targets remain human judgment rather than hard doc-build gates.
Checker changes require positive and negative fixtures via `npm run docs:test`;
ordinary prose updates run `npm run docs:check` plus source review.

The PR [documentation workflow](../../.github/workflows/docs-check.yml) runs
`docs:test` and `docs:check` for doc, entrypoint, checker, and source changes
so renamed source files cannot silently break live links.

## Source and acceptance

ChatGPTBox adopted single-owner documentation discipline in
[2026-10-22](../evidence/2026-10-22-documentation-discipline.md), refreshed it
in [2026-10-29](../evidence/2026-10-29-discipline-refresh.md), aligned it with
`template-project` (`2026.11.6`) on
[2026-11-28](../evidence/2026-11-28-discipline-update.md), updated it to
`2026.11.11` on [2026-12-05](../evidence/2026-12-05-discipline-update.md), and
aligned it to `2026.12.4` on
[2026-12-25](../evidence/2026-12-25-discipline-update.md) while retaining its
tested Node checker (`scripts/check-docs.mjs`, `docs-policy.json`) and existing
project layout.
