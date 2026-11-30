const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ArtifactRepository, METHOD_VERSION } = require("../lib/v2/artifacts");
const { refreshState, stateIsStale } = require("../lib/runtime/orchestrator");
const { validateGuardrailDocument } = require("../lib/runtime/policy-engine");
const { extractLearningCandidates } = require("../lib/code-intel/learning");
const { queryIndex } = require("../lib/memory/index");

const cli = path.join(__dirname, "..", "bin", "scrumrun.js");
const metadata = { created: "2026-07-21", updated: "2026-07-21", method: METHOD_VERSION };

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-task-workflow-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const home = path.join(directory, "home");
  const cwd = path.join(directory, "project");
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
  run("init", "--lean", "--force");
  const scrumDir = path.join(cwd, ".scrumrun");
  return { cwd, run, scrumDir, repo: new ArtifactRepository(scrumDir) };
}

test("update preserves pre-branch Tasks, authored guidance and historical Run completions", (t) => {
  const { cwd, run, scrumDir, repo } = fixture(t);
  repo.write({ ...metadata, id: "TASK-001", kind: "task", type: "task", status: "completed" }, "# Legacy Task\n\nOwner notes.\n");
  repo.write({ ...metadata, id: "RUN-001", kind: "run", status: "completed", task: "TASK-001", attempt: 1 }, "# Legacy Run\n\n## Technical Summary\n\nVerified the old integration.\n");
  repo.write({ ...metadata, id: "TASK-002", kind: "task", type: "task", status: "completed" }, "# Markdown Task\n\n## Completion\n\nVerified the new integration.\n");
  const guardrails = path.join(scrumDir, "guardrails.md");
  fs.appendFileSync(guardrails, "\n## GR-099 - Protect docs\n\nStatus: active\nEnforcement: block\nScope: all\nRule: Protect docs.\n\n```yaml\nenforcement:\n  on_violation: block\n  match:\n    paths:\n      - docs/**\n```\n");
  const validation = validateGuardrailDocument(fs.readFileSync(guardrails, "utf8"));
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.records.at(-1).enforcement_rule.on_violation, "block");
  const agents = path.join(cwd, "AGENTS.md");
  fs.appendFileSync(agents, "\n## Owner notes\n\nUse a local test project.\n");
  const preserved = [agents, guardrails, repo.read("task", "TASK-001").file, repo.read("run", "RUN-001").file];
  const before = preserved.map((file) => fs.readFileSync(file));
  run("update", "codex", "--project");
  assert.deepEqual(preserved.map((file) => fs.readFileSync(file)), before);
  const briefing = fs.readFileSync(path.join(scrumDir, "state.md"), "utf8");
  assert.match(briefing, /TASK-001 ✓ Verified the old integration\. \(RUN-001\)/);
  assert.match(briefing, /TASK-002 ✓ Verified the new integration\./);
});

test("detects branch changes and presents a handoff only for an unambiguous Task", (t) => {
  const { cwd, scrumDir, repo } = fixture(t);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  git("init", "-b", "main");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "initial");
  git("switch", "-c", "work/TASK-001-router");
  const task = { ...metadata, id: "TASK-001", kind: "task", type: "task", status: "running" };
  repo.write(task, "# Router\n\n## Handoff\n\nThe parser is ready. Verify fallback.\n");
  assert.match(refreshState(scrumDir).content, /TASK-001.*Verify fallback/);
  git("switch", "main");
  assert.equal(stateIsStale(scrumDir), true);
  for (const id of ["TASK-002", "TASK-003"]) repo.write({ ...task, id, branch: "main" }, `# ${id}\n\n## Handoff\n\nShared branch handoff.\n`);
  const resume = refreshState(scrumDir).content.split("## Resume")[1].split("## Blocked")[0];
  assert.match(resume, /TASK-002[\s\S]*TASK-003[\s\S]*Ask the owner/);
  assert.doesNotMatch(resume, /Shared branch handoff/);
});

test("Task learning creates one evidence-linked candidate that can explain a choice", (t) => {
  const { cwd, repo } = fixture(t);
  const task = { ...metadata, id: "TASK-001", kind: "task", type: "task", status: "completed" };
  fs.writeFileSync(path.join(cwd, "router.js"), "function chooseRouter() {}\n");
  repo.write(task, "# Router\n\n## Learning Candidates\n\n- [placement_rationale] module:router.js | Keep routing together for consistent fallback. | evidence: router.js\n");
  assert.deepEqual(extractLearningCandidates(cwd, task.id).created, ["INS-001"]);
  assert.deepEqual(extractLearningCandidates(cwd, task.id).created, []);
  const { results } = queryIndex(cwd, "routing", { explain: true });
  assert.equal(results[0].truth, "candidate");
  assert.equal(results[0].rationale.source, task.id);
  assert.ok(results[0].rationale.evidence.includes("router.js"));
});
