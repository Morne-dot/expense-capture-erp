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

const VERSION_FILES = [
  "package.json",
  "desktop/package.json",
  "android/app/build.gradle",
  "CHANGELOG.md",
  "android/app/src/main/res/values/strings.xml",
];

const SOURCE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".json", ".gradle", ".gql", ".graphql"];
const IGNORE_DIRS = ["node_modules", ".git", ".idea", ".vscode", "scripts", ".next", "dist", "build"];

function isVersionFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  return VERSION_FILES.some((vf) => normalized.endsWith(vf) || normalized === vf);
}

function shouldIgnoreFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  return IGNORE_DIRS.some((d) => normalized.includes(d));
}

function getChangedFiles() {
  const statusOutput = git("status --porcelain");
  if (!statusOutput) return { files: [], untracked: [] };

  const lines = statusOutput.split("\n").filter(Boolean);
  const files = [];
  const untracked = [];

  for (const line of lines) {
    const status = line.slice(0, 2).trim();
    const file = line.slice(3).trim().replace(/^"|"$/g, "");

    if (shouldIgnoreFile(file)) continue;

    if (status === "??") {
      untracked.push(file);
      files.push({ status, file });
    } else if (status === "A" || status.startsWith("A ")) {
      files.push({ status, file });
    } else if (status === "D" || status.startsWith("D ")) {
      files.push({ status, file });
    } else if (status.startsWith(" M") || status.startsWith("M ") || status.startsWith("AM") || status.startsWith("MM")) {
      files.push({ status, file });
    }
  }

  return { files, untracked };
}

function getLineCounts(diffOutput) {
  let insertions = 0;
  let deletions = 0;

  if (!diffOutput) return { insertions, deletions };

  for (const line of diffOutput.split("\n")) {
    const parts = line.split("\t");
    if (parts.length >= 2) {
      const ins = parseInt(parts[0], 10) || 0;
      const del = parseInt(parts[1], 10) || 0;
      insertions += ins;
      deletions += del;
    }
  }

  return { insertions, deletions };
}

function assessSeverity() {
  const { files, untracked } = getChangedFiles();

  let newFiles = 0;
  let modifiedFiles = 0;
  let deletedFiles = 0;

  for (const { status, file } of files) {
    const relFile = file.trim();
    if (shouldIgnoreFile(relFile)) continue;

    if ((status === "A" || status.startsWith("A ")) && !isVersionFile(relFile)) {
      newFiles++;
    } else if (status === "D" || status.startsWith("D ")) {
      deletedFiles++;
    } else {
      modifiedFiles++;
    }
  }

  for (const f of untracked) {
    if (!shouldIgnoreFile(f) && !isVersionFile(f)) newFiles++;
  }

  // Get diff line counts
  let insertions = 0;
  let deletions = 0;

  if (files.length > 0) {
    const fileList = files.map(({ file }) => `"${file}"`).join(" ");
    const diffOutput = git(`diff --numstat -- ${fileList}`);
    const stats = getLineCounts(diffOutput);
    insertions = stats.insertions;
    deletions = stats.deletions;
  }

  const totalFiles = files.length + untracked.length;
  const totalLines = insertions + deletions;

  let newSourceFiles = 0;
  for (const f of untracked) {
    const ext = f.slice(f.lastIndexOf("."));
    if (SOURCE_EXTS.includes(ext)) newSourceFiles++;
  }
  for (const { status, file } of files) {
    if (status.startsWith("A")) {
      const ext = file.slice(file.lastIndexOf("."));
      if (SOURCE_EXTS.includes(ext)) newSourceFiles++;
    }
  }

  // Scoring
  let score = 0;
  const reasons = [];

  if (deletedFiles > 0) {
    score += 4;
    reasons.push(`${deletedFiles} file(s) deleted`);
  }

  if (newSourceFiles > 0) {
    score += 2;
    reasons.push(`${newSourceFiles} new source file(s)`);
  } else if (newFiles > 0) {
    score += 1;
    reasons.push(`${newFiles} new file(s)`);
  }

  if (totalFiles >= 15) {
    score += 3;
    reasons.push(`${totalFiles} files changed (large)`);
  } else if (totalFiles >= 5) {
    score += 2;
    reasons.push(`${totalFiles} files changed (medium)`);
  } else {
    score += 1;
    reasons.push(`${totalFiles} file(s) changed (small)`);
  }

  if (totalLines >= 500) {
    score += 3;
    reasons.push(`${totalLines} lines changed (large)`);
  } else if (totalLines >= 100) {
    score += 2;
    reasons.push(`${totalLines} lines changed (medium)`);
  } else if (totalLines > 0) {
    score += 1;
    reasons.push(`${totalLines} lines changed (small)`);
  }

  let result;
  if (score >= 8) result = "major";
  else if (score >= 4) result = "minor";
  else result = "patch";

  console.log(`[auto-assess] Score: ${score} → ${result} | ${reasons.join("; ")}`);

  return result;
}

