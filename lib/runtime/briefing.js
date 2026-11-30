"use strict";

const path = require("node:path");
const { ARTIFACT_TYPES } = require("../v2/schema");
const { ArtifactRepository } = require("../v2/artifacts");
const { artifactSnapshot, canonicalFingerprint, canonicalWatchSnapshot } = require("./canonical-snapshot");
const { extractTechnicalSummary } = require("./run-ledger");
const { currentBranch } = require("./workspace-state");
const { containsSecret } = require("../security/secrets");

const TERMINAL = new Set(["completed", "failed", "cancelled", "resolved", "rejected", "deprecated", "invalidated", "archived", "passed"]);

function section(body, heading) {
  const lines = String(body || "").split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimEnd() === `## ${heading}`);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && /^#{1,2}\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

function oneLine(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function branchTasks(tasks, branch) {
  if (!branch) return [];
  const active = tasks.filter(({ record }) => ["running", "in_progress", "validating", "learning", "partial", "blocked"].includes(record.status));
  const exact = active.filter(({ record }) => (record.git?.branch || record.branch) === branch);
  if (exact.length) return exact;
  const ids = new Set((branch.match(/(?<![a-z0-9])TASK-\d{3,}(?![a-z0-9])/gi) || []).map((id) => id.toUpperCase()));
  return active.filter(({ record }) => ids.has(record.id) && !(record.git?.branch || record.branch));
}

function briefingBranch(scrumDir) {
  const branch = currentBranch(path.dirname(path.resolve(scrumDir)));
  return branch && !containsSecret(branch) ? branch : null;
}

function recentCompletions(tasks, runs) {
  const recent = new Map();
  const newest = ({ record }) => `${record.updated || record.created || ""} ${record.id.split("-")[1].padStart(12, "0")}`;
  for (const run of runs.filter(({ record }) => record.status === "completed").sort((a, b) => newest(b).localeCompare(newest(a)))) {
    const { record } = run;
    const id = record.task || record.id;
    if (!recent.has(id)) recent.set(id, { id, run: record.id, when: newest(run), text: extractTechnicalSummary(run.body) || run.title });
  }
  for (const task of tasks.filter(({ record }) => record.status === "completed")) {
    const id = task.record.id;
    const fallback = recent.get(id);
    const completion = section(task.body, "Completion");
    const summary = completion.startsWith("- _Fill this once") ? "" : completion;
    recent.set(id, { id, run: fallback?.run, when: newest(task), text: summary || section(task.body, "Technical Summary") || fallback?.text || task.title });
  }
  return [...recent.values()].sort((a, b) => b.when.localeCompare(a.when)).slice(0, 3)
    .map(({ id, run, text }) => `- ${id} ✓ ${oneLine(text)}${run && run !== id ? ` (${run})` : ""}`);
}

function generateBriefing(scrumDir, repository) {
  const repo = repository || new ArtifactRepository(scrumDir);
  const snapshot = artifactSnapshot(scrumDir);
  const sourceFingerprint = canonicalFingerprint(scrumDir, snapshot.hashes);
  const watch = canonicalWatchSnapshot(scrumDir);
  const readSafe = (kind, predicate = () => true) => (snapshot.records[kind] || []).filter((record) => record.kind === kind && predicate(record))
    .map(({ id, title }) => {
      const artifact = repo.read(kind, id);
      return artifact && !artifact.errors.length && !containsSecret(artifact.body) ? { ...artifact, title } : null;
    }).filter(Boolean);
  const tasks = readSafe("task");
  const safeBranch = briefingBranch(scrumDir);
  const matches = branchTasks(tasks, safeBranch);
  const focus = matches.length === 1 ? matches[0] : null;
  const resumeLines = matches.map((task) => {
    const handoff = focus ? oneLine(section(task.body, "Handoff")) : "";
    return `- ${task.record.id} | ${task.record.status} | ${task.title}${handoff ? ` — ${handoff}` : ""}`;
  });

  const activeWork = ["feature", "task", "sprint", "run", "review"]
    .flatMap((kind) => (snapshot.records[kind] || [])
      .filter((r) => r.id && !TERMINAL.has(r.status))
      .map((r) => {
        const owner = r.assignee && r.assignee !== "agent" ? ` | ${r.assignee}` : "";
        const links = [r.feature ? `feature:${r.feature}` : null, r.sprint ? `sprint:${r.sprint}` : null].filter(Boolean);
        const relation = links.length ? ` | ${links.join(" · ")}` : "";
        return `- ${r.id} | ${r.status}${owner}${relation} | ${r.title || r.id}`;
      }))
    .slice(0, 5);

  // Blocked-by-dependency: Tasks with `depends_on: [ID, ...]` in frontmatter
  // where at least one target artifact is missing or not terminal. This is a
  // visibility signal, not a hard gate — the agent reads it and decides.
  const allById = new Map();
  for (const kind of Object.keys(snapshot.records)) {
    for (const r of snapshot.records[kind] || []) {
      if (r.id) allById.set(r.id, r);
    }
  }
  const blockedLines = [];
  for (const task of snapshot.records.task || []) {
    if (!task.id || TERMINAL.has(task.status)) continue;
    const deps = Array.isArray(task.depends_on) ? task.depends_on : [];
    const blocking = [];
    for (const depId of deps) {
      if (typeof depId !== "string") continue;
      const dep = allById.get(depId);
      if (!dep) blocking.push(`${depId} (missing)`);
      else if (!TERMINAL.has(dep.status)) blocking.push(`${depId} (${dep.status})`);
    }
    if (blocking.length) {
      blockedLines.push(`- ${task.id} waits on ${blocking.join(", ")} — ${task.title || task.id}`);
    }
  }

  const recentLines = recentCompletions(tasks, readSafe("run", (run) => run.status === "completed"));

  const openDecisions = (snapshot.records.decision || [])
    .filter((r) => r.status === "open")
    .slice(-5)
    .map((r) => `- ${r.id} \u2014 ${r.title || r.id}`);

  const targets = new Set(focus ? [focus.record.id, focus.record.feature, ...tasks.filter((task) => focus.record.feature && task.record.feature === focus.record.feature).map((task) => task.record.id)].filter(Boolean) : []);
  for (const run of snapshot.records.run || []) {
    if (targets.has(run.task)) targets.add(run.id);
  }
  const files = focus ? section(focus.body, "Affected Files").split(/\r?\n/)
    .map((line) => line.match(/^\s*-\s+`?([\w./-]+)`?\s*$/)?.[1]).filter(Boolean) : [];
  const today = new Date().toISOString().slice(0, 10);
  const activeMemory = Object.entries({ knowledge: "approved", insight: "confirmed", decision: "resolved" })
    .flatMap(([kind, status]) => {
      const eligible = readSafe(kind, (record) => record.status === status).filter(({ record }) => !record.valid_until || record.valid_until >= today);
      const relevant = eligible.filter(({ record, body }) =>
        targets.has(record.source_id) || targets.has(record.feature) ||
        [...section(body, "Evidence").matchAll(/\b(?:TASK|FEAT|RUN)-\d{3,}\b/g)].some(([id]) => targets.has(id)) ||
        files.some((file) => record.subject_id === file || section(body, "Evidence").split(/\r?\n/).some((line) => line.trim() === `- ${file}`))
      );
      return [...new Set([...relevant.reverse(), ...eligible.slice(-3).reverse()])]
        .map((artifact) => ({ artifact, relevant: relevant.includes(artifact) }));
    }).sort((a, b) => Number(b.relevant) - Number(a.relevant))
    .map(({ artifact }) => `- ${artifact.record.id} — ${artifact.title} (${artifact.record.status})`);

  const backlogTasks = (snapshot.records.task || [])
    .filter((r) => r.status === "backlog")
    .slice(0, 3)
    .map((r) => `- ${r.id} \u2014 ${r.title || r.id}`);

  const counts = {};
  for (const kind of Object.keys(ARTIFACT_TYPES)) {
    counts[kind] = (snapshot.records[kind] || []).length;
  }

  const content = `# ScrumRun Briefing

Projection schema: 2
Generated: ${new Date().toISOString()}
Git branch: ${JSON.stringify(safeBranch)}
Source fingerprint: ${sourceFingerprint}
Watch fingerprint: ${watch.fingerprint}
Authority: none; rebuild from canonical artifacts.
Progressive disclosure: read this first; go deeper only if the briefing lacks what you need.

## Now

${activeWork.length ? activeWork.join("\n") : "- No active canonical work."}

## Resume

${resumeLines.length ? resumeLines.join("\n") : "- Select an active Task from the project context."}
${matches.length > 1 ? "\nAsk the owner which Task to resume." : ""}

Before resuming, check the current Git branch and Task Markdown. Verify its optional Handoff section against the worktree. When pausing a Task, record what is done, what remains, and the next check.

## Blocked by dependency

${blockedLines.length ? blockedLines.join("\n") : "- None. All active Tasks have their `depends_on` targets terminal (or none declared)."}

## Recent

${recentLines.length ? recentLines.join("\n") : "- No completed Tasks or Runs."}

## Open Decisions

${openDecisions.length ? openDecisions.join("\n") : "- None."}

## Active Memory

${activeMemory.length ? activeMemory.slice(0, 5).join("\n") : "- No active canonical memory."}

## Next Up

${backlogTasks.length ? backlogTasks.join("\n") : "- No backlog Tasks."}

## Where to look

- Closing a Task: include what changed and how to verify it in the Completion section. When there is a reusable lesson, check existing memory, then update the existing proposal or write an evidence-linked candidate Insight with the Task as its source.
- Explaining a choice: look for a matching Decision or Insight. Cite the originating Task and evidence when available, and label candidate or stale memory.
- Guardrails: .scrumrun/guardrails.md
- Project Rules: .scrumrun/rules.md
- Tasks: .scrumrun/tasks/ (${counts.task || 0} total)
- Runs: .scrumrun/runs/ (${counts.run || 0} total)
- Semantic: scrumrun knowledge study "<topic>" for deep queries
- Full state: rebuild with scrumrun config doctor --recover
`;

  return { content, sourceFingerprint, watchFingerprint: watch.fingerprint, sourceFiles: watch.files };
}

function generateErrorsReport(scrumDir, repository) {
  const repo = repository || new ArtifactRepository(scrumDir);
  const snapshot = artifactSnapshot(scrumDir);
  const sourceFingerprint = canonicalFingerprint(scrumDir, snapshot.hashes);
  const fixes = repo.list("task")
    .filter((artifact) => artifact.record && !artifact.errors.length && artifact.record.type === "fix")
    .sort((left, right) => left.record.id.localeCompare(right.record.id));
  const open = fixes.filter((artifact) => artifact.record.status !== "completed");
  const resolved = fixes.filter((artifact) => artifact.record.status === "completed");
  const line = (artifact) => {
    const record = artifact.record;
    const title = ((artifact.body || "").match(/^# ([^\r\n]+)/m) || [])[1] || record.id;
    return `- ${record.id} | ${record.status} | ${title}${record.branch ? ` [${record.branch}]` : ""}`;
  };
  const content = `# ScrumRun Error Index

Projection schema: 1
Generated: ${new Date().toISOString()}
Source fingerprint: ${sourceFingerprint}
Authority: none; rebuild from canonical artifacts.

## Open

${open.length ? open.map(line).join("\n") : "- None."}

## Resolved

${resolved.length ? resolved.map(line).join("\n") : "- None."}

## Summary

- Fix Tasks: ${fixes.length} (${open.length} open, ${resolved.length} resolved)
`;
  return { content, sourceFingerprint };
}

module.exports = { TERMINAL, briefingBranch, generateBriefing, generateErrorsReport };
