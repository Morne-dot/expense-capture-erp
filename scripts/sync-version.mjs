import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const pkgPath = resolve(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

// Determine bump level from command-line args
const args = process.argv.slice(2);
const level = args.includes("--major")
  ? "major"
  : args.includes("--minor")
    ? "minor"
    : "patch";

// Increment version based on level
// major = severe/large change, minor = medium change, patch = small change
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

// Desktop package.json
const desktopPkgPath = resolve(root, "desktop", "package.json");
const desktopPkg = JSON.parse(readFileSync(desktopPkgPath, "utf8"));
desktopPkg.version = version;
writeFileSync(desktopPkgPath, JSON.stringify(desktopPkg, null, 2) + "\n", "utf8");

// Android build.gradle
const gradlePath = resolve(root, "android", "app", "build.gradle");
let gradle = readFileSync(gradlePath, "utf8");
gradle = gradle.replace(/versionName "[^"]*"/, `versionName "${version}"`);
// versionCode: major*10000 + minor*100 + patch
const code = parts[0] * 10000 + (parts[1] || 0) * 100 + parts[2];
gradle = gradle.replace(/versionCode \d+/, `versionCode ${code}`);
writeFileSync(gradlePath, gradle, "utf8");

// Update CHANGELOG.md with new version header
const changelogPath = resolve(root, "CHANGELOG.md");
const date = new Date().toISOString().slice(0, 10);
const header = `### ${version} - ${date}\n- Auto-incremented on build\n\n`;
if (existsSync(changelogPath)) {
  const existing = readFileSync(changelogPath, "utf8");
  // Prepend new version entry after the title line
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

console.log(`Synced version ${version} (code ${code}) [${level}] to package.json, desktop, android, and CHANGELOG.md.`);
