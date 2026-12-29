# Expense Capture ERP — Project Documentation & Knowledge Base

**Last updated:** 2026-12-29  
**Project:** Expense Capture ERP (Web, Windows `.exe`, Android `.apk`, Cloud Sync)  
**Maintainer:** Morne Rossouw — `temp3361846@gmail.com` — GitHub: [Morne-dot](https://github.com/Morne-dot)  
**Repository:** https://github.com/Morne-dot/expense-capture-erp  
**Working branch:** `freebuff/57000854cd5b1a2ca7152b11`  
**SignPath / legal docs branch:** `signpath-info`  
**Current version:** `1.1.0`

---

## 1. Executive Summary

Expense Capture ERP is an offline-first expense-slip capture and management application. It uses OCR to read photos or scanned PDFs of expense slips, lets the user confirm the supplier, date, amount, transaction number and expense account, then posts the line to a shared register. Each posted slip keeps a stamped PDF copy. Duplicate files are blocked; matching supplier/date/amount lines produce a soft warning. Data can stay local, sync over LAN between Android and Windows, or sync through a cloud MySQL server.

The project is built as a TypeScript/React + Vite web app, wrapped for Windows with Electron and for Android with Capacitor. OCR runs with `tesseract.js`; scanned PDFs are rendered with `pdfjs-dist`. Voice capture uses the Web Speech API and a bundled Whisper model for offline fallback. Excel export uses `write-excel-file`; PDF stamping uses `pdf-lib`.

The project has reached a working build stage: Android APK and Windows EXE builds succeed in GitHub Actions, signing secrets are configured, and a public unsigned release (`v0.1.0-unsigned`) exists for the SignPath application. SignPath legal/policy documentation is prepared on the `signpath-info` branch. Two-factor authentication is enabled on GitHub. Remaining work is mainly runtime verification of LAN sync, remote MySQL connectivity/whitelisting, cloud sync setup, and the final SignPath application submission.

---

## 2. Product Models

The app supports four product models:

1. **Android only** — all data, PDFs and settings stay on the phone. Full offline use is required.
2. **Windows only** — all data, PDFs and settings stay on the PC. Full offline use is required.
3. **Android & Windows** — phone and PC sync automatically using LAN sync (QR-code setup) and optional cloud sync.
4. **Online / Offline** — the web client can work offline using IndexedDB + `localStorage`. Online hosting is only needed for cloud sync between devices; the web client does not need an online host to function.

---

## 3. What Has Been Achieved

### 3.1 Core Application Features

- OCR capture from images and scanned PDFs.
- Multi-PSM OCR strategy with keyword scoring for better field extraction.
- Supplier, date, total/amount and transaction-number parsing.
- Checkers-specific OCR fixes: aggressive bracket stripping and extra transaction-number patterns.
- Duplicate detection:
  - Exact file duplicate check with SHA-256 at intake.
  - Soft duplicate warning on supplier + date + amount.
- Manual capture flow with “Would you like to capture an image of the slip?” prompt.
- Voice capture flow using the Web Speech API with Whisper offline fallback.
- Account selection by exact number, partial number, or description.
- Adaptive learning:
  - Supplier → account learning from user corrections.
  - Slip-layout learning per supplier (supplier/date/total/transaction line positions).
- Four renameable transaction analysis fields (`analysis1`–`analysis4`).
- Contra account field for journal entries: Petty Cash, Credit Card, EFT, or custom account.
- Register with month, supplier, account, contra account, analysis fields, file hash and transaction-number search.
- Dates displayed as `dd/mm/yyyy` across screens, Excel and stamped PDFs.
- Excel export with two sheets:
  - **Dashboard**: summary by expense account, supplier, month and contra account.
  - **Register**: detailed register with transaction number, contra account, analysis fields, filed PDF, hash, processed timestamp and posting details.
- PDF stamping:
  - `PROCESSED` stamp with date, reference, supplier, amount, account number and transaction number.
  - Images are converted to an A4 PDF with the stamp.
- PDF archive handling on Windows.
- Folder watcher on Windows using polling + `fs.watch`; duplicate inbox files are removed when confirmed duplicate.
- Android background sync foreground service.
- Settings page for accounts, analysis field names, contra accounts, watch/archive folders, sync settings, cloud URL and sync key.
- QR code in desktop Settings to auto-configure phone LAN sync.
- Settings backup/audit features and auto-sync timer.
- Google sign-in / Drive / Sheets support in the README description (existing app capability; cloud MySQL is now the active sync target).

### 3.2 Sync & Backend

- **LAN sync** between Android and Windows:
  - Windows runs a SQLite-backed sync server on port `47824`.
  - Android sends new transactions to Windows; Windows stores them and returns the last 6 months.
  - HTTPS upgrade with self-signed certificate.
  - `X-Sync-Token` auth, CORS and preflight handling.
  - Clear error messages for missing/wrong sync key and PC HTTP fallback warning.
  - Android SSL override for private LAN hosts.
  - Background sync service on Android.
- **Cloud MySQL sync server** (`server/mysql.mjs`):
  - Uses `mysql2`.
  - APIs: `/api/health`, `/api/handshake`, `/api/register`, `/api/login`, `/api/me`, `/api/sync`, `/api/files`, `/api/files/:key`.
  - Encrypted session using ECDH P-256, HKDF-SHA256 and AES-256-GCM.
  - scrypt+Salt password hashing, random bearer tokens.
  - Differential sync with server-side `changed_at`, tombstones and missing-file negotiation.
  - Tables created automatically: `users`, `tokens`, `slips`, `files`.
  - Environment variables: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (aliases `DB_url`, `DB_User`, `DB_User_Password`), `PORT`, `HOST`, `TLS_CERT`, `TLS_KEY`, `TRUST_PROXY`.
- Older zero-dependency Node/SQLite cloud server exists in `server/index.mjs` and is documented in `server/README.md`.

### 3.3 Build, Packaging & Signing

- GitHub Actions workflow in `.github/workflows/build.yml` builds:
  - **Android APK** on `ubuntu-latest` with Java 21 and Android SDK platform 35/build-tools 34/35.
  - **Windows EXE** on `windows-latest` with Electron Builder NSIS.
- Android signing:
  - Keystore created locally with alias `expense`.
  - Repository secrets added: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  - Workflow run `52381620631` completed successfully and uploaded signed artifacts.
- Windows signing:
  - Windows certificate secret is supported via `WINDOWS_CERT_BASE64` and `WINDOWS_CERT_PASSWORD`.
  - Build log confirmed: “Windows certificate secret found. Building a signed installer.”
- Dependencies and icons:
  - Fixed Electron Builder icon generation when `build/icon.png` is missing.
  - Removed invalid `copyright` attributes from NSIS config and Android manifest.
  - Fixed AGP 8.x compatibility (`archivesName`/`archivesBaseName` issues).
  - Windows compatibility fixes for `gradlew` invocation.
- Versioning:
  - Semantic versioning scripts with automatic severity assessment from git diff.
  - `CHANGELOG.md` updated by `version:sync`.
  - Memory sync script updates `.memory.md` from state.
- Git hooks:
  - `npm run git:setup` enables auto-pull/rebase on commit.
  - `npm run git:auto` commits and pulls; `npm run git:push` pushes.

### 3.4 SignPath & Legal Readiness

On the `signpath-info` branch:

- `PRIVACY.md` — privacy policy covering local capture, LAN sync, cloud MySQL sync, OCR, voice, third-party sharing, user rights and contact.
- `TERMS.md` — terms and conditions.
- `CODE_OF_CONDUCT.md` — Contributor Covenant v2.1.
- `CODE_SIGNING_POLICY.md` — SignPath code-signing policy with maintainer, build system, signed artifacts and acceptance statements.
- `SIGNPATH.md` — field-by-field SignPath application guidance and checklist.
- `LICENSE` — MIT license, copyright Morne Rossouw 2026.
- `README.md` — Code of Conduct link added.

GitHub Release:

- Tag: `v0.1.0-unsigned`
- URL: https://github.com/Morne-dot/expense-capture-erp/releases/tag/v0.1.0-unsigned
- Assets:
  - `Expense.Capture.ERP.Setup.1.1.1.exe` (~79 MB)
  - `app-release-unsigned.apk` (~6.1 MB)

GitHub account security:

- Two-factor authentication (2FA) has been enabled. This satisfies the SignPath requirement.
- SignPath application form still needs to be submitted at https://signpath.org/apply.
- Reminder file created: `reminder-tomorrow.md` — relook at the application tomorrow at 12:00.

### 3.5 Cloud SQL / MySQL Setup Progress

Current state:

- Database name: `w0wco_Expense_Capture_Erp`
- Plain application user: `w0w_app`
- Admin/setup account: `w0wco_appusage`
- Host: MySQL/MariaDB on a WHM/cPanel server (`169.239.217.62:3306`)
- Admin API/WHM access details were provided by the user in project settings; API token privileges include `mysql-info`, `cpanel-api`, `connected-applications`, account management and server info.
- The MySQL server was recreated with the users using the hosting database wizard.
- `server/.env` was created locally with the database variables; `.env` is in `.gitignore`.
- `mysql2` dependency was installed in `server/`.
- The server was started and attempted table initialization, but the MySQL host returned:
  - `Access denied for user 'w0w_app'@'ns1002379.ip-51-81-243.us' (using password: YES)`
- This means the MySQL user/host permission or IP whitelist is still not accepting the cloud VM. A WHM/cPanel “Remote MySQL” / “MySQL Remote Access” host entry and/or `w0w_app`@`%` grant is required.

**Do not commit passwords.** Keep `server/.env` local/ignored and store production values in project secrets or the hosting environment.

---

## 4. Architecture & Code Map

### 4.1 Frontend (Web / React / TypeScript)

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Main application state, OCR flow, posting, manual/voice entry, duplicate checks, learning hooks, settings, sync orchestration |
| `src/components/Inbox.tsx` | Capture inbox, manual entry and voice entry buttons |
| `src/components/ReviewDialog.tsx` | Review popup: supplier/date/amount/account/transaction/analysis fields, attach-photo prompt, duplicate warning |
| `src/components/Register.tsx` | Register search, filters, PDF view, corrections, Excel export |
| `src/components/Settings.tsx` | Accounts, field names, contra accounts, watch/archive folders, LAN/cloud sync settings, QR code, backup/audit |
| `src/components/VoiceEntry.tsx` | Voice entry modal with contra account and analysis support |
| `src/components/CameraDialog.tsx` | Camera capture flow |
| `src/components/SignIn.tsx` | Sign-in / local mode entry |
| `src/components/Toasts.tsx` | Toast notifications |
| `src/lib/ocr.ts` | Tesseract.js OCR, PDF rendering with PDF.js, multi-PSM scoring |
| `src/lib/parse.ts` | Date, money, supplier, transaction number, account hints, formatting |
| `src/lib/accounts.ts` | Standard chart of accounts, exact/partial search |
| `src/lib/learn.ts` | Supplier → account local learning |
| `src/lib/layoutLearn.ts` | Adaptive per-supplier layout learning |
| `src/lib/voiceParse.ts` | Voice command parsing |
| `src/lib/speech.ts` | Web Speech API + Whisper fallback |
| `src/lib/stamp.ts` | PROCESSED PDF stamping |
| `src/lib/excel.ts` | Dashboard + Register XLSX export |
| `src/lib/hash.ts` | SHA-256 hashing |
| `src/lib/idb.ts` | IndexedDB local storage |
| `src/lib/cloud.ts` | Encrypted cloud sync client (ECDH/HKDF/AES-GCM) |
| `src/lib/lanSync.ts` | LAN sync client with token auth, health, send, receive, full sync |
| `src/lib/safeStorage.ts` | Safe localStorage wrapper |
| `src/lib/camera.ts` | Camera helpers |
| `src/lib/types.ts` | `SlipRecord`, `Tombstone`, `CloudConfig`, `AppSettings`, account types |
| `src/lib/version.ts` | Version helper |
| `src/styles.css` | Application styling |

### 4.2 Desktop (Windows / Electron)

| Path | Purpose |
| --- | --- |
| `desktop/main.cjs` | Electron main process, local UI server on `127.0.0.1:47823`, SQLite LAN sync server on `47824`, folder watcher, IPC handlers |
| `desktop/preload.cjs` | Safe bridge exposed to renderer |
| `desktop/package.json` | Electron + electron-builder NSIS config, desktop dependencies (`chokidar`, `selfsigned`) |
| `build/icon.ico`, `build/icon.png` | App icons |

### 4.3 Android (Capacitor)

| Path | Purpose |
| --- | --- |
| `android/` | Android project generated by Capacitor |
| `capacitor.config.ts` | Capacitor configuration |
| `android/app/src/main/AndroidManifest.xml` | Permissions (camera, microphone, network etc.) |
| `android/app/src/main/java/com/expensecapture/erp/MainActivity.java` | Android bridge for runtime permissions/camera/save |
| `android/app/build.gradle` | Android build config and signing |
| `android/gradlew`, `android/gradlew.bat` | Gradle wrappers |

### 4.4 Server

| Path | Purpose |
| --- | --- |
| `server/mysql.mjs` | MySQL/MariaDB cloud sync server with encrypted handshake, auth, sync and file APIs |
| `server/index.mjs` | Older zero-dependency SQLite cloud sync server |
| `server/package.json` | Server package with `mysql2` |
| `server/README.md` | Cloud sync server security model, API, deployment notes |
| `server/.env` | Local env file (ignored, not committed) |

### 4.5 Scripts & Tooling

| Path | Purpose |
| --- | --- |
| `scripts/sync-version.mjs` | Auto-assess version bump and update `package.json`, desktop package, Android Gradle and `CHANGELOG.md` |
| `scripts/sync-memory.mjs` | Auto-update `.memory.md` with current state |
| `scripts/fetch-whisper.mjs` | Bundle Whisper model assets |
| `scripts/make-icons.mjs` | Generate app icons |
| `scripts/git-auto.mjs` | Auto-commit/pull/push helper |
| `.githooks/post-commit` | Post-commit hook |
| `.github/workflows/build.yml` | CI build for Android APK and Windows EXE |

### 4.6 Documentation & Assets

| Path / Branch | Purpose |
| --- | --- |
| `README.md` | Product overview, run/build instructions, capture flow, register, sync notes |
| `STATUS.md` | Current done/in-progress/to-do snapshot |
| `.memory.md` | Running thread memory and decision log |
| `CHANGELOG.md` | Version history |
| `docs/SAAS_AND_LICENSING_PLAN.md` | Future SaaS registration, licensing, serial numbers, Stripe, licensing server plan |
| `signpath-info` branch docs | `PRIVACY.md`, `TERMS.md`, `CODE_SIGNING_POLICY.md`, `SIGNPATH.md`, `CODE_OF_CONDUCT.md`, `LICENSE` |
| `public/whisper/**` | Bundled Whisper model assets (`Xenova/whisper-tiny.en`) |
| `public/ort/**` | ONNX Runtime WASM assets |
| `release/` | Local Electron build output (`win-unpacked`, builder debug files) |
| GitHub Release `v0.1.0-unsigned` | Unsigned Windows installer + Android APK |

---

## 5. Data Model & Important Types

`SlipRecord` (in `src/lib/types.ts`) holds:

- Identity: `id`, `fileName`, `contentType`, `fileHash`, `source`, `uploadedBy`, `uploadedAt`.
- Parsed fields: `supplier`, `supplierKey`, `date`, `amountCents`, `transactionNumber`.
- Accounting: `accountNumber`, `accountName`, `contraAccount`, `contraAccountName`.
- Analysis: `analysis1`–`analysis4`.
- Workflow: `status` (`processing | needs_review | posted | duplicate`), `postedAt`, `postedBy`, `processedOn`, `error`, `filedFileName`.
- Extras: `ocrText`, `watchSourcePath`, `updatedAt`, `captureImageResponse` (`yes | no`), `audit`.

`AppSettings` holds:

- `currency`, `accounts`, `watchDir`, `archiveDir`.
- `cloud` config (URL, email, name, token).
- `lanSync` config (host, port, secure, token).
- `analysisFieldNames` (`field1`–`field4`).
- `contraAccounts` (`pettyCash`, `creditCard`, `eft`).

`CloudConfig` and `Tombstone` support cloud sync. `Tombstone` is `{ id, updatedAt }`.

### Cloud MySQL schema (auto-initialized by `server/mysql.mjs`)

- `users`: `id` (UUID PK), `email` (unique), `name`, `salt`, `hash`, `created_at`.
- `tokens`: `token` (PK), `user_id` FK, `created_at`.
- `slips`: `(user_id, id)` PK, `json` LONGTEXT, `updated_at`, `deleted`, `changed_at`.
- `files`: `(user_id, key)` PK, `mime`, `data` LONGBLOB, `updated_at`, `changed_at`.

---

## 6. Security & Privacy Model

- **Offline-first**: local data stays on device unless sync is enabled.
- **No secret key in app**: OAuth/cloud calls use user tokens or user-configured credentials.
- **LAN sync**:
  - Default server binds to loopback only.
  - Network bind requires TLS (`TLS_CERT`/`TLS_KEY`) or trusted proxy (`TRUST_PROXY=1`).
  - Token header `X-Sync-Token` protects LAN endpoints.
  - Self-signed cert used for private LAN; Android trusts private LAN hosts.
- **Cloud MySQL sync**:
  - ECDH P-256 handshake → HKDF-SHA256 key → AES-256-GCM encrypted request/response bodies.
  - 30-minute session TTL.
  - Bearer token required after handshake.
  - Passwords hashed with `scrypt` + per-user salt.
  - CORS configured for app origins.
- **Signing**:
  - Android release signed with keystore in repo secrets.
  - Windows NSIS installer signed with PFX/cert secret when available.
- **Privacy**:
  - `PRIVACY.md` documents local storage, LAN sync, cloud MySQL data, OCR and voice handling.
  - MySQL credentials must remain in secrets / ignored env files.

---

## 7. Artifacts & Verification Status

### 7.1 Build artifacts

- GitHub Actions run `52381620631`: both Android APK and Windows EXE builds completed successfully; signed artifacts uploaded.
- Release `v0.1.0-unsigned` has:
  - `Expense.Capture.ERP.Setup.1.1.1.exe`
  - `app-release-unsigned.apk`
- Local `release/` contains a Windows unpacked build and builder debug info.

### 7.2 Verification status

| Item | Status |
| --- | --- |
| Web typecheck/build | Previously passing (`tsc --noEmit` + Vite build) |
|Android build | Passing in CI run `52381620631` |
| Windows EXE build | Passing in CI run `52381620631` |
| Signing secrets | Android keystore + Windows cert configured; build log confirms Windows cert |
| SignPath legal docs | Prepared on `signpath-info` branch |
| SignPath application | **Not yet submitted** |
| GitHub 2FA | Enabled |
| LAN sync runtime on real devices (issue #4) | Pending |
| MySQL cloud sync (issue #1) | Blocked by MySQL host/user access; tables not yet created |
| MySQL server startup | `mysql2` installed; connection denied by host permission |
| Offline Whisper on real microphone | Pending |
| Android background sync on real phone | Pending |

### 7.3 Known blockers

1. **MySQL access denied** for `w0w_app` from `ns1002379.ip-51-81-243.us`. Need WHM/cPanel admin to:
   - Add remote host/IP to **Remote MySQL** / **MySQL Remote Access**.
   - Ensure `w0w_app` exists with host `%` and has ALL PRIVILEGES on `w0wco_Expense_Capture_Erp`.
   - If admin SQL returns `#1227 CREATE USER privilege`, use the WHM/cPanel database wizard or the real root/admin MySQL account, not the limited cPanel user.
2. **SignPath application** must still be submitted at https://signpath.org/apply using `SIGNPATH.md`.
3. **Runtime tests** for LAN sync, background sync and offline Whisper still need real devices.

---

## 8. Lessons Learned & Knowledge Attained

### 8.1 Product & UX

- Offline-first design is essential: all data, PDFs and settings must remain available on phone and PC when offline.
- Duplicate detection needs two layers: exact file hash plus soft supplier/date/amount warning.
- OCR accuracy improves significantly when multiple page-segmentation modes are tried and scored, rather than trusting one pass.
- Receipt parsing needs label-aware heuristics and fallbacks; plain regex on all text is not enough.
- Adaptive layout learning per supplier makes repeated receipt layouts more reliable.
- Accounting users need contra accounts, analysis fields and a dashboard summary, not only a flat transaction list.
- Displaying dates as `dd/mm/yyyy` matches user expectations in the target region.

### 8.2 Build & Platform

- Electron Builder and Android Gradle have version-specific config constraints:
  - NSIS config rejects a `copyright` field.
  - Android manifest rejects `android:copyright`.
  - AGP 8.x removed/changed `archivesBaseName`/`archivesName` behavior.
- Windows PowerShell needs `gradlew` rather than `./gradlew`.
- Java 21 path must point to the exact installed JDK folder.
- Electron needs a fixed local origin (`http://localhost:47823`) for Google OAuth and camera consistency.
- GitHub Actions needs explicit Android SDK license acceptance and SDK package install on Ubuntu runners.
- Signing can be optional for Windows in CI, but Android signing should fail fast if the keystore secret is missing.

### 8.3 Sync & Security

- LAN sync needs more than a port: TLS, token auth, CORS/preflight, certificate handling and clear error messages are all required.
- Android WebView needs explicit runtime permissions for camera and microphone.
- For cloud sync, an encrypted handshake (ECDH + HKDF + AES-GCM) protects request bodies even before TLS; bearer tokens still gate account access.
- Differential sync needs server-side `changed_at`, tombstones and a missing-file negotiation step to avoid re-uploading everything.
- Empty or malformed replies must be rejected so a bad sync cannot wipe local data.
- Data safety rule: never treat an empty reply as “delete everything local”.

### 8.4 MySQL / WHM / cPanel

- Creating a database and user in cPanel is separate from allowing remote hosts.
- `Access denied for user 'x'@'remote-host'` means the MySQL user/host grant does not match the connecting host, even if the password is correct.
- A limited cPanel user may get `#1227 Access denied; you need CREATE USER privilege` when running `CREATE USER`; use WHM root / hosting database wizard / phpMyAdmin with proper admin rights.
- IP whitelisting may be needed in **Remote MySQL** / **MySQL Remote Access** in cPanel/WHM.
- Credentials should stay in ignored `.env` or project secrets; never commit them.
- The MySQL server's `initTables()` creates tables automatically once the connection is allowed; a blank database is expected until first successful server connection.

### 8.5 SignPath & Open-Source Compliance

- SignPath requires:
  - Public repository.
  - OSI-approved license (`LICENSE`, MIT).
  - At least one release with downloadable artifacts (done: `v0.1.0-unsigned`).
  - Privacy policy URL (`PRIVACY.md`).
  - Code signing policy URL (`CODE_SIGNING_POLICY.md`).
  - Code of Conduct (`CODE_OF_CONDUCT.md`).
  - Maintainer identity and MFA enabled on GitHub.
- Keep SignPath/legal docs on a separate branch (`signpath-info`) so they are preserved without cluttering the active development branch.
- SignPath's own terms are accepted through the application; a custom T&C file is preparation but not a strict requirement.

### 8.6 AI/MCP Knowledge

- MariaDB AI tools documentation describes MCP servers for AI clients:
  - `mariadb-shell` MCP server for development/sandbox use.
  - MariaDB docs MCP server at `https://mariadb.com/docs/~gitbook/mcp`.
  - Open-source `MariaDB/mcp` server for SQL/vector search against own servers.
  - Enterprise and Cloud MCP servers for governed production access.
- These MCP setups run on the developer's machine/client (Claude Code, Codex, Pi, Hermes); they cannot be installed into the cloud VM as a client plugin from here.
- For this project, MCP is an optional developer aid; it does not replace the normal MySQL connection/permission setup.

---

## 9. Where We Are Going (Roadmap)

### Immediate next steps

1. **Fix MySQL remote access**:
   - Add the VM's host/IP to whitelist and grant `w0w_app`@`%` privileges via WHM/cPanel or hosting provider.
   - Run `node server/mysql.mjs` until tables initialize successfully.
2. **Verify MySQL cloud sync end-to-end**:
   - Register/login from app.
   - Push/pull slips and files.
   - Confirm tombstones and differential sync behave correctly.
3. **Submit SignPath application**:
   - Fill https://signpath.org/apply using `SIGNPATH.md`.
   - Accept SignPath invitation, sign in to https://app.signpath.io, enable MFA there too.
4. **Runtime verification (issue #4)**:
   - Test LAN sync HTTPS + token auth on real Android and Windows devices.
   - Test Android background sync.
5. **Test offline Whisper** on a real microphone.

### Medium-term

- Close GitHub issues #1 (MySQL cloud sync), #2 (SignPath application), #4 (LAN sync runtime verification) as they are verified.
- Consider enabling/disabling Google Drive/Sheets path cleanly or documenting it as optional alongside MySQL sync.
- Add more tests around sync conflict handling, malformed replies and decrypt errors.
- Improve OCR edge cases (more supplier templates, more currency/date formats).
- Review security: rotate sync tokens, backup MySQL, restrict CORS origins.
- Keep `STATUS.md`, `.memory.md`, `CHANGELOG.md` and issues updated.

### Long-term (from `docs/SAAS_AND_LICENSING_PLAN.md`)

- Build a separate licensing server:
  - One-time purchase perpetual license first; subscriptions later.
  - Serial format `ECE-XXXX-XXXX-XXXX-XXXX` with checksum.
  - Store hashed serials only.
  - Activation limits and device activation table.
  - Admin dashboard and Stripe webhooks (later).
- Integrate Activation screen, license status and offline grace period into the app.
- Host on Render/Railway/Fly/Hetzner as described in the plan.

---

## 10. Environment Variables & Secrets

### Names only (do not commit values)

- App/Web:
  - `VITE_GOOGLE_CLIENT_ID` (if using Google sign-in/Drive/Sheets).
  - `VITE_LICENSE_API_URL` (planned licensing server).
- Desktop/Android:
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  - `WINDOWS_CERT_BASE64`, `WINDOWS_CERT_PASSWORD`.
- MySQL server:
  - `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (aliases: `DB_url`, `DB_User`, `DB_User_Password`).
  - `PORT`, `HOST`.
  - `TLS_CERT`, `TLS_KEY`, `TRUST_PROXY`.
- Locally used server env file: `server/.env` (gitignored).

**Security note:** Passwords must never be added to documentation, committed files or chat. Use project secrets or the hosting environment.

---

## 11. Commands Reference

### Web

```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm run build
npm run preview
```

### Android

```bash
npm run android:sync
npm run android:build
# or in CI: cd android && ./gradlew assembleRelease
```

### Windows desktop

```bash
npm run build
cd desktop
npm install
npm start
npm run dist
```

### MySQL cloud server

```bash
cd server
npm install
# load env variables, then:
node mysql.mjs
# or from repo root:
npm run cloud:start
```

### Git helpers

```bash
npm run git:setup
npm run git:auto
npm run git:auto -- -m "Your message"
npm run git:push
```

---

## 12. Issue & Task Tracking

- **#1** MySQL cloud sync / link DB to private SQL host — in progress/blocked by MySQL whitelist.
- **#2** SignPath / code signing application — legal docs done; application pending submission.
- **#4** LAN sync HTTPS/token runtime verification on real devices — pending.
- Other to-dos:
  - Test offline Whisper on real microphone.
  - Test Android background sync on a phone.
  - Whitelist / enable remote access on MySQL host.
  - Rotate/secure sync token storage if needed.

---

## 13. Key Links

- Repository: https://github.com/Morne-dot/expense-capture-erp
- SignPath apply: https://signpath.org/apply
- SignPath terms: https://signpath.org/terms.html
- Release `v0.1.0-unsigned`: https://github.com/Morne-dot/expense-capture-erp/releases/tag/v0.1.0-unsigned
- Privacy policy: https://github.com/Morne-dot/expense-capture-erp/blob/main/PRIVACY.md
- Code signing policy: https://github.com/Morne-dot/expense-capture-erp/blob/main/CODE_SIGNING_POLICY.md
- MariaDB AI tools docs: https://mariadb.com/docs/ai-tools

---

## 14. Document Maintenance

Update this document whenever a major milestone is reached:

- Add new features and files.
- Record verification results and build runs.
- Add lessons learned from failures and fixes.
- Update roadmap and issue states.
- Keep secrets out of this file and out of git history.

*End of document.*
