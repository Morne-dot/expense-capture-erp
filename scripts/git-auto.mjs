// Auto git sync: commit all changes and pull with rebase.
// Push is a separate command.
//
// Usage:
//   node scripts/git-auto.mjs [--message "text"]   commit + pull
//   node scripts/git-auto.mjs post-commit           pull (git hook)
//   node scripts/git-auto.mjs push                  push to origin
//   node scripts/git-auto.mjs setup                 set core.hooksPath
//
// Git hooks live in .githooks. Run "npm run git:setup" once per clone.
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const mode = args.find((a) => !a.startsWith("-")) ?? "sync";
const msgIndex = args.findIndex((a) => a === "-m" || a === "--message");
const message = msgIndex >= 0 ? args[msgIndex + 1] : "";

function gitAvailable() {
  const r = spawnSync("git", ["--version"], { encoding: "utf8" });
  return !r.error && r.status === 0;
}

function git(cmdArgs, { allowFail = false } = {}) {
  const r = spawnSync("git", cmdArgs, {
    encoding: "utf8",
    env: { ...process.env, ERP_GIT_AUTO: "1" },
  });
  const failed = r.error || r.status !== 0;
  if (failed && !allowFail) {
    const err = r.error ? r.error.message : (r.stderr || r.stdout || "").trim();
    throw new Error(`git ${cmdArgs.join(" ")} failed: ${err}`);
  }
  return {
    ok: !failed,
    out: (r.stdout || "").trim(),
    err: (r.stderr || (r.error ? r.error.message : "")).trim(),
  };
}

function currentBranch() {
  const r = git(["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true });
  return r.ok ? r.out : "";
}

function upstream() {
  const r = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
    allowFail: true,
  });
  return r.ok ? r.out : "";
}

function hasRemote() {
  return git(["remote"], { allowFail: true }).out.split(/\s+/).includes("origin");
}

function remoteBranch(branch) {
  return git(["ls-remote", "--heads", "origin", branch], { allowFail: true }).out !== "";
}

function pull() {
  if (!hasRemote()) {
    console.log("No remote. Skip pull.");
    return;
  }
  const branch = currentBranch();
  if (!branch || branch === "HEAD") {
    console.log("Detached HEAD. Skip pull.");
    return;
  }
  const up = upstream();
  if (up) {
    console.log(`Pull ${up} with rebase...`);
    git(["pull", "--rebase", "--autostash"]);
    return;
  }
  if (remoteBranch(branch)) {
    console.log(`Pull origin/${branch} with rebase...`);
    git(["pull", "--rebase", "--autostash", "origin", branch]);
    return;
  }
  console.log(`No upstream for ${branch}. Skip pull.`);
}

function push() {
  if (!hasRemote()) {
    console.log("No remote. Skip push.");
    return;
  }
  const branch = currentBranch();
  if (!branch || branch === "HEAD") {
    console.log("Detached HEAD. Skip push.");
    return;
  }
  if (upstream()) {
    console.log(`Push ${branch}...`);
    git(["push"]);
    return;
  }
  const remoteRef = remoteBranch(branch);
  if (remoteRef || branch === "main") {
    console.log(`Push ${branch} to origin...`);
    git(["push", "-u", "origin", `HEAD:${branch}`]);
    return;
  }
  console.log(`Branch ${branch} is not on origin. Skip push.`);
}

function sync() {
  git(["add", "-A"]);
  const staged = git(["diff", "--cached", "--quiet"], { allowFail: true });
  if (staged.ok) {
    console.log("No changes to commit.");
  } else {
    const text =
      message || `Auto commit ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    console.log(`Commit: ${text}`);
    git(["commit", "-m", text]);
  }
  pull();
  push();
}

function afterCommit() {
  // A commit already exists. Bring in remote changes. Push stays manual.
  try {
    pull();
  } catch (e) {
    // A conflict stops the rebase. Do not hide it; the user must resolve it.
    console.error(e.message);
    console.error("Auto pull stopped. Fix the conflict, then run: git rebase --continue");
    process.exit(1);
  }
}

function setup() {
  // This runs from "npm install". It must never fail the install.
  if (!gitAvailable()) {
    console.log("Git is not installed. Skip git hook setup.");
    return;
  }
  const r = git(["config", "core.hooksPath", ".githooks"], { allowFail: true });
  if (r.ok) console.log("Git hooks enabled (.githooks).");
  else console.log("Not a git work tree. Skip git hook setup.");
}

if (process.env.ERP_GIT_AUTO === "1" && mode !== "setup") {
  // Prevent hook recursion when the script runs git.
  process.exit(0);
}

try {
  if (mode === "setup") {
    setup();
  } else if (!gitAvailable()) {
    console.error("Git is not installed.");
    process.exit(1);
  } else if (mode === "post-commit") {
    afterCommit();
  } else if (mode === "push") {
    push();
  } else {
    sync();
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
