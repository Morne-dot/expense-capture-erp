# Project Status

Last updated: 2026-12-28

## Done
- OCR capture, duplicate detection, voice capture (online + offline Whisper).
- Manual/voice prompt "Would you like to capture an image of the slip?" stored on SlipRecord.
- 4 renameable analysis fields, contra account field, Dashboard sheet in Excel export.
- Register search fields, dd/mm/yyyy dates.
- LAN sync: Android sends new transactions to Windows; Windows stores in SQLite and clears Android DB; Windows sends back last 6 months.
- LAN sync HTTPS upgrade with self-signed cert, sync key (X-Sync-Token), CORS + preflight.
- Clear error messages for missing/wrong sync key; PC HTTP-fallback warning in Settings.
- Crash guards for cert/server/listen; Android SSL override for private LAN hosts.
- Android background sync foreground service.
- GitHub Actions workflow to build Android APK and Windows EXE on GitHub runners.
- Signing wired into workflow (Android keystore + Windows .pfx via secrets).
- GitHub issue tracking with status labels (new / in-progress / done).
- Both Android APK and Windows EXE builds passing (run 52381620631): signed and uploaded as artifacts.
- Privacy Policy template and Terms & Conditions guidance prepared for SignPath application.
- CODE_SIGNING_POLICY.md template prepared for SignPath application.

## In Progress
- #4 Runtime verification of LAN sync HTTPS and token auth on real devices.
- MySQL cloud sync (issue #1): link DB to private SQL host.
- SignPath application: not yet submitted.
- Playwright test: all three tabs pass, no console errors.
- Project documentation created (PROJECT_DOCUMENTATION.md).

## To Do
- Test offline Whisper on a real microphone.
- Test Android background sync on a phone.
- Whitelist IP / enable remote access on MySQL host.
- Close issues #1, #2, #4 when verified.
- Rotate/secure sync token storage if needed.