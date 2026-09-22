const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");
const locks = require(path.join(root, "lib", "team", "locks"));
const { sync } = require(path.join(root, "lib", "team", "sync"));

function mkProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-team-"));
  execFileSync(process.execPath, [bin, "init", "--shared", "--force"], { cwd: dir, stdio: "ignore" });
  return dir;
}

test("locks.acquire creates a lock and blocks a different owner", () => {
  const dir = mkProject();
  try {
    const scrum = path.join(dir, ".scrumrun");
    const first = locks.acquire(scrum, "TASK-500", { owner: "alice" });
    assert.equal(first.status, "acquired");
    const second = locks.acquire(scrum, "TASK-500", { owner: "bob" });
    assert.equal(second.status, "conflict");
    assert.match(second.message, /locked by alice/);
    const released = locks.release(scrum, "TASK-500", { owner: "alice" });
    assert.equal(released.status, "released");
    const third = locks.acquire(scrum, "TASK-500", { owner: "bob" });
    assert.equal(third.status, "acquired");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("locks respect TTL — expired locks are reclaimed", () => {
  const dir = mkProject();
  try {
    const scrum = path.join(dir, ".scrumrun");
    const first = locks.acquire(scrum, "TASK-501", { owner: "alice", ttlMs: 10 });
    assert.equal(first.status, "acquired");
    // Sleep past TTL
    const until = Date.now() + 30;
    while (Date.now() < until) { /* busy wait */ }
    const second = locks.acquire(scrum, "TASK-501", { owner: "bob" });
    assert.equal(second.status, "acquired", "expired lock must be reclaimable");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("locks release denies non-owner unless forced", () => {
  const dir = mkProject();
  try {
    const scrum = path.join(dir, ".scrumrun");
    locks.acquire(scrum, "TASK-502", { owner: "alice", ttlMs: 60000 });
    const denied = locks.release(scrum, "TASK-502", { owner: "bob" });
    assert.equal(denied.status, "denied");
    const forced = locks.release(scrum, "TASK-502", { owner: "bob", force: true });
    assert.equal(forced.status, "released");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("locks status lists all active locks", () => {
  const dir = mkProject();
  try {
    const scrum = path.join(dir, ".scrumrun");
    locks.acquire(scrum, "TASK-503", { owner: "alice" });
    locks.acquire(scrum, "TASK-504", { owner: "bob" });
    const result = locks.status(scrum);
    assert.equal(result.status, "listed");
    assert.equal(result.locks.length, 2);
    assert.deepEqual(result.locks.map((l) => l.owner).sort(), ["alice", "bob"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sync gracefully reports when not in a git repo", () => {
  const dir = mkProject();
  try {
    const result = sync(dir, { logger: { log: () => {} } });
    assert.equal(result.status, "no-git");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sync reports no-remote when git repo has no configured remote", () => {
  const dir = mkProject();
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "t@e"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "T"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, stdio: "ignore" });
    const result = sync(dir, { logger: { log: () => {} } });
    assert.equal(result.status, "no-remote");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
