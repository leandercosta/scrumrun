"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function git(projectRoot, args) {
  try { return execFileSync("git", args, { cwd: projectRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return null; }
}

function existsAtHead(projectRoot, relative) {
  try {
    execFileSync("git", ["cat-file", "-e", `HEAD:${relative}`], { cwd: projectRoot, stdio: "ignore" });
    return true;
  } catch { return false; }
}

function changedPaths(projectRoot, staged) {
  const names = git(projectRoot, staged ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR"] : ["diff", "HEAD", "--name-only", "--diff-filter=ACMR"]);
  const paths = names === null ? [] : names.split(/\r?\n/).filter(Boolean);
  if (staged) return paths;
  const status = git(projectRoot, ["status", "--porcelain"]);
  if (status !== null) {
    for (const line of status.split(/\r?\n/)) {
      const candidate = line.slice(3).trim();
      if (candidate && !candidate.includes(" -> ")) paths.push(candidate);
    }
  }
  return [...new Set(paths)];
}

function collectChangeSet(projectRoot, { staged = false } = {}) {
  const diff = git(projectRoot, staged ? ["diff", "--cached", "--no-ext-diff", "--unified=0"] : ["diff", "HEAD", "--no-ext-diff", "--unified=0"]);
  const paths = changedPaths(projectRoot, staged);
  const untrackedContent = staged ? "" : paths
    .filter((relative) => !existsAtHead(projectRoot, relative))
    .map((relative) => {
      const file = path.join(projectRoot, relative);
      try { return fs.statSync(file).isFile() ? `\n--- ${relative}\n${fs.readFileSync(file, "utf8")}` : ""; } catch { return ""; }
    }).join("");
  return { paths, diff: `${diff || ""}${untrackedContent}`, symbols: [], source: staged ? "git-index" : "git-worktree" };
}

module.exports = { collectChangeSet };
