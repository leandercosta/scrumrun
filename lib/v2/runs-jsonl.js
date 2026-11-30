"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const RUNS_JSONL_SCHEMA = 1;
const ALLOWED_EVENTS = Object.freeze(["created", "started", "transition", "note", "evidence", "guardrail", "mutation", "completed", "failed", "blocked"]);
const GENESIS_HASH = "0".repeat(64);

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function jsonlPath(scrumDir, taskId) {
  return path.join(scrumDir, "runs", `${taskId}.jsonl`);
}

function assertTaskId(taskId) {
  if (!/^TASK-\d{3,}$/.test(String(taskId || ""))) throw new Error(`Invalid TASK id for runs.jsonl: ${taskId}`);
}

function canonicalizePayload(payload) {
  if (payload === null || payload === undefined) return {};
  if (typeof payload !== "object" || Array.isArray(payload)) throw new Error("payload must be a plain object");
  const sorted = {};
  for (const key of Object.keys(payload).sort()) sorted[key] = payload[key];
  return sorted;
}

function computeHash(previousHash, entry) {
  const material = JSON.stringify({ prev: previousHash, run_id: entry.run_id, ts: entry.ts, event: entry.event, payload: entry.payload });
  return sha256Hex(material);
}

function readEntries(scrumDir, taskId) {
  assertTaskId(taskId);
  const file = jsonlPath(scrumDir, taskId);
  if (!fs.existsSync(file)) return [];
  const contents = fs.readFileSync(file, "utf8");
  if (!contents) return [];
  const entries = [];
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    entries.push(JSON.parse(line));
  }
  return entries;
}

function validateEntries(entries) {
  const errors = [];
  let previous = GENESIS_HASH;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || typeof entry !== "object") { errors.push(`entry ${index}: not an object`); continue; }
    for (const field of ["run_id", "ts", "event", "payload", "prev", "hash"]) {
      if (!(field in entry)) errors.push(`entry ${index}: missing ${field}`);
    }
    if (entry.prev !== previous) errors.push(`entry ${index}: prev ${entry.prev} != expected ${previous}`);
    if (!ALLOWED_EVENTS.includes(entry.event)) errors.push(`entry ${index}: unknown event ${entry.event}`);
    const expectedHash = computeHash(previous, entry);
    if (entry.hash !== expectedHash) errors.push(`entry ${index}: hash ${entry.hash} != expected ${expectedHash}`);
    previous = entry.hash || previous;
  }
  return { errors, headHash: previous };
}

function appendEntry(scrumDir, taskId, { run_id, ts, event, payload }) {
  assertTaskId(taskId);
  if (!run_id || !/^RUN-\d{3,}$/.test(String(run_id))) throw new Error(`Invalid run_id: ${run_id}`);
  if (!ts || Number.isNaN(Date.parse(ts))) throw new Error(`Invalid ts (ISO-8601 required): ${ts}`);
  if (!ALLOWED_EVENTS.includes(event)) throw new Error(`Unknown event: ${event}`);
  const canonicalPayload = canonicalizePayload(payload);

  const file = jsonlPath(scrumDir, taskId);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  // Concurrency: exclusive-create a lockfile; retry with jittered backoff.
  const lock = `${file}.lock`;
  const deadline = Date.now() + 5000;
  let handle = null;
  while (Date.now() < deadline) {
    try {
      handle = fs.openSync(lock, "wx");
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const delay = 5 + Math.floor(Math.random() * 15);
      const busyUntil = Date.now() + delay;
      while (Date.now() < busyUntil) { /* spin briefly */ }
    }
  }
  if (handle === null) throw new Error(`Could not acquire lock on ${lock} within 5s`);

  try {
    const entries = readEntries(scrumDir, taskId);
    const previous = entries.length ? entries[entries.length - 1].hash : GENESIS_HASH;
    const record = { run_id, ts, event, payload: canonicalPayload, prev: previous };
    record.hash = computeHash(previous, record);
    const line = `${JSON.stringify(record)}\n`;
    fs.appendFileSync(file, line);
    return record;
  } finally {
    try { fs.closeSync(handle); } catch { /* ignore */ }
    try { fs.unlinkSync(lock); } catch { /* ignore */ }
  }
}

function listRunIds(scrumDir, taskId) {
  const entries = readEntries(scrumDir, taskId);
  return [...new Set(entries.map((entry) => entry.run_id))];
}

function listAllTaskLedgers(scrumDir) {
  const dir = path.join(scrumDir, "runs");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => /^TASK-\d{3,}\.jsonl$/.test(name))
    .map((name) => name.replace(/\.jsonl$/, ""));
}

module.exports = {
  RUNS_JSONL_SCHEMA,
  ALLOWED_EVENTS,
  GENESIS_HASH,
  jsonlPath,
  readEntries,
  validateEntries,
  appendEntry,
  listRunIds,
  listAllTaskLedgers,
  computeHash
};
