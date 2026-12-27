import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const pkgPath = resolve(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

// Increment patch version each run
const parts = pkg.version.split(".").map((n) => parseInt(n, 10) || 0);
parts[2] = (parts[2] || 0) + 1;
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

console.log(`Synced version ${version} (code ${code}) to package.json, desktop and android.`);
