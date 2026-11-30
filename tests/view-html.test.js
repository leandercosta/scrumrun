const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");

test("scrumrun init copies view.html into .scrumrun/", () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "sr-view-init-"));
  try {
    execFileSync(process.execPath, [bin, "init", "--shared", "--force"], { cwd: project, stdio: "ignore" });
    const viewPath = path.join(project, ".scrumrun", "view.html");
    assert.ok(fs.existsSync(viewPath), "view.html must be present after init");
    const content = fs.readFileSync(viewPath, "utf8");
    assert.match(content, /<title>ScrumRun View<\/title>/);
    assert.match(content, /tryFetch\(`\$\{dir\}\/\$\{id\}\.md`\)/, "must fetch task markdowns by id");
    assert.doesNotMatch(content, /<script[^>]+\bsrc=/i, "no external <script src>");
    assert.doesNotMatch(content, /<link[^>]+href=["']https?:/i, "no external stylesheets");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("view.html is self-contained (no external <script src> or <link href> deps)", () => {
  const template = path.join(root, "templates", "shared", "view.html");
  const content = fs.readFileSync(template, "utf8");
  assert.doesNotMatch(content, /<script[^>]+src=/i, "no external <script src>");
  assert.doesNotMatch(content, /<link[^>]+href=["']https?:/i, "no external stylesheets");
});

test("view.html contains a parseFrontmatter helper and status kanban buckets", () => {
  const template = path.join(root, "templates", "shared", "view.html");
  const html = fs.readFileSync(template, "utf8");
  assert.match(html, /function parseFrontmatter\(text\)/);
  assert.match(html, /STATUS_ORDER\s*=\s*\[[^\]]*"backlog"[^\]]*"running"[^\]]*"completed"[^\]]*\]/);
  assert.match(html, /file:\/\//, "must document the local-serve fallback for browsers blocking file:// fetch");
});
