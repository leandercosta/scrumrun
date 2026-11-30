const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const cli = path.join(root, "bin", "scrumrun.js");

function withFakeHome(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sr-home-"));
  const original = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = tmp;
  process.env.USERPROFILE = tmp;
  try {
    return fn(tmp);
  } finally {
    for (const key of ["HOME", "USERPROFILE"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function runInstall(home, target = "claude") {
  execFileSync(process.execPath, [cli, "install", target], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home }
  });
}

function skillsDirFor(target, home) {
  if (target === "claude") return path.join(home, ".claude", "skills");
  if (target === "codex") return path.join(home, ".codex", "skills");
  return path.join(home, ".config", "opencode", "skills");
}

test("fresh install writes only the scrumrun skill (no sc-* skills)", () => {
  withFakeHome((home) => {
    runInstall(home, "claude");
    const skills = skillsDirFor("claude", home);
    const entries = fs.readdirSync(skills);
    assert.deepEqual(entries.sort(), ["scrumrun"]);
  });
});

test("install removes legacy sc-* skill directories left by older versions", () => {
  withFakeHome((home) => {
    const skills = skillsDirFor("claude", home);
    fs.mkdirSync(skills, { recursive: true });
    for (const name of ["sc-sprint", "sc-decisions", "sc-vault", "ai-scrum"]) {
      fs.mkdirSync(path.join(skills, name), { recursive: true });
      fs.writeFileSync(path.join(skills, name, "SKILL.md"), "legacy stub\n");
    }
    runInstall(home, "claude");
    const entries = fs.readdirSync(skills).sort();
    assert.deepEqual(entries, ["scrumrun"], "legacy sc-* and ai-scrum skill dirs must be removed");
  });
});

test("install preserves unrelated user skills next to scrumrun", () => {
  withFakeHome((home) => {
    const skills = skillsDirFor("claude", home);
    fs.mkdirSync(skills, { recursive: true });
    fs.mkdirSync(path.join(skills, "my-custom-skill"), { recursive: true });
    fs.writeFileSync(path.join(skills, "my-custom-skill", "SKILL.md"), "custom\n");
    fs.mkdirSync(path.join(skills, "sc-sprint"), { recursive: true });
    runInstall(home, "claude");
    const entries = fs.readdirSync(skills).sort();
    assert.deepEqual(entries, ["my-custom-skill", "scrumrun"]);
  });
});
