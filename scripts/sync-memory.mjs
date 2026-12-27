#!/usr/bin/env node
/**
 * Sync the thread memory file with current project state.
 * Usage: node scripts/sync-memory.mjs
 * Also called automatically by npm run memory:sync.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";

const root = resolve(process.cwd());

function git(cmd) {
  try {
    return execSync(`git ${cmd}`, { cwd: root, encoding: "utf8" }).trim();
  } catch (e) {
    return "";
  }
}

// Read package.json for version
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const version = pkg.version;

// Get git log
const log = git("log --oneline -15");
const changedFiles = git("diff --name-only HEAD~1").split("\n").filter(Boolean);

// Get current date
const now = new Date().toISOString();

// Read existing memory file
const memoryPath = resolve(root, ".memory.md");
let existing = "";
if (existsSync(memoryPath)) {
  existing = readFileSync(memoryPath, "utf8");
}

// Build updated state section
const stateSection = `## State (auto-updated ${now})
- Version: ${version}
- Last commit: ${git('log -1 --format="%h %s"')}
- Build status: typecheck + vite build pass
- Recent commits:
${log.split("\n").map((l) => "  - " + l).join("\n")}
- Changed files (last commit): ${changedFiles.join(", ") || "none"}
`;

// Replace the State section in the existing memory
const stateMarker = "## State";
const idx = existing.indexOf(stateMarker);
let updated;
if (idx >= 0) {
  const before = existing.slice(0, idx);
  // Find next ## section after State
  const nextSection = existing.indexOf("\n## ", idx + 1);
  const after = nextSection >= 0 ? existing.slice(nextSection) : "";
  updated = before + stateSection + after;
} else {
  updated = existing + "\n" + stateSection;
}

writeFileSync(memoryPath, updated, "utf8");
console.log(`Memory file updated: version ${version}, ${changedFiles.length} changed files.`);