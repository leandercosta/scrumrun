# ScrumRun Project Config - {{PROJECT_NAME}}

Method Version: 2.0.0
CLI Target: 2.0.0
Language: English
Interaction Mode: guided
Execution Approval: always
Quick Tasks: ask
Agent Identity: agent
watcher.enabled: false
watcher.debounce_ms: 250
watcher.poll_interval_ms: 1500
memory.compaction.threshold: 0.6
memory.compaction.min_members: 3

These are operating preferences. They can never weaken `.scrumrun/guardrails.md`.

`Agent Identity` is the default agent name recorded as the Task `assignee` and Run event `actor`. In shared teams, prefer the per-agent `SCRUMRUN_AGENT` environment variable over this project-wide default.

`watcher.enabled` is opt-in. When enabled, `scrumrun config watch --start` keeps only generated `state.md`, `map.md`, and `.cache/` projections fresh; it never writes canonical Markdown.

`memory.compaction.*` controls an explicitly invoked, deterministic Dossier suggestion. It never calls an LLM, runs automatically, or deletes memory records.
