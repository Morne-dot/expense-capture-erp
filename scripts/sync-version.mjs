import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const version = pkg.version;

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
const parts = version.split(".").map((n) => parseInt(n, 10) || 0);
const code = parts[0] * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
gradle = gradle.replace(/versionCode \d+/, `versionCode ${code}`);
writeFileSync(gradlePath, gradle, "utf8");

console.log(`Synced version ${version} (code ${code}) to desktop and android.`);
