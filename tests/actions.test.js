const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");
const { executeAction, listActions, REGISTRY } = require(path.join(root, "lib", "actions"));

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-actions-"));
  execFileSync(process.execPath, [bin, "init", "--shared", "--force"], { cwd: dir, stdio: "ignore" });
  return dir;
}

test("listActions returns the declared registry entries", () => {
  const names = listActions().map((a) => a.name);
  assert.ok(names.includes("plan.task.add"));
  assert.ok(names.includes("knowledge.decision.add"));
  assert.ok(names.every((n) => typeof REGISTRY[n].describe === "string"));
});

test("executeAction creates a Task via plan.task.add", () => {
  const dir = project();
  try {
    const result = executeAction("plan.task.add", dir, { title: "Adopt the actions API", status: "backlog" });
    assert.ok(result && result.record && /^TASK-\d{3,}$/.test(result.record.id));
    assert.equal(result.record.status, "backlog");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("executeAction refuses unknown action names with a helpful message", () => {
  const dir = project();
  try {
    assert.throws(() => executeAction("plan.bogus.add", dir, {}), /Unknown action "plan.bogus.add". Known actions: /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("executeAction validates payload fields", () => {
  const dir = project();
  try {
    assert.throws(() => executeAction("plan.task.add", dir, {}), /payload\.title must be a non-empty string/);
    assert.throws(() => executeAction("knowledge.decision.add", dir, { title: "" }), /payload\.title/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scrumrun action --list prints the registry", () => {
  const output = execFileSync(process.execPath, [bin, "action", "--list"], { encoding: "utf8" });
  assert.match(output, /plan\.task\.add/);
  assert.match(output, /knowledge\.decision\.add/);
});

test("scrumrun action <name> --payload runs from CLI end-to-end", () => {
  const dir = project();
  try {
    const output = execFileSync(process.execPath, [bin, "action", "plan.task.add", "--payload", '{"title":"CLI action","status":"backlog"}'], { cwd: dir, encoding: "utf8" });
    const parsed = JSON.parse(output);
    assert.match(parsed.record.id, /^TASK-\d{3,}$/);
    assert.equal(parsed.record.status, "backlog");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
