const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const { parseMigration, runMigration, listMigrations } = require(path.join(root, "lib", "migrate", "run"));

function mkProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sr-migrate-decl-"));
}

const VALID = [
  "# Sample migration",
  "",
  "## Steps",
  "```yaml steps",
  "- op: create_backup",
  "  file: method.json",
  "- op: bump_schema",
  "  file: method.json",
  "  field: sample",
  "  from: 1",
  "  to: 2",
  "```",
  "",
  "## Verify",
  "```yaml verify",
  "- op: assert_hash",
  "  file: dummy.txt",
  "  sha256: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "```",
  "",
  "## Rollback",
  "```yaml rollback",
  "- op: rename_path",
  "  from: .backup/method.json",
  "  to: method.json",
  "```",
  ""
].join("\n");

test("parseMigration returns steps/verify/rollback and validates known ops", () => {
  const parsed = parseMigration(VALID);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.steps.length, 2);
  assert.equal(parsed.steps[1].op, "bump_schema");
  assert.equal(parsed.steps[1].to, 2);
  assert.equal(parsed.verify.length, 1);
  assert.equal(parsed.rollback.length, 1);
});

test("parseMigration rejects missing verify block", () => {
  const truncated = VALID.replace(/## Verify[\s\S]*?```\s*$/m, "");
  const parsed = parseMigration(truncated);
  assert.ok(parsed.errors.some((e) => /verify/.test(e)));
});

test("parseMigration rejects unknown ops", () => {
  const bad = VALID.replace("op: bump_schema", "op: bogus_op");
  const parsed = parseMigration(bad);
  assert.ok(parsed.errors.some((e) => /unknown or missing op/.test(e)));
});

test("runMigration dry-run writes nothing", () => {
  const dir = mkProject();
  try {
    fs.writeFileSync(path.join(dir, "method.json"), JSON.stringify({ schemas: { sample: 1 } }, null, 2));
    fs.writeFileSync(path.join(dir, "dummy.txt"), "abc");
    const migration = path.join(dir, "migrations", "1.x-to-2.0.md");
    fs.mkdirSync(path.dirname(migration), { recursive: true });
    fs.writeFileSync(migration, VALID);
    const before = fs.readFileSync(path.join(dir, "method.json"), "utf8");
    const result = runMigration(dir, migration, { dryRun: true });
    assert.equal(result.status, "dry-run");
    assert.equal(result.planned_steps, 2);
    assert.equal(fs.readFileSync(path.join(dir, "method.json"), "utf8"), before);
    assert.equal(fs.existsSync(path.join(dir, ".backup")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("runMigration apply performs backup and schema bump; verify hashes are checked", () => {
  const dir = mkProject();
  try {
    fs.writeFileSync(path.join(dir, "method.json"), JSON.stringify({ schemas: { sample: 1 } }, null, 2));
    fs.writeFileSync(path.join(dir, "dummy.txt"), "abc");
    // sha256("abc") = ba7816bf...
    const doc = VALID.replace(
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    const migration = path.join(dir, "1.x-to-2.0.md");
    fs.writeFileSync(migration, doc);
    const result = runMigration(dir, migration);
    assert.equal(result.status, "applied", `expected applied, got: ${JSON.stringify(result)}`);
    const method = JSON.parse(fs.readFileSync(path.join(dir, "method.json"), "utf8"));
    assert.equal(method.schemas.sample, 2);
    assert.ok(fs.existsSync(path.join(dir, ".backup", "method.json")));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("runMigration apply fails when assert_hash mismatches", () => {
  const dir = mkProject();
  try {
    fs.writeFileSync(path.join(dir, "method.json"), JSON.stringify({ schemas: { sample: 1 } }, null, 2));
    fs.writeFileSync(path.join(dir, "dummy.txt"), "content-that-hashes-different");
    const migration = path.join(dir, "1.x-to-2.0.md");
    fs.writeFileSync(migration, VALID);
    const result = runMigration(dir, migration);
    assert.equal(result.status, "failed");
    assert.match(result.error, /hash mismatch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("path safety: rename_path rejects paths escaping the project root", () => {
  const dir = mkProject();
  try {
    fs.writeFileSync(path.join(dir, "method.json"), "{}");
    fs.writeFileSync(path.join(dir, "dummy.txt"), "abc");
    const escaping = [
      "# Escaping",
      "",
      "## Steps",
      "```yaml steps",
      "- op: rename_path",
      "  from: ../../etc/passwd",
      "  to: stolen.txt",
      "```",
      "## Verify",
      "```yaml verify",
      "- op: assert_hash",
      "  file: dummy.txt",
      "  sha256: 0",
      "```",
      ""
    ].join("\n");
    const migration = path.join(dir, "bad.md");
    fs.writeFileSync(migration, escaping);
    const result = runMigration(dir, migration);
    assert.equal(result.status, "failed");
    assert.match(result.error, /escapes the project root/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("listMigrations enumerates migrations/*.md", () => {
  const dir = mkProject();
  try {
    fs.mkdirSync(path.join(dir, "migrations"), { recursive: true });
    fs.writeFileSync(path.join(dir, "migrations", "1.x-to-2.0.md"), "a");
    fs.writeFileSync(path.join(dir, "migrations", "2.0-to-2.1.md"), "b");
    fs.writeFileSync(path.join(dir, "migrations", "README.txt"), "not counted");
    const list = listMigrations(dir).map((p) => path.basename(p));
    assert.deepEqual(list.sort(), ["1.x-to-2.0.md", "2.0-to-2.1.md"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
