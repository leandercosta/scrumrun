"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function insideRoot(projectRoot, target) {
  const absoluteRoot = path.resolve(projectRoot);
  const absoluteTarget = path.resolve(projectRoot, target);
  return absoluteTarget === absoluteRoot || absoluteTarget.startsWith(`${absoluteRoot}${path.sep}`);
}

function requireInside(projectRoot, relative, label) {
  if (!relative || typeof relative !== "string") throw new Error(`${label}: path must be a non-empty string`);
  if (path.isAbsolute(relative)) throw new Error(`${label}: absolute paths are not allowed`);
  if (!insideRoot(projectRoot, relative)) throw new Error(`${label}: path escapes the project root`);
  return path.resolve(projectRoot, relative);
}

const OPS = Object.freeze({
  rename_path(projectRoot, step, journal) {
    const from = requireInside(projectRoot, step.from, "rename_path.from");
    const to = requireInside(projectRoot, step.to, "rename_path.to");
    if (!fs.existsSync(from)) {
      if (step.if_missing === "skip") return { skipped: true };
      throw new Error(`rename_path: source does not exist: ${step.from}`);
    }
    if (fs.existsSync(to)) throw new Error(`rename_path: destination already exists: ${step.to}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    journal.push({ op: "rename_path", from: step.from, to: step.to });
    return { renamed: true };
  },
  bump_schema(projectRoot, step, journal) {
    const file = requireInside(projectRoot, step.file || "method.json", "bump_schema.file");
    if (!fs.existsSync(file)) throw new Error(`bump_schema: method file missing: ${step.file || "method.json"}`);
    const before = fs.readFileSync(file, "utf8");
    const method = JSON.parse(before);
    const previous = method.schemas && method.schemas[step.field];
    if (step.from !== undefined && previous !== step.from) {
      throw new Error(`bump_schema: expected ${step.field} to be ${step.from}, found ${previous}`);
    }
    method.schemas = method.schemas || {};
    method.schemas[step.field] = step.to;
    fs.writeFileSync(file, `${JSON.stringify(method, null, 2)}\n`);
    journal.push({ op: "bump_schema", file: step.file || "method.json", field: step.field, from: previous, to: step.to });
    return { previous, next: step.to };
  },
  assert_hash(projectRoot, step) {
    const file = requireInside(projectRoot, step.file, "assert_hash.file");
    if (!fs.existsSync(file)) throw new Error(`assert_hash: missing file ${step.file}`);
    const actual = sha256(fs.readFileSync(file));
    if (actual !== step.sha256) throw new Error(`assert_hash: ${step.file} hash mismatch (expected ${step.sha256}, got ${actual})`);
    return { hash: actual };
  },
  create_backup(projectRoot, step, journal) {
    const source = requireInside(projectRoot, step.file, "create_backup.file");
    const backupRoot = requireInside(projectRoot, step.backup_dir || ".backup", "create_backup.backup_dir");
    if (!fs.existsSync(source)) throw new Error(`create_backup: missing source ${step.file}`);
    fs.mkdirSync(backupRoot, { recursive: true });
    const destination = path.join(backupRoot, path.basename(step.file));
    fs.copyFileSync(source, destination);
    journal.push({ op: "create_backup", file: step.file, backup: path.relative(projectRoot, destination) });
    return { backup: path.relative(projectRoot, destination) };
  },
  move_frontmatter_field(projectRoot, step, journal) {
    const file = requireInside(projectRoot, step.file, "move_frontmatter_field.file");
    if (!fs.existsSync(file)) throw new Error(`move_frontmatter_field: missing ${step.file}`);
    const source = fs.readFileSync(file, "utf8");
    const match = /^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/.exec(source);
    if (!match) throw new Error(`move_frontmatter_field: no frontmatter in ${step.file}`);
    const lines = match[1].split(/\r?\n/);
    const fromRe = new RegExp(`^${step.from}:\\s*(.*)$`);
    const idx = lines.findIndex((line) => fromRe.test(line));
    if (idx === -1) {
      if (step.if_missing === "skip") return { skipped: true };
      throw new Error(`move_frontmatter_field: field ${step.from} not found in ${step.file}`);
    }
    const value = lines[idx].replace(fromRe, "$1");
    lines[idx] = `${step.to}: ${value}`;
    const next = `---\n${lines.join("\n")}\n---${match[2]}`;
    fs.writeFileSync(file, next);
    journal.push({ op: "move_frontmatter_field", file: step.file, from: step.from, to: step.to, value });
    return { renamed: true };
  }
});

module.exports = { OPS, sha256, requireInside };
