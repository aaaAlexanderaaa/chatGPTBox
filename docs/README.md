---
doc_type: authority-map
status: current
authority: normative
last_reconciled: 2026-12-28
---

# Project documentation

Start with the document that owns the decision you need. Every standing rule,
interface contract, and architecture boundary has one authoritative file.

ChatGPTBox is a personal-first, source-public **Chromium Manifest V3** browser
extension with **ChatGPT Web**, **Gemini Web**, **Grok Web** (opt-in), custom
L1 API/Ollama providers, and inline `en` / `zh-hans` / `zh-hant` UI locales
(Firefox MV2, `-without-katex-and-tiktoken`, DeepSeek Harness, and 10 non-core
locales are retired to git history).

## Find the owner

| Question | Read | Role |
| --- | --- | --- |
| What is ChatGPTBox for? | [Product definition](product/definition.md), [Browser assistant direction](product/browser-assistant.md) | Accepted purpose, user outcomes, and scope |
| What must a feature preserve? | [Product contracts](product/contracts.md) | Cross-feature behavior and failure boundaries |
| What does an engine operation mean across UI, API, and MCP? | [Engine contract](engine-contract.md) | Shared operation semantics, adapter interface, exposure, and compatibility |
| Where does code belong? | [Architecture](../ARCHITECTURE.md) | Runtime boundaries, state owners, and dependency direction |
| What are the visual tokens and UI layout rules? | [Design system](design/DESIGN.md) | Daylight Cool Fog + Apple Blue palette, 4-group Options IA, Shadow DOM & Drafts reading rules |
| How should a change be delivered and verified? | [Development discipline](contracts/development.md) | Judgment, authority, frontend/backend concerns, verification, and review |
| How are documents organized and maintained? | [Documentation discipline](contracts/documentation.md) | Single ownership, information organization, lifecycle, and checks |
| How is an external discipline learned or updated? | [Read rules before judging fit](contracts/documentation.md#read-rules-before-judging-their-fit) | Full source reading, fact-based applicability, and local carrier rules |
| How do I build, lint, test, and release? | [Contributing](../CONTRIBUTING.md), [Releasing](../RELEASING.md) | Supported Node 22 runtime, executable commands, and release workflow |
| How do I use page functions? | [Browser assistant guide](browser-assistant.md) | Current usage and portable function format |
| How do I use the local gateway? | [API server](api-server.md), [MCP server](mcp-server.md), [Drafts](drafts/README.md) | Interfaces and operator procedures |
| How does Gemini Web submit, recover, and sync history? | [Gemini Web](gemini-web.md), [Cache lifecycle](cache-lifecycle.md), [adaptation skill](../.agents/skills/gemini-web-adapt/SKILL.md) | Native submission, compatibility tiers, holds, isolated history library/export, and maintenance workflow |
| How do ChatGPT Web recovery, history caches, and visualization work? | [Gateway recovery](api-server.md#at-most-once-writes-and-bounded-recovery), [Cache lifecycle](cache-lifecycle.md), [Static visualization](chatgpt-web-genui.md) | Current interface contracts; [September stream study](chatgpt-web-stream-resume.md) is dated reference |
| Which execution plans exist? | [Plans](plans/README.md) | Explicit plan states and delivery summaries |
| Why did an earlier decision change? | [Historical records](history/README.md), [Verification evidence](evidence/README.md) | Provenance and dated observations |

## Authority and lifecycle states

The user owns product direction, audience priority, aesthetic direction, and
accepted risks. Contributors own technical architecture, specialist UX craft,
and reversible implementation choices within that scope.

Architecture owns structure; product and interface contracts own stated
behavior. Plans sequence work, guides summarize it for readers, and evidence
records observations. Reconcile any conflict at the owning contract or
architecture file before dependent code changes.

- `current` — operative decision, contract, or guide.
- `target` — accepted future behavior whose full implementation or acceptance is
  still open.
- `active` — plan currently in progress.
- `needs_reconciliation` — known conflict or gap awaiting resolution at its owner.
- `completed`, `historical`, `superseded` — frozen records kept for provenance
  and recovery (including retired designs such as DeepSeek Harness).

Full state and relationship definitions live in
[documentation lifecycle](contracts/documentation.md#lifecycle).

## Reading for a task

Before changing behavior, read five facts from their owners:

1. **Requested outcome** and any existing product or interface contract.
2. **Current code** and the relevant section of [Architecture](../ARCHITECTURE.md).
3. **Maturity and risk** (`prototype`, `usable`, or `stable`, plus security or
   real-account write exposure).
4. **Affected boundaries** from the
   [concern table](contracts/development.md#apply-the-concerns-the-change-actually-touches)
   and [execution depth](contracts/development.md#choose-execution-depth-by-consequences).
5. **Completion evidence** needed to prove the promised behavior and absence of
   unintended side effects.

Read complete applicable owner sections, including their exceptions, before
relying on them. Ordinary lookups and local fixes go straight to their owner.

For browser assistant work, start at the 2026-10-21
[product direction](product/browser-assistant.md) (earlier engineering
exploration is archived under `docs/history/`). For ChatGPT Web or Gemini Web
compatibility work, start at the matching skill under `.agents/skills/` and
current source code.

<a id="language-standard"></a>

## Plain language standard

Write docs, specs, guides, UI labels, and error messages so an unfamiliar reader
or new AI session can understand and act immediately:

1. **Follow each document's audience language**: Keep discipline contracts and
   English interface docs in plain English; keep Chinese product docs and
   maintenance skills in plain Chinese; maintain both `README.md` and
   `README_CN.md`. Keep widely used technical terms natural rather than forcing
   awkward translations.
2. **Lead with direct explanation**: State what the object is, how it works,
   and what problem it solves before background or edge cases. When request flow
   matters, name the originating page, forwarding code, and destination API.
3. **Use positive-first rules and natural wording**: State what good behavior
   looks like and declare real scope boundaries plainly in one or two factual
   sentences instead of stacking legalistic disclaimers. Translate internal enum
   tokens into ordinary words on human-facing surfaces, and use exact UI labels
   in procedures. Reserve long lists of unwanted writing habits for on-demand
   cleanup skills rather than default-loaded rules.

## Maintaining this map

Update the owning document when a decision changes, along with its links and
affected guides in the same change. Add a new file only for a distinct decision,
procedure, execution plan, or durable evidence record.

Run `npm run docs:check` after documentation edits to verify required files,
symlink containment, local links, and heading anchors. Semantic accuracy against
code and user intent is verified by direct inspection.
