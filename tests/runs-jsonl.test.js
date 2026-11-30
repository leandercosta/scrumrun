const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { fork } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const { appendEntry, readEntries, validateEntries, GENESIS_HASH, jsonlPath, listRunIds, listAllTaskLedgers } = require(path.join(root, "lib", "v2", "runs-jsonl"));

function mkTmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-runs-jsonl-"));
  const scrumDir = path.join(dir, ".scrumrun");
  fs.mkdirSync(path.join(scrumDir, "runs"), { recursive: true });
  return { dir, scrumDir };
}

test("append creates the file and chains hashes from GENESIS", () => {
  const { scrumDir, dir } = mkTmp();
  try {
    const first = appendEntry(scrumDir, "TASK-001", { run_id: "RUN-001", ts: "2026-09-22T00:00:00Z", event: "created", payload: { note: "one" } });
    const second = appendEntry(scrumDir, "TASK-001", { run_id: "RUN-001", ts: "2026-09-22T00:00:01Z", event: "note", payload: { text: "two" } });
    assert.equal(first.prev, GENESIS_HASH);
    assert.equal(second.prev, first.hash);
    const entries = readEntries(scrumDir, "TASK-001");
    assert.equal(entries.length, 2);
    const validation = validateEntries(entries);
    assert.deepEqual(validation.errors, []);
    assert.equal(validation.headHash, second.hash);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("tampering with a middle line surfaces as a chain error", () => {
  const { scrumDir, dir } = mkTmp();
  try {
    appendEntry(scrumDir, "TASK-002", { run_id: "RUN-001", ts: "2026-09-22T00:00:00Z", event: "created", payload: {} });
    appendEntry(scrumDir, "TASK-002", { run_id: "RUN-001", ts: "2026-09-22T00:00:01Z", event: "note", payload: { a: 1 } });
    const file = jsonlPath(scrumDir, "TASK-002");
    const lines = fs.readFileSync(file, "utf8").split("\n");
    const tampered = JSON.parse(lines[0]);
    tampered.payload = { tampered: true };
    lines[0] = JSON.stringify(tampered);
    fs.writeFileSync(file, lines.join("\n"));
    const validation = validateEntries(readEntries(scrumDir, "TASK-002"));
    assert.ok(validation.errors.length > 0, "must detect tampering");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("rejects invalid inputs", () => {
  const { scrumDir, dir } = mkTmp();
  try {
    assert.throws(() => appendEntry(scrumDir, "not-a-task", { run_id: "RUN-001", ts: "2026-09-22", event: "note", payload: {} }), /Invalid TASK id/);
    assert.throws(() => appendEntry(scrumDir, "TASK-999", { run_id: "run-1", ts: "2026-09-22", event: "note", payload: {} }), /Invalid run_id/);
    assert.throws(() => appendEntry(scrumDir, "TASK-999", { run_id: "RUN-001", ts: "not-a-date", event: "note", payload: {} }), /Invalid ts/);
    assert.throws(() => appendEntry(scrumDir, "TASK-999", { run_id: "RUN-001", ts: "2026-09-22", event: "boom", payload: {} }), /Unknown event/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("performance: read 10k entries under 200ms", () => {
  const { scrumDir, dir } = mkTmp();
  try {
    for (let i = 0; i < 10000; i += 1) {
      appendEntry(scrumDir, "TASK-777", { run_id: "RUN-001", ts: "2026-09-22T00:00:00Z", event: "note", payload: { i } });
    }
    const start = process.hrtime.bigint();
    const entries = readEntries(scrumDir, "TASK-777");
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    assert.equal(entries.length, 10000);
    assert.ok(elapsedMs < 200, `read of 10000 took ${elapsedMs.toFixed(1)}ms, expected <200ms`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("concurrent appends from parallel processes preserve chain integrity", async () => {
  const { scrumDir, dir } = mkTmp();
  try {
    const workerCode = `
      const { appendEntry } = require(${JSON.stringify(path.join(root, "lib", "v2", "runs-jsonl"))});
      const [scrumDir, index] = [process.argv[2], Number(process.argv[3])];
      for (let i = 0; i < 20; i += 1) {
        appendEntry(scrumDir, "TASK-500", { run_id: "RUN-001", ts: new Date(Date.now() + i).toISOString(), event: "note", payload: { worker: index, i } });
      }
      process.exit(0);
    `;
    const workerFile = path.join(dir, "worker.js");
    fs.writeFileSync(workerFile, workerCode);
    await Promise.all([0, 1, 2, 3].map((idx) => new Promise((resolve, reject) => {
      const child = fork(workerFile, [scrumDir, String(idx)], { silent: true });
      child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`worker ${idx} exit ${code}`)));
    })));
    const entries = readEntries(scrumDir, "TASK-500");
    assert.equal(entries.length, 80);
    const validation = validateEntries(entries);
    assert.deepEqual(validation.errors, [], `chain must remain intact across concurrent writers; got ${validation.errors.join("; ")}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("listRunIds and listAllTaskLedgers reflect on-disk state", () => {
  const { scrumDir, dir } = mkTmp();
  try {
    appendEntry(scrumDir, "TASK-010", { run_id: "RUN-001", ts: "2026-09-22", event: "created", payload: {} });
    appendEntry(scrumDir, "TASK-010", { run_id: "RUN-002", ts: "2026-09-22", event: "created", payload: {} });
    appendEntry(scrumDir, "TASK-011", { run_id: "RUN-003", ts: "2026-09-22", event: "created", payload: {} });
    assert.deepEqual(listRunIds(scrumDir, "TASK-010").sort(), ["RUN-001", "RUN-002"]);
    assert.deepEqual(listAllTaskLedgers(scrumDir).sort(), ["TASK-010", "TASK-011"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
