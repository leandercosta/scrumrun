---
name: scrumrun
description: Use when initializing or migrating ScrumRun, handling product requests, planning or executing Tasks/Sprints/Features/Runs, managing guardrails or semantic memory, checking status, and running reviews.
---

# ScrumRun 4.0 — execution-first Markdown

Package 4.0 implements the stable ScrumRun method contract 2.0.0.

ScrumRun is an evidence-driven Agile runtime for AI agents. Its canonical shell command is:

```text
scrumrun <noun> <subject> <action> [args]
```

The five nouns are `plan`, `knowledge`, `rules`, `review`, and `config`. `/sc` is an optional AI-client shortcut; `scrumrun sc ...` is a compatibility alias. If the command is incomplete, show only the valid next tokens and do not guess.

When a project contains `.scrumrun/`, use ScrumRun for product work even if the user did not type `/sc`. Natural-language work begins as `plan intake`.

## Authority and minimum reads

Apply instructions in this order:

1. system and owner instructions;
2. universal method invariants in `core.md`/`SPEC.md`;
3. `.scrumrun/guardrails.md`;
4. `.scrumrun/rules.md` — the owner-editable project operating map;
5. relevant confirmed Decisions and approved Knowledge;
6. active Task, Sprint, Feature, and Run;
7. relevant history and evidence;
8. generated `state.md`, `map.md`, and cache views.

Normal hot path:

1. read `.scrumrun/method.json` — its `paths` block is the authoritative index of every canonical location; navigate by that index and never grep for legacy paths (`goals/`, `backlog.md`, `sprint.md`, `history.md`);
2. read `AGENTS.md`;
3. read `.scrumrun/guardrails.md`;
4. read `.scrumrun/rules.md` — directory ownership, sources of truth, scoped conventions, and validation expectations; apply only sections relevant to the Task;
5. read `.scrumrun/state.md` — the **briefing**: active work, recent completions with their technical summaries, open decisions, active memory, backlog queue, and pointers;
6. follow the briefing's pointers to only the relevant canonical artifacts; go deeper only when the briefing lacks what you need (`## Where to look`, `scrumrun knowledge study "<topic>"`);
7. load `.scrumrun/core.md` when the method contract or an exceptional transition is needed.

**Markdown is the daily runtime.** After approval, work directly in source files and the relevant `.scrumrun/` Markdown until the approved Task is delivered. Continue the full loop — discover → implement → verify → fix → verify — before responding. A progress report is allowed only when the owner asks for status and must be followed immediately by further execution; it never ends the Task. Do not stop to issue a progress report, inventory, decomposition, or list of remaining work; those are internal implementation steps. A missing implementation discovered in scope remains required work now, never a follow-up or a “next step”. Stop only for an owner decision, external access, an explicit Guardrail, security/secret risk, destructive work without approval, or an unmet required delivery criterion. Do not invoke `npx scrumrun@latest` or normal `scrumrun plan/run` commands during execution. The CLI is optional maintenance for `init`, `update --project`, `migrate`, `repair`, `doctor`, reports, and release checks.

**Do not block on administrative state.** A missing/invalid Run, legacy status vocabulary, stale generated view, or optional unrun test is a warning to reconcile in Markdown, not a reason to refuse productive work. Define a concise `## Done when` delivery contract. `## Follow-ups` is only for work outside that contract: never relabel an unfinished requirement as a follow-up without explicit owner approval. Optional E2E/integration/review coverage belongs there or in a risk note, never in a fabricated failed Run.

**A check must prove its claim.** A passing narrow checker does not prove a broader Task condition. If the task says no visible hardcoded literals, scan the relevant source, replace every in-scope match, and re-run that scan plus the build. Apply the same coverage rule to all completion claims.

**Normal-operation command ban.** Do not invoke `scrumrun plan run --fail`, `--block`, `--retry`, `--finalize`, `--complete`, `--validate`, or `scrumrun plan task --start` during ordinary work. Those are optional strict-audit tools and cannot be used to decide whether a Task is delivered. If an old Run is already failed for an administrative reason, leave it as historical evidence, continue the Task directly, and write the corrected outcome in the Task's Technical Summary and Follow-ups.

Lean mode is a read policy, not an incomplete store. Generated files and `.scrumrun/.cache/` are never authoritative.

Generated state and semantic indexes use a metadata-watch fast path with a full content-hash fallback. Treat cache-schema mismatch as a request to rebuild the disposable projection, never as permission to rewrite canonical Markdown.

For a v1 project without canonical v2 artifacts, recommend `scrumrun migrate --to 2 --dry-run`. `update` refreshes integrations only; only explicit `update --migrate` may inspect and apply migration.

## Domain model

- Feature (`FEAT-NNN`) — why: long-lived initiative/product context.
- Task (`TASK-NNN`) — what: atomic intended work; may be independent of a Sprint.
- Sprint (`SPRINT-NNN`) — when: real timebox or delivery batch grouping Tasks.
- Run (`RUN-NNN`) — how: one concrete execution attempt for a Task.
- Memory — what was learned and why: `K-NNN`, `DEC-NNN`, `INS-NNN`, and dossiers.
- Review (`REV-NNN`) — evidence from a scoped quality gate.

