"use strict";

const path = require("node:path");
const { ArtifactRepository, sha256, withArtifactLock } = require("../v2/artifacts");
const { createMemory } = require("../memory/service");

function learningSection(body) {
  const match = String(body || "").match(/^## Learning Candidates\s*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return match ? match[1] : "";
}

function parseCandidate(line) {
  const match = line.match(/^\s*-\s*\[([a-z][a-z0-9_]*)\]\s+([^|]+?)\s*\|\s*([^|]+?)(?:\s*\|\s*evidence:\s*([^|]+?))?(?:\s*\|\s*relations?:\s*(.+?))?\s*$/i);
  if (!match) return null;
  const subject = match[2].trim();
  const evidence = match[4] ? match[4].split(/\s*,\s*/).filter(Boolean) : [];
  const relations = match[5]
    ? match[5].split(/\s*,\s*/).map((item) => item.replace(/^([a-z][a-z0-9_]*)\s*=\s*/i, "$1: ")).filter(Boolean)
    : [];
  return { insightKind: match[1].toLowerCase(), subject, content: match[3].trim(), evidence, relations };
}

function extractLearningCandidatesUnlocked(projectRoot, sourceId) {
  const repository = new ArtifactRepository(path.join(projectRoot, ".scrumrun"));
  const kind = /^TASK-/.test(sourceId) ? "task" : "run";
  const source = repository.read(kind, sourceId);
  if (!source || source.errors.length || !["learning", "completed"].includes(source.record.status)) {
    throw new Error(`${sourceId} must be learning or completed before extracting knowledge.`);
  }
  const lines = learningSection(source.body).split(/\r?\n/).filter((line) => /^\s*-\s+/.test(line) && !/Pending\./i.test(line));
  if (!lines.length) return { created: [], warnings: [] };
  const created = [];
  const warnings = [];
  const seen = new Set();
  for (const { record, body, errors } of repository.list("insight")) {
    if (!record?.subject_id || errors.length || !["candidate", "confirmed"].includes(record.status)) continue;
    const content = body.match(/^## Statement[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim();
    if (content) seen.add(sha256(`${record.subject_id}\0${content}`));
  }
  for (const line of lines) {
    const candidate = parseCandidate(line);
    if (!candidate) {
      warnings.push(`Ignored malformed learning candidate: ${line.trim()}`);
      continue;
    }
    if (kind === "task" && !candidate.evidence.length) {
      warnings.push("Task learning candidates require evidence.");
      continue;
    }
    const key = sha256(`${candidate.subject}\0${candidate.content}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const generic = candidate.subject.match(/^(function|class|interface|type|enum):(.+)$/);
    const subjectType = candidate.subject.startsWith("symbol:") || generic ? "symbol" : "module";
    try {
      const artifact = createMemory(projectRoot, "insight", {
        title: candidate.content.length > 100 ? `${candidate.content.slice(0, 97)}...` : candidate.content,
        content: candidate.content,
        evidence: [sourceId, ...candidate.evidence],
        relations: [`derived_from: ${sourceId}`, `insight_kind: ${candidate.insightKind}`, ...candidate.relations],
        subjectType,
        subjectId: candidate.subject,
        sourceType: kind,
        sourceId,
        confidence: 0.6,
        reviewTrigger: "subject implementation or evidence changes"
      });
      created.push(artifact.record.id);
    } catch (error) {
      warnings.push(`Could not create candidate for ${candidate.subject}: ${error.message}`);
    }
  }
  return { created, warnings };
}

function extractLearningCandidates(projectRoot, sourceId) {
  return withArtifactLock(path.join(projectRoot, ".scrumrun"), "learning-extraction",
    () => extractLearningCandidatesUnlocked(projectRoot, sourceId));
}

module.exports = { extractLearningCandidates, learningSection, parseCandidate };
