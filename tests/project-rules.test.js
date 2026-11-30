const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { auditProject } = require("../lib/v2/conformance");
const { buildContextPackage } = require("../lib/runtime/context");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");

function project() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-project-rules-"));
  execFileSync(process.execPath, [bin, "init", "--shared", "--force"], { cwd: directory, stdio: "ignore" });
  return directory;
}

function update(directory) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-project-rules-home-"));
  return execFileSync(process.execPath, [bin, "update", "all", "--project"], {
    cwd: directory,
    env: { ...process.env, HOME: home },
    encoding: "utf8"
  });
}

test("fresh projects index and load the owner-editable project Rules", () => {
  const directory = project();
  try {
    const scrum = path.join(directory, ".scrumrun");
    const rules = fs.readFileSync(path.join(scrum, "rules.md"), "utf8");
    const marker = JSON.parse(fs.readFileSync(path.join(scrum, "method.json"), "utf8"));
    assert.match(rules, /^# Project Rules/m);
    assert.equal(marker.paths.rules, "rules.md");
    assert.match(buildContextPackage(directory, "Update src module").rules, /Directory map/);
    assert.equal(auditProject(directory).findings.some((item) => item.code === "PROJECT_RULES_MISSING"), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("update --project adds missing Rules and preserves owner-authored Rules", () => {
  const directory = project();
  try {
    const rulesFile = path.join(directory, ".scrumrun", "rules.md");
    fs.rmSync(rulesFile);
    const output = update(directory);
    assert.match(output, /Project guidance:/);
    assert.match(fs.readFileSync(rulesFile, "utf8"), /^# Project Rules/m);
    const marker = JSON.parse(fs.readFileSync(path.join(directory, ".scrumrun", "method.json"), "utf8"));
    assert.equal(marker.paths.rules, "rules.md");

    const ownerRules = "# Project Rules\n\n## Routing\n\n- `services/payments/` owns commercial calculations.\n";
    fs.writeFileSync(rulesFile, ownerRules);
    update(directory);
    assert.equal(fs.readFileSync(rulesFile, "utf8"), ownerRules);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("missing Rules are a migration-friendly warning rather than a daily-work blocker", () => {
  const directory = project();
  try {
    fs.rmSync(path.join(directory, ".scrumrun", "rules.md"));
    const audit = auditProject(directory);
    const finding = audit.findings.find((item) => item.code === "PROJECT_RULES_MISSING");
    assert.ok(finding);
    assert.equal(finding.severity, "warning");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("agent guidance reads Rules after Guardrails before the generated briefing", () => {
  for (const relative of ["CORE.md", "templates/shared/skills/scrumrun/SKILL.md", "templates/project/AGENTS.md", "templates/project-lean/AGENTS.md"]) {
    const content = fs.readFileSync(path.join(root, relative), "utf8");
    const guardrails = content.indexOf("guardrails.md");
    const rules = content.indexOf("rules.md");
    const briefing = content.indexOf("state.md");
    assert.ok(guardrails >= 0 && rules > guardrails && briefing > rules, `${relative} must load Guardrails → Rules → state`);
  }
});