Never create a Sprint merely because work exists. A standalone Task is valid. Strict audit retries preserve their prior Runs, but retries are never part of the normal workflow.

## Request pipeline

Before approval, remain read-only:

```text
RECEIVED
  → CONTEXTUALIZING (Project Scan + History + Decisions)
  → CONTEXT PACKAGE
  → POLICY
  → RISK
  → CLASSIFICATION
  → PLANNING
  → AWAITING_APPROVAL
```

At intake:

1. identify outcome, urgency, scope, risk, uncertainty, and relationship to active work;
2. retrieve only evidence relevant to the request;
3. apply guardrails before recommending action;
4. classify as Task, Sprint batch, Feature, discovery, fix Task, backlog Task, quick Task, or reject/defer;
5. recommend one route and at most two useful alternatives in guided mode;
6. ask one explicit approval question before execution; config may change presentation, never remove the gate.

Evaluate every active Guardrail into a structured `passed`, `blocked`, or `deferred` result. Report blocked results with the exact `GR-NNN` id and reason code. Keep deferred results visible and enforce them at the mutation, migration, review, or owner gate they identify; never describe a deferred check as passed.

Assert the classification explicitly when the keyword inference is wrong: `scrumrun plan intake "…" --type fix|task|feature|docs|discovery`. Attach a short technical explanation before approval with `--preview "…"` (rendered in the terminal, bound into the token, stored as `## Preview` on the Task).

Do not create canonical artifacts, change status, edit application code, or treat ambiguous acknowledgement as approval. Temporary context may exist only in ignored disposable cache.

The approval token binds both canonical context and a complete workspace fingerprint. Any canonical or source change after planning invalidates it and requires a new intake.

## Approved execution

Explicit approval authorizes the Task and source changes. A Run may be created as an audit/handoff record when useful; it never gates daily work. When used, its historical lifecycle is:

```text
executing → validating → learning → completed
                     ↘ failed | blocked
```

During execution:

1. keep the change inside the approved Task scope;
2. preserve existing owner work and unrelated dirty files;
3. define or confirm the Task's short `## Done when` contract before execution and use it as the only delivery boundary;
4. work normally and continuously. Privately decompose work or create linked child Tasks when useful, but do not return after planning; edit code until the contract is satisfied;
5. validate in proportion to risk and against the acceptance criteria. Tests, reviews, and environments are required only when the owner, Acceptance Criteria, or an active Guardrail says so. Do not fail or block an otherwise accepted Task merely because an optional E2E/integration suite does not exist or was not run;
6. run a configured reviewer only when a Guardrail requires it;
7. complete the Task directly in Markdown after the required work is satisfied, adding a concise `## Completion`; use CLI release/doctor/repair commands only when their audit or recovery value is wanted;
8. use path-scoped Mutation Gateway commands only when the owner explicitly requests strict execution.

Never overwrite a prior attempt. Never mark work complete because time/token budget ended.

When work remains queued, the briefing may name the next backlog Task. The owner starts it through natural-language approval; do not call CLI start/retry commands to manufacture operational state. Each agent may record its identity in the Task handoff when useful.

Every explicit Guardrail remains mandatory. In strict mode, the CLI final checkpoint fails closed on policy drift, protected-path changes, unsafe symlinks, unscannable content, newly introduced secret-like content, or missing Guardrail Evidence. The ignored permit cache is disposable; deleting it invalidates outstanding strict-mode permits and never creates authority.

Task Markdown is the daily operational handoff authority. A structured Run is optional strict audit history only. `core.md` and `guardrails.md` are sealed policy: never edit either during product work. A policy change requires an explicit owner request and the owner seals reviewed changes with `scrumrun update --project --seal-policy`. Early v2 prose Runs may be repaired/migrated explicitly, but their state never overrides the Task's direct handoff or blocks approved work.

Linked canonical writes use the ignored durable transaction journal. An interrupted prepared mutation rolls back before the next approved mutation; a committed journal is verified and finalized. Audit remains read-only and reports pending recovery. Use `doctor --recover` only when explicitly requested, and never overwrite bytes changed after interruption.

## Semantic memory

Canonical memory is Markdown:

- Knowledge is verified project fact.
- Decision is normative: what must/must not be done and under which validity conditions.
- Insight is explanatory context, tradeoff, warning, failure history, placement rationale, or business reason.
- Dossier is a topic-focused evidence bundle.

SQLite under `.scrumrun/.cache/` is derived only. Deleting it must not delete authored memory.

AI-proposed knowledge and insights start as `candidate`. Confirmation requires human approval or explicit trusted evidence. Each active memory record should carry source/evidence, confidence where useful, validity conditions, review triggers, and invalidation state. Never inject stale, deprecated, rejected, or invalidated memory as active truth.

Useful relations include `defined_in`, `depends_on`, `used_by`, `constrained_by`, `introduced_by`, `modified_by`, `has_insight`, and `protected_by`. Explain recommendations with those relations and cite evidence.

## Guardrails

