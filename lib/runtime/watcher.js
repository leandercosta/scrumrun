"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { refreshState } = require("./orchestrator");
const { incrementalArtifact, rebuildIndex, writeMap } = require("../memory/index");
const { sourceWatchSnapshot } = require("../memory/index");

const PID_FILE = path.join(".scrumrun", ".cache", "watcher.pid");
const DEFAULT_DEBOUNCE_MS = 250;
const DEFAULT_POLL_MS = 1500;
const GENERATED_OUTPUTS = Object.freeze([".scrumrun/state.md", ".scrumrun/map.md", ".scrumrun/.cache/"]);
const EXECUTABLE_MARKDOWN = Object.freeze(["CORE.md", "SPEC.md", "DECISIONS.md"]);

function number(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function watcherConfig(projectRoot) {
  const file = path.join(projectRoot, ".scrumrun", "config.md");
  const content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const field = (name) => {
    const matches = [...content.matchAll(new RegExp(`^${name.replace(/\./g, "\\.")}:\\s*(.+)$`, "gmi"))];
    return matches.length ? matches[matches.length - 1][1] : "";
  };
  return {
    enabled: /^(true|yes|on|1)$/i.test(field("watcher.enabled").trim()),
    debounceMs: number(field("watcher.debounce_ms"), DEFAULT_DEBOUNCE_MS, 25, 60_000),
    pollMs: number(field("watcher.poll_interval_ms"), DEFAULT_POLL_MS, 250, 300_000)
  };
}

function pidFile(projectRoot) { return path.join(projectRoot, PID_FILE); }

function readStatus(projectRoot) {
  const file = pidFile(projectRoot);
  try {
    const pid = Number(fs.readFileSync(file, "utf8").trim());
    if (!Number.isInteger(pid) || pid < 1) throw new Error("invalid pid");
    try { process.kill(pid, 0); return { running: true, pid, file }; }
    catch { return { running: false, pid, file }; }
  } catch { return { running: false, pid: null, file }; }
}

function writeStatus(projectRoot, value) {
  const file = pidFile(projectRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${value.pid}\n`);
}

function isRelevant(relative) {
  const item = String(relative || "").split(path.sep).join("/").replace(/^\.\//, "");
  if (!item || item === ".") return true;
  if (item === ".scrumrun/vault.local.md" || item.startsWith(".scrumrun/.cache/contexts/") || item.startsWith(".scrumrun/.cache/") || item === ".scrumrun/state.md" || item === ".scrumrun/map.md") return false;
  if (item.startsWith(".git/") || item.startsWith("node_modules/") || item.startsWith("dist/") || item.startsWith("build/") || item.startsWith("coverage/")) return false;
  return item.startsWith(".scrumrun/") || /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i.test(item);
}

function generatedOutputOnly(relative) {
  const item = String(relative || "").split(path.sep).join("/").replace(/^\.\//, "");
  return GENERATED_OUTPUTS.some((output) => output.endsWith("/") ? item.startsWith(output) : item === output);
}

function assertGeneratedOutput(relative) {
  if (!generatedOutputOnly(relative)) throw new Error(`Watcher output is restricted to generated projections, not ${relative}.`);
}

function refreshDerived(projectRoot, changed = []) {
  // state.md is a bounded incremental projection; the SQLite graph falls back
  // to its complete deterministic rebuild whenever a changed file could alter
  // graph-wide lexical relations. This favours correctness over a partial edge
  // update and keeps the incremental seam explicit for future adapters.
  assertGeneratedOutput(".scrumrun/state.md");
  assertGeneratedOutput(".scrumrun/.cache/semantic-index.sqlite");
  assertGeneratedOutput(".scrumrun/map.md");
  const state = refreshState(path.join(projectRoot, ".scrumrun"));
  const incremental = incrementalArtifact(projectRoot, changed);
  const index = incremental || rebuildIndex(projectRoot, { changedPaths: changed });
  const map = writeMap(projectRoot);
  return { mode: incremental ? "incremental-artifact" : changed.length === 1 ? "incremental-state+full-index-fallback" : "coalesced-full-index", changed, state, index, map };
}

function createWatcher(projectRoot, options = {}) {
  const config = { ...watcherConfig(projectRoot), ...options };
  let closed = false;
  let pending = new Set();
  let timer = null;
  let poll = null;
  let native = null;
  let mode = "polling";
  let snapshot = sourceWatchSnapshot(projectRoot).fingerprint;
  let rebuilds = 0;
  let lastResult = null;

  const flush = () => {
    timer = null;
    if (closed || !pending.size) return;
    const changed = [...pending].sort();
    pending.clear();
    lastResult = refreshDerived(projectRoot, changed);
    snapshot = sourceWatchSnapshot(projectRoot).fingerprint;
    rebuilds++;
  };
  const schedule = (relative) => {
    if (!isRelevant(relative)) return;
    pending.add(relative || ".");
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, config.debounceMs);
  };

  const watch = options.watchImpl || fs.watch;
  const startPolling = () => {
    if (poll) return;
    mode = "polling";
    poll = setInterval(() => {
      if (closed) return;
      const next = sourceWatchSnapshot(projectRoot).fingerprint;
      if (next !== snapshot) schedule(".");
    }, config.pollMs);
  };
  try {
    native = watch(projectRoot, { recursive: true }, (_event, filename) => schedule(filename ? String(filename) : "."));
    mode = "fs.watch";
    native.once("error", () => {
      if (native) native.close();
      native = null;
      startPolling();
    });
  } catch {
    // Linux and some Windows volumes do not support recursive fs.watch.
    startPolling();
  }
  return {
    get mode() { return mode; },
    get rebuilds() { return rebuilds; },
    get lastResult() { return lastResult; },
    schedule,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      if (native) native.close();
    }
  };
}

function runDaemon(projectRoot) {
  const config = watcherConfig(projectRoot);
  if (!config.enabled) throw new Error("Watcher is disabled. Set watcher.enabled: true in .scrumrun/config.md before starting it.");
  refreshDerived(projectRoot, ["startup"]);
  const watcher = createWatcher(projectRoot, config);
  writeStatus(projectRoot, { pid: process.pid });
  const stop = () => {
    watcher.close();
    try { fs.rmSync(pidFile(projectRoot), { force: true }); } catch { /* best effort generated state cleanup */ }
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

function startWatcher(projectRoot) {
  const config = watcherConfig(projectRoot);
  if (!config.enabled) return { status: "disabled", config };
  const status = readStatus(projectRoot);
  if (status.running) return { status: "already-running", ...status };
  const child = spawn(process.execPath, [__filename, "--daemon", projectRoot], { detached: true, stdio: "ignore" });
  child.unref();
  return { status: "started", pid: child.pid, config };
}

function stopWatcher(projectRoot) {
  const status = readStatus(projectRoot);
  if (status.running) {
    try { process.kill(status.pid, "SIGTERM"); } catch { /* status is reconciled below */ }
  }
  try { fs.rmSync(pidFile(projectRoot), { force: true }); } catch { /* generated state cleanup */ }
  return { status: status.running ? "stopped" : "not-running", pid: status.pid };
}

if (require.main === module && process.argv[2] === "--daemon") runDaemon(path.resolve(process.argv[3] || process.cwd()));

module.exports = { EXECUTABLE_MARKDOWN, GENERATED_OUTPUTS, assertGeneratedOutput, createWatcher, generatedOutputOnly, isRelevant, refreshDerived, readStatus, startWatcher, stopWatcher, watcherConfig };
