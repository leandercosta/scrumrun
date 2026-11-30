"use strict";

// Deterministic, opt-in memory compaction. This deliberately has no model,
// embedding, or network dependency: the only inputs are canonical Markdown
// records and the project's explicitly configured threshold.
const fs = require("node:fs");
const path = require("node:path");
const {
  ARTIFACT_TYPES,
  ArtifactRepository,
  METHOD_VERSION,
  atomicWrite,
  parseArtifact,
  sha256,
  validateArtifact,
  withArtifactLock
} = require("../v2/artifacts");
const { extractRelations, sectionItems } = require("./markdown");
const { assertNoSecret } = require("../security/secrets");
const { assertCanonicalWrite } = require("../runtime/mutation-gateway");

const DEFAULT_THRESHOLD = 0.6;
const DEFAULT_MIN_MEMBERS = 3;
const RECORD_PREFIX = "<!-- scrumrun-compaction-v1: ";
const RECORD_SUFFIX = " -->";

function today() {
  return new Date().toISOString().slice(0, 10);
}

function configNumber(content, key, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const match = String(content || "").match(new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*([^\\r\\n#]+)`, "m"));
  if (!match) return fallback;
  const value = Number(match[1].trim());
  return Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

function compactionConfig(projectRoot) {
  const file = path.join(projectRoot, ".scrumrun", "config.md");
  const content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  return {
    threshold: configNumber(content, "memory.compaction.threshold", DEFAULT_THRESHOLD, { min: 0, max: 1 }),
    minMembers: Math.floor(configNumber(content, "memory.compaction.min_members", DEFAULT_MIN_MEMBERS, { min: 2, max: 100 }))
  };
}

function titleOf(body, fallback) {
  return ((String(body || "").match(/^#\s+([^\r\n]+)/m) || [])[1] || fallback).trim();
}

function featureSet(artifact) {
  const features = new Set();
  if (artifact.record.subject_id) features.add(`subject:${String(artifact.record.subject_id).toLowerCase()}`);
  if (artifact.record.subject_type) features.add(`subject-type:${String(artifact.record.subject_type).toLowerCase()}`);
  for (const relation of extractRelations(artifact.body)) {
    features.add(`relation:${relation.relation.toLowerCase()}:${String(relation.target).toLowerCase()}`);
    // Keep used_by separately visible in preview/evidence, while also being a relation.
    if (relation.relation.toLowerCase() === "used_by") features.add(`used_by:${String(relation.target).toLowerCase()}`);
  }
  const tagText = [
    String(artifact.body || "").match(/(?:^|\s)#([a-z][a-z0-9_-]{1,})\b/gi) || [],
    ...sectionItems(artifact.body, ["tags", "topics"])
  ].join(" ");
  for (const token of tagText.match(/#?([a-z][a-z0-9_-]{1,})/gi) || []) {
    const normalized = token.replace(/^#/, "").toLowerCase();
    if (normalized) features.add(`tag:${normalized}`);
  }
  return features;
}

function overlap(left, right) {
  const union = new Set([...left, ...right]);
  if (!union.size) return 0;
  let common = 0;
  for (const value of left) if (right.has(value)) common++;
  return common / union.size;
}

function activeMemory(repository) {
  return ["knowledge", "insight"].flatMap((kind) => repository.list(kind))
    .filter((artifact) => !artifact.errors.length)
    .filter((artifact) => (artifact.record.kind === "knowledge" && artifact.record.status === "approved")
      || (artifact.record.kind === "insight" && artifact.record.status === "confirmed"))
    .filter((artifact) => !artifact.record.superseded_by)
    .map((artifact) => ({ ...artifact, title: titleOf(artifact.body, artifact.record.id), features: featureSet(artifact) }))
    .sort((left, right) => left.record.id.localeCompare(right.record.id));
}

function labelFor(members) {
  const counts = new Map();
  for (const member of members) {
    for (const feature of member.features) counts.set(feature, (counts.get(feature) || 0) + 1);
  }
  const shared = [...counts.entries()]
    .filter(([, count]) => count === members.length)
    .map(([feature]) => feature)
    .sort();
  return shared[0] || `memory-${members.map((member) => member.record.id).join("-").toLowerCase()}`;
}

function compactKey(members) {
  return sha256(members.map((member) => member.record.id).sort().join("\n")).slice(0, 16);
}

function proposedClusters(projectRoot) {
  const repository = new ArtifactRepository(path.join(projectRoot, ".scrumrun"));
  const config = compactionConfig(projectRoot);
  const members = activeMemory(repository);
  const parent = members.map((_, index) => index);
  const find = (index) => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const join = (left, right) => {
    const a = find(left); const b = find(right);
    if (a !== b) parent[b] = a;
  };
  const links = [];
  for (let left = 0; left < members.length; left++) {
    for (let right = left + 1; right < members.length; right++) {
      const score = overlap(members[left].features, members[right].features);
      if (score >= config.threshold) {
        join(left, right);
        links.push({ left: members[left].record.id, right: members[right].record.id, score });
      }
    }
  }
  const groups = new Map();
  for (let index = 0; index < members.length; index++) {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(members[index]);
  }
  const clusters = [...groups.values()]
    .filter((group) => group.length >= config.minMembers)
    .map((group) => {
      const label = labelFor(group);
      return {
        key: compactKey(group),
        label,
        members: group.map((member) => ({ id: member.record.id, kind: member.record.kind, title: member.title })),
        evidence: group.map((member) => member.record.id),
        links: links.filter((link) => group.some((member) => member.record.id === link.left) && group.some((member) => member.record.id === link.right))
      };
    })
    .sort((left, right) => left.key.localeCompare(right.key));
  return { config, clusters };
}

function updateFrontmatter(content, updates) {
  const match = String(content).match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
  if (!match) throw new Error("Memory artifact has malformed frontmatter.");
  let frontmatter = match[1];
  for (const [field, value] of Object.entries(updates)) {
    const line = new RegExp(`^${field}:\\s*.*$`, "m");
    const rendered = value === null ? "null" : String(value);
    frontmatter = line.test(frontmatter) ? frontmatter.replace(line, `${field}: ${rendered}`) : `${frontmatter}\n${field}: ${rendered}`;
  }
  return `---\n${frontmatter}\n---${match[2]}`;
}

function nextDossierId(repository) {
  const largest = repository.list("dossier").reduce((max, artifact) => Math.max(max, Number((artifact.record.id.match(/-(\d+)$/) || [])[1]) || 0), 0);
  return `DOS-${String(largest + 1).padStart(3, "0")}`;
}

function recordComment(record) {
  return `${RECORD_PREFIX}${Buffer.from(JSON.stringify(record)).toString("base64")}${RECORD_SUFFIX}`;
}

function readRecord(body) {
  const match = String(body || "").match(/<!-- scrumrun-compaction-v1: ([A-Za-z0-9+/=]+) -->/);
  if (!match) throw new Error("Dossier does not contain a reversible compaction record.");
  try {
    const record = JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
    if (record.version !== 1 || !Array.isArray(record.sources)) throw new Error("invalid record");
    return record;
  } catch {
    throw new Error("Dossier compaction record is malformed.");
  }
}

function dossierBody(cluster, record) {
  const summaries = cluster.members.map((member) => `- ${member.id}: ${member.title}`).join("\n");
  return [
    `# Compacted memory — ${cluster.label}`,
    "",
    "## Scope",
    "",
    `Deterministic compaction of ${cluster.members.length} related confirmed memory records around \`${cluster.label}\`.`,
    "",
    "## Sources",
    "",
    summaries,
    "",
    "## Evidence",
    "",
    cluster.evidence.map((id) => `- ${id}`).join("\n"),
    "",
    "## Relations",
    "",
    cluster.evidence.map((id) => `- compacts: ${id}`).join("\n"),
    "",
    "## Compaction",
    "",
    `- Key: ${cluster.key}`,
    `- Threshold: ${record.threshold}`,
    `- Applied: ${record.applied_at}`,
    "",
    recordComment(record)
  ].join("\n");
}

function applyCompaction(projectRoot, { approved = false } = {}) {
  if (!approved) throw new Error("Memory compaction requires explicit approval: pass --approve with --apply.");
  const preview = proposedClusters(projectRoot);
  if (!preview.clusters.length) return { ...preview, applied: [] };
  const scrumDir = path.join(projectRoot, ".scrumrun");
  return withArtifactLock(scrumDir, "memory-compaction", () => {
    const repository = new ArtifactRepository(scrumDir);
    const applied = [];
    for (const cluster of preview.clusters) {
      const sources = cluster.members.map(({ id, kind }) => {
        const artifact = repository.read(kind, id);
        if (!artifact || artifact.errors.length || artifact.record.superseded_by) throw new Error(`Compaction source changed: ${id}`);
        return artifact;
      });
      const date = today();
      const dossierId = nextDossierId(repository);
      const snapshots = sources.map((source) => ({
        id: source.record.id,
        kind: source.record.kind,
        file: path.relative(scrumDir, source.file).split(path.sep).join("/"),
        original: Buffer.from(fs.readFileSync(source.file, "utf8")).toString("base64")
      }));
      const record = { version: 1, key: cluster.key, threshold: preview.config.threshold, applied_at: date, sources: snapshots };
      const body = dossierBody(cluster, record);
      const dossier = { id: dossierId, kind: "dossier", status: "active", created: date, updated: date, method: METHOD_VERSION, compaction_key: cluster.key };
      assertNoSecret([body, ...snapshots.map((source) => source.original)]);
      assertCanonicalWrite(projectRoot, "compact-memory", [body, ...sources.map((source) => fs.readFileSync(source.file, "utf8"))]);
      const changed = [];
      try {
        repository.write(dossier, body);
        for (const source of sources) {
          const current = fs.readFileSync(source.file, "utf8");
          const next = updateFrontmatter(current, { superseded_by: dossierId, updated: date });
          const parsed = parseArtifact(next);
          const errors = [...parsed.errors, ...validateArtifact(parsed.record, source.record.kind)];
          if (errors.length) throw new Error(`Compaction source validation failed for ${source.record.id}: ${errors.join("; ")}`);
          atomicWrite(source.file, next);
          changed.push({ file: source.file, content: current, applied_sha256: sha256(next) });
        }
        // Store the expected post-apply bytes only after all source writes succeeded.
        record.sources.forEach((source, index) => { source.applied_sha256 = changed[index].applied_sha256; });
        repository.write(dossier, dossierBody(cluster, record), { overwrite: true });
        applied.push({ dossier: dossierId, sources: sources.map((source) => source.record.id), key: cluster.key });
      } catch (error) {
        for (const source of changed.reverse()) atomicWrite(source.file, source.content);
        const file = repository.pathFor(dossier);
        if (fs.existsSync(file)) fs.rmSync(file, { force: true });
        throw error;
      }
    }
    return { ...preview, applied };
  });
}

function rollbackCompaction(projectRoot, dossierId) {
  const scrumDir = path.join(projectRoot, ".scrumrun");
  return withArtifactLock(scrumDir, "memory-compaction", () => {
    const repository = new ArtifactRepository(scrumDir);
    const dossier = repository.read("dossier", dossierId);
    if (!dossier || dossier.errors.length) throw new Error(`Invalid compaction Dossier: ${dossierId}`);
    if (dossier.record.status !== "active") throw new Error(`Compaction Dossier is not active: ${dossierId}`);
    const record = readRecord(dossier.body);
    const sources = record.sources.map((snapshot) => {
      const artifact = repository.read(snapshot.kind, snapshot.id);
      if (!artifact || artifact.errors.length) throw new Error(`Compaction source is missing or invalid: ${snapshot.id}`);
      const content = fs.readFileSync(artifact.file, "utf8");
      if (sha256(content) !== snapshot.applied_sha256) throw new Error(`Refusing rollback: ${snapshot.id} changed after compaction.`);
      return { ...snapshot, file: artifact.file, content };
    });
    const date = today();
    assertCanonicalWrite(projectRoot, "rollback-memory-compaction", [fs.readFileSync(dossier.file, "utf8"), ...sources.map((source) => source.content)]);
    for (const source of sources) atomicWrite(source.file, Buffer.from(source.original, "base64").toString("utf8"));
    const archived = updateFrontmatter(fs.readFileSync(dossier.file, "utf8"), { status: "archived", updated: date });
    atomicWrite(dossier.file, `${archived.trimEnd()}\n\n## Compaction rollback\n\n- Restored: ${date}\n`);
    return { dossier: dossierId, restored: sources.map((source) => source.id) };
  });
}

module.exports = { DEFAULT_MIN_MEMBERS, DEFAULT_THRESHOLD, applyCompaction, compactionConfig, proposedClusters, rollbackCompaction };