`.scrumrun/guardrails.md` is the sole canonical project-policy artifact in v2. `.scrumrun/rules.md` is its complementary, owner-editable operating map: it is mandatory context before execution, but never weakens Guardrails or invents a stop condition. `golden-rules.md` is a v1 compatibility source only.

- Guardrails are mandatory, stable-id, append-preserving policies.
- Fresh v2 rules declare `Status`, `Enforcement`, `Scope`, and `Rule`; migrated prose may use deterministic enforcement inference until normalized.
- Duplicate ids, unknown enforcement, inactive-only policy, and configuration that weakens approval are conformance failures.
- Retire/supersede a rule; do not silently delete policy history.
- `config.md` stores preferences, never higher-priority safety policy.
- Never commit or print vault values.
- Canonical Markdown writes must be lossless, validated, and atomic.
- Preserve unknown fields/prose and create recovery evidence for risky mutations.

## Migration

Use only explicit commands:

```text
scrumrun migrate --to 2 --dry-run
scrumrun migrate --to 2 --apply
scrumrun migrate --to 2 --rollback
```

Inside a v1 project, `scrumrun update --migrate` explicitly inspects and approves application of the verified plan; ordinary update never performs migration work.

Dry-run must not write project data. Apply requires a hashed inventory, byte-exact local backup, staged validation, atomic switch, mapping report, and idempotent replay. Incomplete hybrid trees reuse existing evidenced v2 relations rather than duplicating them; early v2 prose Runs upgrade to ledger schema 1 only through the same explicit apply gate. Legacy-only aggregates leave the active tree but remain byte-exact in the ignored backup. Ambiguous records are preserved as warnings or evidenced snapshots, never guessed. Vault content remains local and is never rendered. Rollback must refuse if it would erase post-migration changes.

## Command grammar

### `scrumrun plan`

- `task`: optional add/amend/list/show/run/audit/cancel/retry helpers. Daily Task planning and handoff are Markdown-first; use the helpers for reports/recovery when useful.
- `sprint`: add/amend/list/show/start/complete/block a real Task batch/timebox.
- `feature`: add/amend/list/show/activate/complete long-lived initiatives.
- `run`: list/show/render/stats/normalize-legacy/authorize-mutation/record-mutation/satisfy-guardrail/validate/learn/complete/resume/fail/block concrete Task attempts. `--complete` accepts `--summary "…"` to store a technical summary.
- `intake <request>`: execute the read-only request pipeline; accepts `--type fix|task|feature|docs|discovery` and `--preview "…"`.
- `challenge <question>`: deep read-only analysis with evidence, risks, options, and recommendation.

### `scrumrun knowledge`

- `fact`: add/list/show/approve/reject/deprecate/invalidate `K-NNN` records.
- `decision`: add/list/show/resolve/deprecate/invalidate `DEC-NNN` records.
- `insight`: propose/list/show/confirm/stale/reject/deprecate/invalidate `INS-NNN` records.
- `dossier`: add/list/show/refresh/stale/deprecate/archive topic dossiers.
- `context`: build/update/show/clear the bounded disposable context view.
- `map`: build/show the generated project/relationship map.
- `study <focus>`: deep read-only discovery with precise evidence.
- `vault`: add/list/show/remove/path for explicitly requested local development values; list redacts values.

### `scrumrun rules`

- `guardrail`: add/list/show/retire project rules. Adding/retiring requires explicit approval.
- `reviewer`: add/list/show/run configured review roles.

### `scrumrun review`

- `code --run`: review code changes by severity with file/line evidence.
- `artifact --run`: validate method artifacts and relations.
- `migration --run`: validate source coverage, hashes, rollback, and ambiguity.
- `release --run`: validate package, version, changelog, tags, registry, and recovery path.

Review is read-only unless the user separately authorizes fixes.

### `scrumrun config`

- `project`: show/set language, interaction, approval, and quick-task preferences.
- `init`: initialize ScrumRun without overwriting existing state silently.
- `update`: refresh integrations and preflight v1 read-only; apply only with explicit `--migrate`.
- `migrate`: invoke the explicit migration workflow.
- `doctor`: verify installed root command and skill content; `--strict` also requires a warning-free project artifact audit, while explicit `--recover` resolves safe pending kernel transactions.
- `uninstall`: preview by default; delete only recognized ScrumRun files with explicit `--force`.
- `help`: show grammar or one focused topic.

## Compatibility

Upgrade installs may provide thin v1 adapters for one release cycle. An adapter must execute the mapped direct route in the same turn and emit one concise deprecation note; it must not merely ask the user to invoke another command.

Important mappings:

- `/sc-sprint` → `scrumrun plan sprint`
- `/sc-fix` → `scrumrun plan task` with `type: fix`
- `/sc-backlog` → `scrumrun plan task` with `status: backlog`
- `/sc-decisions` → `scrumrun knowledge decision`
- `/sc-know` → `scrumrun knowledge fact`
- `/sc-golden` → `scrumrun rules guardrail`
- `/sc-agent` → `scrumrun rules reviewer`

Always generate and recommend the canonical direct CLI grammar.
