"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { OPS } = require("./ops");

function extractYamlBlocks(markdown) {
  const blocks = {};
  const regex = /```yaml\s+([a-z_0-9]+)\r?\n([\s\S]*?)```/g;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    blocks[match[1]] = match[2];
  }
  return blocks;
}

function parseYamlList(yaml) {
  if (!yaml || !yaml.trim()) return [];
  const items = [];
  let current = null;
  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) continue;
    const listMatch = /^(\s*)-\s+([a-z_0-9]+):\s*(.*)$/.exec(line);
    const kvMatch = /^(\s+)([a-z_0-9]+):\s*(.*)$/.exec(line);
    if (listMatch) {
      current = {};
      current[listMatch[2]] = coerce(listMatch[3]);
      items.push(current);
    } else if (kvMatch && current) {
      current[kvMatch[2]] = coerce(kvMatch[3]);
    }
  }
  return items;
}

function coerce(raw) {
  const text = raw.trim();
  if (text === "") return "";
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1);
  return text;
}

function parseMigration(source) {
  const blocks = extractYamlBlocks(source);
  const errors = [];
  const steps = parseYamlList(blocks.steps);
  const verify = parseYamlList(blocks.verify);
  const rollback = parseYamlList(blocks.rollback);
  if (!steps.length) errors.push("missing or empty ```yaml steps``` block");
  if (!verify.length) errors.push("missing or empty ```yaml verify``` block");
  for (const step of steps) {
    if (!step.op || !OPS[step.op]) errors.push(`unknown or missing op in step: ${JSON.stringify(step)}`);
  }
  for (const step of verify) {
    if (!step.op || !OPS[step.op]) errors.push(`unknown or missing verify op: ${JSON.stringify(step)}`);
  }
  return { steps, verify, rollback, errors };
}

function loadMigration(migrationFile) {
  if (!fs.existsSync(migrationFile)) throw new Error(`Migration file not found: ${migrationFile}`);
  const source = fs.readFileSync(migrationFile, "utf8");
  const parsed = parseMigration(source);
  if (parsed.errors.length) throw new Error(`Malformed migration ${path.basename(migrationFile)}: ${parsed.errors.join("; ")}`);
  return parsed;
}

function runMigration(projectRoot, migrationFile, { dryRun = false } = {}) {
  const migration = loadMigration(migrationFile);
  if (dryRun) {
    return {
      status: "dry-run",
      planned_steps: migration.steps.length,
      planned_verify: migration.verify.length,
      planned_rollback: migration.rollback.length
    };
  }
  const journal = [];
  const applied = [];
  try {
    for (const step of migration.steps) {
      const result = OPS[step.op](projectRoot, step, journal);
      applied.push({ op: step.op, result });
    }
    for (const step of migration.verify) {
      OPS[step.op](projectRoot, step, journal);
    }
    return { status: "applied", steps: applied, journal };
  } catch (error) {
    return { status: "failed", steps: applied, error: error.message, journal };
  }
}

function listMigrations(projectRoot) {
  const dir = path.join(projectRoot, "migrations");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => /\.md$/.test(name))
    .sort()
    .map((name) => path.join(dir, name));
}

module.exports = { parseMigration, loadMigration, runMigration, listMigrations, extractYamlBlocks };
