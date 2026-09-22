"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function git(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    return { error: String(error && error.message || error), stderr: (error && error.stderr && error.stderr.toString()) || "" };
  }
}

function isRepo(cwd) {
  const inside = git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  return typeof inside === "string" && inside === "true";
}

function detectRemote(cwd) {
  const remotes = git(cwd, ["remote"]);
  if (typeof remotes !== "string" || !remotes) return null;
  const list = remotes.split(/\r?\n/).filter(Boolean);
  if (list.includes("origin")) return "origin";
  return list[0] || null;
}

function currentBranch(cwd) {
  const branch = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return typeof branch === "string" ? branch : null;
}

function hasUncommittedChanges(cwd) {
  const status = git(cwd, ["status", "--porcelain"]);
  return typeof status === "string" && status.length > 0;
}

function sync(projectRoot, { autoRepair = false, apply = false, logger = console } = {}) {
  const scrumDir = path.join(projectRoot, ".scrumrun");
  if (!fs.existsSync(scrumDir)) {
    return { status: "no-project", message: "No .scrumrun/ directory. Run `scrumrun init` first." };
  }
  if (!isRepo(projectRoot)) {
    return { status: "no-git", message: "Not a git repository. Sync requires git for team collaboration." };
  }
  const remote = detectRemote(projectRoot);
  if (!remote) {
    return { status: "no-remote", message: "No git remote configured. `git remote add origin <url>` first." };
  }
  const branch = currentBranch(projectRoot);
  if (!branch || branch === "HEAD") {
    return { status: "detached", message: "Detached HEAD state. Check out a branch first." };
  }
  if (hasUncommittedChanges(projectRoot)) {
    return {
      status: "dirty",
      message: "Working tree has uncommitted changes. Commit or stash before sync.",
      hint: "git status  #  see what's dirty"
    };
  }

  logger.log(`sync: fetching ${remote}...`);
  const fetch = git(projectRoot, ["fetch", remote, branch]);
  if (typeof fetch !== "string") {
    return { status: "fetch-failed", message: fetch.error, stderr: fetch.stderr };
  }

  const behind = git(projectRoot, ["rev-list", "--count", `HEAD..${remote}/${branch}`]);
  const ahead = git(projectRoot, ["rev-list", "--count", `${remote}/${branch}..HEAD`]);
  const behindCount = typeof behind === "string" ? Number(behind) : 0;
  const aheadCount = typeof ahead === "string" ? Number(ahead) : 0;

  if (behindCount === 0) {
    logger.log(`sync: already up to date with ${remote}/${branch} (ahead ${aheadCount}).`);
    return { status: "up-to-date", behind: 0, ahead: aheadCount };
  }

  logger.log(`sync: rebasing onto ${remote}/${branch} (behind ${behindCount})...`);
  const rebase = git(projectRoot, ["pull", "--rebase", remote, branch]);
  if (typeof rebase !== "string") {
    return {
      status: "rebase-conflict",
      message: "Rebase failed — likely a conflict in .scrumrun/. Resolve with git tools, then re-run.",
      stderr: rebase.stderr
    };
  }

  const result = { status: "synced", behind: behindCount, ahead: aheadCount };

  if (autoRepair) {
    logger.log("sync: running repair...");
    try {
      const { repair } = require("../commands/repair");
      const rep = repair(scrumDir, { apply, recoverOrphanTasks: false });
      result.repair = {
        entries: (rep.plan && rep.plan.entries && rep.plan.entries.length) || 0,
        applied: apply
      };
    } catch (error) {
      result.repair_error = error.message;
    }
  }

  try {
    const { refreshState } = require("../runtime/orchestrator");
    refreshState(scrumDir);
    result.state_refreshed = true;
  } catch (error) {
    result.state_refresh_error = error.message;
  }

  return result;
}

module.exports = { sync, isRepo, detectRemote, currentBranch, hasUncommittedChanges };
