const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");
const { validateTaskArtifact, validateArtifacts } = require(path.join(root, "lib", "v2", "task-schema"));
const { readGitContext } = require(path.join(root, "lib", "git", "context"));

function taskArtifact({ id = "TASK-999", status = "backlog", body = "", extraFront = "", kind = "task", file = null } = {}) {
  const record = { id, kind, status, task_schema: 1 };
  const frontLines = [`id: ${id}`, `kind: ${kind}`, `status: ${status}`, "task_schema: 1"];
  if (extraFront) frontLines.push(extraFront);
  const source = `---\n${frontLines.join("\n")}\n---\n${body}`;
  return { record, body: source, file };
}

test("SR-E-452: opt-in Task without required section fails", () => {
  const artifact = taskArtifact({ body: "\n# Title\n\nno sections here\n" });
  const result = validateTaskArtifact(artifact);
  assert.equal(result.errors.length, 2, "expects Request AND Done when missing");
  assert.ok(result.errors.every((e) => e.code === "SR-E-452"));
});

test("SR-E-452: minimal complete Task passes", () => {
  const body = "\n# Title\n\n## Request\n\nSome request.\n\n## Done when\n\n- done\n";
  const result = validateTaskArtifact(taskArtifact({ body }));
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
});

test("SR-E-452: legacy Task without task_schema is not flagged", () => {
  const record = { id: "TASK-100", kind: "task", status: "backlog" };
  const body = "---\nid: TASK-100\nkind: task\nstatus: backlog\n---\n\n# legacy\n";
  const result = validateTaskArtifact({ record, body });
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
});

test("SR-E-453: completed Task without ## Completion fails", () => {
  const body = "\n## Request\n\nr\n\n## Done when\n\n- d\n";
  const result = validateTaskArtifact(taskArtifact({ status: "completed", body }));
  assert.ok(result.errors.some((e) => e.code === "SR-E-453"));
});

test("SR-E-453: completed Task with ## Completion passes", () => {
  const body = "\n## Request\n\nr\n\n## Done when\n\n- d\n\n## Completion\n\nShipped feature X with tests.\n";
  const result = validateTaskArtifact(taskArtifact({ status: "completed", body }));
  assert.ok(!result.errors.some((e) => e.code === "SR-E-453"));
});

test("SR-E-453: completed Task without ## Completion but with Run ## Technical Summary passes", () => {
  const task = taskArtifact({ id: "TASK-500", status: "completed", body: "\n## Request\n\nr\n\n## Done when\n\n- d\n" });
  const runBody = "---\nid: RUN-500\nkind: run\ntask: TASK-500\n---\n\n## Technical Summary\n\nImplemented X, passing 20 tests and updating docs.\n";
  const runArtifact = { record: { id: "RUN-500", kind: "run", task: "TASK-500" }, body: runBody };
  const result = validateArtifacts([task, runArtifact]);
  assert.ok(!result.errors.some((e) => e.code === "SR-E-453"));
});

test("SR-E-454: opt-in running Task without branch in git repo warns", () => {
  const body = "\n## Request\n\nr\n\n## Done when\n\n- d\n";
  const result = validateTaskArtifact(taskArtifact({ status: "running", body }), { gitContext: { isRepo: true, branch: "main" } });
  assert.ok(result.warnings.some((w) => w.code === "SR-E-454"));
});

test("SR-E-454: outside git repo, missing branch is silent", () => {
  const body = "\n## Request\n\nr\n\n## Done when\n\n- d\n";
  const result = validateTaskArtifact(taskArtifact({ status: "running", body }), { gitContext: { isRepo: false } });
  assert.equal(result.warnings.length, 0);
});

test("SR-E-454: branch present in frontmatter satisfies the check", () => {
  const body = "\n## Request\n\nr\n\n## Done when\n\n- d\n";
  const record = { id: "TASK-800", kind: "task", status: "running", task_schema: 1, branch: "feature/x" };
  const source = `---\nid: TASK-800\nkind: task\nstatus: running\ntask_schema: 1\nbranch: feature/x\n---\n${body}`;
  const result = validateTaskArtifact({ record, body: source }, { gitContext: { isRepo: true } });
  assert.equal(result.warnings.length, 0);
});

test("readGitContext returns non-repo shape when git binary absent", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sr-git-none-"));
  try {
    const originalPath = process.env.PATH;
    process.env.PATH = "";
    try {
      const ctx = readGitContext(tmp);
      assert.equal(ctx.isRepo, false);
      assert.equal(ctx.branch, null);
      assert.equal(ctx.headSha, null);
    } finally {
      process.env.PATH = originalPath;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("readGitContext returns non-repo shape outside a git tree", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sr-git-outside-"));
  try {
    const ctx = readGitContext(tmp);
    assert.equal(ctx.isRepo, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("readGitContext captures branch inside a git repo", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sr-git-in-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "t@e"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "T"], { cwd: tmp, stdio: "ignore" });
    fs.writeFileSync(path.join(tmp, "a"), "x");
    execFileSync("git", ["add", "-A"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["commit", "-q", "-m", "i"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["checkout", "-q", "-b", "work/branch"], { cwd: tmp, stdio: "ignore" });
    const ctx = readGitContext(tmp);
    assert.equal(ctx.isRepo, true);
    assert.equal(ctx.branch, "work/branch");
    assert.match(ctx.headSha, /^[0-9a-f]{40}$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("performance: validating 500 tasks stays under 200ms", () => {
  const artifacts = [];
  for (let i = 0; i < 500; i += 1) {
    artifacts.push(taskArtifact({ id: `TASK-${String(i).padStart(3, "0")}`, body: "\n## Request\n\nr\n\n## Done when\n\n- d\n" }));
  }
  const start = process.hrtime.bigint();
  validateArtifacts(artifacts);
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(elapsedMs < 200, `validation took ${elapsedMs.toFixed(1)}ms, expected <200ms`);
});
