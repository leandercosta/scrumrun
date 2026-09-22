const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "scrumrun.js");
const { view, safeResolve, requestHandler } = require(path.join(root, "lib", "view", "server"));

function mkProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-view-"));
  execFileSync(process.execPath, [bin, "init", "--shared", "--force"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function getText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on("error", reject);
  });
}

test("safeResolve rejects path traversal", () => {
  const rootDir = "/tmp/example";
  assert.equal(safeResolve(rootDir, "/../etc/passwd"), null);
  assert.equal(safeResolve(rootDir, "/%2e%2e/etc/passwd"), null);
  assert.ok(safeResolve(rootDir, "/view.html").endsWith("view.html"));
  assert.ok(safeResolve(rootDir, "/").endsWith("view.html"), "root path serves view.html");
});

test("scrumrun view serves view.html and canonical Markdown over HTTP", async () => {
  const dir = mkProject();
  let handle;
  try {
    handle = await view(dir, { port: 0, autoOpen: false, logger: { log: () => {} } });
    const base = `http://${handle.host}:${handle.port}`;
    const home = await getText(`${base}/view.html`);
    assert.equal(home.status, 200);
    assert.match(home.headers["content-type"], /text\/html/);
    assert.match(home.body, /<title>ScrumRun View<\/title>/);
    const config = await getText(`${base}/config.md`);
    assert.equal(config.status, 200);
    assert.match(config.headers["content-type"], /markdown/);
    const missing = await getText(`${base}/tasks/TASK-999.md`);
    assert.equal(missing.status, 404);
    const traversal = await getText(`${base}/../../../etc/passwd`);
    assert.ok(traversal.status === 400 || traversal.status === 404, `path traversal must not resolve; got ${traversal.status}`);
  } finally {
    if (handle) handle.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scrumrun view refuses when .scrumrun/ is absent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-view-empty-"));
  try {
    await assert.rejects(() => view(dir, { port: 0, autoOpen: false, logger: { log: () => {} } }), /ScrumRun project not found/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scrumrun view refuses when view.html is missing (needs update --project)", async () => {
  const dir = mkProject();
  try {
    fs.rmSync(path.join(dir, ".scrumrun", "view.html"));
    await assert.rejects(() => view(dir, { port: 0, autoOpen: false, logger: { log: () => {} } }), /view\.html is missing/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
