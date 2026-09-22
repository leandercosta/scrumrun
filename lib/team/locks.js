"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes

function locksDir(scrumDir) {
  return path.join(scrumDir, ".locks");
}

function lockFile(scrumDir, artifactId) {
  if (!/^[A-Z]+-[a-z0-9]+$/i.test(String(artifactId || ""))) {
    throw new Error(`Invalid artifact id for lock: ${artifactId}`);
  }
  return path.join(locksDir(scrumDir), `${artifactId}.lock`);
}

function currentOwner() {
  return process.env.SCRUMRUN_AGENT
    || process.env.USER
    || process.env.USERNAME
    || os.userInfo().username
    || "unknown";
}

function readLock(scrumDir, artifactId) {
  const file = lockFile(scrumDir, artifactId);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return { ...parsed, file, id: artifactId };
  } catch { return null; }
}

function isExpired(lock, now = Date.now()) {
  if (!lock || !lock.expires_at) return true;
  return Date.parse(lock.expires_at) <= now;
}

function acquire(scrumDir, artifactId, { owner = null, ttlMs = DEFAULT_TTL_MS, note = null } = {}) {
  fs.mkdirSync(locksDir(scrumDir), { recursive: true });
  const existing = readLock(scrumDir, artifactId);
  const now = Date.now();
  const nextOwner = owner || currentOwner();
  if (existing && !isExpired(existing, now) && existing.owner !== nextOwner) {
    return {
      status: "conflict",
      lock: existing,
      message: `${artifactId} is locked by ${existing.owner} until ${existing.expires_at}.`
    };
  }
  const payload = {
    id: artifactId,
    owner: nextOwner,
    acquired_at: new Date(now).toISOString(),
    expires_at: new Date(now + ttlMs).toISOString(),
    note: note || null
  };
  fs.writeFileSync(lockFile(scrumDir, artifactId), JSON.stringify(payload, null, 2) + "\n");
  return { status: "acquired", lock: payload };
}

function release(scrumDir, artifactId, { owner = null, force = false } = {}) {
  const existing = readLock(scrumDir, artifactId);
  if (!existing) return { status: "not-locked" };
  const requester = owner || currentOwner();
  if (!force && existing.owner !== requester && !isExpired(existing)) {
    return {
      status: "denied",
      lock: existing,
      message: `${artifactId} is locked by ${existing.owner}. Use --force to override.`
    };
  }
  try { fs.unlinkSync(existing.file); } catch { /* already gone */ }
  return { status: "released", lock: existing };
}

function status(scrumDir, artifactId) {
  if (artifactId) {
    const lock = readLock(scrumDir, artifactId);
    if (!lock) return { status: "not-locked", id: artifactId };
    return { status: isExpired(lock) ? "expired" : "locked", lock };
  }
  const dir = locksDir(scrumDir);
  if (!fs.existsSync(dir)) return { status: "empty", locks: [] };
  const now = Date.now();
  const locks = fs.readdirSync(dir)
    .filter((name) => name.endsWith(".lock"))
    .map((name) => {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        return { ...parsed, expired: isExpired(parsed, now) };
      } catch { return null; }
    })
    .filter(Boolean);
  return { status: "listed", locks };
}

function reapExpired(scrumDir) {
  const dir = locksDir(scrumDir);
  if (!fs.existsSync(dir)) return { removed: 0 };
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".lock")) continue;
    const file = path.join(dir, name);
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (isExpired(parsed)) { fs.unlinkSync(file); removed += 1; }
    } catch { /* skip malformed */ }
  }
  return { removed };
}

module.exports = { acquire, release, status, readLock, isExpired, reapExpired, currentOwner, DEFAULT_TTL_MS };
