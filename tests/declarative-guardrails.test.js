const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

const { evaluate, parseEnforcementYaml } = require("../lib/guardrails/evaluate");
const { parseGuardrails, validateGuardrailDocument } = require("../lib/runtime/policy-engine");
const { auditProject } = require("../lib/v2/conformance");
const { sealPolicyIntegrity } = require("../lib/runtime/policy-integrity");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");

const enforcement = [
  "```yaml enforcement",
  "match:",
  "  paths:",
  "    - src/**/*.js",
  "  diff:",
  "    - /console\\.log\\s*\\(/",
  "  symbols:",
  "    - debug*",
  "on_violation: block",
  "severity: high",
  "evidence:",
  "  - Remove debug output.",
  "```"
].join("\n");

function document(block = enforcement) {
  return [
    "# Guardrails",
    "",
    "## GR-010 - No debug output",
    "",
    "Status: active",
    "Enforcement: manual",
    "Scope: validation, commit",
    "Rule: Debug output must not ship.",
    "",
    block
  ].join("\n");
}

test("declarative Guardrail YAML normalizes while prose-only Guardrails remain compatible", () => {
  const records = parseGuardrails(`${document()}\n\n## GR-011 - Prose only\n\nStatus: active\nEnforcement: manual\nScope: all\nRule: Keep the API small.\n`);
  assert.deepEqual(records[0].enforcement_rule.match.paths, ["src/**/*.js"]);
  assert.equal(records[0].enforcement_rule.on_violation, "block");
  assert.equal(records[1].enforcement_rule, null);
});

test("declarative Guardrail YAML reports stable malformed-schema errors", () => {
  assert.throws(() => parseEnforcementYaml("match:\n  paths:\n    - src/**\non_violation: nope\nseverity: high", "GR-010"), /SR-E-153 GR-010: on_violation/);
  const validation = validateGuardrailDocument(document("```yaml enforcement\nmatch:\n  paths:\n    - src/**\non_violation: nope\nseverity: high\n```"));
  assert.ok(validation.errors.some((error) => error.startsWith("SR-E-153 GR-010:")));
});

test("nested YAML enforcement syntax is accepted for portable project Guardrails", () => {
  const nested = [
    "```yaml",
    "enforcement:",
    "  on_violation: block",
    "  match:",
    "    paths:",
    "      - CORE.md",
    "  evidence: Keep executable Markdown sealed.",
    "```"
  ].join("\n");
  const [rule] = parseGuardrails(document(nested));
  assert.equal(rule.enforcement_rule.on_violation, "block");
  assert.equal(rule.enforcement_rule.severity, "high");
  assert.equal(evaluate([rule], { paths: ["CORE.md"] }).blocked.length, 1);
});

test("pure evaluator matches paths, diff regexes, and symbols without I/O", () => {
  const [rule] = parseGuardrails(document());
  const result = evaluate([rule], {
    paths: ["src/worker.js"],
    diff: "+ console.log('debug')",
    symbols: ["debugRequest"]
  });
  assert.equal(result.blocked.length, 1);
  assert.deepEqual(result.warnings, []);
  assert.ok(result.blocked[0].evidence.includes("src/worker.js"));
  assert.equal(evaluate([rule], { paths: ["README.md"], diff: "+ documentation", symbols: [] }).passed.length, 1);
});

test("configuration may promote declarative warnings but never weaken blocks", () => {
  const warning = parseGuardrails(document(enforcement.replace("on_violation: block", "on_violation: warn")))[0];
  const changeSet = { paths: ["src/worker.js"] };
  assert.equal(evaluate([warning], changeSet).warnings.length, 1);
  assert.equal(evaluate([warning], changeSet, { config: { on_violation: "block" } }).blocked.length, 1);
  const blocking = parseGuardrails(document())[0];
  assert.equal(evaluate([blocking], changeSet, { config: { on_violation: "warn" } }).blocked.length, 1);
});

test("artifact audit and strict doctor consume declarative Guardrails", () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-declarative-"));
  execFileSync(process.execPath, [bin, "init", "--lean", "--force"], { cwd: project, stdio: "ignore" });
  const scrum = path.join(project, ".scrumrun");
  fs.appendFileSync(path.join(scrum, "guardrails.md"), `\n${document()}`);
  fs.writeFileSync(path.join(scrum, "method.json"), sealPolicyIntegrity(scrum, { includeGuardrails: true }));
  const audit = auditProject(project, { changeSet: { paths: ["src/worker.js"] } });
  assert.ok(audit.findings.some((item) => item.code === "DECLARATIVE_GUARDRAIL_BLOCK"));
  assert.throws(() => execFileSync(process.execPath, [bin, "doctor", "codex", "--strict"], {
    cwd: project,
    env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "scrumrun-declarative-home-")) },
    stdio: "ignore"
  }));
});
