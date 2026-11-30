const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { ArtifactRepository, METHOD_VERSION } = require("../lib/v2/artifacts");
const { indexPath } = require("../lib/memory/index");
const { assertGeneratedOutput, createWatcher, isRelevant, readStatus, startWatcher, stopWatcher, watcherConfig } = require("../lib/runtime/watcher");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const pollingOnly = () => { throw new Error("recursive watch unavailable in test"); };

function project() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-watcher-"));
  execFileSync(process.execPath, [bin, "init", "--lean", "--force"], { cwd: directory, stdio: "ignore" });
  return directory;
}

function writeTask(directory) {
  const repository = new ArtifactRepository(path.join(directory, ".scrumrun"));
  repository.write({ id: "TASK-001", kind: "task", status: "in_progress", created: "2026-09-21", updated: "2026-09-21", method: METHOD_VERSION }, "# Watched task\n\n## Done when\n\n- Updated.");
}

test("a Task change refreshes generated state, map, and semantic index", async () => {
  const directory = project();
  // Keep polling outside this manual-scheduling assertion. The fallback itself is
  // covered below; otherwise a slow parallel test run can coalesce its first poll
  // with the second write and intentionally choose the full-index fallback.
  const watcher = createWatcher(directory, { debounceMs: 25, pollMs: 2000, watchImpl: pollingOnly });
  try {
    writeTask(directory);
    watcher.schedule(".scrumrun/tasks/TASK-001.md");
    await wait(160);
    assert.equal(watcher.rebuilds, 1);
    assert.match(fs.readFileSync(path.join(directory, ".scrumrun", "state.md"), "utf8"), /TASK-001 \| in_progress/);
    assert.equal(fs.existsSync(indexPath(directory)), true);
    assert.equal(fs.existsSync(path.join(directory, ".scrumrun", "map.md")), true);
    const file = path.join(directory, ".scrumrun", "tasks", "TASK-001.md");
    fs.appendFileSync(file, "\nImplementation detail.\n");
    watcher.schedule(".scrumrun/tasks/TASK-001.md");
    await wait(160);
    assert.equal(watcher.rebuilds, 2);
    assert.equal(watcher.lastResult.mode, "incremental-artifact");
  } finally { watcher.close(); }
});

test("watcher ignores its own outputs, the vault, and cached contexts", async () => {
  const directory = project();
  const watcher = createWatcher(directory, { debounceMs: 25, pollMs: 250, watchImpl: pollingOnly });
  try {
    writeTask(directory);
    watcher.schedule(".scrumrun/tasks/TASK-001.md");
    await wait(120);
    watcher.schedule(".scrumrun/state.md");
    watcher.schedule(".scrumrun/map.md");
    watcher.schedule(".scrumrun/.cache/semantic-index.sqlite");
    watcher.schedule(".scrumrun/.cache/contexts/request.json");
    watcher.schedule(".scrumrun/vault.local.md");
    await wait(120);
    assert.equal(watcher.rebuilds, 1, "generated writes must not trigger a cascade");
    assert.equal(isRelevant(".scrumrun/vault.local.md"), false);
    assert.equal(isRelevant(".scrumrun/.cache/contexts/request.json"), false);
  } finally { watcher.close(); }
});

test("rapid writes are debounced into one rebuild", async () => {
  const directory = project();
  const watcher = createWatcher(directory, { debounceMs: 50, pollMs: 250, watchImpl: pollingOnly });
  try {
    writeTask(directory);
    watcher.schedule(".scrumrun/tasks/TASK-001.md");
    watcher.schedule("src/pricing.js");
    watcher.schedule("src/pricing.js");
    await wait(180);
    assert.equal(watcher.rebuilds, 1);
  } finally { watcher.close(); }
});

test("unsupported recursive watch falls back to portable polling", async () => {
  const directory = project();
  const watcher = createWatcher(directory, {
    debounceMs: 25,
    pollMs: 250,
    watchImpl() { throw new Error("recursive watch unsupported"); }
  });
  try {
    assert.equal(watcher.mode, "polling");
    writeTask(directory);
    await wait(420);
    assert.equal(watcher.rebuilds, 1);
  } finally { watcher.close(); }
});

test("watcher remains opt-in with a conservative default debounce", () => {
  const directory = project();
  assert.deepEqual(watcherConfig(directory), { enabled: false, debounceMs: 250, pollMs: 1500 });
  fs.appendFileSync(path.join(directory, ".scrumrun", "config.md"), "\nwatcher.enabled: true\nwatcher.debounce_ms: 200\nwatcher.poll_interval_ms: 500\n");
  assert.deepEqual(watcherConfig(directory), { enabled: true, debounceMs: 200, pollMs: 500 });
});

test("watcher output guard rejects executable Markdown and agent templates", () => {
  assert.doesNotThrow(() => assertGeneratedOutput(".scrumrun/state.md"));
  assert.throws(() => assertGeneratedOutput("CORE.md"), /restricted to generated projections/);
  assert.throws(() => assertGeneratedOutput("templates/shared/skills/scrumrun/SKILL.md"), /restricted to generated projections/);
});

test("daemon has a PID liveness signal and stops cleanly", async () => {
  const directory = project();
  fs.appendFileSync(path.join(directory, ".scrumrun", "config.md"), "\nwatcher.enabled: true\n");
  const started = startWatcher(directory);
  try {
    assert.equal(started.status, "started");
    await wait(500);
    const status = readStatus(directory);
    assert.equal(status.running, true);
    assert.equal(path.basename(status.file), "watcher.pid");
  } finally {
    stopWatcher(directory);
  }
  await wait(100);
  assert.equal(readStatus(directory).running, false);
});
