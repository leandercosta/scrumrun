"use strict";

const { execFileSync } = require("node:child_process");

function git(projectRoot, args) {
  try {
    const output = execFileSync("git", args, {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    return output.replace(/\r?\n$/, "");
  } catch {
    return null;
  }
}

function readGitContext(projectRoot) {
  const inside = git(projectRoot, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") return { isRepo: false, branch: null, headSha: null };
  const branch = git(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = git(projectRoot, ["rev-parse", "HEAD"]);
  return {
    isRepo: true,
    branch: branch === "HEAD" ? null : branch,
    headSha: headSha || null
  };
}

module.exports = { readGitContext };