const args = process.argv.slice(2);
let level = null;
let autoAssessed = false;
if (args.includes("--major")) level = "major";
else if (args.includes("--minor")) level = "minor";
else if (args.includes("--patch")) level = "patch";

if (!level) {
  level = assessSeverity();
  autoAssessed = true;
}

const pkgPath = resolve(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

const parts = pkg.version.split(".").map((n) => parseInt(n, 10) || 0);
if (level === "major") {
  parts[0] = (parts[0] || 0) + 1;
  parts[1] = 0;
  parts[2] = 0;
} else if (level === "minor") {
  parts[1] = (parts[1] || 0) + 1;
  parts[2] = 0;
} else {
  parts[2] = (parts[2] || 0) + 1;
}
const version = `${parts[0]}.${parts[1] || 0}.${parts[2]}`;
pkg.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");

const desktopPkgPath = resolve(root, "desktop", "package.json");
const desktopPkg = JSON.parse(readFileSync(desktopPkgPath, "utf8"));
desktopPkg.version = version;
writeFileSync(desktopPkgPath, JSON.stringify(desktopPkg, null, 2) + "\n", "utf8");

const gradlePath = resolve(root, "android", "app", "build.gradle");
let gradle = readFileSync(gradlePath, "utf8");
gradle = gradle.replace(/versionName "[^"]*"/, `versionName "${version}"`);
const code = parts[0] * 10000 + (parts[1] || 0) * 100 + parts[2];
gradle = gradle.replace(/versionCode \d+/, `versionCode ${code}`);
writeFileSync(gradlePath, gradle, "utf8");

// Update Android strings.xml app_name with version.
const stringsPath = resolve(root, "android", "app", "src", "main", "res", "values", "strings.xml");
if (existsSync(stringsPath)) {
  let strings = readFileSync(stringsPath, "utf8");
  strings = strings.replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">Expense Capture ERP v${version}</string>`);
  writeFileSync(stringsPath, strings, "utf8");
}

const changelogPath = resolve(root, "CHANGELOG.md");
const date = new Date().toISOString().slice(0, 10);
const header = `### ${version} - ${date}\n- Auto-assessed as ${level} change${autoAssessed ? " (from git diff)" : ""}\n\n`;
if (existsSync(changelogPath)) {
  const existing = readFileSync(changelogPath, "utf8");
  const marker = "## Version history\n";
  const idx = existing.indexOf(marker);
  if (idx >= 0) {
    const insertAt = idx + marker.length;
    const updated = existing.slice(0, insertAt) + "\n" + header + existing.slice(insertAt);
    writeFileSync(changelogPath, updated, "utf8");
  } else {
    writeFileSync(changelogPath, existing + "\n" + header, "utf8");
  }
} else {
  writeFileSync(changelogPath, `# Changelog\n\n${header}`, "utf8");
}

const overrideNote = autoAssessed ? " (auto-assessed)" : " (manual override)";
console.log(
  `Synced version ${version} (code ${code}) [${level}]${overrideNote} to package.json, desktop, android, and CHANGELOG.md.`
);
