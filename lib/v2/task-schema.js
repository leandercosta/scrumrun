"use strict";

const REQUIRED_SECTIONS = Object.freeze({
  task: ["## Request", "## Done when"],
  feature: [],
  sprint: [],
  run: []
});

const COMPLETION_MIN_LENGTH = 24;

function findSectionLine(lines, heading) {
  const target = heading.trim().toLowerCase();
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim().toLowerCase() === target) return index + 1;
  }
  return -1;
}

function sectionBody(lines, heading) {
  const start = findSectionLine(lines, heading);
  if (start === -1) return null;
  const body = [];
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^## /.test(line) && index !== start - 1) break;
    if (index !== start - 1) body.push(line);
  }
  return body.join("\n").trim();
}

function bodyLines(bodyOrSource) {
  const text = String(bodyOrSource || "");
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") return lines;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === "---") return lines.slice(index + 1);
  }
  return lines;
}

function completionSatisfied(taskBody, runs = []) {
  const body = sectionBody(bodyLines(taskBody), "## Completion");
  if (body && body.replace(/\s+/g, " ").length >= COMPLETION_MIN_LENGTH) return { ok: true, via: "section" };
  for (const run of runs) {
    const runBody = String(run.body || "");
    const summary = sectionBody(bodyLines(runBody), "## Technical Summary");
    if (summary && summary.replace(/\s+/g, " ").length >= COMPLETION_MIN_LENGTH) {
      return { ok: true, via: `run:${run.id || "unknown"}` };
    }
  }
  return { ok: false };
}

function validateTaskArtifact(artifact, options = {}) {
  const errors = [];
  const warnings = [];
  if (!artifact || !artifact.record) return { errors, warnings };
  const record = artifact.record;
  const source = artifact.body != null ? artifact.body : (artifact.source || "");
  const lines = bodyLines(source);
  const required = REQUIRED_SECTIONS[record.kind] || [];
  const schemaOptIn = Number(record.task_schema || 0) >= 1;
  if (schemaOptIn) {
    for (const heading of required) {
      if (findSectionLine(lines, heading) === -1) {
        errors.push({
          code: "SR-E-452",
          message: `${record.id}: missing required section "${heading}".`,
          file: artifact.file || null,
          line: null
        });
      }
    }
  }
  if (schemaOptIn && record.kind === "task" && record.status === "completed") {
    const runs = options.runsByTask ? options.runsByTask[record.id] || [] : [];
    const result = completionSatisfied(source, runs);
    if (!result.ok) {
      const line = findSectionLine(lines, "## Completion");
      errors.push({
        code: "SR-E-453",
        message: `${record.id} is completed but lacks a non-empty "## Completion" (min ${COMPLETION_MIN_LENGTH} chars) and no associated Run carries a "## Technical Summary".`,
        file: artifact.file || null,
        line: line === -1 ? null : line
      });
    }
  }
  if (schemaOptIn && record.kind === "task" && ["running", "in_progress", "validating", "learning"].includes(record.status)) {
    const git = options.gitContext;
    if (git && git.isRepo) {
      const branch = record.branch || (record.git && record.git.branch);
      if (!branch) {
        warnings.push({
          code: "SR-E-454",
          message: `${record.id} is ${record.status} inside a git repository but has no git.branch recorded in frontmatter. Reconcile with \`scrumrun repair --apply\` or add \`git: { branch, base_sha }\`.`,
          file: artifact.file || null
        });
      }
    }
  }
  return { errors, warnings };
}

function validateArtifacts(artifacts, options = {}) {
  const runsByTask = {};
  for (const artifact of artifacts) {
    if (!artifact || !artifact.record) continue;
    if (artifact.record.kind !== "run") continue;
    const taskId = artifact.record.task;
    if (!taskId) continue;
    if (!runsByTask[taskId]) runsByTask[taskId] = [];
    runsByTask[taskId].push({ id: artifact.record.id, body: (artifact.body != null ? artifact.body : (artifact.source || "")) });
  }
  const errors = [];
  const warnings = [];
  for (const artifact of artifacts) {
    const result = validateTaskArtifact(artifact, { ...options, runsByTask });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }
  return { errors, warnings };
}

module.exports = {
  REQUIRED_SECTIONS,
  COMPLETION_MIN_LENGTH,
  validateTaskArtifact,
  validateArtifacts,
  findSectionLine,
  sectionBody,
  bodyLines
};
